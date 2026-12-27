import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

import './style.css';
import type { ArenaBiome, FlightTuning, GameMode, MissionState } from './types';
import { createDefaultTuning, DEFAULT_MECHANICS } from './config/tuning';
import { createSpaceEnvMap } from './ships/textures';
import { createValkyrie } from './ships/valkyrie';
import { createStarCruiser } from './ships/cruiser';
import { createOrbitalArena } from './world/orbitalArena';
import { createPlanetaryArena } from './world/planetaryArena';
import { createInitialPlayerState, FlightController } from './flight/flightController';
import { StomachDropCameraRig } from './flight/cameraRig';
import { InputManager } from './input/inputManager';
import { HapticsEngine } from './input/haptics';
import { SoundEngine } from './audio/soundEngine';
import { VFXSystem } from './combat/vfx';
import { CombatSystem } from './combat/combatSystem';
import { TacticalHUD } from './ui/hud';
import { TuningLab } from './ui/tuningLab';
import { PWAManager } from './pwa/pwaManager';

const TUNING_STORAGE_KEY = 'wing_valkyrie_settings_v1';
const LEGACY_TUNING_KEY = 'wing_valkyrie_tuning_v4';

const ORBITAL_CRUISER_POS = new THREE.Vector3(0, -35, -460);
const PLANETARY_CRUISER_POS = new THREE.Vector3(0, 260, -520);

function loadSavedTuning(): FlightTuning {
  const defaults = createDefaultTuning();
  try {
    const raw = window.localStorage.getItem(TUNING_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<FlightTuning>;
      return {
        ...defaults,
        ...parsed,
        mechanics: {
          ...DEFAULT_MECHANICS,
          ...(parsed.mechanics ?? {}),
        },
      };
    }
    // One-time migration from legacy v4 key (preserving slider tweaks while flipping default Y back to false)
    const legacyRaw = window.localStorage.getItem(LEGACY_TUNING_KEY);
    if (legacyRaw) {
      const parsed = JSON.parse(legacyRaw) as Partial<FlightTuning>;
      const migrated: FlightTuning = {
        ...defaults,
        ...parsed,
        invertY: false,
        mechanics: {
          ...DEFAULT_MECHANICS,
          ...(parsed.mechanics ?? {}),
        },
      };
      saveTuning(migrated);
      return migrated;
    }
    return defaults;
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

function createInitialMissionState(
  cruiserPosition: THREE.Vector3,
  arena: ArenaBiome
): MissionState {
  return {
    mode: 'mission1',
    arena,
    phase: 'title',
    missionTitle:
      arena === 'planetary'
        ? 'MISSION 01 // AEGIS CANYON INTERCEPT'
        : 'MISSION 01 // ORBITAL INTERCEPT',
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
    radioMessage:
      'S-foils calibrated. Three hostiles harassing GSV Reasonable Force—shall we ruin their afternoon?',
    radioTimer: 0,
    outOfBoundsWarning: false,
  };
}

const FilmicLensShader = {
  name: 'FilmicLensShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uAberration: { value: 0.00055 },
    uGrain: { value: 0.014 },
    uVignette: { value: 0.16 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;

    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uAberration;
    uniform float uGrain;
    uniform float uVignette;

    varying vec2 vUv;

    // Precision-safe high-frequency hash (artifact-free across mobile and desktop WebGL2)
    float filmHash(vec2 pixelPos, vec3 seed) {
      vec3 p3 = fract(vec3(pixelPos.xyx) * 0.1031 + seed);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec2 offset = vUv - 0.5;
      float r2 = dot(offset, offset);

      // Radial 3-channel optical chromatic aberration (zero center blur, subtle cinema edge dispersion)
      vec2 chromaShift = offset * (r2 * uAberration * 2.0);
      vec4 centerSample = texture2D(tDiffuse, vUv);
      float r = texture2D(tDiffuse, clamp(vUv + chromaShift, 0.0, 1.0)).r;
      float g = centerSample.g;
      float b = texture2D(tDiffuse, clamp(vUv - chromaShift, 0.0, 1.0)).b;
      vec3 col = clamp(vec3(r, g, b), 0.0, 1.0);

      // Subtle IMAX 70mm filmic S-curve micro-contrast (obsidian blacks, rich midtones, silky highlights)
      vec3 sCurve = col * col * (3.0 - 2.0 * col);
      col = mix(col, sCurve, 0.12);

      // Ultra-fine animated silver-halide luminance film grain weighted toward shadows and midtones
      vec3 grainSeed = fract(uTime * vec3(0.7548776, 0.5698403, 0.4301597));
      float n1 = filmHash(gl_FragCoord.xy, grainSeed);
      float n2 = filmHash(gl_FragCoord.xy + vec2(37.0, 17.0), grainSeed.yzx);
      float grain = (n1 + n2 - 1.0);
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      float grainWeight = mix(1.0, 0.35, smoothstep(0.35, 0.95, luma));
      col += grain * uGrain * grainWeight;

      // Delicate optical lens corner falloff
      col *= (1.0 - r2 * uVignette);

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), centerSample.a);
    }
  `,
};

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
  renderer.toneMappingExposure = 1.04;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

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
    0.28,
    0.36,
    1.18
  );
  const outputPass = new OutputPass();
  const filmicPass = new ShaderPass(FilmicLensShader);
  composer.addPass(renderPass);
  composer.addPass(bloomPass);
  composer.addPass(outputPass);
  composer.addPass(filmicPass);

  // Dual Biome Worlds (Orbital Space + Low-Altitude Planetary Canyon Skim)
  const orbitalArena = createOrbitalArena(scene);
  const planetaryArena = createPlanetaryArena();
  scene.add(planetaryArena.group);

  const valkyrie = createValkyrie(envMap);
  scene.add(valkyrie.group);

  const cruiser = createStarCruiser(envMap);
  scene.add(cruiser.group);

  const audio = new SoundEngine();
  audio.setEnabled(tuning.audioEnabled);

  const haptics = new HapticsEngine();
  haptics.setEnabled(tuning.hapticsEnabled);

  const vfx = new VFXSystem(scene);
  const flightController = new FlightController();
  const cameraRig = new StomachDropCameraRig(camera);
  const inputManager = new InputManager();
  inputManager.setHaptics(haptics);

  const player = createInitialPlayerState();
  const mission = createInitialMissionState(cruiser.position, tuning.arena);

  const combat = new CombatSystem(
    scene,
    envMap,
    vfx,
    audio,
    (shake) => {
      cameraRig.addShake(shake);
    },
    (ev) => {
      haptics.pulse(ev);
    }
  );

  function applyArenaBiome(arena: ArenaBiome, resetFlight: boolean): void {
    tuning = { ...tuning, arena };
    mission.arena = arena;
    mission.missionTitle =
      arena === 'planetary'
        ? 'MISSION 01 // AEGIS CANYON INTERCEPT'
        : 'MISSION 01 // ORBITAL INTERCEPT';

    const isPlanetary = arena === 'planetary';
    orbitalArena.group.visible = !isPlanetary;
    planetaryArena.group.visible = isPlanetary;
    const shadowsAllowed = tuning.graphicsQuality !== 'performance';
    orbitalArena.sunLight.castShadow = !isPlanetary && shadowsAllowed;
    planetaryArena.sunLight.castShadow = isPlanetary && shadowsAllowed;
    scene.background = new THREE.Color(isPlanetary ? 0x2c689c : 0x02040b);

    const targetCruiserPos = isPlanetary ? PLANETARY_CRUISER_POS : ORBITAL_CRUISER_POS;
    cruiser.position.copy(targetCruiserPos);
    cruiser.group.position.copy(targetCruiserPos);
    mission.cruiserPosition.copy(targetCruiserPos);

    if (resetFlight) {
      flightController.reset(player, arena);
      valkyrie.group.position.copy(player.position);
      valkyrie.group.quaternion.copy(player.quaternion);
      cameraRig.reset(player, tuning);
    }

    hud.setSelectedArena(arena);
    tuningLab.sync(tuning);
    saveTuning(tuning);
  }

  // Unlock audio on first interaction anywhere
  const unlockOnce = () => {
    audio.unlock();
  };
  window.addEventListener('pointerdown', unlockOnce, { passive: true });
  window.addEventListener('keydown', unlockOnce, { passive: true });

  const pwa = new PWAManager();

  const returnToTitle = () => {
    combat.clear();
    vfx.clear();
    mission.phase = 'title';
    mission.radioTimer = 0;
    mission.outOfBoundsWarning = false;
    flightController.reset(player, tuning.arena);
    valkyrie.group.position.copy(player.position);
    valkyrie.group.quaternion.copy(player.quaternion);
    cameraRig.reset(player, tuning);
    tuningLab.setOpen(false);
    inputManager.setTuningOpen(false);
    hud.showTitle(true);
    pwa.setFlightActive(false);
  };

  const startSession = (mode: GameMode, arena?: ArenaBiome) => {
    audio.unlock();
    const targetArena = arena ?? tuning.arena;
    mission.mode = mode;
    applyArenaBiome(targetArena, true);
    combat.startMission(mode, mission, player);
    hud.showTitle(false);
    tuningLab.setActiveMode(mode);
    tuningLab.setOpen(false);
    inputManager.setTuningOpen(false);
    pwa.setFlightActive(true);
  };

  const hud = new TacticalHUD(hudRoot, {
    onStartMission: (mode, arena) => startSession(mode, arena),
    onSelectArena: (arena) => {
      if (mission.phase === 'title') {
        applyArenaBiome(arena, true);
      }
    },
    onRestart: () => startSession(mission.mode, tuning.arena),
    onNextWave: () => {
      audio.unlock();
      if (mission.phase === 'victory') {
        mission.phase = 'active';
        combat.spawnNextWave(mission);
        pwa.setFlightActive(true);
      } else {
        startSession(mission.mode, tuning.arena);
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
    onReturnToTitle: returnToTitle,
    onToggleFullscreen: () => {
      void pwa.toggleFullscreen();
    },
    onInstallPWA: () => pwa.triggerInstall(),
  });

  pwa.onChange((state) => hud.setPWAState(state));
  hud.setAudioMuted(!tuning.audioEnabled);
  hud.setMechanics(tuning.mechanics);
  inputManager.bindTouchControls(hud.getTouchElements());

  const tuningLab = new TuningLab(tuningRoot, tuning, {
    onChange: (nextTuning) => {
      const arenaChanged = nextTuning.arena !== tuning.arena;
      tuning = nextTuning;
      audio.setEnabled(tuning.audioEnabled);
      haptics.setEnabled(tuning.hapticsEnabled);
      hud.setAudioMuted(!tuning.audioEnabled);
      hud.setMechanics(tuning.mechanics);
      applyGraphicsQuality();
      saveTuning(tuning);
      if (arenaChanged) {
        if (mission.phase === 'active') {
          startSession(mission.mode, tuning.arena);
        } else {
          applyArenaBiome(tuning.arena, true);
        }
      }
    },
    onSwitchMode: (mode) => {
      startSession(mode, tuning.arena);
    },
    onSwitchArena: (arena) => {
      if (mission.phase === 'active') {
        startSession(mission.mode, arena);
      } else {
        applyArenaBiome(arena, true);
      }
    },
    onRespawnWave: () => {
      if (mission.phase === 'title') {
        startSession(mission.mode, tuning.arena);
      } else {
        mission.phase = 'active';
        combat.spawnNextWave(mission);
      }
    },
    onReturnToTitle: returnToTitle,
    onClose: () => {
      tuningLab.setOpen(false);
      inputManager.setTuningOpen(false);
    },
  });

  // Apply initial biome, Valkyrie transform, and camera rig
  applyArenaBiome(tuning.arena, true);

  function applyGraphicsQuality(): void {
    const nativeDpr = window.devicePixelRatio || 1;
    let maxDpr = 1.65;
    const shadowsEnabled = tuning.graphicsQuality !== 'performance';
    renderer.shadowMap.enabled = shadowsEnabled;
    const isPlanetary = tuning.arena === 'planetary';
    orbitalArena.sunLight.castShadow = !isPlanetary && shadowsEnabled;
    planetaryArena.sunLight.castShadow = isPlanetary && shadowsEnabled;

    if (tuning.graphicsQuality === 'performance') {
      maxDpr = 1.15;
      bloomPass.enabled = false;
      filmicPass.enabled = false;
    } else if (tuning.graphicsQuality === 'ultra') {
      maxDpr = 2.0;
      bloomPass.enabled = true;
      bloomPass.strength = 0.32;
      bloomPass.radius = 0.40;
      bloomPass.threshold = 1.14;
      filmicPass.enabled = true;
      filmicPass.uniforms.uGrain.value = 0.017;
    } else {
      maxDpr = 1.65;
      bloomPass.enabled = true;
      bloomPass.strength = 0.28;
      bloomPass.radius = 0.36;
      bloomPass.threshold = 1.18;
      filmicPass.enabled = true;
      filmicPass.uniforms.uGrain.value = 0.014;
    }

    const w = window.innerWidth;
    const h = Math.max(1, window.innerHeight);
    const dpr = Math.min(nativeDpr, maxDpr);
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    composer.setPixelRatio(dpr);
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
  let smoothAberration = 0.00055;
  let smoothVignette = 0.16;

  const tempVel = new THREE.Vector3();

  function syncHeroShadowLight(targetPos: THREE.Vector3): void {
    const activeArena = tuning.arena === 'planetary' ? planetaryArena : orbitalArena;
    const sun = activeArena.sunLight;
    sun.target.position.copy(targetPos);
    sun.position.copy(targetPos).addScaledVector(activeArena.sunDirection, 60);
    sun.target.updateMatrixWorld();
  }

  function updateActiveArena(
    dt: number,
    playerPos: THREE.Vector3,
    playerVel: THREE.Vector3,
    boostFactor: number,
    time: number
  ): void {
    if (tuning.arena === 'planetary') {
      planetaryArena.update(dt, playerPos, playerVel, boostFactor, time);
    } else {
      orbitalArena.update(dt, playerPos, playerVel, boostFactor, time);
    }
    syncHeroShadowLight(valkyrie.group.position);
  }

  function frame(now: number): void {
    requestAnimationFrame(frame);

    const realDt = Math.min((now - lastTime) / 1000, 0.05);
    lastTime = now;
    elapsed += realDt;

    const input = inputManager.getInput();

    if (mission.phase === 'title') {
      // Hero showcase hover for the VX-9 Valkyrie
      player.throttle = 0.72;
      player.speed = tuning.cruiseSpeed;
      player.sFoilOpen = 1.0;
      player.bankAngle = Math.sin(elapsed * 0.65) * 0.14;
      player.gForce = 1.0;
      player.altitude = Math.max(0, player.position.y);

      valkyrie.group.position.copy(player.position);
      valkyrie.group.position.y += Math.sin(elapsed * 1.3) * 0.45;
      valkyrie.group.quaternion.copy(player.quaternion);
      valkyrie.group.rotateZ(player.bankAngle);
      valkyrie.update(realDt, player, elapsed);

      cruiser.update(realDt, 1.0, elapsed);
      tempVel.set(0, 0, -player.speed);
      updateActiveArena(realDt, player.position, tempVel, 0.15, elapsed);
      cameraRig.update(realDt, player, tuning, 'title', elapsed);
      audio.updateEngine(0, false, 1.0, false);

      hud.update(player, mission, [], [], [], [], camera, null, input);
    } else if (mission.phase === 'active') {
      // Pause active simulation cleanly whenever Flight Feel Lab drawer is open!
      if (tuningLab.isOpen()) {
        syncHeroShadowLight(valkyrie.group.position);
        audio.updateEngine(0.12, false, 1.0, false);
        cameraRig.update(realDt, player, tuning, 'gameplay', elapsed);
        const enemies = combat.getEnemySnapshots(player.position);
        const pickups = combat.getPickupSnapshots();
        const threats = combat.getIncomingThreats();
        const missiles = combat.getMissileSnapshots();
        const leadWorld = combat.getAimLeadPoint(player.lockTargetId, player.position);
        hud.update(player, mission, enemies, pickups, threats, missiles, camera, leadWorld, input);
      } else if (player.hitstopTimer > 0) {
        // Visceral micro-hitstop on Perfect Deflect
        player.hitstopTimer = Math.max(0, player.hitstopTimer - realDt);
        syncHeroShadowLight(valkyrie.group.position);
        cameraRig.update(realDt * 0.25, player, tuning, 'gameplay', elapsed);
        const enemies = combat.getEnemySnapshots(player.position);
        const pickups = combat.getPickupSnapshots();
        const threats = combat.getIncomingThreats();
        const missiles = combat.getMissileSnapshots();
        const leadWorld = combat.getAimLeadPoint(player.lockTargetId, player.position);
        hud.update(player, mission, enemies, pickups, threats, missiles, camera, leadWorld, input);
      } else {
        const timeScale = player.gridTimeActive ? 0.34 : 1.0;
        const worldDt = realDt * timeScale;

        mission.elapsedSeconds += realDt;
        if (mission.radioTimer > 0) {
          mission.radioTimer = Math.max(0, mission.radioTimer - realDt);
        }

        const terrainPushout =
          tuning.arena === 'planetary' ? planetaryArena.getCanyonPushout : undefined;

        const flightResult = flightController.update(
          worldDt,
          realDt,
          player,
          input,
          tuning,
          cruiser.position,
          terrainPushout
        );
        mission.outOfBoundsWarning = flightResult.outOfBounds;

        if (flightResult.maneuverStarted === 'loop') {
          audio.playManeuverWhoosh('loop');
          cameraRig.addShake(0.35);
          haptics.pulse('maneuver');
        } else if (
          flightResult.maneuverStarted === 'roll_left' ||
          flightResult.maneuverStarted === 'roll_right'
        ) {
          audio.playManeuverWhoosh('roll');
          cameraRig.addShake(0.18);
          haptics.pulse('maneuver');
        }
        if (flightResult.driftStarted) {
          audio.playDriftWhoosh();
          cameraRig.addShake(0.16);
          haptics.pulse('maneuver');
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
        valkyrie.update(worldDt, player, elapsed);

        // Update active arena, cruiser, combat, VFX, and camera
        const boostFactor = THREE.MathUtils.clamp(
          (player.speed - tuning.cruiseSpeed) / Math.max(1, tuning.boostSpeed - tuning.cruiseSpeed),
          0,
          1.2
        );
        updateActiveArena(worldDt, player.position, player.velocity, boostFactor, elapsed);
        cruiser.update(worldDt, mission.cruiserHull / mission.cruiserMaxHull, elapsed);
        combat.update(worldDt, realDt, elapsed, player, input, tuning, valkyrie, cruiser, mission, terrainPushout);
        vfx.update(worldDt);
        cameraRig.update(realDt, player, tuning, 'gameplay', elapsed);

        const speedRatio = THREE.MathUtils.clamp(
          player.speed / Math.max(1, tuning.boostSpeed),
          0,
          1.2
        );
        audio.updateEngine(
          player.gridTimeActive ? speedRatio * 0.55 : speedRatio,
          isBoosting,
          player.gForce,
          true
        );

        const enemies = combat.getEnemySnapshots(player.position);
        const pickups = combat.getPickupSnapshots();
        const threats = combat.getIncomingThreats();
        const missiles = combat.getMissileSnapshots();
        const leadWorld = combat.getAimLeadPoint(player.lockTargetId, player.position);
        hud.update(player, mission, enemies, pickups, threats, missiles, camera, leadWorld, input);
      }
    } else {
      // Victory or Defeat cinematic glide
      player.throttle = 0.55;
      player.bankAngle = Math.sin(elapsed * 0.5) * 0.18;
      valkyrie.group.position.copy(player.position);
      valkyrie.group.quaternion.copy(player.quaternion);
      valkyrie.group.rotateZ(player.bankAngle);
      valkyrie.update(realDt, player, elapsed);

      cruiser.update(realDt, Math.max(0.05, mission.cruiserHull / mission.cruiserMaxHull), elapsed);
      vfx.update(realDt);
      updateActiveArena(realDt, player.position, player.velocity, 0.08, elapsed);
      cameraRig.update(realDt, player, tuning, 'title', elapsed);
      audio.updateEngine(0.2, false, 1.0, false);

      const enemies = combat.getEnemySnapshots(player.position);
      const pickups = combat.getPickupSnapshots();
      hud.update(player, mission, enemies, pickups, [], [], camera, null, input);
    }

    inputManager.consumeOneShots();

    if (filmicPass.enabled) {
      const impactKick = Math.min(
        1,
        Math.max(
          player.damageFlash * 0.9,
          player.shieldFlash * 0.65,
          player.killConfirmTimer * 0.75,
          player.hitstopTimer > 0 ? 1.0 : 0,
          player.incomingMissileEvadeNow ? 0.65 : 0
        )
      );
      const gKick = THREE.MathUtils.clamp((player.gForce - 4.5) / 4.5, 0, 1) * 0.55;
      const targetAberration = 0.00055 + Math.max(impactKick, gKick) * 0.0042;
      const aberrationLambda = targetAberration > smoothAberration ? 18 : 7.5;
      smoothAberration = THREE.MathUtils.damp(
        smoothAberration,
        targetAberration,
        aberrationLambda,
        realDt
      );

      const boostNorm =
        mission.phase === 'active'
          ? THREE.MathUtils.clamp(
              (player.speed - tuning.cruiseSpeed) /
                Math.max(1, tuning.boostSpeed - tuning.cruiseSpeed),
              0,
              1
            )
          : 0;
      const gVignetteNorm = THREE.MathUtils.clamp((player.gForce - 1.6) / 5.4, 0, 1);
      const targetVignette = 0.16 + Math.max(boostNorm, gVignetteNorm) * 0.08;
      smoothVignette = THREE.MathUtils.damp(smoothVignette, targetVignette, 5.5, realDt);

      filmicPass.uniforms.uTime.value = elapsed % 1000;
      filmicPass.uniforms.uAberration.value = smoothAberration;
      filmicPass.uniforms.uVignette.value = smoothVignette;
    }

    if (bloomPass.enabled || filmicPass.enabled) {
      composer.render();
    } else {
      renderer.render(scene, camera);
    }
  }

  requestAnimationFrame(frame);
}

bootstrap();
