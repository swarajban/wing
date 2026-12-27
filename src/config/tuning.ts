import type { FlightPresetId, FlightTuning, MechanicsToggles } from '../types';

export const DEFAULT_MECHANICS: MechanicsToggles = {
  activeVent: false,
  swarmPaint: true,
  perfectDeflect: false,
  gridTime: false,
  driftFlip: false,
  fpsSpecials: false,
};

type PresetFields = Omit<
  FlightTuning,
  | 'arena'
  | 'invertY'
  | 'sFoilAutoOpen'
  | 'graphicsQuality'
  | 'audioEnabled'
  | 'hapticsEnabled'
  | 'mechanics'
>;

export const FLIGHT_PRESETS: Record<FlightPresetId, PresetFields> = {
  starfox: {
    preset: 'starfox',
    pitchSensitivity: 2.05,
    yawSensitivity: 1.85,
    cruiseSpeed: 56,
    boostSpeed: 138,
    brakeSpeed: 24,
    bankStrength: 1.05,
    autoLevelStrength: 1.35,
    cameraDistance: 15.2,
    cameraHeight: 4.0,
    cameraLag: 0.62,
    fovBase: 63,
    fovPunch: 22,
    aimAssistDeg: 8.5,
  },
  rogue: {
    preset: 'rogue',
    pitchSensitivity: 1.75,
    yawSensitivity: 1.5,
    cruiseSpeed: 64,
    boostSpeed: 152,
    brakeSpeed: 28,
    bankStrength: 1.25,
    autoLevelStrength: 0.8,
    cameraDistance: 16.4,
    cameraHeight: 4.3,
    cameraLag: 0.72,
    fovBase: 62,
    fovPunch: 25,
    aimAssistDeg: 6.5,
  },
  ace: {
    preset: 'ace',
    pitchSensitivity: 2.45,
    yawSensitivity: 2.1,
    cruiseSpeed: 74,
    boostSpeed: 175,
    brakeSpeed: 26,
    bankStrength: 1.38,
    autoLevelStrength: 0.25,
    cameraDistance: 14.4,
    cameraHeight: 3.6,
    cameraLag: 0.82,
    fovBase: 65,
    fovPunch: 28,
    aimAssistDeg: 5.0,
  },
  heavy: {
    preset: 'heavy',
    pitchSensitivity: 1.4,
    yawSensitivity: 1.25,
    cruiseSpeed: 48,
    boostSpeed: 118,
    brakeSpeed: 20,
    bankStrength: 0.82,
    autoLevelStrength: 1.75,
    cameraDistance: 17.8,
    cameraHeight: 4.8,
    cameraLag: 0.5,
    fovBase: 60,
    fovPunch: 18,
    aimAssistDeg: 9.5,
  },
};

export function createDefaultTuning(): FlightTuning {
  return {
    ...FLIGHT_PRESETS.starfox,
    arena: 'orbital',
    invertY: false,
    sFoilAutoOpen: true,
    graphicsQuality: 'high',
    audioEnabled: true,
    hapticsEnabled: true,
    mechanics: { ...DEFAULT_MECHANICS },
  };
}

export function applyPreset(tuning: FlightTuning, preset: FlightPresetId): FlightTuning {
  return {
    ...tuning,
    ...FLIGHT_PRESETS[preset],
  };
}
