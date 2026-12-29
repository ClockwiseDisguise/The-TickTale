import * as THREE from 'three';
import type { Lobby3DEntryId } from './entries';
import { clamp01, cubicOut, sineInOut, type Ease } from './tween';
import { buildWheelGeometry, TILT, type WheelGeometryOptions } from './wheelGeometry';
import { bindWheelInteraction } from './wheelInteraction';

export type { WheelSceneEntrySlots } from './wheelGeometry';

const INTRO = {
  wheelAt: 0.34, wheelDur: 1.87, rise: 1.2,
  starAt: 1.72, starStep: 0.13, starDur: 0.88,
  axisAt: 0.35, axisDur: 0.8,
  iconAt: 1.39, iconStep: 0.09, iconDur: 0.58,
} as const;
const INTERACTIVE_AT = 3;
const ICON_ORBIT_SPEED = 0.06;
// Icons fade back in as the collapsed dial slides home; they finish just before the
// resetting mode hands control back at 2.5s.
const ICON_FADE_DELAY = 0.8;
const ICON_FADE_DURATION = 1.6;

export interface WheelSceneOptions extends WheelGeometryOptions {
  reducedMotion: boolean;
  drawInscription?: ((elapsed: number, inDetail: boolean) => void) | undefined;
  onHover(id: Lobby3DEntryId | null): void;
  onPick(id: Lobby3DEntryId): void;
  onReady(): void;
  onProgress(loaded: number, total: number): void;
  onError(): void;
}

export interface WheelScene {
  activate(id: Lobby3DEntryId): { x: number; y: number } | undefined;
  pushThrough(startMs: number, durationMs: number): void;
  reset(): void;
  destroy(): void;
}

type Mode = 'intro' | 'idle' | 'collapsing' | 'detail' | 'resetting';

interface Tween {
  from: number;
  to: number;
  start: number;
  duration: number;
  ease: Ease;
}

export function createWheelScene(host: HTMLElement, options: WheelSceneOptions): WheelScene {
  const { compact, reducedMotion } = options;
  const pixelRatio = Math.min(window.devicePixelRatio || 1, compact ? 1.25 : 2);
  // Opaque like the reference renderer: additive star halos would otherwise composite
  // onto the transparent canvas as dark squares.
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  const canvas = renderer.domElement;

  const disposables: { dispose(): void }[] = [];
  function track<T extends { dispose(): void }>(item: T): T {
    disposables.push(item);
    return item;
  }

  const baseCameraZ = compact ? 5.4 : 4.3;
  const camera = new THREE.PerspectiveCamera(compact ? 50 : 32, 1, 0.1, 100);
  camera.position.set(0, 0, baseCameraZ);

  const assets = new THREE.LoadingManager();
  const tweens = new Map<string, Tween>();
  let mode: Mode = 'intro';
  let modeAt = 0;
  let destroyed = false;
  let observer: ResizeObserver | undefined;
  let interaction: ReturnType<typeof bindWheelInteraction> | undefined;
  let wheel: ReturnType<typeof buildWheelGeometry>;
  try {
    renderer.setPixelRatio(pixelRatio);
    renderer.setClearColor(0x030a12, 1);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    canvas.className = 'lobby3d-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    host.appendChild(canvas);
    const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    wheel = buildWheelGeometry(options, { assets, pixelRatio, anisotropy, track });
    if (!compact) {
      interaction = bindWheelInteraction(canvas, camera, wheel.iconNodes, {
        reducedMotion, isIdle: () => mode === 'idle', onHover: options.onHover, onPick: options.onPick, setTween,
      });
    }
    observer = new ResizeObserver(resize);
    observer.observe(host);
    resize();
  } catch (error) {
    // React can only dispose a scene that finished constructing.
    destroy();
    throw error;
  }
  const { scene, skyMaterial, wheelRoot, galaxy, iconRoot, iconNodes } = wheel;
  const { starRings, twinkleMaterials, axisMaterial } = wheel.stars;
  const { circles, ringItems, decoFades, satellite, backing } = wheel.decorations;

  function setTween(key: string, from: number, to: number, duration: number, ease: Ease, now: number) {
    if (Math.abs(from - to) < 0.0001) {
      tweens.delete(key);
      return;
    }
    tweens.set(key, { from, to, start: now, duration: Math.max(0.0001, duration), ease });
  }

  function readTween(key: string, now: number, fallback: number) {
    const tween = tweens.get(key);
    if (!tween) return fallback;
    const progress = clamp01((now - tween.start) / tween.duration);
    if (progress >= 1) {
      tweens.delete(key);
      return tween.to;
    }
    return tween.from + (tween.to - tween.from) * tween.ease(progress);
  }

  function slideGalaxy(target: 'rest' | 'collapsed', now: number) {
    const duration = 2;
    if (!reducedMotion) {
      const tilt = target === 'rest' ? TILT : ([0, 0, 0] as const);
      setTween('galaxy.x', galaxy.rotation.x, tilt[0], duration, sineInOut, now);
      setTween('galaxy.y', galaxy.rotation.y, tilt[1], duration, sineInOut, now);
      setTween('galaxy.z', galaxy.rotation.z, tilt[2], duration, sineInOut, now);
      setTween('galaxy.depth', galaxy.position.z, target === 'rest' ? 0 : -2, duration, sineInOut, now);
    }
    starRings.forEach(({ material, baseOpacity }, index) => {
      setTween(`star.${index}`, material.uniforms.opacity.value, target === 'rest' ? baseOpacity : 0.05, duration, sineInOut, now);
    });
    decoFades.forEach((entry, index) => {
      setTween(`deco.${index}`, entry.material.opacity, target === 'rest' ? entry.baseOpacity : 0.2, duration, sineInOut, now);
    });
    setTween('axis', axisMaterial.uniforms.opacity.value, target === 'rest' ? 1 : 0, 1, sineInOut, now);
  }

  let start = 0;
  let last = 0;
  let orbitAngle = reducedMotion ? 4 * ICON_ORBIT_SPEED : 0;
  let extraSpeed = 1;
  let speedBurstUntil = -Infinity;
  let pulseStart: number | null = null;
  const centre = new THREE.Vector3();
  let push: { start: number; duration: number; from: THREE.Vector3 } | null = null;

  function pulseOffset(seconds: number) {
    if (seconds <= 0 || seconds >= 2) return 0;
    if (seconds < 1) return -2 * sineInOut(seconds);
    return -2 * (1 - sineInOut(seconds - 1));
  }

  function introEase(elapsed: number, delay: number, duration: number, ease: Ease = cubicOut) {
    return reducedMotion ? 1 : ease(clamp01((elapsed - delay) / duration));
  }

  function resize() {
    const width = Math.max(1, host.clientWidth);
    const height = Math.max(1, host.clientHeight);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    if (!compact) {
      const fit = Math.max(1, (16 / 9) / camera.aspect);
      camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(16)) * fit));
    }
    camera.updateProjectionMatrix();
  }

  function tick() {
    const now = performance.now() / 1000;
    const delta = Math.max(0, now - last);
    last = now;
    const elapsed = now - start;
    const introActive = mode === 'intro';

    if (mode === 'intro' && (reducedMotion || elapsed >= INTERACTIVE_AT)) mode = 'idle';
    if (mode === 'collapsing' && now - modeAt >= 2) mode = 'detail';
    if (mode === 'resetting' && now - modeAt >= 2.5) {
      mode = 'idle';
    }

    options.drawInscription?.(elapsed, mode === 'collapsing' || mode === 'detail');
    skyMaterial.uniforms.night!.value = introEase(elapsed, 1.15, 1.65, sineInOut);
    const riseProgress = introEase(elapsed, INTRO.wheelAt, INTRO.wheelDur, sineInOut);
    wheelRoot.position.set(compact ? 0 : -0.24 * riseProgress,
      (compact ? 0 : 0.24) - INTRO.rise * (1 - riseProgress), 0);

    if (!reducedMotion) {
      orbitAngle = ICON_ORBIT_SPEED * elapsed;
      const targetSpeed = now < speedBurstUntil ? 10 : 1;
      extraSpeed += (targetSpeed - extraSpeed) * (1 - Math.exp(-6.3 * delta));
      for (const circle of circles) circle.mesh.rotation.z += circle.speed * 0.6 * (delta + (extraSpeed - 1) * Math.min(0.05, delta));
      for (const item of ringItems) item.mesh.rotation.z += item.speed * 0.6 * delta;
    }

    galaxy.rotation.set(readTween('galaxy.x', now, galaxy.rotation.x), readTween('galaxy.y', now, galaxy.rotation.y), readTween('galaxy.z', now, galaxy.rotation.z));
    galaxy.position.z = readTween('galaxy.depth', now, galaxy.position.z);
    // Match the CSS emblem centre at 39% of the viewport (34% on compact screens).
    const collapse = galaxy.position.z / -2;
    const offset = compact ? 0.32 : 0.22;
    galaxy.position.x = -wheelRoot.position.x * collapse;
    galaxy.position.y = (offset * (baseCameraZ + 2) / camera.projectionMatrix.elements[5]! - wheelRoot.position.y) * collapse;
    starRings.forEach((ring, index) => {
      const rank = starRings.length - 1 - index; // outermost ring appears first
      const start = INTRO.starAt + rank * INTRO.starStep;
      const material = ring.material;
      if (introActive) material.uniforms.opacity.value = ring.baseOpacity * introEase(elapsed, start, INTRO.starDur, sineInOut);
      material.uniforms.opacity.value = readTween(`star.${index}`, now, material.uniforms.opacity.value);
    });
    decoFades.forEach((entry, index) => {
      const growth = introEase(elapsed, entry.delay, entry.duration);
      entry.mesh.scale.setScalar(entry.baseScale * Math.max(0.001, growth));
      if (introActive) entry.material.opacity = entry.baseOpacity * introEase(elapsed, entry.delay, 0.18);
      entry.material.opacity = readTween(`deco.${index}`, now, entry.material.opacity);
    });

    // Use the current track scale even while the dial grows during the intro.
    const iconFade = readTween('icons.fade', now, 1);
    iconNodes.forEach(node => {
      const angle = node.angle + orbitAngle;
      const radius = node.radius();
      node.mesh.position.x = Math.cos(angle) * radius;
      node.mesh.position.y = Math.sin(angle) * radius;
      node.scale = readTween(node.key, now, node.scale);
      // Ignite from the lower left around the perimeter, then the inner ring.
      const age = elapsed - INTRO.iconAt - node.ignitionOrder * INTRO.iconStep;
      const flash = reducedMotion ? 0 : Math.sin(Math.PI * clamp01(age / INTRO.iconDur)) ** 2;
      node.mesh.scale.setScalar(node.scale * (1 + 0.24 * flash));
      node.material.uniforms.u_flash.value = flash;
      node.material.uniforms.u_opacity.value = introEase(age, 0, 0.21) * iconFade;
      node.spin = readTween(`${node.key}.spin`, now, node.spin);
      node.material.uniforms.u_spin.value = node.spin;
      node.rhombus = readTween(`${node.key}.rhombus`, now, node.rhombus);
      node.material.uniforms.u_rhombusOpacity.value = node.rhombus;
    });

    backing.material.opacity = satellite.material.opacity;
    if (introActive) axisMaterial.uniforms.opacity.value = introEase(elapsed, INTRO.axisAt, INTRO.axisDur);
    axisMaterial.uniforms.opacity.value = readTween('axis', now, axisMaterial.uniforms.opacity.value);

    const shaderTime = reducedMotion ? 0 : elapsed;
    for (const material of twinkleMaterials) material.uniforms.time.value = shaderTime;

    let cameraZ = baseCameraZ;
    if (!reducedMotion) cameraZ += 0.5 * (1 - introEase(elapsed, 0, 2.6, cubicOut));
    if (pulseStart !== null) {
      cameraZ += pulseOffset(now - pulseStart);
      if (now - pulseStart >= 2) pulseStart = null;
    }
    const sway = reducedMotion ? 0 : 0.2 * clamp01((elapsed - 3) / 2);
    camera.position.set(Math.sin(elapsed * 0.2) * 0.1 * sway, Math.cos(elapsed * 0.17) * 0.06 * sway, cameraZ);
    if (push) {
      // Follow the moving centre even if the user confirms while the wheel is collapsing.
      const t = clamp01((now - push.start) / push.duration);
      centre.addVectors(wheelRoot.position, galaxy.position);
      const depth = push.from.z - centre.z;
      const remaining = depth - (depth + 1) * t * t;
      // Reduce the projected offset to zero before crossing the plane.
      camera.position.lerpVectors(centre, push.from, (1 - t) * clamp01(remaining / depth));
      camera.position.z = centre.z + remaining;
    }

    renderer.render(scene, camera);
  }

  // Start the clock only after all the linework can be drawn.
  assets.onError = () => {
    // LoadingManager still signals completion after a failed request.
    assets.onLoad = () => {};
    options.onError();
  };
  assets.onProgress = (_, loaded, total) => options.onProgress(loaded, total);
  assets.onLoad = () => {
    last = start = performance.now() / 1000;
    renderer.setAnimationLoop(tick);
    options.onReady();
  };

  function activate(id: Lobby3DEntryId) {
    if (mode === 'collapsing' || mode === 'detail') return;
    const now = performance.now() / 1000;
    mode = 'collapsing';
    modeAt = now;
    const node = iconNodes.find(item => item.id === id);
    const position = node && new THREE.Vector3().setFromMatrixPosition(node.mesh.matrixWorld).project(camera);
    iconRoot.visible = false;
    interaction?.clearHover();
    speedBurstUntil = now + 1;
    if (!reducedMotion) pulseStart = now;
    slideGalaxy('collapsed', now);
    if (position) return { x: position.x * 50, y: -position.y * 50 };
  }

  function pushThrough(startMs: number, durationMs: number) {
    push = { start: startMs / 1000, duration: durationMs / 1000, from: camera.position.clone() };
  }

  function reset() {
    push = null;
    if (mode !== 'collapsing' && mode !== 'detail') return;
    const now = performance.now() / 1000;
    mode = 'resetting';
    modeAt = now;
    speedBurstUntil = now + 1;
    slideGalaxy('rest', now);
    iconRoot.visible = true;
    if (!reducedMotion) setTween('icons.fade', 0, 1, ICON_FADE_DURATION, sineInOut, now + ICON_FADE_DELAY);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    assets.onLoad = () => {};
    assets.onError = () => {};
    assets.onProgress = () => {};
    renderer.setAnimationLoop(null);
    observer?.disconnect();
    interaction?.dispose();
    canvas.remove();
    for (const item of disposables) item.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }

  return { activate, pushThrough, reset, destroy };
}
