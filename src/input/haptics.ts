export type HapticEvent =
  | 'tap'
  | 'laser'
  | 'lockTick'
  | 'lockAcquired'
  | 'missileLaunch'
  | 'missileImpact'
  | 'hit'
  | 'shieldBreak'
  | 'playerHit'
  | 'maneuver'
  | 'kill';

const VIBRATE_PATTERNS: Record<HapticEvent, number | number[]> = {
  tap: 8,
  laser: 5,
  lockTick: 9,
  lockAcquired: [16, 26, 28],
  missileLaunch: [20, 18, 12],
  missileImpact: [30, 22, 42],
  hit: 9,
  shieldBreak: [24, 20, 32],
  playerHit: [18, 16, 22],
  maneuver: 14,
  kill: [28, 22, 46],
};

/**
 * Lightweight cross-platform mobile haptics:
 * - Android / standard browsers: uses navigator.vibrate() with tuned impulse patterns.
 * - iOS 17.4+ Safari & installed Home Screen PWAs: triggers native Taptic Engine micro-clicks
 *   via a hidden <input type="checkbox" switch> toggled synchronously during user touch gestures.
 */
export class HapticsEngine {
  private enabled = true;
  private readonly canVibrate: boolean;
  private readonly isIOS: boolean;
  private iosSwitchLabel: HTMLLabelElement | null = null;
  private lastFireTime = 0;

  constructor() {
    this.canVibrate =
      typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
    this.isIOS =
      /iPad|iPhone|iPod/.test(ua) ||
      (typeof navigator !== 'undefined' &&
        navigator.platform === 'MacIntel' &&
        navigator.maxTouchPoints > 1);

    if (this.isIOS && typeof document !== 'undefined') {
      this.mountIOSTapticBridge();
    }
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  public pulse(event: HapticEvent): void {
    if (!this.enabled) return;

    const now = performance.now();
    // Gentle throttle for rapid-fire lasers so vibration feels crisp, never muddy
    const minInterval = event === 'laser' ? 75 : event === 'hit' ? 55 : 22;
    if (now - this.lastFireTime < minInterval && event !== 'lockAcquired' && event !== 'kill') {
      return;
    }
    this.lastFireTime = now;

    if (this.canVibrate) {
      try {
        navigator.vibrate(VIBRATE_PATTERNS[event]);
      } catch {
        // Ignore blocked vibrate calls before first user gesture
      }
      return;
    }

    if (this.isIOS) {
      this.triggerIOSTaptic();
    }
  }

  /** Call synchronously inside touch pointerdown/pointerup for crisp iOS Taptic Engine feedback. */
  public gestureTap(): void {
    if (!this.enabled) return;
    if (this.canVibrate) {
      try {
        navigator.vibrate(8);
      } catch {
        // Ignore
      }
      return;
    }
    if (this.isIOS) {
      this.triggerIOSTaptic();
    }
  }

  private mountIOSTapticBridge(): void {
    if (this.iosSwitchLabel) return;
    const label = document.createElement('label');
    label.setAttribute('aria-hidden', 'true');
    label.style.position = 'fixed';
    label.style.left = '-9999px';
    label.style.top = '-9999px';
    label.style.opacity = '0';
    label.style.pointerEvents = 'none';

    const input = document.createElement('input');
    input.type = 'checkbox';
    input.setAttribute('switch', '');
    label.appendChild(input);
    document.body.appendChild(label);
    this.iosSwitchLabel = label;
  }

  private triggerIOSTaptic(): void {
    if (!this.iosSwitchLabel) return;
    try {
      this.iosSwitchLabel.click();
    } catch {
      // Ignore if browser blocks synthetic click outside gesture
    }
  }
}
