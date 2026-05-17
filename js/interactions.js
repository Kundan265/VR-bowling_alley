// interactions.js — VR controller setup, grab/throw, and raycast button.
// Improved throw physics with weighted velocity averaging, quaternion-based
// spin, velocity clamping, and WebXR Emulator 2.0.0 compatibility guards.
import * as THREE from "three";
import * as CANNON from "cannon-es";
import { XRControllerModelFactory } from "three/addons/webxr/XRControllerModelFactory.js";

const tempVec = new THREE.Vector3();
const tempVec2 = new THREE.Vector3();
const tempQuat = new THREE.Quaternion();
const tempQuat2 = new THREE.Quaternion();

/**
 * Set up two XR controllers with model + pointer line.
 * Includes fallback visuals for emulator compatibility.
 */
export function setupControllers(renderer, parentGroup) {
  let controllerModelFactory;
  try {
    controllerModelFactory = new XRControllerModelFactory();
  } catch (e) {
    console.warn("[XR] Controller model factory failed, using fallbacks", e);
    controllerModelFactory = null;
  }

  const controllers = [];
  const controllerGrips = [];
  const pointerLines = [];

  for (let i = 0; i < 2; i++) {
    const controller = renderer.xr.getController(i);
    parentGroup.add(controller);
    controllers.push(controller);

    const grip = renderer.xr.getControllerGrip(i);

    if (controllerModelFactory) {
      try {
        grip.add(controllerModelFactory.createControllerModel(grip));
      } catch {
        _addFallbackControllerVisual(grip);
      }
    } else {
      _addFallbackControllerVisual(grip);
    }

    parentGroup.add(grip);
    controllerGrips.push(grip);

    const lineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0, -5),
    ]);
    const lineMat = new THREE.LineBasicMaterial({
      color: 0x44ddff,
      transparent: true,
      opacity: 0.7,
    });
    const line = new THREE.Line(lineGeo, lineMat);
    line.scale.z = 5;
    controller.add(line);
    pointerLines.push(line);
  }

  return { controllers, controllerGrips, pointerLines };
}

function _addFallbackControllerVisual(grip) {
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(0.04, 0.04, 0.12),
    new THREE.MeshStandardMaterial({ color: 0x444466, metalness: 0.5, roughness: 0.4 })
  );
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(0.025, 0.005, 8, 16),
    new THREE.MeshStandardMaterial({ color: 0x00ddff, emissive: 0x00ddff, emissiveIntensity: 0.5 })
  );
  ring.rotation.x = Math.PI / 2;
  ring.position.z = -0.06;
  body.add(ring);
  grip.add(body);
}

// ---------------------------------------------------------------------------
// Mode A — Grab and throw the bowling ball (improved physics)
// ---------------------------------------------------------------------------
export class BallGrabber {
  constructor(ballMesh, ballBody) {
    this.ballMesh = ballMesh;
    this.ballBody = ballBody;
    this.heldBy = null;
    this.history = [];
    this.quatHistory = [];
    this.HISTORY_LEN = 12;
    this.GRAB_RADIUS = 0.3;
    this.savedMass = ballBody.mass;
    this.MAX_THROW_SPEED = 15.0;
    this.MIN_THROW_SPEED = 0.5;
    this._lastValidPos = new THREE.Vector3();
    this._hasValidPos = false;
  }

  tryGrab(controller) {
    if (this.heldBy) return false;
    controller.getWorldPosition(tempVec);
    if (tempVec.lengthSq() < 1e-6) return false;
    const distance = tempVec.distanceTo(this.ballMesh.position);
    if (distance < this.GRAB_RADIUS) {
      this.heldBy = controller;
      this.ballBody.type = CANNON.Body.KINEMATIC;
      this.ballBody.velocity.setZero();
      this.ballBody.angularVelocity.setZero();
      this.history.length = 0;
      this.quatHistory.length = 0;
      this._hasValidPos = false;
      return true;
    }
    return false;
  }

  release() {
    if (!this.heldBy) return;

    const v = this._computeWeightedVelocity();
    const angV = this._computeAngularVelocity();

    this.ballBody.type = CANNON.Body.DYNAMIC;
    this.ballBody.mass = this.savedMass;
    this.ballBody.updateMassProperties();
    this.ballBody.wakeUp();

    // Clamp throw speed
    const speed = v.length();
    if (speed > this.MAX_THROW_SPEED) {
      v.multiplyScalar(this.MAX_THROW_SPEED / speed);
    }

    // Ensure the ball arcs slightly downward to hit the lane
    if (v.y > 2.0) v.y = 2.0;
    if (v.y < -1.0) v.y = Math.max(v.y, -1.0);

    this.ballBody.velocity.set(v.x, v.y, v.z);

    // Combine controller-derived angular velocity with forward roll
    const rollX = -v.z * 5;
    const rollZ = v.x * 5;
    this.ballBody.angularVelocity.set(
      rollX + angV.x * 0.3,
      angV.y * 0.5,
      rollZ + angV.z * 0.3
    );

    this.heldBy = null;
    this.history.length = 0;
    this.quatHistory.length = 0;
    this._hasValidPos = false;
  }

  _computeWeightedVelocity() {
    const v = new THREE.Vector3();
    if (this.history.length < 2) return v;

    // Use weighted average of velocity samples — recent frames weighted more
    let totalWeight = 0;
    const velocities = [];

    for (let i = 1; i < this.history.length; i++) {
      const a = this.history[i - 1];
      const b = this.history[i];
      const dt = (b.t - a.t) / 1000;
      if (dt < 0.0001) continue;

      const sampleV = new THREE.Vector3()
        .subVectors(b.pos, a.pos)
        .divideScalar(dt);

      // Skip clearly erroneous samples (teleports from emulator glitches)
      if (sampleV.length() > 50) continue;

      // Exponential weighting: more recent = higher weight
      const weight = Math.pow(2, i / this.history.length);
      velocities.push({ v: sampleV, w: weight });
      totalWeight += weight;
    }

    if (totalWeight > 0) {
      for (const sample of velocities) {
        v.addScaledVector(sample.v, sample.w / totalWeight);
      }
    }

    return v;
  }

  _computeAngularVelocity() {
    const angV = new THREE.Vector3();
    if (this.quatHistory.length < 2) return angV;

    const last = this.quatHistory.length - 1;
    const a = this.quatHistory[Math.max(0, last - 3)];
    const b = this.quatHistory[last];
    const dt = (b.t - a.t) / 1000;
    if (dt < 0.001) return angV;

    // Compute relative rotation and extract axis-angle
    const relQuat = tempQuat2.copy(b.quat).multiply(tempQuat.copy(a.quat).invert());
    const angle = 2 * Math.acos(Math.min(1, Math.abs(relQuat.w)));
    if (angle < 0.001) return angV;

    const sinHalf = Math.sin(angle / 2);
    if (sinHalf < 0.001) return angV;

    angV.set(
      relQuat.x / sinHalf,
      relQuat.y / sinHalf,
      relQuat.z / sinHalf
    ).multiplyScalar(angle / dt);

    // Clamp to prevent insane spin
    const maxAngSpeed = 30;
    if (angV.length() > maxAngSpeed) {
      angV.normalize().multiplyScalar(maxAngSpeed);
    }

    return angV;
  }

  update(now) {
    if (!this.heldBy) return;

    this.heldBy.getWorldPosition(tempVec);

    // Emulator may report (0,0,0) — use a very low threshold that still
    // catches true zeros but allows positions near the origin.
    const sqLen = tempVec.lengthSq();
    if (sqLen < 1e-6) {
      if (this._hasValidPos) {
        tempVec.copy(this._lastValidPos);
      } else {
        return;
      }
    } else {
      // Skip if position jumped too far (emulator glitch / teleport)
      if (this._hasValidPos) {
        const jumpDist = tempVec.distanceTo(this._lastValidPos);
        if (jumpDist > 3.0) {
          tempVec.copy(this._lastValidPos);
        } else {
          this._lastValidPos.copy(tempVec);
        }
      } else {
        this._lastValidPos.copy(tempVec);
        this._hasValidPos = true;
      }
    }

    this.ballBody.position.set(tempVec.x, tempVec.y, tempVec.z);
    this.ballBody.velocity.setZero();

    this.history.push({ pos: tempVec.clone(), t: now });
    if (this.history.length > this.HISTORY_LEN) this.history.shift();

    this.heldBy.getWorldQuaternion(tempQuat);
    this.quatHistory.push({ quat: tempQuat.clone(), t: now });
    if (this.quatHistory.length > this.HISTORY_LEN) this.quatHistory.shift();
  }
}

// ---------------------------------------------------------------------------
// Mode B — Raycast UI button
// ---------------------------------------------------------------------------
export class RaycastButton {
  constructor(mesh, onPress) {
    this.mesh = mesh;
    this.onPress = onPress;
    this.raycaster = new THREE.Raycaster();
    this.hoveredBy = new Set();
    this.baseColor = mesh.material.color.clone();
    this.hoverColor = new THREE.Color(0x44ff88);
  }

  updateHover(controller) {
    controller.getWorldQuaternion(tempQuat);
    tempVec.set(0, 0, -1).applyQuaternion(tempQuat);
    controller.getWorldPosition(this.raycaster.ray.origin);
    this.raycaster.ray.direction.copy(tempVec);
    const hit = this.raycaster.intersectObject(this.mesh, false);
    if (hit.length > 0) {
      this.hoveredBy.add(controller);
    } else {
      this.hoveredBy.delete(controller);
    }
    this._refreshColor();
  }

  isHoveredBy(controller) {
    return this.hoveredBy.has(controller);
  }

  press() {
    if (this.onPress) this.onPress();
  }

  _refreshColor() {
    if (this.hoveredBy.size > 0) {
      this.mesh.material.color.copy(this.hoverColor);
    } else {
      this.mesh.material.color.copy(this.baseColor);
    }
  }
}
