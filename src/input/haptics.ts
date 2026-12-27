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
  | 'kill'
  | 'rwrAlarm'
  | 'evade';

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
  rwrAlarm: [18, 35, 18],
  evade: [26, 20, 38],
};

/**
 * Lightweight cross-platform mobile haptics:
 * - Android / standard browsers: uses navigator.vibrate() with tuned impulse patterns.
 * - iOS 17.4+ / iOS 18+ Safari & installed Home Screen PWAs: triggers native Taptic Engine micro-clicks
 *   via an in-viewport <input id="wing-ios-haptic" type="checkbox" switch> + sibling <label for="wing-ios-haptic">
 *   toggled synchronously during user touch gestures.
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
    if (
      now - this.lastFireTime < minInterval &&
      event !== 'lockAcquired' &&
      event !== 'kill' &&
      event !== 'evade'
    ) {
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

  private lastGestureTapAt = 0;

  /** Call synchronously inside touchstart/touchend & click for crisp iOS Taptic Engine feedback. */
  public gestureTap(): void {
    if (!this.enabled) return;
    const now = performance.now();
    if (now - this.lastGestureTapAt < 38) return;
    this.lastGestureTapAt = now;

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
    if (this.iosSwitchLabel || typeof document === 'undefined' || !document.body) return;

    const existingInput = document.getElementById('wing-ios-haptic');
    const existingLabel = document.querySelector<HTMLLabelElement>('label[for="wing-ios-haptic"]');
    if (existingInput && existingLabel) {
      this.iosSwitchLabel = existingLabel;
      return;
    }

    // Keep native UISwitch unclipped and painted in-viewport (never display:none, visibility:hidden,
    // overflow:hidden 1px, or zIndex:-1) so iOS 17.4+/18+ WebKit instantiates its Taptic Engine generator.
    const container = document.createElement('div');
    container.setAttribute('aria-hidden', 'true');
    container.style.position = 'fixed';
    container.style.left = '0';
    container.style.top = '0';
    container.style.opacity = '0.005';
    container.style.pointerEvents = 'none';
    container.style.zIndex = '1';

    const input = document.createElement('input');
    input.id = 'wing-ios-haptic';
    input.type = 'checkbox';
    input.setAttribute('switch', '');
    input.tabIndex = -1;
    input.setAttribute('aria-hidden', 'true');
    input.style.pointerEvents = 'none';

    const label = document.createElement('label');
    label.htmlFor = 'wing-ios-haptic';
    label.setAttribute('aria-hidden', 'true');
    label.style.pointerEvents = 'none';

    container.appendChild(input);
    container.appendChild(label);
    document.body.appendChild(container);
    this.iosSwitchLabel = label;
  }

  private triggerIOSTaptic(): void {
    if (!this.iosSwitchLabel && typeof document !== 'undefined') {
      this.mountIOSTapticBridge();
    }
    if (!this.iosSwitchLabel) return;
    try {
      this.iosSwitchLabel.click();
    } catch {
      // Ignore if browser blocks synthetic click outside gesture
    }
  }
}
