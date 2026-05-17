// scoring.js — Pin knockdown detection + real 10-frame bowling scoring engine
// + canvas-texture scoreboard mesh for in-world display.
import * as THREE from "three";

const upWorld = new THREE.Vector3(0, 1, 0);
const tempVec = new THREE.Vector3();
const tempQuat = new THREE.Quaternion();

// ---------------------------------------------------------------------------
// Pin knockdown detection
// ---------------------------------------------------------------------------
/**
 * A pin is considered "down" if either:
 *   (a) its local +Y axis has tilted more than ~45° from world +Y, or
 *   (b) it has fallen below the lane surface (e.g. off the edge of the pin
 *       deck into the pit).
 */
export function isPinDown(pinBody) {
  tempVec.set(0, 1, 0);
  tempQuat.set(
    pinBody.quaternion.x,
    pinBody.quaternion.y,
    pinBody.quaternion.z,
    pinBody.quaternion.w
  );
  tempVec.applyQuaternion(tempQuat);
  if (pinBody.position.y < 0.05) return true;
  return tempVec.dot(upWorld) < Math.cos((45 * Math.PI) / 180);
}

/** Array<boolean> of length pinBodies.length. */
export function getPinsDownMask(pinBodies) {
  return pinBodies.map(isPinDown);
}

export function countDownedPins(pinBodies) {
  let n = 0;
  for (const b of pinBodies) if (isPinDown(b)) n++;
  return n;
}

/** Number of pins that are down in `after` but not in `before`. */
export function countNewlyDown(before, after) {
  let n = 0;
  for (let i = 0; i < after.length; i++) {
    if (after[i] && !before[i]) n++;
  }
  return n;
}

// ---------------------------------------------------------------------------
// BowlingGame — proper 10-frame bowling scoring with strikes, spares, and
// the tenth-frame bonus rolls. Exactly follows USBC / PBA rules.
// ---------------------------------------------------------------------------
export class BowlingGame {
  constructor() {
    this.reset();
  }

  reset() {
    // Frame layout: 10 frames; each { rolls: number[], score: number|null }
    this.frames = Array.from({ length: 10 }, () => ({
      rolls: [],
      score: null,
    }));
    this.currentFrame = 0;
    this.gameOver = false;
  }

  get isTenthFrame() {
    return this.currentFrame === 9;
  }

  /** How many pins are standing at the start of the next roll? */
  pinsStandingForNextRoll() {
    const f = this.frames[this.currentFrame];
    if (this.isTenthFrame) {
      // 10th frame: if last roll cleared the rack (strike or spare
      // completion), the next roll is on a fresh set of 10.
      if (f.rolls.length === 0) return 10;
      if (f.rolls.length === 1) {
        return f.rolls[0] === 10 ? 10 : 10 - f.rolls[0];
      }
      if (f.rolls.length === 2) {
        const r1 = f.rolls[0];
        const r2 = f.rolls[1];
        if (r1 === 10) {
          // After a strike in roll 1: roll 2 starts fresh.
          // After double strike: roll 3 also starts fresh.
          return r2 === 10 ? 10 : 10 - r2;
        }
        // Spare → roll 3 starts fresh
        if (r1 + r2 === 10) return 10;
      }
      return 10;
    }
    if (f.rolls.length === 0) return 10;
    return 10 - f.rolls[0];
  }

  /** Should we physically reset all pins BEFORE the next roll? */
  pinsShouldResetBeforeNextRoll() {
    const f = this.frames[this.currentFrame];
    if (!this.isTenthFrame) {
      // Between frames, reset. Mid-frame (after roll 1), leave standing.
      return f.rolls.length === 0;
    }
    // 10th frame
    if (f.rolls.length === 0) return true; // fresh frame
    if (f.rolls.length === 1) return f.rolls[0] === 10; // reset after strike
    if (f.rolls.length === 2) {
      const r1 = f.rolls[0];
      const r2 = f.rolls[1];
      if (r1 === 10 && r2 === 10) return true;
      if (r1 + r2 === 10) return true; // spare
    }
    return false;
  }

  /** Is the current frame finished (time to move on)? */
  frameIsFinished() {
    const f = this.frames[this.currentFrame];
    if (f.rolls.length === 0) return false;
    if (this.isTenthFrame) {
      if (f.rolls.length < 2) return false;
      if (f.rolls.length === 2) {
        // No bonus roll: game over after 2 if first roll wasn't a strike AND not a spare
        return f.rolls[0] !== 10 && f.rolls[0] + f.rolls[1] !== 10;
      }
      return true; // 3 rolls
    }
    if (f.rolls[0] === 10) return true;
    return f.rolls.length === 2;
  }

  /**
   * Record a roll. `pins` is the number of pins knocked down on THIS roll
   * (0..pinsStandingForNextRoll()).
   */
  recordRoll(pins) {
    if (this.gameOver) return;
    const f = this.frames[this.currentFrame];
    f.rolls.push(pins);
    this._computeAllFrameScores();
    if (this.frameIsFinished()) {
      if (this.isTenthFrame) {
        this.gameOver = true;
      } else {
        this.currentFrame++;
      }
    }
  }

  _computeAllFrameScores() {
    // Build a flat rolls list with per-frame start indices so bonus rolls can
    // index across frame boundaries.
    const rolls = [];
    const starts = [];
    for (let i = 0; i < 10; i++) {
      starts.push(rolls.length);
      for (const r of this.frames[i].rolls) rolls.push(r);
    }

    let running = 0;
    for (let i = 0; i < 10; i++) {
      const f = this.frames[i];
      if (f.rolls.length === 0) {
        f.score = null;
        continue;
      }
      const s = starts[i];
      let total = null;

      if (i < 9) {
        const r1 = rolls[s];
        if (r1 === 10) {
          // Strike — need next two rolls
          const b1 = rolls[s + 1];
          const b2 = rolls[s + 2];
          if (b1 == null || b2 == null) {
            f.score = null;
            continue;
          }
          total = 10 + b1 + b2;
        } else if (f.rolls.length >= 2) {
          const r2 = rolls[s + 1];
          if (r1 + r2 === 10) {
            // Spare — need next one roll
            const b1 = rolls[s + 2];
            if (b1 == null) {
              f.score = null;
              continue;
            }
            total = 10 + b1;
          } else {
            total = r1 + r2;
          }
        } else {
          f.score = null;
          continue;
        }
      } else {
        // 10th frame — sum rolls once frame is finished
        if (!this.frameIsFinished()) {
          f.score = null;
          continue;
        }
        total = f.rolls.reduce((a, b) => a + b, 0);
      }

      running += total;
      f.score = running;
    }
  }

  get runningTotal() {
    let last = 0;
    for (const f of this.frames) {
      if (f.score != null) last = f.score;
    }
    return last;
  }

  /** Pretty-format a single roll for display ("X", "/", "-", or number). */
  static formatRoll(frameRolls, rollIdx, isTenth) {
    const r = frameRolls[rollIdx];
    if (r == null) return "";
    if (r === 10) return "X";
    if (rollIdx > 0) {
      // Spare check against previous roll(s)
      if (isTenth) {
        // 10th frame: each roll is on a (possibly) fresh set, except r2 after
        // non-strike r1.
        const prev = frameRolls[rollIdx - 1];
        if (rollIdx === 1 && prev !== 10 && prev + r === 10) return "/";
        if (rollIdx === 2) {
          const r1 = frameRolls[0];
          const r2 = frameRolls[1];
          if (r1 !== 10 && r1 + r2 === 10) {
            // r3 is a bonus roll on fresh rack
            return r === 10 ? "X" : r === 0 ? "-" : String(r);
          }
          if (r1 === 10 && r2 !== 10 && r2 + r === 10) return "/";
        }
      } else {
        const prev = frameRolls[rollIdx - 1];
        if (prev !== 10 && prev + r === 10) return "/";
      }
    }
    if (r === 0) return "-";
    return String(r);
  }
}

// ---------------------------------------------------------------------------
// In-world Scoreboard mesh — full frame-by-frame scorecard visible in VR
// ---------------------------------------------------------------------------
export class Scoreboard {
  constructor() {
    this.canvas = document.createElement("canvas");
    this.canvas.width = 1024;
    this.canvas.height = 320;
    this.ctx = this.canvas.getContext("2d");

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;

    // Larger plane for readability in VR (3.6m wide × 1.1m tall)
    const geom = new THREE.PlaneGeometry(3.6, 1.1);
    const mat = new THREE.MeshBasicMaterial({
      map: this.texture,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(geom, mat);
    this.mesh.name = "Scoreboard";

    this.game = null;
    this.gameOver = false;
    this.draw();
  }

  update({ game, gameOver }) {
    this.game = game;
    this.gameOver = gameOver;
    this.draw();
  }

  draw() {
    const ctx = this.ctx;
    const W = 1024;
    const H = 320;

    // Background
    ctx.fillStyle = "#0a1520";
    ctx.fillRect(0, 0, W, H);

    // Neon border
    ctx.strokeStyle = "#00ddff";
    ctx.lineWidth = 3;
    ctx.strokeRect(2, 2, W - 4, H - 4);

    // Title
    ctx.fillStyle = "#00ddff";
    ctx.font = "bold 26px sans-serif";
    ctx.textAlign = "center";
    ctx.shadowColor = "#00ddff";
    ctx.shadowBlur = 8;
    ctx.fillText("COSMIC BOWLING", W / 2, 32);
    ctx.shadowBlur = 0;

    if (!this.game) {
      this.texture.needsUpdate = true;
      return;
    }

    const frames = this.game.frames;
    const currentFrame = this.game.currentFrame;

    // Layout constants
    const nameColW = 60;
    const frameW = 88;       // width per frame (frames 1-9)
    const frame10W = 110;    // 10th frame slightly wider (3 rolls)
    const tableX = 16;
    const tableY = 48;
    const headerH = 28;
    const rollH = 32;
    const cumH = 28;
    const rowH = rollH + cumH;

    // Draw header row — frame numbers
    ctx.fillStyle = "#1a2535";
    ctx.fillRect(tableX, tableY, nameColW + 9 * frameW + frame10W, headerH);

    ctx.fillStyle = "#8899bb";
    ctx.font = "13px sans-serif";
    ctx.textAlign = "center";

    // "Name" column header
    ctx.fillText("Name", tableX + nameColW / 2, tableY + 19);

    for (let i = 0; i < 10; i++) {
      const fx = tableX + nameColW + (i < 9 ? i * frameW : 9 * frameW);
      const fw = i < 9 ? frameW : frame10W;

      // Frame number header
      ctx.fillStyle = "#8899bb";
      ctx.font = "bold 13px sans-serif";
      ctx.fillText(`Frame ${i + 1}`, fx + fw / 2, tableY + 19);

      // Vertical separator
      ctx.strokeStyle = "#00ddff33";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(fx, tableY);
      ctx.lineTo(fx, tableY + headerH + rowH);
      ctx.stroke();
    }

    // Draw player row
    const rowY = tableY + headerH;

    // Row background
    ctx.fillStyle = "#0d1a28";
    ctx.fillRect(tableX, rowY, nameColW + 9 * frameW + frame10W, rowH);

    // Horizontal line between rolls and cumulative
    ctx.strokeStyle = "#00ddff22";
    ctx.beginPath();
    ctx.moveTo(tableX, rowY + rollH);
    ctx.lineTo(tableX + nameColW + 9 * frameW + frame10W, rowY + rollH);
    ctx.stroke();

    // Player name
    ctx.fillStyle = "#00ffcc";
    ctx.font = "bold 14px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("Player", tableX + nameColW / 2, rowY + 20);

    for (let i = 0; i < 10; i++) {
      const fx = tableX + nameColW + (i < 9 ? i * frameW : 9 * frameW);
      const fw = i < 9 ? frameW : frame10W;
      const f = frames[i];
      const isTenth = i === 9;

      // Highlight active frame
      if (i === currentFrame && !this.gameOver) {
        ctx.fillStyle = "rgba(0, 221, 255, 0.08)";
        ctx.fillRect(fx, rowY, fw, rowH);
      }

      // Vertical separator
      ctx.strokeStyle = "#00ddff33";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(fx, rowY);
      ctx.lineTo(fx, rowY + rowH);
      ctx.stroke();

      // Roll cells — small boxes in top-right of frame
      const rollCount = isTenth ? 3 : 2;
      const rollBoxW = 28;
      const rollBoxH = 22;
      const rollAreaX = fx + fw - rollCount * rollBoxW - 4;

      for (let r = 0; r < rollCount; r++) {
        const rbx = rollAreaX + r * rollBoxW;
        const rby = rowY + 3;

        // Roll box background
        ctx.fillStyle = "#162030";
        ctx.fillRect(rbx, rby, rollBoxW - 2, rollBoxH);
        ctx.strokeStyle = "#00ddff22";
        ctx.strokeRect(rbx, rby, rollBoxW - 2, rollBoxH);

        // Roll value
        const rollText = BowlingGame.formatRoll(f.rolls, r, isTenth);
        if (rollText) {
          ctx.font = "bold 15px monospace";
          ctx.textAlign = "center";
          if (rollText === "X") {
            ctx.fillStyle = "#ff4466";
          } else if (rollText === "/") {
            ctx.fillStyle = "#00ffcc";
          } else {
            ctx.fillStyle = "#ddeeff";
          }
          ctx.fillText(rollText, rbx + (rollBoxW - 2) / 2, rby + 16);
        }
      }

      // Cumulative score
      if (f.score != null) {
        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 18px monospace";
        ctx.textAlign = "center";
        ctx.fillText(String(f.score), fx + fw / 2, rowY + rollH + 20);
      }
    }

    // Bottom border of table
    ctx.strokeStyle = "#00ddff44";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(tableX, rowY + rowH);
    ctx.lineTo(tableX + nameColW + 9 * frameW + frame10W, rowY + rowH);
    ctx.stroke();

    // Running total display below table
    const totalY = rowY + rowH + 20;
    const runningTotal = this.game.runningTotal;

    ctx.fillStyle = "#00ffcc";
    ctx.font = "bold 36px monospace";
    ctx.textAlign = "center";
    ctx.shadowColor = "#00ffcc";
    ctx.shadowBlur = 12;
    ctx.fillText(
      this.gameOver ? `GAME OVER — ${runningTotal}` : `TOTAL: ${runningTotal}`,
      W / 2,
      totalY + 10
    );
    ctx.shadowBlur = 0;

    // Frame info below total
    if (!this.gameOver) {
      ctx.fillStyle = "#8899bb";
      ctx.font = "16px sans-serif";
      ctx.fillText(
        `Frame ${currentFrame + 1} of 10`,
        W / 2,
        totalY + 35
      );
    } else {
      ctx.fillStyle = "#00ddff";
      ctx.font = "16px sans-serif";
      ctx.fillText("Press R or NEW GAME to play again", W / 2, totalY + 35);
    }

    this.texture.needsUpdate = true;
  }
}
