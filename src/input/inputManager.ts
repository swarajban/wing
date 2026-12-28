import type { ControlInput, SpecialWeaponType, TouchControlElements } from '../types';
import type { HapticsEngine } from './haptics';

const STICK_MAX_RADIUS = 52;
const DOUBLE_TAP_GUARD_MS = 320;

type HoldAction = 'firePrimary' | 'holdMissile' | 'fireSpecial' | 'boost' | 'drift';

interface ListenerCleanup {
  target: EventTarget;
  type: string;
  listener: EventListener;
  options?: AddEventListenerOptions | boolean;
}

export class InputManager {
  // Keyboard state
  private readonly keysDown = new Set<string>();

  // Mouse fire state (desktop left-click = primary, right-click = active special)
  private mouseFirePrimary = false;
  private mouseFirePrimaryPointerId: number | null = null;
  private mouseFireSpecial = false;
  private mouseFireSpecialPointerId: number | null = null;

  // Floating touch thumbstick state
  private stickPointerId: number | null = null;
  private stickOriginX = 0;
  private stickOriginY = 0;
  private touchStickX = 0;
  private touchStickY = 0;

  // Multi-touch continuous hold buttons (tracked per pointerId)
  private readonly holdPointers: Record<HoldAction, Set<number>> = {
    firePrimary: new Set<number>(),
    holdMissile: new Set<number>(),
    fireSpecial: new Set<number>(),
    boost: new Set<number>(),
    drift: new Set<number>(),
  };
  private readonly oneShotPointerSets: Set<number>[] = [];

  // One-shot & edge triggers (cleared via consumeOneShots)
  private pendingFirePrimaryJustPressed = false;
  private pendingMissileJustReleased = false;
  private pendingFireSpecial = false;
  private pendingLoop = false;
  private pendingRoll = false;
  private pendingGridTime = false;
  private rollDir: -1 | 1 = 1;
  private lastAutoRollDir: -1 | 1 = -1;
  private pendingCycleSpecial = false;
  private pendingSelectSpecial: SpecialWeaponType | null = null;

  // iOS Safari double-tap zoom guard timestamp
  private lastTouchEndTime = 0;

  // UI & device state
  private tuningOpen = false;
  private detectedTouch = false;
  private touchElements: TouchControlElements | null = null;
  private haptics: HapticsEngine | null = null;

  private readonly globalListeners: ListenerCleanup[] = [];
  private readonly touchListeners: ListenerCleanup[] = [];

  public constructor() {
    this.detectedTouch = this.detectInitialTouchSupport();
    this.bindGlobalListeners();
  }

  public setHaptics(haptics: HapticsEngine | null): void {
    this.haptics = haptics;
  }

  public bindTouchControls(elements: TouchControlElements): void {
    this.unbindTouchListeners();
    this.resetTouchState();
    this.touchElements = elements;

    // Bind dynamic floating left thumbstick
    this.bindThumbstick(elements);

    // Bind continuous hold buttons (with crisp edge triggers for Vent, Swarm release, and Special)
    this.bindHoldButton(elements.fireBtn, 'firePrimary', {
      onPress: () => {
        this.pendingFirePrimaryJustPressed = true;
      },
    });
    this.bindHoldButton(elements.missileBtn, 'holdMissile', {
      onReleaseAll: () => {
        if (!this.tuningOpen && !this.keysDown.has('KeyF')) {
          this.pendingMissileJustReleased = true;
        }
      },
    });
    this.bindHoldButton(elements.specialBtn, 'fireSpecial', {
      onPress: () => {
        this.pendingFireSpecial = true;
      },
    });
    this.bindHoldButton(elements.boostBtn, 'boost');
    this.bindHoldButton(elements.driftBtn, 'drift');

    // Bind one-shot maneuver, Grid-Time & special selector buttons
    this.bindOneShotButton(elements.loopBtn, () => {
      this.pendingLoop = true;
    });
    this.bindOneShotButton(elements.rollBtn, () => {
      this.triggerRollWithDirection();
    });
    this.bindOneShotButton(elements.gridBtn, () => {
      this.pendingGridTime = true;
    });
    this.bindOneShotButton(elements.specialLimpetBtn, () => {
      this.pendingSelectSpecial = 'limpet';
    });
    this.bindOneShotButton(elements.specialEmpBtn, () => {
      this.pendingSelectSpecial = 'emp';
    });
    this.bindOneShotButton(elements.specialBombBtn, () => {
      this.pendingSelectSpecial = 'bomb';
    });
  }

  public getInput(): ControlInput {
    if (this.tuningOpen) {
      return {
        stickX: 0,
        stickY: 0,
        firePrimary: false,
        firePrimaryJustPressed: false,
        holdMissile: false,
        missileJustReleased: false,
        fireSpecial: false,
        boost: false,
        brake: false,
        drift: false,
        triggerLoop: false,
        triggerRoll: false,
        triggerGridTime: false,
        rollDir: this.rollDir,
        selectSpecial: null,
        cycleSpecial: false,
      };
    }

    // Keyboard axes: stickX (-1 left / +1 right), stickY (+1 UP / -1 DOWN)
    let kbX = 0;
    let kbY = 0;
    if (this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft')) kbX -= 1;
    if (this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight')) kbX += 1;
    if (this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp')) kbY += 1;
    if (this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown')) kbY -= 1;

    // Normalize diagonal keyboard input onto the unit circle
    if (kbX !== 0 && kbY !== 0) {
      const invSqrt2 = Math.SQRT1_2;
      kbX *= invSqrt2;
      kbY *= invSqrt2;
    }

    // Combine touch stick and keyboard seamlessly
    let stickX: number;
    let stickY: number;
    if (this.stickPointerId !== null) {
      stickX = Math.max(-1, Math.min(1, this.touchStickX + kbX));
      stickY = Math.max(-1, Math.min(1, this.touchStickY + kbY));
    } else {
      stickX = kbX;
      stickY = kbY;
    }

    const kbFirePrimary = this.keysDown.has('Space');
    const kbHoldMissile = this.keysDown.has('KeyF');
    const kbFireSpecial = this.keysDown.has('KeyV');
    const kbBoost = this.keysDown.has('ShiftLeft') || this.keysDown.has('ShiftRight');
    const kbDriftOrBrake =
      this.keysDown.has('KeyC') ||
      this.keysDown.has('ControlLeft') ||
      this.keysDown.has('ControlRight') ||
      this.keysDown.has('KeyX');
    const touchDrift = this.holdPointers.drift.size > 0;

    return {
      stickX,
      stickY,
      firePrimary: kbFirePrimary || this.mouseFirePrimary || this.holdPointers.firePrimary.size > 0,
      firePrimaryJustPressed: this.pendingFirePrimaryJustPressed,
      holdMissile: kbHoldMissile || this.holdPointers.holdMissile.size > 0,
      missileJustReleased: this.pendingMissileJustReleased,
      fireSpecial:
        this.pendingFireSpecial ||
        kbFireSpecial ||
        this.mouseFireSpecial ||
        this.holdPointers.fireSpecial.size > 0,
      boost: kbBoost || this.holdPointers.boost.size > 0,
      brake: kbDriftOrBrake || touchDrift,
      drift: kbDriftOrBrake || touchDrift,
      triggerLoop: this.pendingLoop,
      triggerRoll: this.pendingRoll,
      triggerGridTime: this.pendingGridTime,
      rollDir: this.rollDir,
      selectSpecial: this.pendingSelectSpecial,
      cycleSpecial: this.pendingCycleSpecial,
    };
  }

  public consumeOneShots(): void {
    this.pendingFirePrimaryJustPressed = false;
    this.pendingMissileJustReleased = false;
    this.pendingFireSpecial = false;
    this.pendingLoop = false;
    this.pendingRoll = false;
    this.pendingGridTime = false;
    this.pendingCycleSpecial = false;
    this.pendingSelectSpecial = null;
  }

  public setTuningOpen(open: boolean): void {
    this.tuningOpen = open;
    if (open) {
      this.clearAllActiveInputs();
    }
  }

  public isTouchDevice(): boolean {
    return this.detectedTouch;
  }

  public destroy(): void {
    this.unbindTouchListeners();
    this.unbindGlobalListeners();
    this.clearAllActiveInputs();
    this.touchElements = null;
  }

  private detectInitialTouchSupport(): boolean {
    if (typeof window === 'undefined') return false;
    const hasTouch =
      'ontouchstart' in window ||
      (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0);
    const coarsePointer =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches;
    return hasTouch || coarsePointer;
  }

  private addGlobalListener(
    target: EventTarget,
    type: string,
    listener: EventListener,
    options?: AddEventListenerOptions | boolean,
  ): void {
    target.addEventListener(type, listener, options);
    this.globalListeners.push({ target, type, listener, options });
  }

  private addTouchListener(
    target: EventTarget,
    type: string,
    listener: EventListener,
    options?: AddEventListenerOptions | boolean,
  ): void {
    target.addEventListener(type, listener, options);
    this.touchListeners.push({ target, type, listener, options });
  }

  private unbindGlobalListeners(): void {
    for (const entry of this.globalListeners) {
      entry.target.removeEventListener(entry.type, entry.listener, entry.options);
    }
    this.globalListeners.length = 0;
  }

  private unbindTouchListeners(): void {
    for (const entry of this.touchListeners) {
      entry.target.removeEventListener(entry.type, entry.listener, entry.options);
    }
    this.touchListeners.length = 0;
    this.oneShotPointerSets.length = 0;
  }

  private isGameplayTouchElement(target: HTMLElement | null): boolean {
    if (!target) return false;
    if (target instanceof HTMLCanvasElement) return true;
    if (this.touchElements) {
      const el = this.touchElements;
      if (
        el.stickZone.contains(target) ||
        el.fireBtn.contains(target) ||
        el.missileBtn.contains(target) ||
        el.specialBtn.contains(target) ||
        el.boostBtn.contains(target) ||
        el.driftBtn.contains(target) ||
        el.loopBtn.contains(target) ||
        el.rollBtn.contains(target) ||
        el.gridBtn.contains(target) ||
        el.specialLimpetBtn.contains(target) ||
        el.specialEmpBtn.contains(target) ||
        el.specialBombBtn.contains(target)
      ) {
        return true;
      }
    }
    return Boolean(target.closest('.touch-controls, .touch-btn, .touch-stick-zone'));
  }

  private bindGlobalListeners(): void {
    const onKeyDown = (event: Event): void => {
      const e = event as KeyboardEvent;
      if (this.tuningOpen || this.isEditableTarget(e.target)) return;

      const code = e.code;

      if (
        code === 'Space' ||
        code === 'ArrowUp' ||
        code === 'ArrowDown' ||
        code === 'ArrowLeft' ||
        code === 'ArrowRight' ||
        code === 'Tab'
      ) {
        e.preventDefault();
      }

      this.keysDown.add(code);

      if (!e.repeat) {
        switch (code) {
          case 'Space':
            this.pendingFirePrimaryJustPressed = true;
            break;
          case 'KeyV':
            this.pendingFireSpecial = true;
            break;
          case 'KeyQ':
            this.pendingLoop = true;
            break;
          case 'KeyE':
            this.triggerRollWithDirection();
            break;
          case 'KeyG':
            this.pendingGridTime = true;
            break;
          case 'Digit1':
            this.pendingSelectSpecial = 'limpet';
            break;
          case 'Digit2':
            this.pendingSelectSpecial = 'emp';
            break;
          case 'Digit3':
            this.pendingSelectSpecial = 'bomb';
            break;
          case 'Tab':
            this.pendingCycleSpecial = true;
            break;
          default:
            break;
        }
      }
    };

    const onKeyUp = (event: Event): void => {
      const e = event as KeyboardEvent;
      const wasDown = this.keysDown.delete(e.code);
      if (
        wasDown &&
        e.code === 'KeyF' &&
        !this.tuningOpen &&
        this.holdPointers.holdMissile.size === 0
      ) {
        this.pendingMissileJustReleased = true;
      }
    };

    const onPointerDown = (event: Event): void => {
      const e = event as PointerEvent;
      if (e.pointerType === 'touch') {
        this.detectedTouch = true;
      }
      if (this.tuningOpen) return;
      if (e.pointerType === 'mouse' && e.target instanceof HTMLCanvasElement) {
        if (e.button === 0) {
          this.mouseFirePrimary = true;
          this.mouseFirePrimaryPointerId = e.pointerId;
          this.pendingFirePrimaryJustPressed = true;
        } else if (e.button === 2) {
          this.mouseFireSpecial = true;
          this.mouseFireSpecialPointerId = e.pointerId;
          this.pendingFireSpecial = true;
        }
      }
    };

    const onPointerUp = (event: Event): void => {
      const e = event as PointerEvent;
      if (
        this.mouseFirePrimaryPointerId !== null &&
        e.pointerId === this.mouseFirePrimaryPointerId
      ) {
        this.mouseFirePrimary = false;
        this.mouseFirePrimaryPointerId = null;
      }
      if (
        this.mouseFireSpecialPointerId !== null &&
        e.pointerId === this.mouseFireSpecialPointerId
      ) {
        this.mouseFireSpecial = false;
        this.mouseFireSpecialPointerId = null;
      }
    };

    const onCanvasContextMenu = (event: Event): void => {
      if (event.target instanceof HTMLCanvasElement) {
        event.preventDefault();
      }
    };

    // Bulletproof iOS Safari pinch-zoom & double-tap zoom prevention
    const preventDefaultEvent = (event: Event): void => {
      event.preventDefault();
    };

    const onAppTouchEndGuard = (event: Event): void => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target && target.closest('.tuning-drawer, .hud-title-overlay, .hud-end-overlay')) {
        return;
      }

      const now = performance.now();
      const isRapidTap = now - this.lastTouchEndTime < DOUBLE_TAP_GUARD_MS;
      this.lastTouchEndTime = now;

      if (!isRapidTap) return;

      const isTouchControl = this.isGameplayTouchElement(target);
      const isNativeClickable =
        target !== null &&
        Boolean(target.closest('button, a, input, select, textarea, label')) &&
        !isTouchControl;

      if (isTouchControl || !isNativeClickable) {
        event.preventDefault();
      }
    };

    const onBlur = (): void => {
      this.clearAllActiveInputs();
    };

    const onVisibilityChange = (): void => {
      if (document.hidden) {
        this.clearAllActiveInputs();
      }
    };

    this.addGlobalListener(window, 'keydown', onKeyDown, { passive: false });
    this.addGlobalListener(window, 'keyup', onKeyUp);
    this.addGlobalListener(window, 'pointerdown', onPointerDown);
    this.addGlobalListener(window, 'pointerup', onPointerUp);
    this.addGlobalListener(window, 'pointercancel', onPointerUp);
    this.addGlobalListener(window, 'contextmenu', onCanvasContextMenu, { passive: false });
    this.addGlobalListener(window, 'blur', onBlur);
    this.addGlobalListener(document, 'visibilitychange', onVisibilityChange);

    // iOS Safari gesture & dblclick zoom guards
    this.addGlobalListener(document, 'gesturestart', preventDefaultEvent, { passive: false });
    this.addGlobalListener(document, 'gesturechange', preventDefaultEvent, { passive: false });
    this.addGlobalListener(document, 'gestureend', preventDefaultEvent, { passive: false });
    this.addGlobalListener(document, 'dblclick', preventDefaultEvent, { passive: false });

    const appRoot = document.getElementById('app') ?? document;
    this.addGlobalListener(appRoot, 'touchend', onAppTouchEndGuard, { passive: false });
  }

  private bindThumbstick(elements: TouchControlElements): void {
    const { stickZone, stickBase, stickNub } = elements;

    const releaseStick = (pointerId: number): void => {
      if (this.stickPointerId !== pointerId) return;
      this.stickPointerId = null;
      this.touchStickX = 0;
      this.touchStickY = 0;

      stickZone.classList.remove('active');
      stickBase.classList.remove('active');
      stickBase.style.left = '';
      stickBase.style.top = '';
      stickBase.style.right = '';
      stickBase.style.bottom = '';
      stickBase.style.transform = '';

      stickNub.style.transition = 'translate 120ms ease-out';
      stickNub.style.translate = '0px 0px';
    };

    const onDown = (event: Event): void => {
      const e = event as PointerEvent;
      if (e.pointerType === 'touch') this.detectedTouch = true;
      if (this.tuningOpen) return;

      e.preventDefault();
      if (this.stickPointerId !== null) return;

      this.stickPointerId = e.pointerId;
      this.stickOriginX = e.clientX;
      this.stickOriginY = e.clientY;
      this.touchStickX = 0;
      this.touchStickY = 0;

      try {
        stickZone.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if synthetic event or unsupported capture
      }

      const rect = stickZone.getBoundingClientRect();
      const pad = Math.min(36, rect.width * 0.25, rect.height * 0.25);
      const localX = Math.max(pad, Math.min(rect.width - pad, e.clientX - rect.left));
      const localY = Math.max(pad, Math.min(rect.height - pad, e.clientY - rect.top));

      stickZone.classList.add('active');
      stickBase.classList.add('active');
      stickBase.style.right = 'auto';
      stickBase.style.bottom = 'auto';
      stickBase.style.left = `${localX.toFixed(1)}px`;
      stickBase.style.top = `${localY.toFixed(1)}px`;
      stickBase.style.transform = 'translate(-50%, -50%)';

      stickNub.style.transition = 'none';
      stickNub.style.translate = '0px 0px';
    };

    const onMove = (event: Event): void => {
      const e = event as PointerEvent;
      if (e.pointerId !== this.stickPointerId) return;
      e.preventDefault();

      const dx = e.clientX - this.stickOriginX;
      const dy = e.clientY - this.stickOriginY;
      const dist = Math.hypot(dx, dy);

      let clampedX = dx;
      let clampedY = dy;
      if (dist > STICK_MAX_RADIUS) {
        const scale = STICK_MAX_RADIUS / dist;
        clampedX = dx * scale;
        clampedY = dy * scale;
      }

      // Standardized: stickX (-1 left / +1 right), stickY (+1 UP / -1 DOWN)
      this.touchStickX = clampedX / STICK_MAX_RADIUS;
      this.touchStickY = -clampedY / STICK_MAX_RADIUS;

      stickNub.style.translate = `${clampedX.toFixed(1)}px ${clampedY.toFixed(1)}px`;
    };

    const onUp = (event: Event): void => {
      const e = event as PointerEvent;
      releaseStick(e.pointerId);
    };

    const suppressDefault = (event: Event): void => {
      event.preventDefault();
    };

    const onStickTouchStart = (): void => {
      if (this.tuningOpen) return;
      this.detectedTouch = true;
      this.haptics?.gestureTap();
    };

    this.addTouchListener(stickZone, 'touchstart', onStickTouchStart, { passive: true });
    this.addTouchListener(stickZone, 'pointerdown', onDown, { passive: false });
    this.addTouchListener(stickZone, 'pointermove', onMove, { passive: false });
    this.addTouchListener(stickZone, 'pointerup', onUp);
    this.addTouchListener(stickZone, 'pointercancel', onUp);
    this.addTouchListener(stickZone, 'lostpointercapture', onUp);
    this.addTouchListener(stickZone, 'contextmenu', suppressDefault, { passive: false });
  }

  private bindHoldButton(
    element: HTMLElement,
    action: HoldAction,
    callbacks?: { onPress?: () => void; onReleaseAll?: () => void },
  ): void {
    const pointerSet = this.holdPointers[action];

    const onDown = (event: Event): void => {
      const e = event as PointerEvent;
      if (e.pointerType === 'touch') this.detectedTouch = true;
      if (this.tuningOpen) return;

      const isIOS = this.haptics?.isIOSDevice() ?? false;
      // On iOS, let the browser complete the native tap on our transparent <label><input switch>
      // overlay (CSS touch-action: manipulation + user-select: none already blocks zoom/callout).
      if (!isIOS) {
        e.preventDefault();
      }
      e.stopPropagation();
      this.haptics?.gestureTap();
      pointerSet.add(e.pointerId);
      element.classList.add('active');
      callbacks?.onPress?.();

      if (!isIOS) {
        try {
          element.setPointerCapture(e.pointerId);
        } catch {
          // Ignore if capture is unavailable
        }
      }
    };

    const onUp = (event: Event): void => {
      const e = event as PointerEvent;
      if (!pointerSet.delete(e.pointerId)) return;
      if (pointerSet.size === 0) {
        element.classList.remove('active');
        if (action === 'holdMissile' && e.type === 'pointerup') {
          this.haptics?.gestureTap();
        }
        callbacks?.onReleaseAll?.();
      }
    };

    const onTouchTap = (): void => {
      if (this.tuningOpen) return;
      this.detectedTouch = true;
      this.haptics?.gestureTap();
    };

    const suppressDefault = (event: Event): void => {
      event.preventDefault();
    };

    this.addTouchListener(element, 'touchstart', onTouchTap, { passive: true });
    this.addTouchListener(element, 'touchend', onTouchTap, { passive: true });
    this.addTouchListener(element, 'pointerdown', onDown, { passive: false });
    this.addTouchListener(window, 'pointerup', onUp);
    this.addTouchListener(window, 'pointercancel', onUp);
    this.addTouchListener(element, 'lostpointercapture', onUp);
    this.addTouchListener(element, 'contextmenu', suppressDefault, { passive: false });
  }

  private bindOneShotButton(element: HTMLElement, onTrigger: () => void): void {
    const activePointers = new Set<number>();
    this.oneShotPointerSets.push(activePointers);

    const onDown = (event: Event): void => {
      const e = event as PointerEvent;
      if (e.pointerType === 'touch') this.detectedTouch = true;
      if (this.tuningOpen) return;

      const isIOS = this.haptics?.isIOSDevice() ?? false;
      if (!isIOS) {
        e.preventDefault();
      }
      e.stopPropagation();
      this.haptics?.gestureTap();
      activePointers.add(e.pointerId);
      element.classList.add('active');
      onTrigger();

      if (!isIOS) {
        try {
          element.setPointerCapture(e.pointerId);
        } catch {
          // Ignore if capture is unavailable
        }
      }
    };

    const onUp = (event: Event): void => {
      const e = event as PointerEvent;
      if (!activePointers.delete(e.pointerId)) return;
      if (activePointers.size === 0) {
        element.classList.remove('active');
      }
    };

    const onTouchTap = (): void => {
      if (this.tuningOpen) return;
      this.detectedTouch = true;
      this.haptics?.gestureTap();
    };

    const suppressDefault = (event: Event): void => {
      event.preventDefault();
    };

    this.addTouchListener(element, 'touchstart', onTouchTap, { passive: true });
    this.addTouchListener(element, 'touchend', onTouchTap, { passive: true });
    this.addTouchListener(element, 'pointerdown', onDown, { passive: false });
    this.addTouchListener(window, 'pointerup', onUp);
    this.addTouchListener(window, 'pointercancel', onUp);
    this.addTouchListener(element, 'lostpointercapture', onUp);
    this.addTouchListener(element, 'contextmenu', suppressDefault, { passive: false });
  }

  private triggerRollWithDirection(): void {
    let dirX = this.stickPointerId !== null ? this.touchStickX : 0;
    if (this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft')) dirX -= 1;
    if (this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight')) dirX += 1;

    if (dirX < -0.15) {
      this.rollDir = -1;
    } else if (dirX > 0.15) {
      this.rollDir = 1;
    } else {
      // Alternate roll direction on neutral taps for crisp left/right evasive weaving
      this.lastAutoRollDir = this.lastAutoRollDir === 1 ? -1 : 1;
      this.rollDir = this.lastAutoRollDir;
    }
    this.pendingRoll = true;
  }

  private resetTouchState(): void {
    this.stickPointerId = null;
    this.touchStickX = 0;
    this.touchStickY = 0;

    for (const key of Object.keys(this.holdPointers) as HoldAction[]) {
      this.holdPointers[key].clear();
    }
    for (const pointerSet of this.oneShotPointerSets) {
      pointerSet.clear();
    }

    if (this.touchElements) {
      const el = this.touchElements;
      el.stickZone.classList.remove('active');
      el.stickBase.classList.remove('active');
      el.stickBase.style.left = '';
      el.stickBase.style.top = '';
      el.stickBase.style.right = '';
      el.stickBase.style.bottom = '';
      el.stickBase.style.transform = '';
      el.stickNub.style.transition = '';
      el.stickNub.style.translate = '0px 0px';

      el.fireBtn.classList.remove('active');
      el.missileBtn.classList.remove('active');
      el.specialBtn.classList.remove('active');
      el.boostBtn.classList.remove('active');
      el.driftBtn.classList.remove('active');
      el.loopBtn.classList.remove('active');
      el.rollBtn.classList.remove('active');
      el.gridBtn.classList.remove('active');
      el.specialLimpetBtn.classList.remove('active');
      el.specialEmpBtn.classList.remove('active');
      el.specialBombBtn.classList.remove('active');
    }
  }

  private clearAllActiveInputs(): void {
    this.keysDown.clear();
    this.mouseFirePrimary = false;
    this.mouseFirePrimaryPointerId = null;
    this.mouseFireSpecial = false;
    this.mouseFireSpecialPointerId = null;
    this.consumeOneShots();
    this.resetTouchState();
  }

  private isEditableTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
  }
}
