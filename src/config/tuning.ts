import type { FlightPresetId, FlightTuning } from '../types';

export const FLIGHT_PRESETS: Record<FlightPresetId, Omit<FlightTuning, 'invertY' | 'sFoilAutoOpen' | 'graphicsQuality' | 'audioEnabled'>> = {
  starfox: {
    preset: 'starfox',
    pitchSensitivity: 2.25,
    yawSensitivity: 1.95,
    cruiseSpeed: 84,
    boostSpeed: 168,
    brakeSpeed: 36,
    bankStrength: 1.05,
    autoLevelStrength: 1.45,
    cameraDistance: 15.5,
    cameraHeight: 4.1,
    cameraLag: 0.62,
    fovBase: 64,
    fovPunch: 22,
    aimAssistDeg: 7.5,
  },
  rogue: {
    preset: 'rogue',
    pitchSensitivity: 1.85,
    yawSensitivity: 1.55,
    cruiseSpeed: 92,
    boostSpeed: 185,
    brakeSpeed: 40,
    bankStrength: 1.25,
    autoLevelStrength: 0.85,
    cameraDistance: 16.5,
    cameraHeight: 4.4,
    cameraLag: 0.72,
    fovBase: 62,
    fovPunch: 25,
    aimAssistDeg: 6.0,
  },
  ace: {
    preset: 'ace',
    pitchSensitivity: 2.55,
    yawSensitivity: 2.15,
    cruiseSpeed: 102,
    boostSpeed: 205,
    brakeSpeed: 34,
    bankStrength: 1.38,
    autoLevelStrength: 0.25,
    cameraDistance: 14.5,
    cameraHeight: 3.6,
    cameraLag: 0.82,
    fovBase: 66,
    fovPunch: 28,
    aimAssistDeg: 4.5,
  },
  heavy: {
    preset: 'heavy',
    pitchSensitivity: 1.45,
    yawSensitivity: 1.3,
    cruiseSpeed: 72,
    boostSpeed: 145,
    brakeSpeed: 28,
    bankStrength: 0.82,
    autoLevelStrength: 1.8,
    cameraDistance: 18.0,
    cameraHeight: 4.9,
    cameraLag: 0.5,
    fovBase: 60,
    fovPunch: 18,
    aimAssistDeg: 9.0,
  },
};

export function createDefaultTuning(): FlightTuning {
  return {
    ...FLIGHT_PRESETS.starfox,
    invertY: false,
    sFoilAutoOpen: true,
    graphicsQuality: 'high',
    audioEnabled: true,
  };
}

export function applyPreset(tuning: FlightTuning, preset: FlightPresetId): FlightTuning {
  return {
    ...tuning,
    ...FLIGHT_PRESETS[preset],
  };
}
