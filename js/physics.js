// physics.js — Cannon-ES world setup, body factories, and mesh sync.
import * as CANNON from "cannon-es";

// ---------------------------------------------------------------------------
// World
// ---------------------------------------------------------------------------
export function createWorld() {
  const world = new CANNON.World({
    gravity: new CANNON.Vec3(0, -9.82, 0),
  });
  world.broadphase = new CANNON.SAPBroadphase(world);
  world.allowSleep = true;
  world.solver.iterations = 20;           // increased from 14 for stability
  world.solver.tolerance = 0.0001;        // tighter solver tolerance
  world.defaultContactMaterial.contactEquationStiffness = 1e8;  // stiffer contacts
  world.defaultContactMaterial.contactEquationRelaxation = 3;   // faster convergence

  const ballMat = new CANNON.Material("ball");
  const pinMat = new CANNON.Material("pin");
  const laneMat = new CANNON.Material("lane");

  world.addContactMaterial(
    new CANNON.ContactMaterial(ballMat, laneMat, {
      friction: 0.04,
      restitution: 0.1,
    })
  );
  world.addContactMaterial(
    new CANNON.ContactMaterial(ballMat, pinMat, {
      friction: 0.25,
      restitution: 0.35,
    })
  );
  world.addContactMaterial(
    new CANNON.ContactMaterial(pinMat, pinMat, {
      friction: 0.3,
      restitution: 0.5,
    })
  );
  world.addContactMaterial(
    new CANNON.ContactMaterial(pinMat, laneMat, {
      friction: 0.4,
      restitution: 0.2,
    })
  );

  return { world, ballMat, pinMat, laneMat };
}

// ---------------------------------------------------------------------------
// Body factories
// ---------------------------------------------------------------------------
export function createLaneBody(laneMat) {
  const body = new CANNON.Body({
    mass: 0,
    material: laneMat,
    shape: new CANNON.Box(new CANNON.Vec3(20, 0.05, 20)),
  });
  body.position.set(0, -0.05, 0);
  return body;
}

export function createBallBody(ballMat, position) {
  const body = new CANNON.Body({
    mass: 6.0,
    material: ballMat,
    shape: new CANNON.Sphere(0.108),
    linearDamping: 0.05,
    angularDamping: 0.05,
  });
  // Prevent ball from sleeping while in motion (avoids missed collisions)
  body.allowSleep = false;
  body.position.copy(position);
  return body;
}

export function createPinBody(pinMat, position) {
  const radius = 0.058;
  const height = 0.381;
  const shape = new CANNON.Cylinder(radius, radius * 0.85, height, 16);
  const body = new CANNON.Body({
    mass: 1.5,
    material: pinMat,
    linearDamping: 0.15,         // slightly more damping to reduce jitter
    angularDamping: 0.15,
  });
  body.addShape(shape);
  body.position.copy(position);
  body.position.y = height / 2;
  body.allowSleep = true;
  body.sleepSpeedLimit = 0.08;   // sleep sooner to settle faster
  body.sleepTimeLimit = 0.4;
  return body;
}

export function createStaticBox(halfExtents, position) {
  const body = new CANNON.Body({
    mass: 0,
    shape: new CANNON.Box(new CANNON.Vec3(halfExtents.x, halfExtents.y, halfExtents.z)),
  });
  body.position.set(position.x, position.y, position.z);
  return body;
}

// ---------------------------------------------------------------------------
// Sync helpers
// ---------------------------------------------------------------------------
export function syncMeshFromBody(mesh, body) {
  mesh.position.copy(body.position);
  mesh.quaternion.copy(body.quaternion);
}

export function syncPairs(pairs) {
  for (const p of pairs) {
    syncMeshFromBody(p.mesh, p.body);
  }
}
