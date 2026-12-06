# Oculus Bloc

A first-person 3D walking simulator and spatial puzzle game inspired by brutalist megastructures and VHOLUME, built with Three.js, Rapier3D, TypeScript, and MediaPipe Face Landmarker.

Navigate elevated concrete skybridges flanked by open rails and barren twin-side landscapes, teach virtual brutalist robots multi-step action sequences using your eyes and face (or keyboard/mouse/gamepad/touch), and unlock three escalating puzzle chambers opening onto the Horizon Sanctuary.

## Features

- **Webcam Ocular & Head Controls (MediaPipe Face Landmarker)**
  - **Head Turn to Rotate**: Turn your head left, right, up, or down past the deadzone (`25°` default) to rotate the camera at a smooth constant speed (`40°/s` default).
  - **Mouth-Open Locomotion**: Open your mouth past threshold (`0.26` default) to walk forward; close your mouth to stop cleanly.
  - **Right-Eye Wink to Interact**: Hold a right-eye wink (`0.30` threshold, `0.35s` hold default) to select a robot, queue target items/pads/levers, or start the robot's action sequence.
  - **Left-Eye Wink to Reset Level**: Hold a left-eye wink (`0.50` threshold, `0.35s` hold default) to reset the current puzzle chamber to its starting state without moving the player.
  - **Multi-Head Tracking & Click-to-Lock**: Detects multiple faces in the ocular monitor and lets you click a face to lock zoomed tracking onto a single person.
  - **Per-Eye Calibration & Sliders**: Tune deadzone angle, turn speed, mouth threshold, left/right wink thresholds, and hold duration live in Settings.
- **Full Fallback Controls**
  - **Keyboard & Mouse**: `W/A/S/D` or Arrow keys to move, mouse look (click canvas to lock pointer), `E` or Left Click to interact (right-wink equivalent), `Q` to reset current level (left-wink equivalent), `V` to toggle webcam tracking, `Esc` to pause.
  - **Gamepad & Touch**: Analog sticks and virtual twin-stick touch controls supported out of the box.
- **7-Step Guided Ocular Tutorial**: Walks you through face detection, head turning, mouth walking, robot selection, action queuing, sequence execution, and left-wink level reset (toggleable in Settings).
- **3 Escalating Robot-Teaching Puzzles + Horizon Sanctuary**
  - **Puzzle 01**: Single-robot introduction — guide a robot to move cargo onto its matching socket to open Bulkhead 01.
  - **Puzzle 02**: Dual-robot cooperation — coordinate two color-coded (Red/Blue) robots across cargo sockets and weight-sensitive hold pads.
  - **Puzzle 03**: Twin-lever synchronization — combine cargo placement and spring-loaded hold levers across both robots to open the Horizon Gate onto the barren sanctuary landscape.
- **Audio & Brutalist Assets**: Custom Mirelo Studio brutalist foley, serene skybridge ambient music, and 3D `.glb` robot/monolith/lever assets bundled directly in `assets/`.

## Quick Start

Requires Node.js 20+ and `pnpm` (`pnpm@10.18.0`).

```bash
pnpm install
pnpm dev
```

Open the local URL printed by Vite (typically `http://localhost:5173`). Grant webcam access inside the game (press `V` or click the camera toggle) to use ocular tracking, or play directly with keyboard and mouse.

## Scripts

```bash
pnpm dev        # Start local Vite dev server
pnpm build      # Typecheck and build production bundle into dist/
pnpm preview    # Preview the production build locally
pnpm test       # Run Vitest unit tests
pnpm typecheck  # Run TypeScript typecheck
pnpm smoke      # Run Playwright end-to-end walkthrough (requires Playwright browsers)
```

## Project Structure

```text
├── assets/                 # Bundled 3D GLB models, Mirelo audio loops/SFX, share art
├── public/                 # Favicon, bundled CC0 fonts, route manifest
├── src/
│   ├── engine/             # Fixed-step loop, Rapier physics, WebGL renderer, audio, MediaPipe tracker, input, save
│   ├── game/               # World/puzzles, robots, closest-hit raycaster, camera, player, config, rules, tutorial
│   ├── i18n/               # Localized UI strings (en, zh-CN)
│   ├── styles/             # HUD, ocular monitor, tutorial prompt, menus
│   └── ui/                 # Menus, settings sliders, HUD, touch controls
└── tests/                  # Unit tests (eye tracker, rules, save migrations, loop, tuning, i18n, input)
```

## Tech Stack

- [Three.js](https://threejs.org/) (`three`)
- [Rapier3D](https://rapier.rs/) (`@dimforge/rapier3d-compat`)
- [MediaPipe Tasks Vision](https://developers.google.com/mediapipe) (`@mediapipe/tasks-vision`)
- [TypeScript](https://www.typescriptlang.org/) + [Vite](https://vite.dev/) + [Vitest](https://vitest.dev/) + [Playwright](https://playwright.dev/)
