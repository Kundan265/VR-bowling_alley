# VR Bowling Alley — Cosmic Bowling

A WebXR bowling game built with Three.js and Cannon-ES physics. Features a cosmic/space-themed 3-lane bowling alley with full 10-frame scoring, bloom post-processing, and support for both desktop (mouse + keyboard) and VR headset play.
For 

**ECE 571 — Project 2**  
Kundan (kd1089)

## Features

- 3 playable lanes with automatic lane detection
- 5 selectable bowling balls (10–16 lb) on a rack
- Realistic pin physics (Cannon-ES with tuned contact materials)
- Full 10-frame USBC scoring with strikes, spares, and 10th-frame bonus
- In-world scoreboard + HTML HUD overlay
- Charge-and-release throw mechanic (desktop) or motion-based throw (VR)
- Sit/stand chair interaction
- Neon/cosmic visual theme with bloom post-processing
- Space skybox generated procedurally

## Controls

### Desktop
| Action | Input |
|--------|-------|
| Look around | Hold click + drag / pointer lock |
| Walk | W A S D |
| Aim | Mouse |
| Grab ball | Click on a ball (near rack) |
| Throw | Hold click or Space, release to throw |
| Spin | Move mouse left/right while charging |
| Sit/Stand | E |
| New game | R |
| Return ball | Q |

### VR
- **Trigger** near a ball to grab, **trigger again** to throw
- **Grip** to return ball to rack
- **Thumbstick** for locomotion
- Point at a chair and **trigger** to sit

## Running Locally

Serve the project root with any static file server. A minimal Node.js server is included:

```bash
node js/serve.js
```

Then open `http://localhost:8123` in a WebXR-capable browser.

## Project Structure

```
index.html          — Entry point and UI
js/
  main.js           — Scene setup, game state machine, input handling
  physics.js        — Cannon-ES world config and body factories
  interactions.js   — VR controller setup, grab/throw, raycast buttons
  scoring.js        — Pin detection, 10-frame scoring engine, scoreboard
  loaders.js        — GLB loader with caching and timeout
  serve.js          — Minimal Node.js static file server
assets/models/      — GLB models (alley, pins, ball, chairs, dividers)
blender/            — Blender source files for 3D models
```

## Dependencies

All loaded via CDN (no build step required):

- [Three.js](https://threejs.org/) r160
- [Cannon-ES](https://pmndrs.github.io/cannon-es/) 0.20.0
