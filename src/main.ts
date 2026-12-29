import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

import './style.css';
import type { ArenaBiome, FlightTuning, GameMode, MissionState } from './types';
import { createDefaultTuning, DEFAULT_MECHANICS, FLIGHT_PRESETS } from './config/tuning';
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
const AIM_ASSIST_MIGRATED_KEY = 'wing_valkyrie_aim_balanced_v3';

const ORBITAL_CRUISER_POS = new THREE.Vector3(0, -35, -460);
const PLANETARY_CRUISER_POS = new THREE.Vector3(0, 260, -520);

function migrateTightenedAimAssist(tuning: FlightTuning): boolean {
  const preset = tuning.preset ?? 'starfox';
  const targetDefault = FLIGHT_PRESETS[preset]?.aimAssistDeg ?? FLIGHT_PRESETS.starfox.aimAssistDeg;
  const prevDefaults: Record<string, number[]> = {
    starfox: [8.0, 3.4],
    rogue: [6.5, 2.6],
    ace: [5.0, 1.8],
    heavy: [9.5, 4.5],
  };
  const candidates = prevDefaults[preset] ?? [8.0, 3.4];
  if (candidates.some((oldVal) => Math.abs(tuning.aimAssistDeg - oldVal) < 0.05)) {
    tuning.aimAssistDeg = targetDefault;
    return true;
  }
  return false;
}

function loadSavedTuning(): FlightTuning {
  const defaults = createDefaultTuning();
  try {
    const raw = window.localStorage.getItem(TUNING_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<FlightTuning>;
      const merged: FlightTuning = {
        ...defaults,
        ...parsed,
        mechanics: {
          ...DEFAULT_MECHANICS,
          ...(parsed.mechanics ?? {}),
        },
      };
      // One-time migration for returning players so old 8.0° default tightens to skillful 3.4°
      if (!window.localStorage.getItem(AIM_ASSIST_MIGRATED_KEY)) {
        if (migrateTightenedAimAssist(merged)) {
          saveTuning(merged);
        }
        window.localStorage.setItem(AIM_ASSIST_MIGRATED_KEY, '1');
      }
      return merged;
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
      migrateTightenedAimAssist(migrated);
      saveTuning(migrated);
      window.localStorage.setItem(AIM_ASSIST_MIGRATED_KEY, '1');
      return migrated;
    }
    window.localStorage.setItem(AIM_ASSIST_MIGRATED_KEY, '1');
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
    objectiveText: 'Defend CVN-77 Reasonable Force from 4 hostile bandits',
    cruiserPosition: cruiserPosition.clone(),
    cruiserHull: 100,
    cruiserMaxHull: 100,
    enemiesTotal: 4,
    enemiesDestroyed: 0,
    waveNumber: 1,
    elapsedSeconds: 0,
    score: 0,
    kills: 0,
    radioSpeaker: 'F-9X SUBTLETY OPTIONAL // AI',
    radioMessage:
      'S-foils calibrated. Four unshielded bandits inbound on CVN-77—hold MSL to paint the whole formation!',
    radioTimer: 0,
    outOfBoundsWarning: false,
  };
}

interface WingPerfTelemetry {
  fps: number;
  emaFrameMs: number;
  drawCalls: number;
  triangles: number;
  programs: number;
  dpr: number;
  adaptiveStage: 0 | 1 | 2;
}

const FilmicLensShader = {
  name: 'FilmicLensShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uAberration: { value: 0.0 },
    uGrain: { value: 0.014 },
    uVignette: { value: 0.16 },
    uGoldPulse: { value: 0.0 },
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
    uniform float uGoldPulse;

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

      vec4 centerSample = texture2D(tDiffuse, vUv);
      vec3 col = centerSample.rgb;

      // 3-tap radial chromatic aberration only on desktop Ultra (uAberration > 0);
      // 1-tap fast path on mobile and High quality eliminates 2 full-screen texture fetches per pixel.
      if (uAberration > 0.00001) {
        vec2 chromaShift = offset * (r2 * uAberration * 2.0);
        float r = texture2D(tDiffuse, clamp(vUv + chromaShift, 0.0, 1.0)).r;
        float b = texture2D(tDiffuse, clamp(vUv - chromaShift, 0.0, 1.0)).b;
        col = vec3(r, col.g, b);
      }
      col = clamp(col, 0.0, 1.0);

      // Subtle IMAX 70mm filmic S-curve micro-contrast (obsidian blacks, rich midtones, silky highlights)
      vec3 sCurve = col * col * (3.0 - 2.0 * col);
      col = mix(col, sCurve, 0.12);

      // Lightweight animated silver-halide luminance film grain weighted toward shadows and midtones
      vec3 grainSeed = fract(uTime * vec3(0.7548776, 0.5698403, 0.4301597));
      float grain = filmHash(gl_FragCoord.xy, grainSeed) * 2.0 - 1.0;
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      float grainWeight = mix(0.85, 0.30, smoothstep(0.35, 0.95, luma));
      col += grain * uGrain * grainWeight;

      // Delicate optical lens corner falloff
      col *= (1.0 - r2 * uVignette);

      // Crisp golden flash punch on Barrel-Roll Deflect
      if (uGoldPulse > 0.001) {
        float edgeMask = smoothstep(0.08, 0.52, r2);
        vec3 goldTint = vec3(1.0, 0.80, 0.30);
        col += goldTint * (uGoldPulse * (0.14 + 0.58 * edgeMask));
      }

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), centerSample.a);
    }
  `,
};

function setBootProgress(pct: number, statusText: string): void {
  const fillEl = document.getElementById('wing-boot-fill');
  const statusEl = document.getElementById('wing-boot-status');
  const pctEl = document.getElementById('wing-boot-pct');
  const clamped = Math.max(5, Math.min(100, Math.round(pct)));
  if (fillEl) {
    fillEl.style.transform = `scaleX(${(clamped / 100).toFixed(3)})`;
  }
  if (statusEl) {
    statusEl.textContent = statusText;
  }
  if (pctEl) {
    pctEl.textContent = `${String(clamped).padStart(2, '0')}%`;
  }
}

function dismissBootScreen(): void {
  const bootEl = document.getElementById('wing-boot-screen');
  if (!bootEl) return;
  setBootProgress(100, 'AVIONICS ONLINE · READY FOR SORTIE');
  window.setTimeout(() => {
    bootEl.classList.add('is-ready');
    window.setTimeout(() => {
      bootEl.remove();
    }, 480);
  }, 160);
}

function bootstrap(): void {
  setBootProgress(16, 'MOUNTING WEBGL2 RENDER CORE...');

  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
  const hudRoot = document.getElementById('hud-root');
  const tuningRoot = document.getElementById('tuning-root');

  if (!canvas || !hudRoot || !tuningRoot) {
    throw new Error('Missing required DOM containers for WING.');
  }

  const isMobileDevice =
    window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;

  let tuning = loadSavedTuning();
  let adaptiveStage: 0 | 1 | 2 = 0;
  let lagAccumSec = 0;
  let emaFrameMs = 16.67;
  let currentDpr = 1;
  let enableChromaticAberration = false;
  let contextLost = false;
  let initialPrewarmDone = false;
  const prewarmedArenas = new Set<ArenaBiome>();

  // Renderer setup optimized for crisp mobile WebGL2 performance
  // EffectComposer renders to offscreen FBOs, so antialias: false avoids wasted mobile MSAA bandwidth.
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    powerPreference: 'high-performance',
    stencil: false,
  });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.info.autoReset = false;

  setBootProgress(38, 'SYNTHESIZING ORBITAL & CANYON ARENAS...');

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x02040a);

  const camera = new THREE.PerspectiveCamera(
    tuning.fovBase,
    window.innerWidth / Math.max(1, window.innerHeight),
    0.4,
    22000
  );

  // Environment map & post-processing pipeline (half-res Bloom cuts GPU fill-rate by 4x)
  const envMap = createSpaceEnvMap(renderer);
  scene.environment = envMap;

  const composer = new EffectComposer(renderer);
  const renderPass = new RenderPass(scene, camera);
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(
      Math.max(1, Math.floor(window.innerWidth * 0.5)),
      Math.max(1, Math.floor(window.innerHeight * 0.5))
    ),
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

  /**
   * Pre-compiles every shader in the active arena + ships + combat + VFX pools up front
   * so mid-combat lasers, missiles, explosions, and shields never trigger WebGL stall frames.
   */
  function prewarmSceneShaders(): void {
    const hiddenObjects: THREE.Object3D[] = [];
    const inactiveArenaGroup =
      tuning.arena === 'planetary' ? orbitalArena.group : planetaryArena.group;
    try {
      const revealSubtree = (obj: THREE.Object3D): void => {
        if (obj === inactiveArenaGroup) return;
        if (!(obj instanceof THREE.Light) && !obj.visible) {
          hiddenObjects.push(obj);
          obj.visible = true;
        }
        const children = obj.children;
        for (let i = 0; i < children.length; i++) {
          revealSubtree(children[i]);
        }
      };
      revealSubtree(scene);
      renderer.compile(scene, camera);
      prewarmedArenas.add(tuning.arena);
    } catch (err) {
      console.warn('[WING] Shader prewarm skipped:', err);
    } finally {
      for (let i = 0; i < hiddenObjects.length; i++) {
        hiddenObjects[i].visible = false;
      }
    }
  }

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
    const shadowsAllowed = tuning.graphicsQuality !== 'performance' && adaptiveStage < 2;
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

    if (initialPrewarmDone && !prewarmedArenas.has(arena) && !contextLost) {
      prewarmSceneShaders();
    }

    hud.setSelectedArena(arena);
    tuningLab.sync(tuning);
    saveTuning(tuning);
  }

  // Unlock Web Audio (including iOS Safari playback session & interrupted resume) on any user gesture
  const unlockAudio = () => {
    audio.unlock();
  };
  window.addEventListener('touchstart', unlockAudio, { capture: true, passive: true });
  window.addEventListener('touchend', unlockAudio, { capture: true, passive: true });
  window.addEventListener('pointerdown', unlockAudio, { capture: true, passive: true });
  window.addEventListener('click', unlockAudio, { capture: true, passive: true });
  window.addEventListener('keydown', unlockAudio, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      audio.unlock();
    } else {
      audio.suspendForBackground(false);
    }
  });
  window.addEventListener('pagehide', (ev) => {
    audio.suspendForBackground(!ev.persisted);
  });
  window.addEventListener('pageshow', () => {
    if (document.visibilityState === 'visible') {
      audio.unlock();
    }
  });
  // Crisp iOS Taptic feedback on title & HUD button taps
  window.addEventListener(
    'click',
    (ev) => {
      const target = ev.target as HTMLElement | null;
      if (target && target.closest('button')) {
        haptics.gestureTap();
      }
    },
    { capture: true, passive: true },
  );

  const pwa = new PWAManager();

  const returnToTitle = () => {
    combat.clear(player);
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
    onRefreshApp: () => pwa.forceRefreshApp(),
  });

  hud.setAudioMuted(!tuning.audioEnabled);
  hud.setMechanics(tuning.mechanics);
  inputManager.bindTouchControls(hud.getTouchElements());

  const tuningLab = new TuningLab(tuningRoot, tuning, {
    onChange: (nextTuning) => {
      const arenaChanged = nextTuning.arena !== tuning.arena;
      const qualityChanged = nextTuning.graphicsQuality !== tuning.graphicsQuality;
      const qualityPresetReselected =
        !qualityChanged && JSON.stringify(nextTuning) === JSON.stringify(tuning);
      tuning = nextTuning;
      audio.setEnabled(tuning.audioEnabled);
      haptics.setEnabled(tuning.hapticsEnabled);
      hud.setAudioMuted(!tuning.audioEnabled);
      hud.setMechanics(tuning.mechanics);
      if (qualityChanged || qualityPresetReselected) {
        adaptiveStage = 0;
        lagAccumSec = 0;
        emaFrameMs = 16.67;
      }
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
    onRefreshApp: () => pwa.forceRefreshApp(),
    onClose: () => {
      tuningLab.setOpen(false);
      inputManager.setTuningOpen(false);
    },
  });

  // Mount transparent native <label><input type="checkbox" switch> overlays on iOS buttons
  // so every thumb tap natively fires the iPhone Taptic Engine on iOS 26.5+!
  haptics.attachDirectTapOverlays(document);

  pwa.onChange((state) => {
    hud.setPWAState(state);
    tuningLab.setPWAState(state);
  });

  setBootProgress(68, 'CALIBRATING F-9X VALKYRIE & WEAPONS...');

  // Read-only debug telemetry for automated performance verification
  const perfTelemetry: WingPerfTelemetry = {
    fps: 60,
    emaFrameMs: 16.67,
    drawCalls: 0,
    triangles: 0,
    programs: 0,
    dpr: 1,
    adaptiveStage: 0,
  };
  (window as unknown as { __WING_PERF?: WingPerfTelemetry }).__WING_PERF = perfTelemetry;

  // Apply initial biome, Valkyrie transform, and camera rig
  applyArenaBiome(tuning.arena, true);

  function setSunShadowMapSize(light: THREE.DirectionalLight, size: number): void {
    if (light.shadow.mapSize.x === size && light.shadow.mapSize.y === size) return;
    light.shadow.mapSize.set(size, size);
    if (light.shadow.map) {
      light.shadow.map.dispose();
      light.shadow.map = null;
    }
    light.shadow.needsUpdate = true;
  }

  function applyGraphicsQuality(): void {
    const nativeDpr = window.devicePixelRatio || 1;
    const prevShadowsEnabled = renderer.shadowMap.enabled;
    const isPlanetary = tuning.arena === 'planetary';
    let targetDpr = 1.0;
    let shadowsEnabled = false;
    let shadowSize = 1024;

    if (tuning.graphicsQuality === 'performance') {
      targetDpr = 1.0;
      shadowsEnabled = false;
      bloomPass.enabled = false;
      filmicPass.enabled = false;
      enableChromaticAberration = false;
    } else if (tuning.graphicsQuality === 'ultra') {
      targetDpr = Math.min(nativeDpr, isMobileDevice ? 1.35 : 1.85);
      shadowsEnabled = adaptiveStage < 2;
      shadowSize = 1024;
      bloomPass.enabled = adaptiveStage < 2;
      bloomPass.strength = 0.32;
      bloomPass.radius = 0.40;
      bloomPass.threshold = 1.14;
      filmicPass.enabled = adaptiveStage === 0;
      filmicPass.uniforms.uGrain.value = 0.017;
      enableChromaticAberration = !isMobileDevice && adaptiveStage === 0;
    } else {
      targetDpr = Math.min(nativeDpr, isMobileDevice ? 1.15 : 1.5);
      shadowsEnabled = adaptiveStage < 2;
      shadowSize = isMobileDevice ? 512 : 1024;
      bloomPass.enabled = adaptiveStage < 2;
      bloomPass.strength = 0.28;
      bloomPass.radius = 0.36;
      bloomPass.threshold = 1.18;
      filmicPass.enabled = adaptiveStage === 0;
      filmicPass.uniforms.uGrain.value = 0.014;
      enableChromaticAberration = false;
    }

    if (adaptiveStage >= 1) {
      targetDpr = 1.0;
    }

    renderer.shadowMap.enabled = shadowsEnabled;
    orbitalArena.sunLight.castShadow = !isPlanetary && shadowsEnabled;
    planetaryArena.sunLight.castShadow = isPlanetary && shadowsEnabled;
    if (shadowsEnabled) {
      setSunShadowMapSize(orbitalArena.sunLight, shadowSize);
      setSunShadowMapSize(planetaryArena.sunLight, shadowSize);
    }

    if (!enableChromaticAberration) {
      filmicPass.uniforms.uAberration.value = 0;
    }

    const w = window.innerWidth;
    const h = Math.max(1, window.innerHeight);
    currentDpr = targetDpr;
    renderer.setPixelRatio(currentDpr);
    renderer.setSize(w, h, false);
    composer.setPixelRatio(currentDpr);
    composer.setSize(w, h);
    // Half-resolution Bloom looks identical (Gaussian blur) and cuts Bloom GPU fill-rate by 4x
    const bloomW = Math.max(1, Math.floor(w * 0.5));
    const bloomH = Math.max(1, Math.floor(h * 0.5));
    bloomPass.resolution.set(bloomW, bloomH);
    bloomPass.setSize(bloomW, bloomH);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();

    perfTelemetry.dpr = currentDpr;
    perfTelemetry.adaptiveStage = adaptiveStage;

    if (initialPrewarmDone && !prevShadowsEnabled && shadowsEnabled && !contextLost) {
      prewarmSceneShaders();
    }
  }

  applyGraphicsQuality();
  setBootProgress(86, 'PRE-WARMING METAL SHADERS...');
  window.requestAnimationFrame(() => {
    prewarmSceneShaders();
    initialPrewarmDone = true;
    perfTelemetry.programs = renderer.info.programs?.length ?? 0;
    dismissBootScreen();
  });

  window.addEventListener('resize', applyGraphicsQuality);
  window.visualViewport?.addEventListener('resize', applyGraphicsQuality);

  // WebGL context-loss safety so OS GPU reclamation never leaves the game permanently frozen
  canvas.addEventListener(
    'webglcontextlost',
    (e) => {
      e.preventDefault();
      contextLost = true;
      lagAccumSec = 0;
      console.warn('[WING] WebGL context lost — pausing render until GPU context restores');
    },
    false
  );
  canvas.addEventListener(
    'webglcontextrestored',
    () => {
      contextLost = false;
      lagAccumSec = 0;
      prewarmedArenas.clear();
      console.warn('[WING] WebGL context restored — rebuilding render targets and shaders');
      applyGraphicsQuality();
      prewarmSceneShaders();
      perfTelemetry.programs = renderer.info.programs?.length ?? 0;
      lastTime = performance.now();
    },
    false
  );

  // Main animation loop
  let lastTime = performance.now();
  let elapsed = 0;
  let wasBoosting = false;
  let lastAsteroidHitAt = -10;
  let lastAtmosHitAt = -10;
  let smoothAberration = 0.00055;
  let smoothVignette = 0.16;
  let smoothGoldPulse = 0;
  let smoothParryFovOffset = 0;
  let lastPerfPublishMs = lastTime;
  let perfFrameCount = 0;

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

    const rawDeltaMs = Math.max(0, now - lastTime);
    lastTime = now;

    if (contextLost) {
      return;
    }

    const realDt = Math.min(rawDeltaMs / 1000, 0.05);
    elapsed += realDt;

    // Smooth rolling frame time from real performance.now() delta (ignoring background tab pauses)
    if (rawDeltaMs > 0 && rawDeltaMs < 500) {
      const clampedFrameMs = Math.min(rawDeltaMs, 250);
      emaFrameMs = emaFrameMs * 0.9 + clampedFrameMs * 0.1;
    }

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
          tuning.arena === 'planetary'
            ? planetaryArena.getCanyonPushout
            : orbitalArena.getObstaclePushout;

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

        if (flightResult.terrainHit && tuning.arena === 'orbital') {
          const hitKind = orbitalArena.getLastHitKind();
          if (hitKind === 'asteroid' && elapsed - lastAsteroidHitAt > 0.6) {
            lastAsteroidHitAt = elapsed;
            // Solid asteroid bounce: sparks, shake, metallic crunch, and shield/hull scrape!
            vfx.spawnImpactSparks(player.position, 0xff9a44, 20);
            audio.playExplosion(0.75);
            cameraRig.addShake(0.55);
            haptics.pulse('playerHit');
            const impactDmg = 24;
            player.shieldRegenDelay = 3.8;
            player.shieldRecharging = false;
            if (player.shield > 0) {
              const absorbed = Math.min(player.shield, impactDmg);
              player.shield -= absorbed;
              player.shieldFlash = 1.0;
              const rem = impactDmg - absorbed;
              if (rem > 0) {
                player.hull = Math.max(1, player.hull - rem);
                player.damageFlash = 0.85;
              }
            } else {
              player.hull = Math.max(1, player.hull - impactDmg);
              player.damageFlash = 0.9;
            }
            player.calloutText = 'ASTEROID IMPACT!';
            player.calloutColor = 'crimson';
            player.calloutTimer = 0.85;
          } else if (hitKind === 'planet' && elapsed - lastAtmosHitAt > 0.85) {
            lastAtmosHitAt = elapsed;
            // Grazing upper planetary atmosphere: glowing orange re-entry sparks + pull-up cue!
            vfx.spawnImpactSparks(player.position, 0xffaa44, 14);
            cameraRig.addShake(0.24);
            player.calloutText = 'ATMOS ENTRY · PULL UP';
            player.calloutColor = 'amber';
            player.calloutTimer = 0.9;
          }
        }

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

    // Automatic frame-time thermal/lag safeguard (live unpaused gameplay only)
    const isLiveGameplay =
      mission.phase === 'active' &&
      !tuningLab.isOpen() &&
      player.hitstopTimer <= 0 &&
      !document.hidden;

    if (isLiveGameplay && tuning.graphicsQuality !== 'performance') {
      const frameStepSec = Math.min(rawDeltaMs / 1000, 0.25);
      if (adaptiveStage === 0) {
        if (emaFrameMs > 42) {
          lagAccumSec += frameStepSec;
          if (lagAccumSec >= 2.5) {
            adaptiveStage = 1;
            lagAccumSec = 0;
            applyGraphicsQuality();
            console.warn('[WING] Auto-perf Stage 1: lowered pixel ratio');
          }
        } else {
          lagAccumSec = 0;
        }
      } else if (adaptiveStage === 1) {
        if (emaFrameMs > 45) {
          lagAccumSec += frameStepSec;
          if (lagAccumSec >= 2.5) {
            adaptiveStage = 2;
            lagAccumSec = 0;
            applyGraphicsQuality();
            console.warn('[WING] Auto-perf Stage 2: performance render mode');
          }
        } else {
          lagAccumSec = 0;
        }
      }
    } else {
      lagAccumSec = 0;
    }

    const isPerfectParryFlash =
      mission.phase === 'active' &&
      player.parryFeedback === 'perfect' &&
      player.parryFeedbackTimer > 0.20;

    // Crisp +4.5° FOV punch right when you nail a Barrel-Roll Deflect (zero pre-parry zoom)
    const targetParryFovOffset = isPerfectParryFlash ? 4.5 : 0;
    const parryFovLambda =
      Math.abs(targetParryFovOffset) > Math.abs(smoothParryFovOffset) ? 26 : 10;
    smoothParryFovOffset = THREE.MathUtils.damp(
      smoothParryFovOffset,
      targetParryFovOffset,
      parryFovLambda,
      realDt
    );
    if (Math.abs(smoothParryFovOffset) > 0.01) {
      camera.fov = THREE.MathUtils.clamp(camera.fov + smoothParryFovOffset, 44, 112);
      camera.updateProjectionMatrix();
    }

    if (filmicPass.enabled) {
      if (enableChromaticAberration) {
        const impactKick = Math.min(
          1,
          Math.max(
            player.damageFlash * 0.9,
            player.shieldFlash * 0.65,
            player.killConfirmTimer * 0.75,
            player.hitstopTimer > 0 ? 1.0 : 0,
            isPerfectParryFlash ? 0.9 : 0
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
        filmicPass.uniforms.uAberration.value = smoothAberration;
      } else {
        filmicPass.uniforms.uAberration.value = 0;
      }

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

      const targetGoldPulse = isPerfectParryFlash ? 0.54 : 0;
      const goldLambda = targetGoldPulse > smoothGoldPulse ? 28 : 11;
      smoothGoldPulse = THREE.MathUtils.damp(smoothGoldPulse, targetGoldPulse, goldLambda, realDt);

      filmicPass.uniforms.uTime.value = elapsed % 1000;
      filmicPass.uniforms.uVignette.value = smoothVignette;
      filmicPass.uniforms.uGoldPulse.value = smoothGoldPulse;
    }

    renderer.info.reset();
    if (bloomPass.enabled || filmicPass.enabled) {
      composer.render();
    } else {
      renderer.render(scene, camera);
    }

    perfFrameCount++;
    const perfWindowMs = now - lastPerfPublishMs;
    if (perfWindowMs >= 500) {
      perfTelemetry.fps = Math.round(((perfFrameCount * 1000) / perfWindowMs) * 10) / 10;
      perfTelemetry.emaFrameMs = Math.round(emaFrameMs * 100) / 100;
      perfTelemetry.drawCalls = renderer.info.render.calls;
      perfTelemetry.triangles = renderer.info.render.triangles;
      perfTelemetry.programs = renderer.info.programs?.length ?? 0;
      perfTelemetry.dpr = currentDpr;
      perfTelemetry.adaptiveStage = adaptiveStage;
      perfFrameCount = 0;
      lastPerfPublishMs = now;
    }
  }

  requestAnimationFrame(frame);
}

bootstrap();
