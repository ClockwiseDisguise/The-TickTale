import * as THREE from 'three';
import type { Lobby3DEntryId } from './entries';
import { createAxisStarsMaterial, createIconMaterial, createStarRingMaterial, createSkyMaterial, type IconMaterial, type StarRingMaterial } from './shaders';
import { clamp01, cubicOut, power1Out, sineInOut, type Ease } from './tween';

const ASSET_BASE = '/lobby3d/';
// Projection fitted to the 16:9 viewport without the letterbox bars.
const TILT: readonly [number, number, number] = [-1.21, -0.279, -0.039];
const STAR_COLOR = new THREE.Color(0.46, 0.52, 0.78);
const INTRO = {
  wheelAt: 0.34, wheelDur: 1.87, rise: 1.2,
  starAt: 1.72, starStep: 0.13, starDur: 0.88,
  axisAt: 0.35, axisDur: 0.8,
  iconAt: 1.39, iconStep: 0.09, iconDur: 0.58,
} as const;
const INTERACTIVE_AT = 3;
const ICON_ORBIT_SPEED = 0.06;
// The continuous inner stroke of circle-C.png is 533 px from its center.
const OUTER_TRACK_RADIUS_UV = 533 / 1428;
// Icons fade back in as the collapsed dial slides home; they finish just before the
// resetting mode hands control back at 2.5s.
const ICON_FADE_DELAY = 0.8;
const ICON_FADE_DURATION = 1.6;
const HOVER_SCALE = 1.2;
const HOVER_SCALE_DURATION = 0.2;
const HOVER_SPIN = Math.PI / 2;
const HOVER_SPIN_DURATION = 0.45;
const HOVER_RHOMBUS_IN = 0.25;
const HOVER_RHOMBUS_OUT = 0.16;
const HOVER_LABEL_DELAY_MS = 60;

export interface WheelSceneEntrySlots {
  inner: readonly (Lobby3DEntryId | null)[];
  outer: readonly (Lobby3DEntryId | null)[];
}

export interface WheelSceneOptions {
  entries: WheelSceneEntrySlots;
  icons: Map<Lobby3DEntryId, HTMLCanvasElement>;
  compact: boolean;
  reducedMotion: boolean;
  drawInscription?: ((elapsed: number, inDetail: boolean) => void) | undefined;
  onHover(id: Lobby3DEntryId | null): void;
  onPick(id: Lobby3DEntryId): void;
  onReady(): void;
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

interface FadingMesh {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  baseOpacity: number;
  baseScale: number;
  delay: number;
  duration: number;
}

interface IconNode {
  id: Lobby3DEntryId | null;
  key: string;
  mesh: THREE.Mesh;
  material: IconMaterial;
  angle: number;
  radius: () => number;
  ignitionOrder: number;
  scale: number;
  spin: number;
  rhombus: number;
}

export function createWheelScene(host: HTMLElement, options: WheelSceneOptions): WheelScene {
  const { compact, reducedMotion } = options;
  const pixelRatio = Math.min(window.devicePixelRatio || 1, compact ? 1.25 : 2);
  // Opaque like the reference renderer: additive star halos would otherwise composite
  // onto the transparent canvas as dark squares.
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(pixelRatio);
  renderer.setClearColor(0x030a12, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const canvas = renderer.domElement;
  canvas.className = 'lobby3d-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  host.appendChild(canvas);

  const disposables: { dispose(): void }[] = [];
  function track<T extends { dispose(): void }>(item: T): T {
    disposables.push(item);
    return item;
  }

  const scene = new THREE.Scene();
  const baseCameraZ = compact ? 5.4 : 4.3;
  const camera = new THREE.PerspectiveCamera(compact ? 50 : 32, 1, 0.1, 100);
  camera.position.set(0, 0, baseCameraZ);

  const assets = new THREE.LoadingManager();
  const textureLoader = new THREE.TextureLoader(assets);
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const alphaTexture = track(textureLoader.load(`${ASSET_BASE}alpha.png`));
  alphaTexture.anisotropy = anisotropy;

  function loadTexture(file: string): THREE.Texture {
    const texture = track(textureLoader.load(`${ASSET_BASE}${file}`, undefined, undefined, () => {}));
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = anisotropy;
    return texture;
  }

  const starScale = compact ? 0.4 : 1;
  const starCount = (count: number) => Math.max(120, Math.round(count * starScale));

  function starRingGeometry(innerRadius: number, outerRadius: number, count: number, color: THREE.Color) {
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const offsets = new Float32Array(count);
    const frequencies = new Float32Array(count);
    const randomness = 0.5;
    const randomFrequency = 0.8;
    for (let index = 0; index < count; index++) {
      const offset = index * 3;
      const angle = Math.random() * Math.PI * 2;
      const radius = innerRadius + Math.random() * (outerRadius - innerRadius);
      const randomOffset = (Math.random() - 0.5) * randomness * (outerRadius - innerRadius);
      const randomAngleOffset = (Math.random() - 0.5) * randomness * Math.PI * 0.5;
      const finalRadius = radius + randomOffset;
      const finalAngle = angle + randomAngleOffset;
      positions[offset] = Math.cos(finalAngle) * finalRadius;
      positions[offset + 1] = Math.sin(finalAngle) * finalRadius;
      colors[offset] = color.r;
      colors[offset + 1] = color.g;
      colors[offset + 2] = color.b;
      offsets[index] = Math.random() * Math.PI * 2;
      frequencies[index] = 1 + (Math.random() - 0.5) * randomFrequency;
    }
    const geometry = track(new THREE.BufferGeometry());
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute('offset', new THREE.BufferAttribute(offsets, 1));
    geometry.setAttribute('frequency', new THREE.BufferAttribute(frequencies, 1));
    return geometry;
  }

  const twinkleMaterials: StarRingMaterial[] = [];
  function addStarRing(parent: THREE.Object3D, inner: number, outer: number, count: number, opacity: number, color: THREE.Color, renderOrder: number) {
    const material = track(createStarRingMaterial({ opacity, pixelRatio, size: parent === background ? 8 : 7.8 }));
    const points = new THREE.Points(starRingGeometry(inner, outer, starCount(count), color), material);
    points.frustumCulled = false;
    points.renderOrder = renderOrder;
    parent.add(points);
    twinkleMaterials.push(material);
    return { points, material };
  }

  const background = new THREE.Group();
  scene.add(background);
  const skyMaterial = track(createSkyMaterial(loadTexture('moon-bg.webp')));
  const sky = new THREE.Mesh(track(new THREE.PlaneGeometry(2, 2)), skyMaterial);
  sky.frustumCulled = false;
  sky.renderOrder = -50;
  scene.add(sky);
  addStarRing(background, 0.6, 3.0, 300, 0.65, new THREE.Color(0xffffff), 2);

  // The wheel rises as a unit before the dial settles into its resting tilt.
  const wheelRoot = new THREE.Group();
  scene.add(wheelRoot);

  const galaxy = new THREE.Group();
  galaxy.rotation.set(TILT[0], TILT[1], TILT[2]);
  wheelRoot.add(galaxy);

  // Split into layers so the intro can fade/scale each one separately.
  const starLayer = new THREE.Group();
  const decoLayer = new THREE.Group();
  galaxy.add(starLayer, decoLayer);

  const starBase = [0.33, 0.27, 0.24, 0.34];
  const starRings = [
    addStarRing(starLayer, 0.57, 0.9, 800, starBase[0]!, STAR_COLOR, 5),
    addStarRing(starLayer, 1.12, 1.35, 800, starBase[1]!, STAR_COLOR, 5),
    addStarRing(starLayer, 1.42, 2.24, 4800, starBase[2]!, STAR_COLOR, 5),
    addStarRing(starLayer, 2.16, 3.0, 5200, starBase[3]!, STAR_COLOR, 5),
  ];
  const starMaterials = starRings.map(ring => ring.material);

  const circleGeometry = track(new THREE.PlaneGeometry(1, 1));
  const decoFades: FadingMesh[] = [];
  function addDecorativePlane(file: string, size: number, delay: number, speed: number,
    { opacity = 1, x = 0, y = 0, z = 0.01, duration = 2 } = {}) {
    const material = track(new THREE.MeshBasicMaterial({ map: loadTexture(file), alphaMap: alphaTexture, transparent: true, side: THREE.DoubleSide, alphaTest: 0.012, opacity, depthWrite: false }));
    const mesh = new THREE.Mesh(circleGeometry, material);
    mesh.scale.set(size, size, 1);
    mesh.position.set(x, y, z);
    mesh.renderOrder = z > 0.01 ? 12 : 10;
    decoLayer.add(mesh);
    decoFades.push({ mesh, material, baseOpacity: opacity, baseScale: size, delay, duration });
    return { mesh, speed };
  }

  const outerTrack = addDecorativePlane('circle-C.png', 4.5, 0.64, -0.08);
  const circles = [
    addDecorativePlane('circle-A.png', 2.4, 1.15, 0.05),
    addDecorativePlane('circle-G.png', 3.9, 0.89, 0.1),
    outerTrack,
    addDecorativePlane('circle-B.png', 4.5, 0.64, -0.08),
    addDecorativePlane('circle-D.png', 5.5, 0.28, -0.07, { opacity: 0.94, duration: 1.84 }),
  ];
  const ringItems = [
    addDecorativePlane('satellite.png', 1.05, 1.14, 0.05, { x: 1.39, z: 0.05, duration: 1 }),
    addDecorativePlane('circle-F.png', 1.4, 0.36, 0.05, { x: 0.72, y: -2.65, z: 0.05, opacity: 0.32 }),
  ];
  // Occlude the linework beneath the satellite's dark concentric bands.
  const satellite = ringItems[0]!.mesh;
  const backing = new THREE.Mesh(track(new THREE.CircleGeometry(0.47, 96)),
    track(new THREE.MeshBasicMaterial({ color: 0x040510, transparent: true, depthWrite: false })));
  backing.renderOrder = 11;
  satellite.add(backing);

  const axisGeometry = track(new THREE.BufferGeometry());
  {
    const vertices: number[] = [];
    const length = 5.5;
    const spacing = 0.016;
    const pointCount = Math.floor(length / spacing);
    for (let axis = 0; axis < 3; axis++) {
      for (let index = 0; index < pointCount; index++) {
        const position = [0, 0, 0];
        position[axis] = -length / 2 + index * spacing;
        vertices.push(position[0]!, position[1]!, position[2]!);
      }
    }
    axisGeometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  }
  const axisMaterial = track(createAxisStarsMaterial(pixelRatio));
  const axisStars = new THREE.Points(axisGeometry, axisMaterial);
  axisStars.rotation.z = -0.2;
  axisStars.renderOrder = 8;
  starLayer.add(axisStars);

  const emptyTexture = track(new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1, THREE.RGBAFormat));
  emptyTexture.needsUpdate = true;

  const iconRoot = new THREE.Group();
  galaxy.add(iconRoot);
  const iconGeometry = track(new THREE.PlaneGeometry(0.34, 0.34));
  const iconNodes: IconNode[] = [];
  const nodeById = new Map<Lobby3DEntryId, IconNode>();

  function addIconRing(ids: readonly (Lobby3DEntryId | null)[], radius: () => number, z: number, phase: number, first: number) {
    const offset = iconNodes.length;
    ids.forEach((id, index) => {
      const canvas = id ? options.icons.get(id) : undefined;
      const texture = canvas ? track(new THREE.CanvasTexture(canvas)) : emptyTexture;
      if (canvas) {
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.anisotropy = anisotropy;
      }
      const material = track(createIconMaterial(texture, !id));
      const mesh = new THREE.Mesh(iconGeometry, material);
      mesh.position.z = z;
      mesh.renderOrder = 20;
      iconRoot.add(mesh);
      const node: IconNode = {
        id,
        key: `icon.${iconNodes.length}`,
        mesh,
        material,
        angle: (index / ids.length) * Math.PI * 2 + phase,
        ignitionOrder: offset + (index + ids.length - first) % ids.length,
        radius,
        scale: 1,
        spin: 0,
        rhombus: 0,
      };
      iconNodes.push(node);
      if (id) {
        nodeById.set(id, node);
      }
    });
  }

  if (!compact) {
    addIconRing(options.entries.outer, () => outerTrack.mesh.scale.x * OUTER_TRACK_RADIUS_UV, outerTrack.mesh.position.z, -0.75, 6);
    addIconRing(options.entries.inner, () => 0.89, 0.125, 0.32, 0);
  }

  const normalBorder = new THREE.Color('#c9c5c5');
  const normalBackground = new THREE.Color('#1e1e25');
  const hoverBorder = new THREE.Color('#f5f5f5');
  const hoverBackground = new THREE.Color('#000000');
  let hovered: IconNode | null = null;

  function setVisualHover(node: IconNode | null) {
    if (hovered === node) return;
    const now = performance.now() / 1000;
    if (hovered) {
      setTween(hovered.key, hovered.scale, 1, HOVER_SCALE_DURATION, power1Out, now);
      setTween(`${hovered.key}.rhombus`, hovered.rhombus, 0, HOVER_RHOMBUS_OUT, power1Out, now);
      hovered.material.uniforms.u_borderColor.value.copy(normalBorder);
      hovered.material.uniforms.u_backgroundColor.value.copy(normalBackground);
    }
    hovered = node;
    if (node) {
      setTween(node.key, node.scale, HOVER_SCALE, HOVER_SCALE_DURATION, power1Out, now);
      setTween(`${node.key}.rhombus`, node.rhombus, 1, HOVER_RHOMBUS_IN, power1Out, now);
      // Leave keeps the spin where it stopped; the next hover turns another quarter,
      // which reads the same at rest because the ornament is fourfold symmetric.
      if (!reducedMotion) setTween(`${node.key}.spin`, node.spin, node.spin + HOVER_SPIN, HOVER_SPIN_DURATION, power1Out, now);
      node.material.uniforms.u_borderColor.value.copy(hoverBorder);
      node.material.uniforms.u_backgroundColor.value.copy(hoverBackground);
    }
  }

  let announcedId: Lobby3DEntryId | null = null;
  function announceHover(id: Lobby3DEntryId | null) {
    if (id === announcedId) return;
    announcedId = id;
    options.onHover(id);
  }

  let hoverCandidate: Lobby3DEntryId | null = null;
  let hoverTimer: number | null = null;
  function clearHover() {
    hoverCandidate = null;
    if (hoverTimer !== null) {
      window.clearTimeout(hoverTimer);
      hoverTimer = null;
    }
    setVisualHover(null);
    announceHover(null);
    canvas.style.cursor = 'default';
  }

  const projected = new THREE.Vector3();
  let pressId: Lobby3DEntryId | null = null;

  // Billboard vertices are offset in view space, so a ray against the tilted
  // geometry does not match the visible discs. Hit-test their projected radii.
  function pickAt(event: PointerEvent): Lobby3DEntryId | null {
    if (mode !== 'idle') return null;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    for (const node of iconNodes) {
      if (!node.id) continue;
      projected.setFromMatrixPosition(node.mesh.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
      const radius = -0.085 * node.scale * camera.projectionMatrix.elements[5]! * rect.height / (2 * projected.z);
      projected.applyMatrix4(camera.projectionMatrix);
      const dx = event.clientX - rect.left - (1 + projected.x) * rect.width / 2;
      const dy = event.clientY - rect.top - (1 - projected.y) * rect.height / 2;
      if (Math.hypot(dx, dy) <= Math.max(14, radius)) return node.id;
    }
    return null;
  }

  function onPointerMove(event: PointerEvent) {
    if (event.pointerType === 'touch') return;
    if (mode !== 'idle') {
      canvas.style.cursor = 'default';
      return;
    }
    const id = pickAt(event);
    canvas.style.cursor = id ? 'pointer' : 'default';
    if (id === hoverCandidate) return;
    hoverCandidate = id;
    setVisualHover(id ? nodeById.get(id) ?? null : null);
    if (hoverTimer !== null) window.clearTimeout(hoverTimer);
    hoverTimer = window.setTimeout(() => {
      hoverTimer = null;
      if (mode !== 'idle') return;
      announceHover(hoverCandidate);
    }, HOVER_LABEL_DELAY_MS);
  }

  function onPointerLeave() {
    clearHover();
  }

  function onPointerDown(event: PointerEvent) {
    if (event.button !== 0) return;
    pressId = pickAt(event);
  }

  function onPointerUp(event: PointerEvent) {
    if (event.button !== 0) return;
    const id = pickAt(event);
    const clicked = id && id === pressId ? id : null;
    pressId = null;
    if (clicked) options.onPick(clicked);
  }

  function onPointerCancel() {
    pressId = null;
  }

  if (!compact) {
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerleave', onPointerLeave);
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerCancel);
  }

  const tweens = new Map<string, Tween>();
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
    starMaterials.forEach((material, index) => {
      setTween(`star.${index}`, material.uniforms.opacity.value, target === 'rest' ? starBase[index]! : 0.05, duration, sineInOut, now);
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
  let mode: Mode = 'intro';
  let modeAt = 0;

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
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  resize();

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
      if (introActive) material.uniforms.opacity.value = starBase[index]! * introEase(elapsed, start, INTRO.starDur, sineInOut);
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
    clearHover();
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
    assets.onLoad = () => {};
    assets.onError = () => {};
    renderer.setAnimationLoop(null);
    observer.disconnect();
    if (hoverTimer !== null) window.clearTimeout(hoverTimer);
    canvas.removeEventListener('pointermove', onPointerMove);
    canvas.removeEventListener('pointerleave', onPointerLeave);
    canvas.removeEventListener('pointerdown', onPointerDown);
    canvas.removeEventListener('pointerup', onPointerUp);
    canvas.removeEventListener('pointercancel', onPointerCancel);
    canvas.remove();
    for (const item of disposables) item.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }

  return { activate, pushThrough, reset, destroy };
}
