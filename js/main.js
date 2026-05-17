// main.js — Three.js scene, WebXR + desktop fallback, Cannon-ES physics,
// ball rack with 5 selectable balls, multi-lane pins, space theme,
// bloom post-processing, and a 10-frame bowling game state machine.
import * as THREE from "three";
import * as CANNON from "cannon-es";
import { VRButton } from "three/addons/webxr/VRButton.js";

import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";

import { loadGLB, instance } from "./loaders.js";
import {
  createWorld,
  createLaneBody,
  createBallBody,
  createPinBody,
  createStaticBox,
  syncMeshFromBody,
} from "./physics.js";
import { setupControllers, BallGrabber, RaycastButton } from "./interactions.js";
import {
  Scoreboard,
  BowlingGame,
  getPinsDownMask,
  countNewlyDown,
} from "./scoring.js";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
const BAY_WIDTH = 1.05 + 2 * 0.23; // lane + 2 gutters = 1.51 m
const N_LANES = 3;
const LANE_LENGTH = 19.5;
const APPROACH_LENGTH = 6.0;
const WALL_HEIGHT = 5.5;
const BUILDING_PADDING = 3.5;
const BALL_RADIUS = 0.108;
const BALL_CONFIGS = [
  { mass: 7.27, color: 0x0a1a8a, label: "16 lb" },
  { mass: 6.80, color: 0x8a0c0c, label: "15 lb" },
  { mass: 6.35, color: 0x0c6a1a, label: "14 lb" },
  { mass: 5.44, color: 0x8a5a0c, label: "12 lb" },
  { mass: 4.54, color: 0x5a0c8a, label: "10 lb" },
];

const RACK_Z = -1.8;
const RACK_Y = 0.72;
const RACK_BALL_Y = RACK_Y + 0.05 + BALL_RADIUS;
const RACK_X_POSITIONS = [-1.0, -0.5, 0.0, 0.5, 1.0];

// ---------------------------------------------------------------------------
// Renderer / scene / camera
// ---------------------------------------------------------------------------
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x020208);
// Reduced fog density so scoreboard and pins are clearly visible
scene.fog = new THREE.FogExp2(0x020210, 0.008);

const camera = new THREE.PerspectiveCamera(
  75,
  window.innerWidth / window.innerHeight,
  0.05,
  500
);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(window.devicePixelRatio);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.5;               // slightly brighter exposure
renderer.shadowMap.enabled = true;                 // enable shadow mapping
renderer.shadowMap.type = THREE.PCFSoftShadowMap;  // soft shadows
renderer.xr.enabled = true;
document.body.appendChild(renderer.domElement);
document.body.appendChild(VRButton.createButton(renderer));

// Bloom post-processing
const composer = new EffectComposer(renderer);
const renderPass = new RenderPass(scene, camera);
composer.addPass(renderPass);
const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(window.innerWidth, window.innerHeight),
  0.35,  // strength — reduced to avoid washing out the scene
  0.3,   // radius
  0.92   // threshold — higher so only bright neon elements bloom
);
composer.addPass(bloomPass);

window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
});

// ---------------------------------------------------------------------------
// Player rig
// ---------------------------------------------------------------------------
const playerRig = new THREE.Group();
playerRig.position.set(0, 0, -2.5);
scene.add(playerRig);
playerRig.add(camera);
camera.position.set(0, 1.6, 0);
camera.lookAt(0, 1.0, 5);

const pointerLock = { isLocked: false };
document.addEventListener("pointerlockchange", () => {
  pointerLock.isLocked = document.pointerLockElement === renderer.domElement;
  const overlay = document.getElementById("click-to-play");
  if (overlay) overlay.style.display = pointerLock.isLocked ? "none" : "block";
});

// ---------------------------------------------------------------------------
// Lighting — balanced cosmic bowling alley
// ---------------------------------------------------------------------------

// 1) Ambient: base visibility so nothing is pure black
scene.add(new THREE.AmbientLight(0x667799, 0.8));

// 2) Main overhead directional: simulates ceiling lighting, casts shadows
const sun = new THREE.DirectionalLight(0xdde0ff, 2.5);
sun.position.set(0, 10, 6);
sun.castShadow = true;
sun.shadow.mapSize.width = 2048;
sun.shadow.mapSize.height = 2048;
sun.shadow.camera.near = 0.5;
sun.shadow.camera.far = 40;
sun.shadow.camera.left = -8;
sun.shadow.camera.right = 8;
sun.shadow.camera.top = 25;
sun.shadow.camera.bottom = -10;
sun.shadow.bias = -0.0005;        // reduce shadow acne
sun.shadow.normalBias = 0.02;
scene.add(sun);

// 3) Fill light from opposite side to reduce harsh shadows
const fill = new THREE.DirectionalLight(0x8899cc, 1.0);
fill.position.set(-4, 6, -4);
scene.add(fill);

// 4) Lane spotlights — focused on pin area for each lane
for (let i = 0; i < N_LANES; i++) {
  const xc = (i - (N_LANES - 1) / 2) * BAY_WIDTH;

  // Spot hitting the pin deck
  const pinSpot = new THREE.SpotLight(0xccddff, 3.0, 30, Math.PI / 6, 0.4, 1);
  pinSpot.position.set(xc, 5.5, 10);
  pinSpot.target.position.set(xc, 0, 14.5);
  pinSpot.castShadow = true;
  pinSpot.shadow.mapSize.set(1024, 1024);
  pinSpot.shadow.bias = -0.001;
  scene.add(pinSpot);
  scene.add(pinSpot.target);

  // Mid-lane spot for ball visibility
  const midSpot = new THREE.SpotLight(0xaabbee, 1.5, 25, Math.PI / 5, 0.5, 1);
  midSpot.position.set(xc, 5, 4);
  midSpot.target.position.set(xc, 0, 8);
  scene.add(midSpot);
  scene.add(midSpot.target);
}

// 5) Approach area overhead light so player can see the ball rack
const approachLight = new THREE.PointLight(0xddeeff, 3.0, 20, 1);
approachLight.position.set(0, 4.5, -3);
scene.add(approachLight);

// 6) Scoreboard area light — ensures the scoreboard mesh is illuminated
const scoreboardLight = new THREE.PointLight(0xaaccff, 2.0, 15, 1);
scoreboardLight.position.set(0, 4.0, 11);
scene.add(scoreboardLight);

// 7) Subtle neon accent lights for cosmic atmosphere
const neonCyan = new THREE.PointLight(0x00ddff, 1.0, 20, 1.5);
neonCyan.position.set(0, 3.0, -1);
scene.add(neonCyan);

const neonPurple = new THREE.PointLight(0x8800ff, 0.6, 25, 1.5);
neonPurple.position.set(2, 4, 10);
scene.add(neonPurple);

const neonPink = new THREE.PointLight(0xff2266, 0.4, 12, 1.5);
neonPink.position.set(-2, 1.5, -1);
scene.add(neonPink);

// ---------------------------------------------------------------------------
// 360 environment — space skybox
// ---------------------------------------------------------------------------
function makeSpaceEquirect() {
  const c = document.createElement("canvas");
  c.width = 2048;
  c.height = 1024;
  const ctx = c.getContext("2d");

  // Deep space gradient
  const g = ctx.createLinearGradient(0, 0, 0, 1024);
  g.addColorStop(0.0, "#000005");
  g.addColorStop(0.2, "#050515");
  g.addColorStop(0.4, "#0a0a22");
  g.addColorStop(0.5, "#0f0825");
  g.addColorStop(0.6, "#0a0520");
  g.addColorStop(0.8, "#050515");
  g.addColorStop(1.0, "#000005");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 2048, 1024);

  // Nebula clouds
  for (let n = 0; n < 8; n++) {
    const nx = Math.random() * 2048;
    const ny = 200 + Math.random() * 624;
    const nr = 80 + Math.random() * 200;
    const colors = ["rgba(80,0,160,0.06)", "rgba(0,60,180,0.05)", "rgba(160,0,80,0.04)", "rgba(0,120,120,0.04)"];
    const grad = ctx.createRadialGradient(nx, ny, 0, nx, ny, nr);
    const col = colors[Math.floor(Math.random() * colors.length)];
    grad.addColorStop(0, col);
    grad.addColorStop(1, "transparent");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 2048, 1024);
  }

  // Stars — lots of them
  for (let i = 0; i < 1200; i++) {
    const x = Math.random() * 2048;
    const y = Math.random() * 1024;
    const brightness = 0.3 + Math.random() * 0.7;
    const size = Math.random() < 0.05 ? 2 : 1;
    ctx.fillStyle = `rgba(255,255,255,${brightness})`;
    ctx.fillRect(x, y, size, size);
  }

  // Bright colored stars
  for (let i = 0; i < 60; i++) {
    const x = Math.random() * 2048;
    const y = Math.random() * 1024;
    const r = 1.5 + Math.random() * 2;
    const hues = ["#aaddff", "#ffddaa", "#ddaaff", "#aaffdd", "#ffaadd"];
    ctx.fillStyle = hues[Math.floor(Math.random() * hues.length)];
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

async function setupEnvironment() {
  const tex = makeSpaceEquirect();
  scene.background = tex;
  scene.environment = tex;
}

// ---------------------------------------------------------------------------
// World state
// ---------------------------------------------------------------------------
const { world, ballMat, pinMat, laneMat } = createWorld();

// Per-lane pin tracking
const lanes = [];
for (let i = 0; i < N_LANES; i++) {
  lanes.push({
    pinMeshes: [],
    pinBodies: [],
    pinInitialTransforms: [],
    xCenter: (i - (N_LANES - 1) / 2) * BAY_WIDTH,
  });
}
let activeLane = 1; // center lane by default

const balls = [];
let heldBallIdx = -1;
let thrownBallIdx = -1; // tracks ball after throw so cleanup always works

let scoreboard = null;
let resetButton = null;
const xrControllers = setupControllers(renderer, playerRig);
let ballGrabber = null;

// Collision obstacles (AABB boundaries)
const collisionBoxes = [];

// Chair tracking for sit mechanic
const chairObjects = [];
let isSitting = false;
let sitTarget = null;
const STAND_HEIGHT = 1.6;
const SIT_HEIGHT = 0.85;
let preSitQuaternion = new THREE.Quaternion();

// XR raycaster for ray-based ball grab
const xrRaycaster = new THREE.Raycaster();
xrRaycaster.far = 8;

// ---------------------------------------------------------------------------
// Game state machine
// ---------------------------------------------------------------------------
const game = new BowlingGame();
let gameState = "IDLE";
let settleTimer = 0;
const SETTLE_SECONDS = 5.5;
let pinsDownBeforeRoll = new Array(10).fill(false);
let pinsDownBeforeRollCount = 0;
let lastRollLabel = "";

// Charge-to-throw state
let chargeStartTime = 0;
let isCharging = false;
let spinAccumulator = 0;
const MIN_CHARGE_TIME = 0.15;
const MAX_CHARGE_TIME = 2.5;
const MIN_THROW_SPEED = 3.0;
const MAX_THROW_SPEED = 12.0;
const SPIN_SENSITIVITY = 0.015;

// ---------------------------------------------------------------------------
// Pin placement (standard tenpin triangle)
// ---------------------------------------------------------------------------
function pinPositions(headZ = 14.0, spacing = 0.305, xOffset = 0) {
  const positions = [];
  const rowGap = (spacing * Math.sqrt(3)) / 2;
  for (let row = 0; row < 4; row++) {
    for (let i = 0; i <= row; i++) {
      const x = (i - row / 2) * spacing + xOffset;
      const z = headZ + row * rowGap;
      positions.push(new THREE.Vector3(x, 0, z));
    }
  }
  return positions;
}

// ---------------------------------------------------------------------------
// Ball rack
// ---------------------------------------------------------------------------
function buildRackMesh() {
  const group = new THREE.Group();
  group.name = "BallRack";

  const woodMat = new THREE.MeshStandardMaterial({
    color: 0x1a1a2e,
    roughness: 0.5,
    metalness: 0.3,
  });
  const metalMat = new THREE.MeshStandardMaterial({
    color: 0x4a4e58,
    roughness: 0.25,
    metalness: 0.8,
  });
  const glowMat = new THREE.MeshStandardMaterial({
    color: 0x00ddff,
    emissive: 0x00ddff,
    emissiveIntensity: 0.8,
    roughness: 0.3,
  });

  const shelf = new THREE.Mesh(
    new THREE.BoxGeometry(2.6, 0.1, 0.34),
    woodMat
  );
  shelf.position.set(0, RACK_Y, RACK_Z);
  group.add(shelf);

  const backRail = new THREE.Mesh(
    new THREE.BoxGeometry(2.6, 0.16, 0.04),
    metalMat
  );
  backRail.position.set(0, RACK_Y + 0.13, RACK_Z + 0.15);
  group.add(backRail);

  const frontLip = new THREE.Mesh(
    new THREE.BoxGeometry(2.6, 0.06, 0.04),
    metalMat
  );
  frontLip.position.set(0, RACK_Y + 0.08, RACK_Z - 0.15);
  group.add(frontLip);

  // Neon accent strip along front
  const neonStrip = new THREE.Mesh(
    new THREE.BoxGeometry(2.5, 0.015, 0.015),
    glowMat
  );
  neonStrip.position.set(0, RACK_Y + 0.04, RACK_Z - 0.17);
  group.add(neonStrip);

  for (const x of [-1.2, 1.2]) {
    const leg = new THREE.Mesh(
      new THREE.BoxGeometry(0.06, RACK_Y, 0.06),
      metalMat
    );
    leg.position.set(x, RACK_Y / 2, RACK_Z);
    group.add(leg);
    const leg2 = leg.clone();
    leg2.position.set(x, RACK_Y / 2, RACK_Z - 0.12);
    group.add(leg2);
  }

  return group;
}

// ---------------------------------------------------------------------------
// Neon signs above each lane
// ---------------------------------------------------------------------------
function createNeonSign(text, x, y, z) {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "rgba(0,0,0,0)";
  ctx.clearRect(0, 0, 512, 128);

  ctx.font = "italic bold 60px 'Georgia', serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  ctx.shadowColor = "#00ddff";
  ctx.shadowBlur = 20;
  ctx.fillStyle = "#00ddff";
  ctx.fillText(text, 256, 64);
  ctx.shadowBlur = 10;
  ctx.fillText(text, 256, 64);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;

  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 0.5), mat);
  mesh.position.set(x, y, z);
  mesh.rotation.y = Math.PI;
  return mesh;
}

// ---------------------------------------------------------------------------
// Star field particles
// ---------------------------------------------------------------------------
function createStarField() {
  const count = 500;
  const positions = new Float32Array(count * 3);
  const sizes = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    positions[i * 3] = (Math.random() - 0.5) * 40;
    positions[i * 3 + 1] = 3.5 + Math.random() * 2.5;
    positions[i * 3 + 2] = (Math.random() - 0.5) * 50;
    sizes[i] = 0.02 + Math.random() * 0.04;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("size", new THREE.BufferAttribute(sizes, 1));

  const mat = new THREE.PointsMaterial({
    color: 0xaaddff,
    size: 0.04,
    transparent: true,
    opacity: 0.6,
    sizeAttenuation: true,
  });

  return new THREE.Points(geo, mat);
}

// ---------------------------------------------------------------------------
// Scorecard HUD (HTML)
// ---------------------------------------------------------------------------
function buildScorecardDOM() {
  const root = document.getElementById("scorecard");
  root.innerHTML = "";
  for (let i = 0; i < 10; i++) {
    const cell = document.createElement("div");
    cell.className = "frame" + (i === 9 ? " tenth" : "");
    cell.dataset.idx = String(i);
    cell.innerHTML = `
      <div class="num">${i + 1}</div>
      <div class="rolls">
        <span class="r1"></span>
        <span class="r2"></span>
        ${i === 9 ? '<span class="r3"></span>' : ""}
      </div>
      <div class="cum"></div>
    `;
    root.appendChild(cell);
  }
}

function refreshScorecardDOM() {
  for (let i = 0; i < 10; i++) {
    const cell = document.querySelector(`.frame[data-idx="${i}"]`);
    if (!cell) continue;
    const f = game.frames[i];
    cell.classList.toggle("active", i === game.currentFrame && !game.gameOver);
    const r1El = cell.querySelector(".r1");
    const r2El = cell.querySelector(".r2");
    const r3El = cell.querySelector(".r3");
    const cumEl = cell.querySelector(".cum");
    r1El.textContent = BowlingGame.formatRoll(f.rolls, 0, i === 9);
    r2El.textContent = BowlingGame.formatRoll(f.rolls, 1, i === 9);
    if (r3El) r3El.textContent = BowlingGame.formatRoll(f.rolls, 2, true);
    cumEl.textContent = f.score != null ? String(f.score) : "";
  }
}

// ---------------------------------------------------------------------------
// Player collision — AABB clamping
// ---------------------------------------------------------------------------
function addCollisionBox(minX, maxX, minZ, maxZ, label) {
  collisionBoxes.push({ minX, maxX, minZ, maxZ, label });
}

function clampPlayerPosition() {
  if (isSitting) return;
  const p = playerRig.position;
  const r = 0.3; // player radius
  for (const box of collisionBoxes) {
    const closestX = Math.max(box.minX, Math.min(p.x, box.maxX));
    const closestZ = Math.max(box.minZ, Math.min(p.z, box.maxZ));
    const dx = p.x - closestX;
    const dz = p.z - closestZ;
    const dist = Math.sqrt(dx * dx + dz * dz);
    if (dist < r) {
      if (dist < 0.001) {
        p.z = box.minZ - r;
      } else {
        const push = (r - dist) / dist;
        p.x += dx * push;
        p.z += dz * push;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Build the scene
// ---------------------------------------------------------------------------
async function init() {
  await setupEnvironment();
  buildScorecardDOM();

  const laneBody = createLaneBody(laneMat);
  world.addBody(laneBody);

  // Load alley model
  try {
    const alleyScene = await loadGLB("./assets/models/alley.glb");
    alleyScene.rotation.y = Math.PI;
    // Enable shadows on all alley meshes and fix material encoding
    alleyScene.traverse((child) => {
      if (child.isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
        // Fix texture encoding for sRGB correctness
        if (child.material && child.material.map) {
          child.material.map.colorSpace = THREE.SRGBColorSpace;
        }
      }
    });
    scene.add(alleyScene);
  } catch (e) {
    console.warn("alley.glb not loaded", e);
    const plank = new THREE.Mesh(
      new THREE.PlaneGeometry(1.05, 20),
      new THREE.MeshStandardMaterial({ color: 0xbb8844, roughness: 0.55 })
    );
    plank.rotation.x = -Math.PI / 2;
    plank.position.set(0, 0.001, 8);
    scene.add(plank);
  }

  // Ball rack
  scene.add(buildRackMesh());

  // Ball rack collision box
  addCollisionBox(-1.35, 1.35, RACK_Z - 0.25, RACK_Z + 0.25, "BallRack");

  // Load and place chairs close to the front wall (behind player area)
  const CHAIR_Z = -5.8;
  const chairPositionsData = [
    { x: -2.0, z: CHAIR_Z, ry: Math.PI },
    { x: -0.7, z: CHAIR_Z, ry: Math.PI },
    { x: 0.7, z: CHAIR_Z, ry: Math.PI },
    { x: 2.0, z: CHAIR_Z, ry: Math.PI },
  ];
  try {
    const chairTemplate = await loadGLB("./assets/models/chair.glb");
    for (const cp of chairPositionsData) {
      const chair = instance(chairTemplate);
      chair.position.set(cp.x, 0, cp.z);
      chair.rotation.y = cp.ry;
      scene.add(chair);
      chairObjects.push({ mesh: chair, x: cp.x, z: cp.z });
      addCollisionBox(cp.x - 0.3, cp.x + 0.3, cp.z - 0.35, cp.z + 0.35, "Chair");
    }
  } catch (e) {
    console.warn("chair.glb not loaded, placing procedural chairs", e);
    const chairMat = new THREE.MeshStandardMaterial({
      color: 0x1a1a2e,
      roughness: 0.5,
      metalness: 0.3,
    });
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x4a4e58, metalness: 0.7, roughness: 0.3 });
    for (const cp of chairPositionsData) {
      const group = new THREE.Group();
      const seat = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.06, 0.5), chairMat);
      seat.position.y = 0.45;
      group.add(seat);
      const back = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.4, 0.05), chairMat);
      back.position.set(0, 0.7, 0.22);
      group.add(back);
      for (const lx of [-0.2, 0.2]) {
        for (const lz of [-0.2, 0.2]) {
          const leg = new THREE.Mesh(
            new THREE.CylinderGeometry(0.02, 0.02, 0.45, 8),
            frameMat
          );
          leg.position.set(lx, 0.225, lz);
          group.add(leg);
        }
      }
      group.position.set(cp.x, 0, cp.z);
      group.rotation.y = cp.ry;
      scene.add(group);
      chairObjects.push({ mesh: group, x: cp.x, z: cp.z });
      addCollisionBox(cp.x - 0.3, cp.x + 0.3, cp.z - 0.35, cp.z + 0.35, "Chair");
    }
  }
  _chairMeshes = chairObjects.map(c => c.mesh);

  // Wall collision boundaries — keep player AND ball inside the alley
  {
    const halfW = (N_LANES * BAY_WIDTH) / 2 + BUILDING_PADDING;
    const frontZ = -(APPROACH_LENGTH + 1.0);
    const backZ = LANE_LENGTH + 2.0;
    const WALL_THICK = 0.5;
    const midZ = (frontZ + backZ) / 2;
    const halfLen = (backZ - frontZ) / 2;

    // Player AABB clamps
    addCollisionBox(-halfW - WALL_THICK, -halfW + 0.15, frontZ, backZ, "LeftWall");
    addCollisionBox(halfW - 0.15, halfW + WALL_THICK, frontZ, backZ, "RightWall");
    addCollisionBox(-halfW, halfW, frontZ - WALL_THICK, frontZ + 0.15, "FrontWall");
    addCollisionBox(-halfW, halfW, backZ - 0.15, backZ + WALL_THICK, "BackWall");

    // Cannon-ES static wall bodies so balls bounce off walls
    world.addBody(createStaticBox(
      { x: 0.25, y: WALL_HEIGHT / 2, z: halfLen },
      { x: -halfW, y: WALL_HEIGHT / 2, z: midZ }
    ));
    world.addBody(createStaticBox(
      { x: 0.25, y: WALL_HEIGHT / 2, z: halfLen },
      { x: halfW, y: WALL_HEIGHT / 2, z: midZ }
    ));
    world.addBody(createStaticBox(
      { x: halfW, y: WALL_HEIGHT / 2, z: 0.25 },
      { x: 0, y: WALL_HEIGHT / 2, z: frontZ }
    ));
    world.addBody(createStaticBox(
      { x: halfW, y: WALL_HEIGHT / 2, z: 0.25 },
      { x: 0, y: WALL_HEIGHT / 2, z: backZ }
    ));
    // Ceiling
    world.addBody(createStaticBox(
      { x: halfW, y: 0.25, z: halfLen },
      { x: 0, y: WALL_HEIGHT, z: midZ }
    ));
  }

  // Lane divider walls — .glb models loaded via GLTF pipeline + physics
  {
    // Wall model dimensions must match the .glb: 0.08m W × 0.18m H × 21m L
    const WALL_W = 0.08;
    const WALL_H = 0.18;
    const WALL_L = 21.0;
    const wallStart = -0.5;
    const wallEnd = LANE_LENGTH + 1.0;
    const wallMidZ = (wallStart + wallEnd) / 2;

    let wallTemplate = null;
    let accentTemplate = null;
    try {
      wallTemplate = await loadGLB("./assets/models/wall_divider.glb");
    } catch (e) {
      console.warn("[Walls] wall_divider.glb not loaded:", e.message);
    }
    try {
      accentTemplate = await loadGLB("./assets/models/wall_accent.glb");
    } catch (e) {
      console.warn("[Walls] wall_accent.glb not loaded, skipping accent strips:", e);
    }

    for (let i = 0; i < N_LANES - 1; i++) {
      const px = (lanes[i].xCenter + lanes[i + 1].xCenter) / 2;

      // --- Physics body: static box matching .glb dimensions ---
      const dividerBody = createStaticBox(
        { x: WALL_W / 2, y: WALL_H / 2, z: WALL_L / 2 },
        { x: px, y: WALL_H / 2, z: wallMidZ }
      );
      world.addBody(dividerBody);

      // --- Visual mesh from .glb ---
      if (wallTemplate) {
        const wallMesh = instance(wallTemplate);
        wallMesh.position.set(px, WALL_H / 2, wallMidZ);
        // Ensure materials receive light properly
        wallMesh.traverse((child) => {
          if (child.isMesh) {
            child.castShadow = true;
            child.receiveShadow = true;
          }
        });
        scene.add(wallMesh);
      } else {
        // Fallback: procedural box if .glb failed
        console.warn("[Walls] Using procedural fallback for divider", i);
        const fallback = new THREE.Mesh(
          new THREE.BoxGeometry(WALL_W, WALL_H, WALL_L),
          new THREE.MeshStandardMaterial({ color: 0x1e1e30, roughness: 0.3, metalness: 0.7 })
        );
        fallback.position.set(px, WALL_H / 2, wallMidZ);
        fallback.castShadow = true;
        fallback.receiveShadow = true;
        scene.add(fallback);
      }

      // --- Neon accent strip from .glb ---
      if (accentTemplate) {
        const accent = instance(accentTemplate);
        accent.position.set(px, WALL_H + 0.008, wallMidZ);
        accent.traverse((child) => {
          if (child.isMesh) {
            // Boost emissive for neon glow
            if (child.material) {
              const m = child.material.clone();
              m.emissive = new THREE.Color(0x00ddff);
              m.emissiveIntensity = 1.2;
              child.material = m;
            }
          }
        });
        scene.add(accent);
      }

      // Player AABB collision
      addCollisionBox(
        px - WALL_W / 2, px + WALL_W / 2,
        wallStart, wallEnd,
        "LaneDivider"
      );
    }
  }

  // Balls — 5 of them sitting on the rack
  let ballTemplate = null;
  try {
    ballTemplate = await loadGLB("./assets/models/ball.glb");
  } catch {}

  for (let i = 0; i < BALL_CONFIGS.length; i++) {
    const cfg = BALL_CONFIGS[i];
    const rackPos = new THREE.Vector3(RACK_X_POSITIONS[i], RACK_BALL_Y, RACK_Z);

    let mesh;
    if (ballTemplate) {
      mesh = instance(ballTemplate);
      mesh.traverse((o) => {
        if (o.isMesh && o.material) {
          const m = o.material.clone();
          if (m.color) m.color.setHex(cfg.color);
          m.metalness = 0.15;
          m.roughness = 0.15;
          m.clearcoat = 0.8;
          m.clearcoatRoughness = 0.1;
          o.material = m;
        }
      });
    } else {
      mesh = new THREE.Mesh(
        new THREE.SphereGeometry(BALL_RADIUS, 32, 16),
        new THREE.MeshPhysicalMaterial({
          color: cfg.color,
          roughness: 0.15,
          metalness: 0.15,
          clearcoat: 0.8,
          clearcoatRoughness: 0.1,
        })
      );
    }
    // Enable shadows on ball meshes
    mesh.traverse((child) => {
      if (child.isMesh) { child.castShadow = true; child.receiveShadow = true; }
    });
    mesh.position.copy(rackPos);
    scene.add(mesh);

    const body = createBallBody(
      ballMat,
      new CANNON.Vec3(rackPos.x, rackPos.y, rackPos.z)
    );
    body.mass = cfg.mass;
    body.type = CANNON.Body.KINEMATIC;
    body.velocity.setZero();
    body.angularVelocity.setZero();
    body.updateMassProperties();
    world.addBody(body);

    balls.push({ mesh, body, rackPos, config: cfg, state: "rack" });
  }

  // Pin decks — one per lane, loaded from Blender GLB
  // Deck is 1.05 m wide × 1.84 m long, centered at origin in the GLB.
  // Head pin sits at Z=14.0; deck spans from Z≈13.58 to Z≈15.42 (center 14.5).
  const DECK_CENTER_Z = 14.5;
  try {
    const deckTemplate = await loadGLB("./assets/models/pin_deck.glb");
    for (let i = 0; i < N_LANES; i++) {
      const deck = instance(deckTemplate);
      deck.position.set(lanes[i].xCenter, 0.003, DECK_CENTER_Z); // 3mm above lane to avoid z-fighting
      deck.traverse((child) => {
        if (child.isMesh) { child.receiveShadow = true; }
      });
      scene.add(deck);
    }
  } catch (e) {
    console.warn("[PinDeck] pin_deck.glb not loaded:", e.message);
  }

  // Pins — 10 per lane, 3 lanes = 30 pins
  let pinTemplate = null;
  try {
    pinTemplate = await loadGLB("./assets/models/pin.glb");
  } catch {}

  for (let laneIdx = 0; laneIdx < N_LANES; laneIdx++) {
    const lane = lanes[laneIdx];
    const positions = pinPositions(14.0, 0.305, lane.xCenter);

    for (let pi = 0; pi < positions.length; pi++) {
      const pos = positions[pi];
      let mesh;
      if (pinTemplate) {
        mesh = instance(pinTemplate);
      } else {
        mesh = new THREE.Mesh(
          new THREE.CylinderGeometry(0.06, 0.05, 0.381, 16),
          new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.25 })
        );
      }
      mesh.traverse((child) => {
        if (child.isMesh) { child.castShadow = true; child.receiveShadow = true; }
      });
      scene.add(mesh);

      const body = createPinBody(pinMat, new CANNON.Vec3(pos.x, 0, pos.z));
      world.addBody(body);

      mesh.position.set(body.position.x, body.position.y, body.position.z);
      mesh.quaternion.set(
        body.quaternion.x,
        body.quaternion.y,
        body.quaternion.z,
        body.quaternion.w
      );


      lane.pinMeshes.push(mesh);
      lane.pinBodies.push(body);
      lane.pinInitialTransforms.push({
        pos: body.position.clone(),
        quat: body.quaternion.clone(),
      });
    }
  }


  // Neon signs above each lane
  for (let i = 0; i < N_LANES; i++) {
    const xc = lanes[i].xCenter;
    scene.add(createNeonSign("Cosmic Strikes", xc, 3.8, 16.5));
  }

  // Star field particles
  scene.add(createStarField());

  // Runtime neon strips along lanes (in case alley.glb doesn't have them)
  for (let i = 0; i < N_LANES; i++) {
    const xc = lanes[i].xCenter;
    for (const sign of [-1, 1]) {
      const strip = new THREE.Mesh(
        new THREE.BoxGeometry(0.02, 0.005, LANE_LENGTH),
        new THREE.MeshStandardMaterial({
          color: 0x00ddff,
          emissive: 0x00ddff,
          emissiveIntensity: 1.5,
        })
      );
      strip.position.set(xc + sign * 0.54, 0.01, LANE_LENGTH / 2);
      scene.add(strip);
    }
  }

  // In-world scoreboard — positioned above the approach area facing the player
  // so it's readable from both the foul line and the rack area.
  scoreboard = new Scoreboard();
  scoreboard.mesh.position.set(0, 3.0, 2.5);   // above early lane, ~3-5m from player
  scoreboard.mesh.rotation.y = Math.PI;         // face toward -Z (toward player)
  scoreboard.mesh.rotation.x = -0.15;           // slight downward tilt for readability
  scene.add(scoreboard.mesh);

  // Reset button
  const buttonMesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.7, 0.28, 0.08),
    new THREE.MeshStandardMaterial({
      color: 0xcc2233,
      roughness: 0.4,
      emissive: 0x440011,
      emissiveIntensity: 0.3,
    })
  );
  buttonMesh.position.set(-2.5, 1.7, -2.0);
  scene.add(buttonMesh);

  const labelCanvas = document.createElement("canvas");
  labelCanvas.width = 256;
  labelCanvas.height = 96;
  const lctx = labelCanvas.getContext("2d");
  lctx.fillStyle = "#220000";
  lctx.fillRect(0, 0, 256, 96);
  lctx.fillStyle = "#ffffff";
  lctx.font = "bold 50px sans-serif";
  lctx.textAlign = "center";
  lctx.textBaseline = "middle";
  lctx.fillText("NEW GAME", 128, 48);
  const labelTex = new THREE.CanvasTexture(labelCanvas);
  labelTex.colorSpace = THREE.SRGBColorSpace;
  const label = new THREE.Mesh(
    new THREE.PlaneGeometry(0.65, 0.24),
    new THREE.MeshBasicMaterial({ map: labelTex })
  );
  label.position.set(0, 0, 0.041);
  buttonMesh.add(label);

  resetButton = new RaycastButton(buttonMesh, () => startNewGame());

  // Lane selection indicators
  for (let i = 0; i < N_LANES; i++) {
    const xc = lanes[i].xCenter;
    const indicator = new THREE.Mesh(
      new THREE.BoxGeometry(0.6, 0.02, 0.6),
      new THREE.MeshStandardMaterial({
        color: i === activeLane ? 0x00ff88 : 0x333355,
        emissive: i === activeLane ? 0x00ff88 : 0x000000,
        emissiveIntensity: i === activeLane ? 0.5 : 0,
        transparent: true,
        opacity: 0.7,
      })
    );
    indicator.position.set(xc, 0.005, -0.5);
    indicator.name = `LaneIndicator_${i}`;
    scene.add(indicator);
  }

  // VR controller select wiring
  for (const c of xrControllers.controllers) {
    c.addEventListener("selectstart", () => onXRSelectStart(c));
    c.addEventListener("selectend", () => onXRSelectEnd(c));
    c.addEventListener("squeezestart", () => onXRSqueezeStart(c));
  }

  // XR session handlers for emulator compatibility
  renderer.xr.addEventListener("sessionstart", () => {
  });
  renderer.xr.addEventListener("sessionend", () => {
    if (ballGrabber) {
      ballGrabber = null;
      if (heldBallIdx >= 0 && balls[heldBallIdx].state === "held") {
        returnBallToRack(balls[heldBallIdx]);
        heldBallIdx = -1;
        gameState = "IDLE";
      }
    }
  });

  updateHUD();
  refreshScorecardDOM();
  snapshotPinsBeforeRoll();

  document.getElementById("loading").style.display = "none";
  document.getElementById("click-to-play").style.display = "block";
  showToast("Pick a lane & grab a ball!", 2500);

  // Cache hot DOM elements referenced every frame
  _powerFillEl = document.getElementById("power-fill");
  _spinIndicatorEl = document.getElementById("spin-indicator");
}

// ---------------------------------------------------------------------------
// Active lane helpers
// ---------------------------------------------------------------------------
function getActiveLane() {
  return lanes[activeLane];
}

function setActiveLane(idx) {
  if (idx < 0 || idx >= N_LANES) return;
  activeLane = idx;
  for (let i = 0; i < N_LANES; i++) {
    const ind = scene.getObjectByName(`LaneIndicator_${i}`);
    if (ind) {
      const isActive = i === activeLane;
      ind.material.color.setHex(isActive ? 0x00ff88 : 0x333355);
      ind.material.emissive.setHex(isActive ? 0x00ff88 : 0x000000);
      ind.material.emissiveIntensity = isActive ? 0.5 : 0;
    }
  }
}

function detectLaneFromPosition() {
  const px = playerRig.position.x;
  let best = 0;
  let bestDist = Infinity;
  for (let i = 0; i < N_LANES; i++) {
    const d = Math.abs(px - lanes[i].xCenter);
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  }
  if (best !== activeLane && gameState === "IDLE") {
    setActiveLane(best);
  }
}

// ---------------------------------------------------------------------------
// Game logic
// ---------------------------------------------------------------------------
function snapshotPinsBeforeRoll() {
  const lane = getActiveLane();
  pinsDownBeforeRoll = getPinsDownMask(lane.pinBodies);
  pinsDownBeforeRollCount = pinsDownBeforeRoll.filter(Boolean).length;
}

function resetLanePins(laneIdx) {
  const lane = lanes[laneIdx];
  for (let i = 0; i < lane.pinBodies.length; i++) {
    const b = lane.pinBodies[i];
    const t = lane.pinInitialTransforms[i];

    // Ensure the body is dynamic and fully awake before resetting
    b.type = CANNON.Body.DYNAMIC;
    b.mass = 1.5;
    b.updateMassProperties();

    // Reset all physics state
    b.position.copy(t.pos);
    b.previousPosition.copy(t.pos);
    b.interpolatedPosition.copy(t.pos);
    b.quaternion.copy(t.quat);
    b.previousQuaternion.copy(t.quat);
    b.interpolatedQuaternion.copy(t.quat);
    b.velocity.setZero();
    b.angularVelocity.setZero();
    b.force.setZero();
    b.torque.setZero();

    // Clear sleep state so pins are active for collision
    b.sleepState = CANNON.Body.AWAKE;
    b.wakeUp();

    // Immediately sync mesh so there's no visual glitch
    syncMeshFromBody(lane.pinMeshes[i], b);
  }
}

function resetAllPins() {
  resetLanePins(activeLane);
}

function returnBallToRack(ball) {
  ball.body.type = CANNON.Body.KINEMATIC;
  ball.body.mass = ball.config.mass;
  ball.body.updateMassProperties();
  ball.body.position.set(ball.rackPos.x, ball.rackPos.y, ball.rackPos.z);
  ball.body.quaternion.set(0, 0, 0, 1);
  ball.body.velocity.setZero();
  ball.body.angularVelocity.setZero();
  ball.state = "rack";
}

function startNewGame() {
  game.reset();
  for (let i = 0; i < N_LANES; i++) resetLanePins(i);
  for (const b of balls) returnBallToRack(b);
  heldBallIdx = -1;
  thrownBallIdx = -1;
  gameState = "IDLE";
  settleTimer = 0;
  lastRollLabel = "";
  isCharging = false;
  spinAccumulator = 0;
  document.getElementById("power-meter")?.classList.remove("active");
  document.getElementById("power-fill")?.style && (document.getElementById("power-fill").style.width = "0%");
  document.getElementById("spin-indicator")?.classList.remove("active");
  snapshotPinsBeforeRoll();
  updateHUD();
  refreshScorecardDOM();
  showToast("NEW GAME", 1200);
}

function onRollSettled() {
  const lane = getActiveLane();
  const after = getPinsDownMask(lane.pinBodies);
  const newlyDown = countNewlyDown(pinsDownBeforeRoll, after);
  const maxPossible = game.pinsStandingForNextRoll();
  const reported = Math.min(newlyDown, maxPossible);

  game.recordRoll(reported);

  if (reported === 10) lastRollLabel = "STRIKE!";
  else if (
    game.frames[Math.min(game.currentFrame, 9)].rolls.length > 1 &&
    reported ===
      10 - (game.frames[Math.min(game.currentFrame, 9)].rolls[0] || 0)
  ) {
    lastRollLabel = "SPARE!";
  } else {
    lastRollLabel = `${reported} pin${reported === 1 ? "" : "s"}`;
  }
  showToast(lastRollLabel, 1400);

  // Return the thrown ball to the rack (use thrownBallIdx which persists
  // even after VR throw sets heldBallIdx to -1)
  const ballToReturn = thrownBallIdx >= 0 ? thrownBallIdx : heldBallIdx;
  if (ballToReturn >= 0) {
    returnBallToRack(balls[ballToReturn]);
  }
  heldBallIdx = -1;
  thrownBallIdx = -1;

  if (game.gameOver) {
    gameState = "GAME_OVER";
    showToast(`GAME OVER — ${game.runningTotal}`, 3000);
  } else {
    if (game.pinsShouldResetBeforeNextRoll()) {
      resetAllPins();
    }
    gameState = "IDLE";
  }
  snapshotPinsBeforeRoll();
  updateHUD();
  refreshScorecardDOM();
}

// ---------------------------------------------------------------------------
// HUD
// ---------------------------------------------------------------------------
const hudScore = () => document.getElementById("score-val");
const hudFrame = () => document.getElementById("frame-val");
const hudBall = () => document.getElementById("ball-val");
const hudPins = () => document.getElementById("pins-val");

function updateHUD() {
  hudScore().textContent = String(game.runningTotal);
  hudFrame().textContent = game.gameOver ? "—" : String(game.currentFrame + 1);
  hudBall().textContent =
    heldBallIdx >= 0 ? balls[heldBallIdx].config.label : "—";
  hudPins().textContent = String(10 - pinsDownBeforeRollCount);
  if (scoreboard) {
    scoreboard.update({
      game: game,
      gameOver: game.gameOver,
    });
  }
}

function showToast(text, ms = 1500) {
  const t = document.getElementById("toast");
  t.textContent = text;
  t.classList.add("show");
  clearTimeout(showToast._h);
  showToast._h = setTimeout(() => t.classList.remove("show"), ms);
}

// ---------------------------------------------------------------------------
// Desktop interaction
// ---------------------------------------------------------------------------
const desktopRaycaster = new THREE.Raycaster();
const camDir = new THREE.Vector3();
const heldOffset = new THREE.Vector3(0.25, -0.45, -0.55);
const tmpV = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();
const tempQuat3 = new THREE.Quaternion();
let lastCamPos = new THREE.Vector3();
const playerVel = new THREE.Vector3();
const _camWorld = new THREE.Vector3();

// Cached DOM refs — populated in init() to avoid per-frame getElementById lookups
let _powerFillEl = null;
let _spinIndicatorEl = null;

// Cached chair mesh array — populated after chairs are built in init()
let _chairMeshes = [];

// Cached screen-center vector — avoids per-click object allocation in raycaster
const _screenCenter = { x: 0, y: 0 };

// Sit / stand helpers
function sitDown(chairData) {
  if (isSitting) return;
  isSitting = true;
  sitTarget = chairData;
  preSitQuaternion.copy(camera.quaternion);
  if (pointerLock.isLocked) {
    document.exitPointerLock();
  }
  playerRig.position.set(chairData.x, 0, chairData.z);
  camera.position.y = SIT_HEIGHT;
  camera.quaternion.setFromEuler(new THREE.Euler(0, Math.PI, 0));
  showToast("Sitting — press E or click to stand", 2000);
}

function standUp() {
  if (!isSitting) return;
  isSitting = false;
  camera.position.y = STAND_HEIGHT;
  camera.quaternion.copy(preSitQuaternion);
  playerRig.position.z += 0.6;
  sitTarget = null;
  showToast("Standing up", 800);
}

function tryChairInteraction() {
  if (isSitting) { standUp(); return; }
  const px = playerRig.position.x;
  const pz = playerRig.position.z;
  for (const ch of chairObjects) {
    const dx = px - ch.x;
    const dz = pz - ch.z;
    if (Math.sqrt(dx * dx + dz * dz) < 1.5) {
      sitDown(ch);
      return;
    }
  }
}

function isXR() {
  return renderer.xr.isPresenting;
}

const RACK_GRAB_RADIUS = 2.0;

function isPlayerNearRack() {
  const p = playerRig.position;
  const dx = Math.abs(p.x) - 1.0;
  const dz = Math.abs(p.z - RACK_Z);
  const clampedDx = Math.max(dx, 0);
  return Math.sqrt(clampedDx * clampedDx + dz * dz) <= RACK_GRAB_RADIUS;
}

function isControllerNearRack(controller) {
  controller.getWorldPosition(tmpV);
  const dx = Math.abs(tmpV.x) - 1.0;
  const dz = Math.abs(tmpV.z - RACK_Z);
  const clampedDx = Math.max(dx, 0);
  return Math.sqrt(clampedDx * clampedDx + dz * dz) <= RACK_GRAB_RADIUS;
}

function pickBallUnderCrosshair() {
  if (!isPlayerNearRack()) return -1;
  desktopRaycaster.setFromCamera({ x: 0, y: 0 }, camera);
  const meshes = balls.filter((b) => b.state === "rack").map((b) => b.mesh);
  const hits = desktopRaycaster.intersectObjects(meshes, true);
  if (hits.length > 0) {
    let root = hits[0].object;
    while (root) {
      const idx = balls.findIndex((b) => b.mesh === root);
      if (idx >= 0) return idx;
      root = root.parent;
    }
  }
  // Fallback: closest rack ball within short range
  camera.getWorldPosition(tmpV);
  let best = -1;
  let bestDist = Infinity;
  for (let i = 0; i < balls.length; i++) {
    if (balls[i].state !== "rack") continue;
    balls[i].mesh.getWorldPosition(tmpV2);
    const d = tmpV.distanceTo(tmpV2);
    if (d < bestDist && d < 2.5) {
      bestDist = d;
      best = i;
    }
  }
  return best;
}

function teleportPlayerToFoulLine() {
  const lane = getActiveLane();
  const x = lane ? lane.xCenter : 0;
  // Stand just before the foul line (pins are at +Z, approach is behind us).
  // Keep clear of the pillars that sit between lanes at Z=0.
  playerRig.position.set(x, 0, -0.6);
  if (!isXR()) {
    // Face down-lane toward the pins. Skip in VR — the headset manages
    // orientation and a forced rotation would be disorienting.
    camera.quaternion.setFromEuler(new THREE.Euler(0, 0, 0));
    camera.lookAt(x, STAND_HEIGHT, 5);
  }
}

function putHeldBallBack() {
  if (heldBallIdx < 0) return false;
  const b = balls[heldBallIdx];
  returnBallToRack(b);
  heldBallIdx = -1;
  if (ballGrabber) {
    ballGrabber.heldBy = null;
    ballGrabber = null;
  }
  xrHoldingController = null;
  isCharging = false;
  spinAccumulator = 0;
  gameState = "IDLE";
  document.getElementById("power-meter")?.classList.remove("active");
  document.getElementById("spin-indicator")?.classList.remove("active");
  showToast("Ball returned to rack", 900);
  updateHUD();
  return true;
}

function grabBall(idx) {
  if (idx < 0 || idx >= balls.length) return false;
  if (heldBallIdx >= 0) return false;
  const b = balls[idx];
  if (b.state !== "rack") return false;
  b.state = "held";
  b.body.type = CANNON.Body.KINEMATIC;
  b.body.velocity.setZero();
  b.body.angularVelocity.setZero();
  heldBallIdx = idx;
  gameState = "HELD";
  isCharging = false;
  spinAccumulator = 0;
  teleportPlayerToFoulLine();
  showToast(`Got ${b.config.label} — hold click/SPACE to throw`, 1800);
  updateHUD();
  return true;
}

function startCharging() {
  if (gameState !== "HELD" || heldBallIdx < 0) return;
  isCharging = true;
  chargeStartTime = performance.now();
  spinAccumulator = 0;
  gameState = "CHARGING";
  document.getElementById("power-meter")?.classList.add("active");
  document.getElementById("spin-indicator")?.classList.add("active");
}

function releaseThrow() {
  if (gameState !== "CHARGING" || heldBallIdx < 0) return;

  const b = balls[heldBallIdx];
  const elapsed = (performance.now() - chargeStartTime) / 1000;
  const chargeFraction = Math.min(
    Math.max((elapsed - MIN_CHARGE_TIME) / (MAX_CHARGE_TIME - MIN_CHARGE_TIME), 0),
    1
  );

  b.state = "thrown";
  b.body.type = CANNON.Body.DYNAMIC;
  b.body.mass = b.config.mass;
  b.body.updateMassProperties();

  camera.getWorldDirection(camDir);
  const walkBoost = Math.min(playerVel.length() * 1.5, 2.0);
  const massFactor = 1.0 - (b.config.mass - 4.54) * 0.04;
  const speed =
    (MIN_THROW_SPEED + (MAX_THROW_SPEED - MIN_THROW_SPEED) * chargeFraction) *
      massFactor +
    walkBoost;

  b.body.velocity.set(
    camDir.x * speed,
    Math.max(0.15, camDir.y * speed * 0.2 + 0.3),
    camDir.z * speed
  );

  const forwardRollX = -camDir.z * 6;
  const forwardRollZ = camDir.x * 6;
  const spinY = spinAccumulator * SPIN_SENSITIVITY * speed;
  b.body.angularVelocity.set(forwardRollX, spinY, forwardRollZ);
  b.body.wakeUp();

  thrownBallIdx = heldBallIdx;
  isCharging = false;
  spinAccumulator = 0;
  gameState = "ROLLING";
  settleTimer = 0;
  document.getElementById("power-meter")?.classList.remove("active");
  document.getElementById("power-fill")?.style && (document.getElementById("power-fill").style.width = "0%");
  document.getElementById("spin-indicator")?.classList.remove("active");
  updateHUD();
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------
const moveState = { forward: 0, right: 0 };
let spaceHeld = false;

renderer.domElement.addEventListener("click", (e) => {
  if (isXR()) return;

  if (!pointerLock.isLocked) {
    renderer.domElement.requestPointerLock();
    return;
  }

  if (gameState === "GAME_OVER") {
    startNewGame();
    return;
  }

  desktopRaycaster.setFromCamera(_screenCenter, camera);

  if (resetButton) {
    const h = desktopRaycaster.intersectObject(resetButton.mesh, true);
    if (h.length > 0) {
      startNewGame();
      return;
    }
  }

  if (isSitting) {
    standUp();
    return;
  }

  if (gameState === "IDLE") {
    const chairHits = desktopRaycaster.intersectObjects(_chairMeshes, true);
    if (chairHits.length > 0 && chairHits[0].distance < 3) {
      const hitObj = chairHits[0].object;
      for (const cd of chairObjects) {
        let node = hitObj;
        while (node) {
          if (node === cd.mesh) { sitDown(cd); return; }
          node = node.parent;
        }
      }
    }
    const idx = pickBallUnderCrosshair();
    if (idx >= 0) {
      grabBall(idx);
    } else if (!isPlayerNearRack()) {
      showToast("Walk up to the ball rack to grab a ball", 1200);
    } else {
      showToast("Aim at a ball", 900);
    }
  }
});

let dragging = false;
let dragLastX = 0;
let dragLastY = 0;
const camYaw = new THREE.Euler(0, 0, 0, "YXZ");

renderer.domElement.addEventListener("mousedown", (e) => {
  if (isXR()) return;
  if (gameState === "HELD") {
    startCharging();
    return;
  }
  if (!pointerLock.isLocked) {
    dragging = true;
    dragLastX = e.clientX;
    dragLastY = e.clientY;
  }
});

window.addEventListener("mouseup", () => {
  if (isXR()) return;
  dragging = false;
  if (gameState === "CHARGING") {
    releaseThrow();
  }
});

window.addEventListener("mousemove", (e) => {
  if (isXR()) return;

  if (gameState === "CHARGING") {
    spinAccumulator += (e.movementX || 0);
  }

  let dx = 0;
  let dy = 0;

  if (pointerLock.isLocked) {
    dx = e.movementX || 0;
    dy = e.movementY || 0;
  } else {
    if (!dragging) return;
    dx = e.clientX - dragLastX;
    dy = e.clientY - dragLastY;
    dragLastX = e.clientX;
    dragLastY = e.clientY;
  }

  camYaw.setFromQuaternion(camera.quaternion, "YXZ");
  camYaw.y -= dx * 0.0035;
  camYaw.x -= dy * 0.0035;
  camYaw.x = Math.max(-Math.PI / 2 + 0.05, Math.min(Math.PI / 2 - 0.05, camYaw.x));
  camera.quaternion.setFromEuler(camYaw);
});

document.addEventListener("keydown", (e) => {
  if (isXR()) return;
  switch (e.code) {
    case "KeyW":
    case "ArrowUp":
      moveState.forward = 1;
      break;
    case "KeyS":
    case "ArrowDown":
      moveState.forward = -1;
      break;
    case "KeyA":
    case "ArrowLeft":
      moveState.right = -1;
      break;
    case "KeyD":
    case "ArrowRight":
      moveState.right = 1;
      break;
    case "KeyR":
      startNewGame();
      break;
    case "KeyE":
      tryChairInteraction();
      break;
    case "KeyQ":
      if (gameState === "HELD" || gameState === "CHARGING") {
        putHeldBallBack();
      }
      break;
    case "Space":
      e.preventDefault();
      if (e.repeat) break;
      if (gameState === "HELD") {
        spaceHeld = true;
        startCharging();
      } else if (gameState === "IDLE") {
        const idx = pickBallUnderCrosshair();
        if (idx >= 0) grabBall(idx);
      } else if (gameState === "GAME_OVER") {
        startNewGame();
      }
      break;
  }
});
document.addEventListener("keyup", (e) => {
  if (isXR()) return;
  switch (e.code) {
    case "KeyW":
    case "ArrowUp":
    case "KeyS":
    case "ArrowDown":
      moveState.forward = 0;
      break;
    case "KeyA":
    case "ArrowLeft":
    case "KeyD":
    case "ArrowRight":
      moveState.right = 0;
      break;
    case "Space":
      if (spaceHeld && gameState === "CHARGING") {
        releaseThrow();
      }
      spaceHeld = false;
      break;
  }
});

// ---------------------------------------------------------------------------
// XR controller events
// ---------------------------------------------------------------------------
// Two-click VR flow:
//   1) Trigger press near a ball  -> grab + teleport to the foul line.
//      Ball now floats in front of the controller for aiming.
//   2) Trigger press again        -> throw ball in the controller's forward
//      direction (toward the pins). Fixed, reliable speed; no charge timing.
//   Grip press while holding a ball -> put it back on the rack.
let xrHoldingController = null;
const XR_THROW_SPEED = 9.0;

function xrGrabNearestBall(controller) {
  controller.getWorldPosition(tmpV);
  let best = -1;
  let bestDist = 1.5;
  for (let i = 0; i < balls.length; i++) {
    if (balls[i].state !== "rack") continue;
    balls[i].mesh.getWorldPosition(tmpV2);
    const d = tmpV.distanceTo(tmpV2);
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  }
  if (best < 0) return false;

  const b = balls[best];
  heldBallIdx = best;
  b.state = "held";
  b.body.type = CANNON.Body.KINEMATIC;
  b.body.velocity.setZero();
  b.body.angularVelocity.setZero();
  gameState = "HELD";
  isCharging = false;
  spinAccumulator = 0;
  ballGrabber = new BallGrabber(b.mesh, b.body);
  ballGrabber.heldBy = controller;
  ballGrabber.history.length = 0;
  xrHoldingController = controller;

  teleportPlayerToFoulLine();
  showToast(`Got ${b.config.label} — trigger again to throw, grip to put back`, 1800);
  updateHUD();
  return true;
}

function xrThrowHeldBall(controller) {
  if (heldBallIdx < 0) return;
  const b = balls[heldBallIdx];

  // --- Velocity-based throw from controller motion ---
  // If the BallGrabber has enough history, use the actual hand motion
  // for speed and direction. Otherwise fall back to fixed speed + aim direction.
  let throwVel = new THREE.Vector3();
  let throwAngVel = new THREE.Vector3();
  let usedMotion = false;

  if (ballGrabber && ballGrabber.history.length >= 3) {
    const motionVel = ballGrabber._computeWeightedVelocity();
    const motionSpeed = motionVel.length();

    if (motionSpeed > 1.0) {
      // Good motion data — use it as the primary throw vector
      usedMotion = true;

      // Ensure the ball always goes down-lane (+Z toward pins)
      if (motionVel.z < 0) {
        motionVel.z = -motionVel.z;
        motionVel.x = -motionVel.x;
      }

      // Scale the raw velocity: map 1-8 m/s hand speed → 3-14 m/s throw speed
      const massFactor = 1.0 - (b.config.mass - 4.54) * 0.04;
      const rawSpeed = motionVel.length();
      const mappedSpeed = THREE.MathUtils.clamp(
        THREE.MathUtils.mapLinear(rawSpeed, 1.0, 8.0, MIN_THROW_SPEED, 14.0),
        MIN_THROW_SPEED,
        14.0
      ) * massFactor;

      motionVel.normalize().multiplyScalar(mappedSpeed);
      throwVel.copy(motionVel);

      // Use angular velocity from wrist rotation for spin
      const angV = ballGrabber._computeAngularVelocity();
      throwAngVel.set(
        -throwVel.z * 5 + angV.x * 0.3,
        angV.y * 0.5,
        throwVel.x * 5 + angV.z * 0.3
      );
    }
  }

  if (!usedMotion) {
    // Fallback: fixed speed + controller aim direction
    controller.getWorldQuaternion(tempQuat3);
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(tempQuat3);
    if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
    dir.normalize();
    if (dir.z < 0) {
      dir.z = -dir.z;
      dir.x = -dir.x;
    }

    const massFactor = 1.0 - (b.config.mass - 4.54) * 0.04;
    const speed = XR_THROW_SPEED * massFactor;

    throwVel.set(dir.x * speed, dir.y * speed, dir.z * speed);
    throwAngVel.set(-dir.z * 6, 0, dir.x * 6);
  }

  // Ensure slight downward arc so ball hits the lane
  if (throwVel.y > 2.0) throwVel.y = 2.0;
  throwVel.y = Math.max(0.15, throwVel.y * 0.2 + 0.3);

  b.state = "thrown";
  b.body.type = CANNON.Body.DYNAMIC;
  b.body.mass = b.config.mass;
  b.body.updateMassProperties();
  b.body.velocity.set(throwVel.x, throwVel.y, throwVel.z);
  b.body.angularVelocity.set(throwAngVel.x, throwAngVel.y, throwAngVel.z);
  b.body.wakeUp();

  const speed = throwVel.length();

  if (ballGrabber) {
    ballGrabber.heldBy = null;
    ballGrabber = null;
  }
  thrownBallIdx = heldBallIdx;
  heldBallIdx = -1;
  xrHoldingController = null;
  isCharging = false;
  gameState = "ROLLING";
  settleTimer = 0;
  document.getElementById("power-meter")?.classList.remove("active");
  document.getElementById("spin-indicator")?.classList.remove("active");
  showToast(`Thrown at ${speed.toFixed(1)} m/s`, 900);
}

function onXRSelectStart(controller) {
  if (resetButton && resetButton.isHoveredBy(controller)) {
    startNewGame();
    return;
  }

  if (isSitting) {
    standUp();
    return;
  }

  // If we're already holding a ball, this second trigger press throws it.
  if (gameState === "HELD" && heldBallIdx >= 0) {
    xrThrowHeldBall(controller);
    return;
  }

  // Chair sit interaction via ray when idle
  if (gameState === "IDLE") {
    controller.getWorldPosition(xrRaycaster.ray.origin);
    controller.getWorldQuaternion(tempQuat3);
    xrRaycaster.ray.direction.set(0, 0, -1).applyQuaternion(tempQuat3);
    const chairHits = xrRaycaster.intersectObjects(_chairMeshes, true);
    if (chairHits.length > 0 && chairHits[0].distance < 4) {
      const hitObj = chairHits[0].object;
      let chairData = null;
      for (const cd of chairObjects) {
        if (cd.mesh === hitObj || hitObj.parent === cd.mesh || (hitObj.parent && hitObj.parent.parent === cd.mesh)) {
          chairData = cd;
          break;
        }
      }
      if (chairData) {
        sitDown(chairData);
        return;
      }
    }
  }

  // Ball pickup: proximity-only, and only when the player/controller is near
  // the rack. No far-ray — prevents accidental grabs from the middle of the
  // alley.
  if (gameState !== "IDLE") return;
  const playerNear = isPlayerNearRack();
  const controllerNear = isControllerNearRack(controller);
  if (!playerNear && !controllerNear) {
    showToast("Walk up to the ball rack", 1200);
    return;
  }

  if (!xrGrabNearestBall(controller)) {
    showToast("Reach closer to a ball", 900);
  }
}

function onXRSelectEnd(_controller) {
  // No-op: trigger release does nothing. The two-click grab/throw flow is
  // driven entirely by trigger PRESS events.
}

function onXRSqueezeStart(_controller) {
  // Grip button always returns the held ball to the rack.
  if ((gameState === "HELD" || gameState === "CHARGING") && heldBallIdx >= 0) {
    xrHoldingController = null;
    putHeldBallBack();
  }
}

// ---------------------------------------------------------------------------
// Render loop
// ---------------------------------------------------------------------------
const FIXED_DT = 1 / 60;
const clock = new THREE.Clock();
const tmpForward = new THREE.Vector3();
const tmpRight = new THREE.Vector3();
let _animTime = 0;

function tick() {
  const dt = Math.min(clock.getDelta(), 0.05);
  const now = performance.now();
  _animTime += dt;

  if (isXR() && !isSitting) {
    // Thumbstick locomotion in VR
    const session = renderer.xr.getSession();
    if (session) {
      for (const source of session.inputSources) {
        if (!source.gamepad || !source.handedness) continue;
        const gp = source.gamepad;
        // axes[2]=thumbstick X, axes[3]=thumbstick Y (standard mapping)
        const axisX = gp.axes.length > 2 ? gp.axes[2] : 0;
        const axisY = gp.axes.length > 3 ? gp.axes[3] : 0;
        const deadzone = 0.15;
        const mx = Math.abs(axisX) > deadzone ? axisX : 0;
        const my = Math.abs(axisY) > deadzone ? axisY : 0;
        if (mx !== 0 || my !== 0) {
          const xrCam = renderer.xr.getCamera();
          tmpForward.set(0, 0, -1).applyQuaternion(xrCam.quaternion);
          tmpForward.y = 0;
          tmpForward.normalize();
          tmpRight.set(1, 0, 0).applyQuaternion(xrCam.quaternion);
          tmpRight.y = 0;
          tmpRight.normalize();
          const spd = 3.0 * dt;
          playerRig.position.addScaledVector(tmpRight, mx * spd);
          playerRig.position.addScaledVector(tmpForward, -my * spd);
        }
      }
    }

    // Clamp player against obstacles (rack, pillars, walls, chairs)
    clampPlayerPosition();
  }

  if (!isXR()) {
    if (!isSitting) {
      tmpForward.set(0, 0, -1).applyQuaternion(camera.quaternion);
      tmpForward.y = 0;
      tmpForward.normalize();
      tmpRight.set(1, 0, 0).applyQuaternion(camera.quaternion);
      tmpRight.y = 0;
      tmpRight.normalize();
      const speed = 4.0 * dt;
      playerRig.position.addScaledVector(tmpForward, moveState.forward * speed);
      playerRig.position.addScaledVector(tmpRight, moveState.right * speed);
    }

    // Clamp player against obstacles
    clampPlayerPosition();

    // Track player velocity for walk-boost
    camera.getWorldPosition(_camWorld);
    if (lastCamPos.lengthSq() > 0 && dt > 0) {
      playerVel.subVectors(_camWorld, lastCamPos).divideScalar(dt);
    }
    lastCamPos.copy(_camWorld);

    // Desktop held ball glued to camera hand position
    if (heldBallIdx >= 0 && (gameState === "HELD" || gameState === "CHARGING")) {
      const b = balls[heldBallIdx];
      const target = heldOffset.clone().applyQuaternion(camera.quaternion);
      camera.getWorldPosition(tmpV);
      target.add(tmpV);
      b.body.position.set(target.x, target.y, target.z);
      b.body.velocity.setZero();
    }

    // Update power meter during charging
    if (gameState === "CHARGING" && isCharging) {
      const elapsed = (performance.now() - chargeStartTime) / 1000;
      const pct = Math.min(
        Math.max((elapsed - MIN_CHARGE_TIME) / (MAX_CHARGE_TIME - MIN_CHARGE_TIME), 0),
        1
      );
      if (_powerFillEl) _powerFillEl.style.width = `${pct * 100}%`;

      const spinDir = spinAccumulator > 10 ? "SPIN >>>" :
                       spinAccumulator < -10 ? "<<< SPIN" : "— no spin —";
      if (_spinIndicatorEl) _spinIndicatorEl.textContent = spinDir;
    }

    // Auto-detect active lane from player position
    detectLaneFromPosition();
  }

  // VR grab follow
  if (ballGrabber) ballGrabber.update(now);

  // Physics step — allow up to 5 sub-steps for consistent behavior
  // across varying frame rates (especially important for VR @ 72/90 Hz)
  world.step(FIXED_DT, dt, 5);

  // Sync all ball meshes from bodies
  for (const b of balls) syncMeshFromBody(b.mesh, b.body);

  // Sync pin meshes from bodies (all lanes)
  for (const lane of lanes) {
    for (let i = 0; i < lane.pinMeshes.length; i++) {
      syncMeshFromBody(lane.pinMeshes[i], lane.pinBodies[i]);
    }
  }

  // Recover balls that fell through the floor or out of bounds
  for (let bi = 0; bi < balls.length; bi++) {
    const b = balls[bi];
    if (b.state === "thrown" && b.body.position.y < -2.0) {
      returnBallToRack(b);
      if (heldBallIdx >= 0 && heldBallIdx === bi) heldBallIdx = -1;
      if (thrownBallIdx >= 0 && thrownBallIdx === bi) thrownBallIdx = -1;
    }
  }

  // VR raycast button hover
  if (resetButton && isXR()) {
    for (const c of xrControllers.controllers) resetButton.updateHover(c);
  }

  // ROLLING — wait for ball to settle
  if (gameState === "ROLLING") {
    settleTimer += dt;
    const thrownIdx = thrownBallIdx >= 0 ? thrownBallIdx : heldBallIdx;
    const thrown = thrownIdx >= 0 ? balls[thrownIdx] : null;
    const lane = getActiveLane();

    let maxPinV2 = 0;
    for (const pb of lane.pinBodies) {
      const v = pb.velocity;
      const s = v.x * v.x + v.y * v.y + v.z * v.z;
      if (s > maxPinV2) maxPinV2 = s;
    }
    const pinsStill = maxPinV2 < 0.08 * 0.08;

    let ballReady = false;
    if (thrown) {
      const vx = thrown.body.velocity.x;
      const vy = thrown.body.velocity.y;
      const vz = thrown.body.velocity.z;
      const v2 = vx * vx + vy * vy + vz * vz;
      const pastDeck = thrown.body.position.z > 16.0;
      const stopped = v2 < 0.15 * 0.15 && settleTimer > 1.0;
      if (pastDeck || stopped) ballReady = true;
    }

    if ((ballReady && pinsStill) || settleTimer >= SETTLE_SECONDS) {
      onRollSettled();
    }
  }

  // Use bloom composer for desktop, plain render for XR
  if (isXR()) {
    renderer.render(scene, camera);
  } else {
    composer.render();
  }
}
renderer.setAnimationLoop(tick);

init().catch((e) => {
  console.error("Init failed:", e);
  document.getElementById("loading").textContent = "Init failed: " + e.message;
});

