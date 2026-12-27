export interface PWAState {
  isStandalone: boolean;
  isIOS: boolean;
  canInstallPrompt: boolean;
  canFullscreen: boolean;
  isFullscreen: boolean;
}

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface WakeLockSentinelLike {
  release(): Promise<void>;
}

export class PWAManager {
  private deferredPrompt: BeforeInstallPromptEvent | null = null;
  private wakeLock: WakeLockSentinelLike | null = null;
  private readonly listeners: Array<(state: PWAState) => void> = [];
  private activeFlight = false;

  constructor() {
    this.registerServiceWorker();
    this.bindEvents();
  }

  public getState(): PWAState {
    const nav = navigator as Navigator & { standalone?: boolean };
    const isStandalone =
      Boolean(nav.standalone) ||
      window.matchMedia('(display-mode: standalone)').matches ||
      window.matchMedia('(display-mode: fullscreen)').matches;

    const ua = navigator.userAgent || '';
    const isIOS =
      /iPad|iPhone|iPod/.test(ua) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

    const doc = document as Document & { webkitFullscreenElement?: Element | null };
    const el = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void>;
    };
    const canFullscreen =
      !isIOS &&
      typeof (el.requestFullscreen ?? el.webkitRequestFullscreen) === 'function' &&
      !isStandalone;
    const isFullscreen = Boolean(document.fullscreenElement ?? doc.webkitFullscreenElement);

    return {
      isStandalone,
      isIOS,
      canInstallPrompt: this.deferredPrompt !== null,
      canFullscreen,
      isFullscreen,
    };
  }

  public onChange(cb: (state: PWAState) => void): void {
    this.listeners.push(cb);
    cb(this.getState());
  }

  public async triggerInstall(): Promise<'prompted' | 'ios-guide' | 'unsupported'> {
    if (this.deferredPrompt) {
      const promptEvt = this.deferredPrompt;
      this.deferredPrompt = null;
      await promptEvt.prompt();
      await promptEvt.userChoice.catch(() => {});
      this.notify();
      return 'prompted';
    }
    if (this.getState().isIOS) {
      return 'ios-guide';
    }
    return 'unsupported';
  }

  public async toggleFullscreen(): Promise<void> {
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void>;
    };
    const el = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void>;
    };

    try {
      if (document.fullscreenElement || doc.webkitFullscreenElement) {
        if (document.exitFullscreen) {
          await document.exitFullscreen();
        } else if (doc.webkitExitFullscreen) {
          await doc.webkitExitFullscreen();
        }
      } else {
        if (el.requestFullscreen) {
          await el.requestFullscreen();
        } else if (el.webkitRequestFullscreen) {
          await el.webkitRequestFullscreen();
        }
        // Best-effort landscape orientation lock on Android/supported browsers
        const orient = screen.orientation as ScreenOrientation & {
          lock?: (mode: string) => Promise<void>;
        };
        if (orient && typeof orient.lock === 'function') {
          orient.lock('landscape').catch(() => {});
        }
      }
    } catch {
      // Ignore fullscreen rejection if user gesture requirements aren't met
    }
    this.notify();
  }

  public setFlightActive(active: boolean): void {
    this.activeFlight = active;
    if (active) {
      this.acquireWakeLock();
    } else {
      this.releaseWakeLock();
    }
  }

  private registerServiceWorker(): void {
    if ('serviceWorker' in navigator && window.location.protocol !== 'file:') {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js').catch(() => {});
      });
    }
  }

  private bindEvents(): void {
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.deferredPrompt = e as BeforeInstallPromptEvent;
      this.notify();
    });

    window.addEventListener('appinstalled', () => {
      this.deferredPrompt = null;
      this.notify();
    });

    document.addEventListener('fullscreenchange', () => this.notify());
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && this.activeFlight) {
        this.acquireWakeLock();
      }
    });
  }

  private async acquireWakeLock(): Promise<void> {
    const nav = navigator as Navigator & {
      wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> };
    };
    if (!nav.wakeLock || this.wakeLock) return;
    try {
      this.wakeLock = await nav.wakeLock.request('screen');
    } catch {
      // Wake lock unavailable or battery saver active
    }
  }

  private async releaseWakeLock(): Promise<void> {
    if (!this.wakeLock) return;
    try {
      await this.wakeLock.release();
    } catch {
      // Ignore release errors
    }
    this.wakeLock = null;
  }

  private notify(): void {
    const state = this.getState();
    for (let i = 0; i < this.listeners.length; i++) {
      this.listeners[i](state);
    }
  }
}
