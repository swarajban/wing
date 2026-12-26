import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

import './style.css';
import type { FlightTuning, GameMode, MissionState } from './types';
import { createDefaultTuning } from './config/tuning';
import { createSpaceEnvMap } from './ships/textures';
import { createValkyrie } from './ships/valkyrie';
import { createStarCruiser } from './ships/cruiser';
import { createOrbitalArena } from './world/orbitalArena';
import { createInitialPlayerState, FlightController } from './flight/flightController';
import { StomachDropCameraRig } from './flight/cameraRig';
import { InputManager } from './input/inputManager';
import { SoundEngine } from './audio/soundEngine';
import { VFXSystem } from './combat/vfx';
import { CombatSystem } from './combat/combatSystem';
import { TacticalHUD } from './ui/hud';
import { TuningLab } from './ui/tuningLab';

const TUNING_STORAGE_KEY = 'wing_valkyrie_tuning_v1';

function loadSavedTuning(): FlightTuning {
  const defaults = createDefaultTuning();
  try {
    const raw = window.localStorage.getItem(TUNING_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<FlightTuning>;
    return { ...defaults, ...parsed };
  } catch {
    return defaults;
  }
}

function saveTuning(tuning: FlightTuning): void {
  try {
    window.localStorage.setItem(TUNING_STORAGE_KEY, JSON.stringify(tuning));
  } catch {
    // Ignore storage errors in private browsing modes
  }
}

function createInitialMissionState(cruiserPosition: THREE.Vector3): MissionState {
  return {
    mode: 'mission1',
    phase: 'title',
    missionTitle: 'MISSION 01 // ORBITAL INTERCEPT',
    objectiveText: 'Defend GSV Reasonable Force from 3 incoming raiders',
    cruiserPosition: cruiserPosition.clone(),
    cruiserHull: 100,
    cruiserMaxHull: 100,
    enemiesTotal: 3,
    enemiesDestroyed: 0,
    waveNumber: 1,
    elapsedSeconds: 0,
    score: 0,
    kills: 0,
    radioSpeaker: 'ROU SUBTLETY OPTIONAL // MIND',
    radioMessage: 'S-foils calibrated. Three hostiles harassing GSV Reasonable Force—shall we ruin their afternoon?',
    radioTimer: 0,
    outOfBoundsWarning: false,
  };
}

function bootstrap(): void {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
  const hudRoot = document.getElementById('hud-root');
  const tuningRoot = document.getElementById('tuning-root');

  if (!canvas || !hudRoot || !tuningRoot) {
    throw new Error('Missing required DOM containers for WING.');
  }

  let tuning = loadSavedTuning();

  // Renderer setup optimized for crisp mobile WebGL2 performance
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
    stencil: false,
  });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.14;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = false;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x02040a);

  const camera = new THREE.PerspectiveCamera(
    tuning.fovBase,
    window.innerWidth / Math.max(1, window.innerHeight),
    0.4,
    22000
  );

  // Environment map & post-processing bloom
  const envMap = createSpaceEnvMap(renderer);
  scene.environment = envMap;

  const composer = new EffectComposer(renderer);
  const renderPass = new RenderPass(scene, camera);
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(window.innerWidth, window.innerHeight),
    0.34,
    0.42,
    0.92
  );
  const outputPass = new OutputPass();
  composer.addPass(renderPass);
  composer.addPass(bloomPass);
  composer.addPass(outputPass);

  // World, ships, and core systems
  const arena = createOrbitalArena(scene);
  const valkyrie = createValkyrie(envMap);
  scene.add(valkyrie.group);

  const cruiser = createStarCruiser(envMap);
  scene.add(cruiser.group);

  const audio = new SoundEngine();
  audio.setEnabled(tuning.audioEnabled);

  const vfx = new VFXSystem(scene);
  const flightController = new FlightController();
  const cameraRig = new StomachDropCameraRig(camera);
  const inputManager = new InputManager();

  const player = createInitialPlayerState();
  const mission = createInitialMissionState(cruiser.position);

  const combat = new CombatSystem(scene, envMap, vfx, audio, (shake) => {
    cameraRig.addShake(shake);
  });

  // Apply initial Valkyrie transform
  valkyrie.group.position.copy(player.position);
  valkyrie.group.quaternion.copy(player.quaternion);
  cameraRig.reset(player, tuning);

  // Unlock audio on first interaction anywhere
  const unlockOnce = () => {
    audio.unlock();
  };
  window.addEventListener('pointerdown', unlockOnce, { passive: true });
  window.addEventListener('keydown', unlockOnce, { passive: true });

  const startSession = (mode: GameMode) => {
    audio.unlock();
    flightController.reset(player);
    valkyrie.group.position.copy(player.position);
    valkyrie.group.quaternion.copy(player.quaternion);
    cameraRig.reset(player, tuning);
    combat.startMission(mode, mission, player);
    hud.showTitle(false);
    tuningLab.setOpen(false);
    inputManager.setTuningOpen(false);
  };

  const hud = new TacticalHUD(hudRoot, {
    onStartMission: (mode) => startSession(mode),
    onRestart: () => startSession(mission.mode),
    onNextWave: () => {
      audio.unlock();
      if (mission.phase === 'victory') {
        mission.phase = 'active';
        combat.spawnNextWave(mission);
      } else {
        startSession(mission.mode);
      }
    },
    onToggleTuning: () => {
      tuningLab.toggle();
      inputManager.setTuningOpen(tuningLab.isOpen());
    },
    onToggleAudio: () => {
      tuning = { ...tuning, audioEnabled: !tuning.audioEnabled };
      audio.setEnabled(tuning.audioEnabled);
      hud.setAudioMuted(!tuning.audioEnabled);
      tuningLab.sync(tuning);
      saveTuning(tuning);
    },
  });

  hud.setAudioMuted(!tuning.audioEnabled);
  inputManager.bindTouchControls(hud.getTouchElements());

  const tuningLab = new TuningLab(tuningRoot, tuning, {
    onChange: (nextTuning) => {
      tuning = nextTuning;
      audio.setEnabled(tuning.audioEnabled);
      hud.setAudioMuted(!tuning.audioEnabled);
      applyGraphicsQuality();
      saveTuning(tuning);
    },
    onSwitchMode: (mode) => {
      startSession(mode);
    },
    onRespawnWave: () => {
      if (mission.phase === 'title') {
        startSession(mission.mode);
      } else {
        mission.phase = 'active';
        combat.spawnNextWave(mission);
      }
    },
    onClose: () => {
      tuningLab.setOpen(false);
      inputManager.setTuningOpen(false);
    },
  });

  function applyGraphicsQuality(): void {
    const nativeDpr = window.devicePixelRatio || 1;
    let maxDpr = 1.65;
    if (tuning.graphicsQuality === 'performance') {
      maxDpr = 1.15;
      bloomPass.enabled = false;
    } else if (tuning.graphicsQuality === 'ultra') {
      maxDpr = 2.0;
      bloomPass.enabled = true;
      bloomPass.strength = 0.42;
      bloomPass.radius = 0.46;
      bloomPass.threshold = 0.90;
    } else {
      maxDpr = 1.65;
      bloomPass.enabled = true;
      bloomPass.strength = 0.34;
      bloomPass.radius = 0.40;
      bloomPass.threshold = 0.92;
    }

    const w = window.innerWidth;
    const h = Math.max(1, window.innerHeight);
    renderer.setPixelRatio(Math.min(nativeDpr, maxDpr));
    renderer.setSize(w, h, false);
    composer.setSize(w, h);
    bloomPass.resolution.set(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  applyGraphicsQuality();
  window.addEventListener('resize', applyGraphicsQuality);
  window.visualViewport?.addEventListener('resize', applyGraphicsQuality);

  // Main animation loop
  let lastTime = performance.now();
  let elapsed = 0;
  let wasBoosting = false;

  const tempVel = new THREE.Vector3();

  function frame(now: number): void {
    requestAnimationFrame(frame);

    const dt = Math.min((now - lastTime) / 1000, 0.05);
    lastTime = now;
    elapsed += dt;

    const input = inputManager.getInput();

    if (mission.phase === 'title') {
      // Hero showcase hover for the VX-9 Valkyrie
      player.throttle = 0.72;
      player.speed = 62;
      player.sFoilOpen = 1.0;
      player.bankAngle = Math.sin(elapsed * 0.65) * 0.14;
      player.gForce = 1.0;

      valkyrie.group.position.copy(player.position);
      valkyrie.group.position.y += Math.sin(elapsed * 1.3) * 0.45;
      valkyrie.group.quaternion.copy(player.quaternion);
      valkyrie.group.rotateZ(player.bankAngle);
      valkyrie.update(dt, player, elapsed);

      cruiser.update(dt, 1.0, elapsed);
      tempVel.set(0, 0, -player.speed);
      arena.update(dt, player.position, tempVel, 0.15, elapsed);
      cameraRig.update(dt, player, tuning, 'title', elapsed);
      audio.updateEngine(0, false, 1.0, false);

      hud.update(player, mission, [], [], camera, null, input);
    } else if (mission.phase === 'active') {
      mission.elapsedSeconds += dt;
      if (mission.radioTimer > 0) {
        mission.radioTimer = Math.max(0, mission.radioTimer - dt);
      }

      const flightResult = flightController.update(dt, player, input, tuning, cruiser.position);
      mission.outOfBoundsWarning = flightResult.outOfBounds;

      if (flightResult.maneuverStarted === 'loop') {
        audio.playManeuverWhoosh('loop');
        cameraRig.addShake(0.35);
      } else if (
        flightResult.maneuverStarted === 'roll_left' ||
        flightResult.maneuverStarted === 'roll_right'
      ) {
        audio.playManeuverWhoosh('roll');
        cameraRig.addShake(0.2);
      }

      const isBoosting = input.boost && player.boostEnergy > 4;
      if (isBoosting && !wasBoosting) {
        cameraRig.addShake(0.24);
      }
      wasBoosting = isBoosting;

      // Position & orient Valkyrie with smooth visual bank
      valkyrie.group.position.copy(player.position);
      valkyrie.group.quaternion.copy(player.quaternion);
      valkyrie.group.rotateZ(player.bankAngle);
      valkyrie.update(dt, player, elapsed);

      // Update world, cruiser, combat, VFX, and camera
      const boostFactor = THREE.MathUtils.clamp(
        (player.speed - tuning.cruiseSpeed) / Math.max(1, tuning.boostSpeed - tuning.cruiseSpeed),
        0,
        1.2
      );
      arena.update(dt, player.position, player.velocity, boostFactor, elapsed);
      cruiser.update(dt, mission.cruiserHull / mission.cruiserMaxHull, elapsed);
      combat.update(dt, elapsed, player, input, tuning, valkyrie, cruiser, mission);
      vfx.update(dt);
      cameraRig.update(dt, player, tuning, 'gameplay', elapsed);

      const speedRatio = THREE.MathUtils.clamp(player.speed / Math.max(1, tuning.boostSpeed), 0, 1.2);
      audio.updateEngine(speedRatio, isBoosting, player.gForce, true);

      const enemies = combat.getEnemySnapshots(player.position);
      const pickups = combat.getPickupSnapshots();
      const leadWorld = combat.getAimLeadPoint(player.lockTargetId, player.position);
      hud.update(player, mission, enemies, pickups, camera, leadWorld, input);
    } else {
      // Victory or Defeat cinematic glide
      player.throttle = 0.55;
      player.bankAngle = Math.sin(elapsed * 0.5) * 0.18;
      valkyrie.group.position.copy(player.position);
      valkyrie.group.quaternion.copy(player.quaternion);
      valkyrie.group.rotateZ(player.bankAngle);
      valkyrie.update(dt, player, elapsed);

      cruiser.update(dt, Math.max(0.05, mission.cruiserHull / mission.cruiserMaxHull), elapsed);
      vfx.update(dt);
      arena.update(dt, player.position, player.velocity, 0.08, elapsed);
      cameraRig.update(dt, player, tuning, 'title', elapsed);
      audio.updateEngine(0.2, false, 1.0, false);

      const enemies = combat.getEnemySnapshots(player.position);
      const pickups = combat.getPickupSnapshots();
      hud.update(player, mission, enemies, pickups, camera, null, input);
    }

    inputManager.consumeOneShots();

    if (bloomPass.enabled) {
      composer.render();
    } else {
      renderer.render(scene, camera);
    }
  }

  requestAnimationFrame(frame);
}

bootstrap();
