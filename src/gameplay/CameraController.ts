import * as THREE from 'three';

export interface CameraKeyframe {
  target: THREE.Vector3;
  distance: number;
  polar: number;
  azimuth: number;
}

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

/**
 * Smooth mouse & keyboard orbital camera controller with smart contextual focus,
 * cinematic mission intro fly-ins, and impact camera shake.
 * - Left-drag, right-click drag, middle-click drag, or Arrow keys orbit around current target
 * - Scroll wheel or `-` / `=` (`+`) keys zoom smoothly
 * - Smooth lerp transitions when selecting trees or switching tools
 */
export class CameraController {
  public camera: THREE.PerspectiveCamera;
  private domElement: HTMLElement;

  private target = new THREE.Vector3(0, 5, 0);
  private desiredTarget = new THREE.Vector3(0, 5, 0);

  private azimuth = 0.72;
  private desiredAzimuth = 0.72;

  private polar = 1.18; // radians from +Y down (0.28..1.48)
  private desiredPolar = 1.18;

  private distance = 22;
  private desiredDistance = 22;

  private isOrbiting = false;
  private lastX = 0;
  private lastY = 0;

  /** Active touch pointers (pointer events) for two-finger orbit + pinch zoom. */
  private activeTouches = new Map<number, { x: number; y: number }>();
  private touchNav = false;
  private touchCentroid = { x: 0, y: 0 };
  private touchPinchSpan = 0;
  private onMultiTouchBegin: (() => void) | null = null;

  private shakeMagnitude = 0;
  private autoRotateSpeed = 0;

  private intro: {
    keyframes: CameraKeyframe[];
    elapsed: number;
    duration: number;
    onComplete?: () => void;
  } | null = null;

  private keyboardEnabled = false;
  /** Felling replay owns the lens; orbit, zoom, and keys wait until it ends. */
  private inputLocked = false;
  private heldKeys = new Set<'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown' | 'ZoomIn' | 'ZoomOut'>();
  /** World height of the ground at a point. Keeps the lens above hillsides. */
  private groundHeight: ((x: number, z: number) => number) | null = null;
  /** Look-dev captures can pin the lens so orbit clamps do not hide the sky. */
  private debugHold = false;

  constructor(camera: THREE.PerspectiveCamera, domElement: HTMLElement) {
    this.camera = camera;
    this.domElement = domElement;
    this.bindEvents();
    this.applyImmediate();
  }

  private bindEvents(): void {
    this.domElement.addEventListener('contextmenu', (e) => e.preventDefault());

    this.domElement.addEventListener('pointerdown', (e) => {
      if (this.inputLocked) return;

      if (e.pointerType === 'touch') {
        this.upsertTouchPointer(e);
        if (this.activeTouches.size >= 2) {
          if (this.intro) this.cancelIntro(false);
          const starting = !this.touchNav;
          this.beginTouchNav();
          if (starting) this.onMultiTouchBegin?.();
          e.preventDefault();
        }
        return;
      }

      if (e.button === 2 || e.button === 1 || (e.button === 0 && e.shiftKey)) {
        if (this.intro) this.cancelIntro(false);
        this.isOrbiting = true;
        this.lastX = e.clientX;
        this.lastY = e.clientY;
        this.domElement.style.cursor = 'grabbing';
      }
    });

    window.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch' && this.activeTouches.has(e.pointerId)) {
        this.upsertTouchPointer(e);
        if (this.activeTouches.size >= 2) {
          this.applyTouchNav();
          e.preventDefault();
        }
        return;
      }

      if (!this.isOrbiting) return;
      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;

      this.desiredAzimuth -= dx * 0.0068;
      this.desiredPolar = THREE.MathUtils.clamp(this.desiredPolar - dy * 0.0052, 0.28, 1.46);
    });

    const endPointer = (e: PointerEvent): void => {
      if (e.pointerType === 'touch') {
        const wasNav = this.touchNav;
        this.activeTouches.delete(e.pointerId);
        if (this.activeTouches.size < 2) {
          this.touchNav = false;
          this.touchPinchSpan = 0;
        } else if (wasNav) {
          this.beginTouchNav();
        }
        return;
      }

      if (this.isOrbiting) {
        this.isOrbiting = false;
        this.domElement.style.cursor = '';
      }
    };

    window.addEventListener('pointerup', endPointer);
    window.addEventListener('pointercancel', endPointer);

    this.domElement.addEventListener(
      'touchmove',
      (e) => {
        if (this.touchNav || this.activeTouches.size >= 2) {
          e.preventDefault();
        }
      },
      { passive: false }
    );

    this.domElement.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        if (this.inputLocked) return;
        if (this.intro) this.cancelIntro(false);
        const delta = e.ctrlKey ? e.deltaY * 0.018 : Math.sign(e.deltaY) * 0.11;
        const factor = e.ctrlKey ? Math.exp(-delta) : 1 + delta;
        this.desiredDistance = THREE.MathUtils.clamp(this.desiredDistance * factor, 6.5, 76);
      },
      { passive: false }
    );

    const resolveCameraKey = (
      e: KeyboardEvent
    ): 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown' | 'ZoomIn' | 'ZoomOut' | null => {
      if (e.key === 'ArrowLeft') return 'ArrowLeft';
      if (e.key === 'ArrowRight') return 'ArrowRight';
      if (e.key === 'ArrowUp') return 'ArrowUp';
      if (e.key === 'ArrowDown') return 'ArrowDown';
      if (e.code === 'Equal' || e.code === 'NumpadAdd' || e.key === '=' || e.key === '+') {
        return 'ZoomIn';
      }
      if (e.code === 'Minus' || e.code === 'NumpadSubtract' || e.key === '-' || e.key === '_') {
        return 'ZoomOut';
      }
      return null;
    };

    window.addEventListener('keydown', (e) => {
      if (!this.keyboardEnabled || e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      const camKey = resolveCameraKey(e);
      if (!camKey) return;
      if (this.inputLocked) return;

      e.preventDefault();
      if (this.intro) this.cancelIntro(false);
      if (!e.repeat && !this.heldKeys.has(camKey)) {
        // Immediate subtle nudge so quick single taps feel crisp & responsive
        if (camKey === 'ArrowLeft') this.desiredAzimuth += 0.06;
        else if (camKey === 'ArrowRight') this.desiredAzimuth -= 0.06;
        else if (camKey === 'ArrowUp') {
          this.desiredPolar = THREE.MathUtils.clamp(this.desiredPolar - 0.04, 0.28, 1.46);
        } else if (camKey === 'ArrowDown') {
          this.desiredPolar = THREE.MathUtils.clamp(this.desiredPolar + 0.04, 0.28, 1.46);
        } else if (camKey === 'ZoomIn') {
          this.desiredDistance = THREE.MathUtils.clamp(this.desiredDistance * 0.93, 6.5, 76);
        } else if (camKey === 'ZoomOut') {
          this.desiredDistance = THREE.MathUtils.clamp(this.desiredDistance * 1.075, 6.5, 76);
        }
      }
      this.heldKeys.add(camKey);
    });

    window.addEventListener('keyup', (e) => {
      const camKey = resolveCameraKey(e);
      if (camKey) {
        this.heldKeys.delete(camKey);
      }
    });

    window.addEventListener('blur', () => {
      this.heldKeys.clear();
      this.activeTouches.clear();
      this.touchNav = false;
      this.touchPinchSpan = 0;
    });

    // Block iOS Safari page-level pinch zoom (viewport meta is not always enough).
    const blockGesture = (e: Event) => e.preventDefault();
    document.addEventListener('gesturestart', blockGesture, { passive: false });
    document.addEventListener('gesturechange', blockGesture, { passive: false });
    document.addEventListener('gestureend', blockGesture, { passive: false });
  }

  public setKeyboardEnabled(enabled: boolean): void {
    this.keyboardEnabled = enabled;
    if (!enabled) {
      this.heldKeys.clear();
    }
  }

  public setInputLocked(locked: boolean): void {
    this.inputLocked = locked;
    if (locked) {
      this.isOrbiting = false;
      this.heldKeys.clear();
      this.domElement.style.cursor = '';
    }
  }

  public isInputLocked(): boolean {
    return this.inputLocked;
  }

  public setMultiTouchBeginListener(listener: (() => void) | null): void {
    this.onMultiTouchBegin = listener;
  }

  public getActiveTouchCount(): number {
    return this.activeTouches.size;
  }

  public isMultiTouchNavigating(): boolean {
    return this.touchNav && this.activeTouches.size >= 2;
  }

  public isUserOrbiting(): boolean {
    return this.isOrbiting || this.isMultiTouchNavigating();
  }

  /** Left-button drag orbit. The caller decides when a press has become a drag. */
  public beginDragOrbit(clientX: number, clientY: number): void {
    if (this.inputLocked) return;
    if (this.intro) this.cancelIntro(false);
    this.isOrbiting = true;
    this.lastX = clientX;
    this.lastY = clientY;
    this.domElement.style.cursor = 'grabbing';
  }

  private upsertTouchPointer(e: PointerEvent): void {
    this.activeTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }

  private touchPair(): [{ x: number; y: number }, { x: number; y: number }] | null {
    const pts = Array.from(this.activeTouches.values());
    if (pts.length < 2) return null;
    return [pts[0], pts[1]];
  }

  private beginTouchNav(): void {
    const pair = this.touchPair();
    if (!pair) return;
    const [a, b] = pair;
    this.touchNav = true;
    this.touchCentroid.x = (a.x + b.x) * 0.5;
    this.touchCentroid.y = (a.y + b.y) * 0.5;
    this.touchPinchSpan = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  }

  private applyTouchNav(): void {
    const pair = this.touchPair();
    if (!pair) return;
    const [a, b] = pair;
    const cx = (a.x + b.x) * 0.5;
    const cy = (a.y + b.y) * 0.5;
    const span = Math.hypot(b.x - a.x, b.y - a.y) || 1;

    if (this.touchNav && this.touchPinchSpan > 0) {
      const dx = cx - this.touchCentroid.x;
      const dy = cy - this.touchCentroid.y;
      this.desiredAzimuth -= dx * 0.0068;
      this.desiredPolar = THREE.MathUtils.clamp(this.desiredPolar - dy * 0.0052, 0.28, 1.46);

      const pinchRatio = span / this.touchPinchSpan;
      if (Math.abs(pinchRatio - 1) > 0.004) {
        this.desiredDistance = THREE.MathUtils.clamp(this.desiredDistance / pinchRatio, 6.5, 76);
      }
    }

    this.touchCentroid.x = cx;
    this.touchCentroid.y = cy;
    this.touchPinchSpan = span;
  }

  public setAutoRotate(speed: number): void {
    this.autoRotateSpeed = speed;
    if (speed !== 0 && this.intro) {
      this.intro = null;
    }
  }

  public isIntroPlaying(): boolean {
    return this.intro !== null;
  }

  public playIntro(
    keyframes: CameraKeyframe[],
    durationSeconds: number,
    onComplete?: () => void
  ): void {
    if (keyframes.length < 2 || durationSeconds <= 0) {
      const end = keyframes[keyframes.length - 1];
      if (end) {
        this.focusOn(end.target, end.distance, end.polar, end.azimuth);
        this.applyImmediate();
      }
      onComplete?.();
      return;
    }

    const cloned = keyframes.map((k) => ({
      target: k.target.clone(),
      distance: k.distance,
      polar: THREE.MathUtils.clamp(k.polar, 0.3, 1.46),
      azimuth: k.azimuth,
    }));

    this.intro = {
      keyframes: cloned,
      elapsed: 0,
      duration: durationSeconds,
      onComplete,
    };

    // Place camera immediately at the opening keyframe
    const start = cloned[0];
    this.target.copy(start.target);
    this.desiredTarget.copy(start.target);
    this.distance = start.distance;
    this.desiredDistance = THREE.MathUtils.clamp(start.distance, 6.5, 76);
    this.polar = start.polar;
    this.desiredPolar = start.polar;
    this.azimuth = start.azimuth;
    this.desiredAzimuth = start.azimuth;
    this.updateCameraTransform();
  }

  public cancelIntro(glideToEnd: boolean): void {
    if (!this.intro) return;
    const { keyframes, onComplete } = this.intro;
    this.intro = null;
    if (glideToEnd) {
      const end = keyframes[keyframes.length - 1];
      this.desiredTarget.copy(end.target);
      this.desiredDistance = THREE.MathUtils.clamp(end.distance, 6.5, 76);
      this.desiredPolar = THREE.MathUtils.clamp(end.polar, 0.28, 1.46);
      const diff = Math.atan2(
        Math.sin(end.azimuth - this.azimuth),
        Math.cos(end.azimuth - this.azimuth)
      );
      this.desiredAzimuth = this.azimuth + diff;
    } else {
      this.desiredTarget.copy(this.target);
      this.desiredDistance = THREE.MathUtils.clamp(this.distance, 6.5, 76);
      this.desiredPolar = THREE.MathUtils.clamp(this.polar, 0.28, 1.46);
      this.desiredAzimuth = this.azimuth;
    }
    onComplete?.();
  }

  public focusOn(
    point: THREE.Vector3,
    distance?: number,
    polar?: number,
    azimuth?: number
  ): void {
    if (this.intro) {
      const cb = this.intro.onComplete;
      this.intro = null;
      cb?.();
    }
    this.debugHold = false;
    this.desiredTarget.copy(point);
    if (distance !== undefined) this.desiredDistance = THREE.MathUtils.clamp(distance, 6.5, 76);
    if (polar !== undefined) this.desiredPolar = THREE.MathUtils.clamp(polar, 0.28, 1.46);
    if (azimuth !== undefined) {
      // Shortest angular path
      const diff = Math.atan2(
        Math.sin(azimuth - this.desiredAzimuth),
        Math.cos(azimuth - this.desiredAzimuth)
      );
      this.desiredAzimuth += diff;
    }
  }

  public orbitStep(deltaAzimuth: number): void {
    if (this.inputLocked) return;
    if (this.intro) this.cancelIntro(false);
    this.desiredAzimuth += deltaAzimuth;
  }

  public triggerShake(amount: number): void {
    this.shakeMagnitude = Math.max(this.shakeMagnitude, amount);
  }

  public getAzimuthDeg(): number {
    return ((this.azimuth * 180) / Math.PI) % 360;
  }

  public getTarget(): THREE.Vector3 {
    return this.target;
  }

  /** Sample the active site's terrain so orbit and zoom cannot pass through a slope. */
  public setGroundHeight(sample: ((x: number, z: number) => number) | null): void {
    this.groundHeight = sample;
  }

  /** Lowest lens height that stays clear of the slope under and just in front of the camera. */
  private minCameraY(x: number, z: number): number {
    const sample = this.groundHeight;
    if (!sample) return 1.2;
    const clearance = 1.55;
    const reach = 1.8;
    let top = sample(x, z);
    top = Math.max(top, sample(x + reach, z), sample(x - reach, z), sample(x, z + reach), sample(x, z - reach));
    const dx = this.target.x - x;
    const dz = this.target.z - z;
    const span = Math.hypot(dx, dz);
    if (span > 0.2) {
      const ahead = Math.min(2.4, span * 0.35);
      top = Math.max(top, sample(x + (dx / span) * ahead, z + (dz / span) * ahead));
    }
    return top + clearance;
  }

  public applyImmediate(): void {
    this.debugHold = false;
    this.target.copy(this.desiredTarget);
    this.azimuth = this.desiredAzimuth;
    this.polar = this.desiredPolar;
    this.distance = this.desiredDistance;
    this.updateCameraTransform();
  }

  public debugLookAt(
    px: number,
    py: number,
    pz: number,
    tx: number,
    ty: number,
    tz: number
  ): void {
    this.cancelIntro(false);
    this.debugHold = true;
    this.camera.position.set(px, py, pz);
    this.camera.lookAt(tx, ty, tz);
    this.camera.updateMatrixWorld();
  }

  public update(dt: number): void {
    if (this.debugHold) return;
    if (this.intro) {
      this.intro.elapsed += dt;
      const u = THREE.MathUtils.clamp(this.intro.elapsed / this.intro.duration, 0, 1);
      // Immediate gentle glide-in with a soft, cinematic ease-out landing
      const smooth = u * u * (3 - 2 * u);
      const easeOut = 1 - Math.pow(1 - u, 2.2);
      const t = smooth * 0.65 + easeOut * 0.35;

      const ks = this.intro.keyframes;
      const segCount = ks.length - 1;
      const scaled = t * segCount;
      const idx = Math.min(segCount - 1, Math.floor(scaled));
      const localT = scaled - idx;

      const k0 = ks[Math.max(0, idx - 1)];
      const k1 = ks[idx];
      const k2 = ks[Math.min(segCount, idx + 1)];
      const k3 = ks[Math.min(segCount, idx + 2)];

      this.target.set(
        catmullRom(k0.target.x, k1.target.x, k2.target.x, k3.target.x, localT),
        catmullRom(k0.target.y, k1.target.y, k2.target.y, k3.target.y, localT),
        catmullRom(k0.target.z, k1.target.z, k2.target.z, k3.target.z, localT)
      );
      this.distance = THREE.MathUtils.clamp(
        catmullRom(k0.distance, k1.distance, k2.distance, k3.distance, localT),
        6.5,
        62
      );
      this.polar = THREE.MathUtils.clamp(
        catmullRom(k0.polar, k1.polar, k2.polar, k3.polar, localT),
        0.3,
        1.46
      );
      this.azimuth = catmullRom(k0.azimuth, k1.azimuth, k2.azimuth, k3.azimuth, localT);

      this.desiredTarget.copy(this.target);
      this.desiredDistance = THREE.MathUtils.clamp(this.distance, 6.5, 76);
      this.desiredPolar = this.polar;
      this.desiredAzimuth = this.azimuth;

      if (u >= 1) {
        const end = ks[ks.length - 1];
        const cb = this.intro.onComplete;
        this.intro = null;
        this.target.copy(end.target);
        this.desiredTarget.copy(end.target);
        this.distance = THREE.MathUtils.clamp(end.distance, 6.5, 76);
        this.desiredDistance = this.distance;
        this.polar = THREE.MathUtils.clamp(end.polar, 0.28, 1.46);
        this.desiredPolar = this.polar;
        this.azimuth = end.azimuth;
        this.desiredAzimuth = end.azimuth;
        cb?.();
      }

      this.updateCameraTransform();
      return;
    }

    if (this.keyboardEnabled && this.heldKeys.size > 0) {
      const orbitSpeed = 1.65; // rad/sec
      const pitchSpeed = 1.15; // rad/sec
      const zoomSpeed = 1.45;  // log-distance/sec

      if (this.heldKeys.has('ArrowLeft')) this.desiredAzimuth += orbitSpeed * dt;
      if (this.heldKeys.has('ArrowRight')) this.desiredAzimuth -= orbitSpeed * dt;
      if (this.heldKeys.has('ArrowUp')) {
        this.desiredPolar = THREE.MathUtils.clamp(this.desiredPolar - pitchSpeed * dt, 0.28, 1.46);
      }
      if (this.heldKeys.has('ArrowDown')) {
        this.desiredPolar = THREE.MathUtils.clamp(this.desiredPolar + pitchSpeed * dt, 0.28, 1.46);
      }
      if (this.heldKeys.has('ZoomIn')) {
        this.desiredDistance = THREE.MathUtils.clamp(
          this.desiredDistance * Math.exp(-zoomSpeed * dt),
          6.5,
          76
        );
      }
      if (this.heldKeys.has('ZoomOut')) {
        this.desiredDistance = THREE.MathUtils.clamp(
          this.desiredDistance * Math.exp(zoomSpeed * dt),
          6.5,
          76
        );
      }
    } else if (this.autoRotateSpeed !== 0 && !this.isOrbiting) {
      this.desiredAzimuth += this.autoRotateSpeed * dt;
    }

    const damp = 1 - Math.exp(-7.5 * dt);
    this.target.lerp(this.desiredTarget, damp);
    this.azimuth = THREE.MathUtils.lerp(this.azimuth, this.desiredAzimuth, damp);
    this.polar = THREE.MathUtils.lerp(this.polar, this.desiredPolar, damp);
    this.distance = THREE.MathUtils.lerp(this.distance, this.desiredDistance, damp);

    if (this.shakeMagnitude > 0.001) {
      this.shakeMagnitude *= Math.exp(-5.5 * dt);
    } else {
      this.shakeMagnitude = 0;
    }

    this.updateCameraTransform();
  }

  private updateCameraTransform(): void {
    const sinP = Math.sin(this.polar);
    const cosP = Math.cos(this.polar);

    const camX = this.target.x + this.distance * sinP * Math.cos(this.azimuth);
    const camY = this.target.y + this.distance * cosP;
    const camZ = this.target.z + this.distance * sinP * Math.sin(this.azimuth);

    const sx = (Math.random() - 0.5) * this.shakeMagnitude;
    const sy = (Math.random() - 0.5) * this.shakeMagnitude;
    const sz = (Math.random() - 0.5) * this.shakeMagnitude;

    const x = camX + sx;
    const z = camZ + sz;
    const y = Math.max(camY + sy, this.minCameraY(x, z));
    this.camera.position.set(x, y, z);
    this.camera.lookAt(this.target.x, this.target.y, this.target.z);
  }
}
