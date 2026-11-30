import * as THREE from 'three';
import type { Lobby3DEntryId } from './entries';
import { createAxisStarsMaterial, createIconMaterial, createStarRingMaterial, createSweepMaterial, type IconMaterial, type StarRingMaterial } from './shaders';
import { clamp01, cubicOut, power1Out, sineInOut, type Ease } from './tween';

const ASSET_BASE = '/lobby3d/';
const TILT: readonly [number, number, number] = [-1.1, -0.18, -0.18];
const STAR_COLOR = new THREE.Color(0.59, 0.70, 0.85);
// const STAR_COLOR = new THREE.Color(0.47, 0.19, 0.87);
// Intro beats copied from the reference clip: rings grow one after another from
// the outermost inward, each starting tiny near the low anchor; icons light up
// after the linework settles, then a light sweep rides the rim.
const INTRO = {
  wheelAt: 0.3,
  wheelDur: 1.9,
  rise: 1.3,
  nebulaAt: 0.1,
  nebulaDur: 0.85,
  decoAt: 0.3,
  decoStep: 0.095,
  decoDur: 2,
  decoFrom: 0.03,
  starAt: 0.5,
  starStep: 0.11,
  starDur: 0.85,
  starFrom: 0.1,
  axisAt: 0.9,
  axisDur: 0.9,
  iconAt: 1.5,
  iconStep: 0.055,
  iconDur: 0.45,
  sweepAt: 1.55,
  sweepDur: 1.05,
  sweepTurns: 0.42,
  flourishAt: 1.6,
  flourishDur: 1.3,
} as const;
const INTERACTIVE_AT = 2.6;
const ICON_ORBIT_SPEED = 0.06;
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
  onHover(id: Lobby3DEntryId | null): void;
  onPick(id: Lobby3DEntryId): void;
}

export interface WheelScene {
  activate(id: Lobby3DEntryId): void;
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
}

interface IconNode {
  id: Lobby3DEntryId | null;
  key: string;
  mesh: THREE.Mesh;
  material: IconMaterial;
  angle: number;
  radius: number;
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
  const baseCameraZ = compact ? 5.4 : 3.7;
  const camera = new THREE.PerspectiveCamera(compact ? 50 : 45, 1, 0.1, 100);
  camera.position.set(0, 0, baseCameraZ);

  const textureLoader = new THREE.TextureLoader();
  const anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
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
    const material = track(createStarRingMaterial({ opacity, pixelRatio, size: 8 }));
    const points = new THREE.Points(starRingGeometry(inner, outer, starCount(count), color), material);
    points.frustumCulled = false;
    points.renderOrder = renderOrder;
    parent.add(points);
    twinkleMaterials.push(material);
    return { points, material };
  }

  const background = new THREE.Group();
  background.position.y = reducedMotion ? 0 : 10;
  scene.add(background);

  const backgroundMaterial = track(new THREE.MeshBasicMaterial({ map: loadTexture('bg-gradient.png'), transparent: true, opacity: reducedMotion ? 0.3 : 0, depthWrite: false }));
  backgroundMaterial.color.setRGB(1.54, 1.54, 1.54);
  const backgroundPlane = new THREE.Mesh(track(new THREE.PlaneGeometry(2, 2)), backgroundMaterial);
  backgroundPlane.scale.setScalar(20);
  backgroundPlane.position.set(0.55, 2.08, -10);
  backgroundPlane.rotation.x = -0.45;
  backgroundPlane.renderOrder = -50;
  background.add(backgroundPlane);

  const moonMaterial = track(new THREE.MeshBasicMaterial({ map: loadTexture('moon-bg.webp'), transparent: true, opacity: reducedMotion ? 0.3 : 0, depthWrite: false }));
  moonMaterial.color.setRGB(0.315, 0.315, 0.315);
  const moonPlane = new THREE.Mesh(track(new THREE.PlaneGeometry(2, 2)), moonMaterial);
  moonPlane.scale.setScalar(11.229);
  moonPlane.position.set(-4.69, -0.29, -5);
  moonPlane.rotation.set(0.23876, 0.32672, -0.5277);
  moonPlane.renderOrder = -40;
  background.add(moonPlane);

  addStarRing(background, 0.9, 3.0, 240, 1, new THREE.Color(0xffffff), 2);

  const meteorTexture = loadTexture('meteor.webp');
  const meteor = new THREE.Mesh(
    track(new THREE.PlaneGeometry(1, 1)),
    track(new THREE.MeshBasicMaterial({ map: meteorTexture, transparent: true, opacity: 0.25, side: THREE.DoubleSide, depthWrite: false })),
  );
  meteor.position.set(-5, 2.92, -3);
  meteor.scale.set(8.33, 8.33, 1);
  meteor.renderOrder = -30;
  scene.add(meteor);

  // The wheel (linework + icons) shares one transform so the intro can scale the
  // whole dial as a single object instead of fading layers independently.
  const wheelRoot = new THREE.Group();
  scene.add(wheelRoot);

  const galaxy = new THREE.Group();
  galaxy.rotation.set(TILT[0], TILT[1], TILT[2]);
  wheelRoot.add(galaxy);

  // Split into layers so the intro can fade/scale each one separately.
  const nebulaLayer = new THREE.Group();
  const starLayer = new THREE.Group();
  const decoLayer = new THREE.Group();
  galaxy.add(nebulaLayer, starLayer, decoLayer);

  const starBase = [0.55, 0.42, 0.34, 0.4];
  const starRings = [
    addStarRing(starLayer, 0.57, 0.9, 800, starBase[0]!, STAR_COLOR, 5),
    addStarRing(starLayer, 1.12, 1.35, 800, starBase[1]!, STAR_COLOR, 5),
    addStarRing(starLayer, 1.5, 2.3, 2600, starBase[2]!, STAR_COLOR, 5),
    addStarRing(starLayer, 2.2, 3.0, 2600, starBase[3]!, STAR_COLOR, 5),
  ];
  const starMaterials = starRings.map(ring => ring.material);

  const circleGeometry = track(new THREE.PlaneGeometry(1, 1));
  const decoFades: FadingMesh[] = [];
  const nebulaFades: FadingMesh[] = [];
  function addDecorativePlane(file: string, size: number, opacity: number, z: number, position: [number, number] = [0, 0], speed = 0) {
    const material = track(new THREE.MeshBasicMaterial({ map: loadTexture(file), alphaMap: alphaTexture, transparent: true, side: THREE.DoubleSide, alphaTest: 0.1, opacity, depthWrite: false }));
    const mesh = new THREE.Mesh(circleGeometry, material);
    mesh.scale.set(size, size, 1);
    mesh.position.set(position[0], position[1], z);
    mesh.renderOrder = speed === 0 ? 12 : 10;
    decoLayer.add(mesh);
    decoFades.push({ mesh, material, baseOpacity: opacity, baseScale: size });
    return { mesh, speed };
  }

  const circles = [
    addDecorativePlane('circle-A.png', 2.4, 1, 0.01, [0, 0], 0.05),
    addDecorativePlane('circle-G.png', 3.9, 1, 0.01, [0, 0], 0.1),
    addDecorativePlane('circle-C.png', 4.5, 1, 0.01, [0, 0], -0.08),
    addDecorativePlane('circle-B.png', 4.5, 1, 0.01, [0, 0], -0.08),
    addDecorativePlane('circle-D.png', 5.5, 0.8, 0.01, [0, 0], -0.07),
  ];
  const ringItems = [
    addDecorativePlane('satellite.png', 0.95, 1, 0.05, [1.45, 0], 0.05),
    addDecorativePlane('circle-F.png', 1.25, 0.4, 0.05, [1.1, -1.9], 0.05),
  ];
  // Larger decorations sit farther out, so they fade in first.
  const decoRank = new Map<number, number>();
  decoFades
    .map((entry, index) => ({ index, size: entry.mesh.scale.x }))
    .sort((a, b) => b.size - a.size)
    .forEach((entry, rank) => decoRank.set(entry.index, rank));

  // After this moment every intro beat has settled at its base value. The per-frame
  // intro writes must stop here: otherwise they overwrite the values the collapse
  // tweens are driving (e.g. the axis stars would pop back after fading out).
  // Deco pieces start at staggered ranks, so the last one ends decoDur after its own start.
  const INTRO_END = Math.max(
    INTERACTIVE_AT,
    INTRO.wheelAt + INTRO.wheelDur,
    INTRO.nebulaAt + INTRO.nebulaDur,
    INTRO.starAt + INTRO.starDur,
    INTRO.axisAt + INTRO.axisDur,
    INTRO.iconAt + INTRO.iconDur,
    INTRO.flourishAt + INTRO.flourishDur,
    INTRO.decoAt + (decoFades.length - 1) * INTRO.decoStep + INTRO.decoDur,
  );

  const sweepMaterial = track(createSweepMaterial(0.47));
  const sweep = new THREE.Mesh(circleGeometry, sweepMaterial);
  sweep.scale.setScalar(5.5);
  sweep.position.z = 0.06;
  sweep.renderOrder = 14;
  sweep.visible = !reducedMotion;
  galaxy.add(sweep);

  const nebulaTexture = loadTexture('space-purple-dream.webp');
  // Retint the purple nebula to the deep blue palette used by the 63f5e32 demo.
  const nebulaTint = new THREE.Color(0.12, 0.95, 1);
  function addNebula(scale: number, opacity: number, brightness: number, z: number, rotationX: number) {
    const material = track(new THREE.MeshBasicMaterial({ map: nebulaTexture, transparent: true, opacity, depthWrite: false }));
    material.color.copy(nebulaTint).multiplyScalar(brightness);
    const mesh = new THREE.Mesh(track(new THREE.PlaneGeometry(2, 2)), material);
    mesh.scale.setScalar(scale);
    mesh.position.set(-0.55, 0.1, z);
    mesh.rotation.x = rotationX;
    mesh.renderOrder = 1;
    nebulaLayer.add(mesh);
    nebulaFades.push({ mesh, material, baseOpacity: opacity, baseScale: scale });
  }
  addNebula(5, 0.95, 2, -0.35, 0);
  addNebula(2.8, 0.9, 1.8, -0.5, 0.1);

  const axisGeometry = track(new THREE.BufferGeometry());
  {
    const vertices: number[] = [];
    const length = 5.5;
    const spacing = 0.04;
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
  iconRoot.rotation.set(TILT[0], TILT[1], TILT[2]);
  wheelRoot.add(iconRoot);
  const innerRoot = new THREE.Group();
  const outerRoot = new THREE.Group();
  iconRoot.add(innerRoot, outerRoot);
  const iconGeometry = track(new THREE.PlaneGeometry(0.2, 0.2));
  const iconNodes: IconNode[] = [];
  const pickables: THREE.Mesh[] = [];
  const nodeById = new Map<Lobby3DEntryId, IconNode>();

  function addIconRing(ids: readonly (Lobby3DEntryId | null)[], radius: number, parent: THREE.Group) {
    ids.forEach((id, index) => {
      const canvas = id ? options.icons.get(id) : undefined;
      const texture = canvas ? track(new THREE.CanvasTexture(canvas)) : emptyTexture;
      if (canvas) {
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.anisotropy = anisotropy;
      }
      const material = track(createIconMaterial(texture, !id));
      const mesh = new THREE.Mesh(iconGeometry, material);
      mesh.rotation.x = Math.PI * 0.5;
      mesh.position.z = 0.15;
      mesh.renderOrder = 20;
      parent.add(mesh);
      const node: IconNode = {
        id,
        key: `icon.${iconNodes.length}`,
        mesh,
        material,
        angle: (index / ids.length) * Math.PI * 2,
        radius,
        scale: 1,
        spin: 0,
        rhombus: 0,
      };
      iconNodes.push(node);
      if (id) {
        mesh.userData.entryId = id;
        pickables.push(mesh);
        nodeById.set(id, node);
      }
    });
  }

  if (!compact) {
    addIconRing(options.entries.inner, 0.6, innerRoot);
    addIconRing(options.entries.outer, 1.5, outerRoot);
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

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let pressId: Lobby3DEntryId | null = null;

  function pickAt(event: PointerEvent): Lobby3DEntryId | null {
    if (mode !== 'idle' || pickables.length === 0) return null;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    scene.updateMatrixWorld();
    raycaster.setFromCamera(pointer, camera);
    for (const hit of raycaster.intersectObjects(pickables, false)) {
      const id = (hit.object.userData as { entryId?: Lobby3DEntryId }).entryId;
      if (id) return id;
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
    nebulaFades.forEach((entry, index) => {
      setTween(`nebula.${index}`, entry.material.opacity, target === 'rest' ? entry.baseOpacity : 0.2, duration, sineInOut, now);
    });
    setTween('axis', axisMaterial.uniforms.opacity.value, target === 'rest' ? 1 : 0, 1, sineInOut, now);
  }

  const start = performance.now() / 1000;
  let last = start;
  let orbitAngle = 0;
  let extraSpeed = 1;
  let speedBurstUntil = -Infinity;
  let pulseStart: number | null = null;
  let mode: Mode = reducedMotion ? 'idle' : 'intro';
  let modeAt = start;

  function pulseOffset(seconds: number) {
    if (seconds <= 0 || seconds >= 2) return 0;
    if (seconds < 1) return -2 * sineInOut(seconds);
    return -2 * (1 - sineInOut(seconds - 1));
  }

  function introEase(elapsed: number, delay: number, duration: number, ease: Ease = cubicOut) {
    return reducedMotion ? 1 : ease(clamp01((elapsed - delay) / duration));
  }

  // 前段用 ease-out 胀开（burstShare 的行程），后段用 sineInOut 慢速收口。
  // 纯 ease-out 的末段行程趋近于零，看不出"还在长"，必须单独留一段可见的长尾。
  function burstCreep(elapsed: number, start: number, burstDur: number, dur: number, burstShare: number) {
    if (reducedMotion) return 1;
    const burst = cubicOut(clamp01((elapsed - start) / burstDur));
    const creep = sineInOut(clamp01((elapsed - start - burstDur) / (dur - burstDur)));
    return burstShare * burst + (1 - burstShare) * creep;
  }

  function resize() {
    const width = Math.max(1, host.clientWidth);
    const height = Math.max(1, host.clientHeight);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  resize();

  function tick() {
    const now = performance.now() / 1000;
    const delta = Math.min(0.05, Math.max(0, now - last));
    last = now;
    const elapsed = now - start;
    const introActive = elapsed < INTRO_END;

    if (mode === 'intro' && elapsed >= INTERACTIVE_AT) mode = 'idle';
    if (mode === 'collapsing' && now - modeAt >= 2) mode = 'detail';
    if (mode === 'resetting' && now - modeAt >= 2.5) {
      mode = 'idle';
    }

    const backgroundProgress = reducedMotion ? 1 : power1Out(clamp01(elapsed / 1.2));
    background.position.y = 10 * (1 - backgroundProgress);
    backgroundMaterial.opacity = 0.3 * backgroundProgress;
    moonMaterial.opacity = 0.3 * backgroundProgress;

    // The wheel itself does not zoom in one piece: its center rises out of the low
    // anchor while every ring grows on its own staggered start (outermost first).
    const riseProgress = introEase(elapsed, INTRO.wheelAt, INTRO.wheelDur);
    wheelRoot.position.y = -INTRO.rise * (1 - riseProgress);

    if (!reducedMotion) {
      orbitAngle += ICON_ORBIT_SPEED * delta;
      const targetSpeed = now < speedBurstUntil ? 10 : 1;
      extraSpeed += (targetSpeed - extraSpeed) * (1 - Math.exp(-6.3 * delta));
      for (const circle of circles) circle.mesh.rotation.z += circle.speed * 0.6 * extraSpeed * delta;
      for (const item of ringItems) item.mesh.rotation.z += item.speed * 0.6 * delta;
      meteor.rotation.z += 0.018 * delta;
    }

    const iconFade = readTween('icons.fade', now, 1);
    iconNodes.forEach((node, index) => {
      const angle = node.angle + orbitAngle;
      node.mesh.position.x = Math.cos(angle) * node.radius;
      node.mesh.position.y = Math.sin(angle) * node.radius;
      node.scale = readTween(node.key, now, node.scale);
      const pop = introActive ? 0.82 + 0.18 * introEase(elapsed, INTRO.iconAt + index * INTRO.iconStep, INTRO.iconDur) : 1;
      node.mesh.scale.setScalar(node.scale * pop);
      const settled = introActive ? introEase(elapsed, INTRO.iconAt + index * INTRO.iconStep, INTRO.iconDur) : 1;
      node.material.uniforms.u_opacity.value = settled * iconFade;
      node.spin = readTween(`${node.key}.spin`, now, node.spin);
      node.material.uniforms.u_spin.value = node.spin;
      node.rhombus = readTween(`${node.key}.rhombus`, now, node.rhombus);
      node.material.uniforms.u_rhombusOpacity.value = node.rhombus;
    });

    // A brief extra sparkle while the light sweep passes: the reference brightens
    // its particle rings around the same moment.
    const flourish = reducedMotion ? 0 : Math.sin(Math.PI * clamp01((elapsed - INTRO.flourishAt) / INTRO.flourishDur));
    const starGain = 1 + 0.5 * flourish * flourish;

    galaxy.rotation.set(readTween('galaxy.x', now, galaxy.rotation.x), readTween('galaxy.y', now, galaxy.rotation.y), readTween('galaxy.z', now, galaxy.rotation.z));
    galaxy.position.z = readTween('galaxy.depth', now, galaxy.position.z);
    starRings.forEach((ring, index) => {
      const rank = starRings.length - 1 - index; // outermost ring appears first
      const start = INTRO.starAt + rank * INTRO.starStep;
      ring.points.scale.setScalar(INTRO.starFrom + (1 - INTRO.starFrom) * introEase(elapsed, start, INTRO.starDur));
      const material = ring.material;
      if (introActive) material.uniforms.opacity.value = starBase[index]! * starGain * introEase(elapsed, start, INTRO.starDur);
      material.uniforms.opacity.value = readTween(`star.${index}`, now, material.uniforms.opacity.value);
    });
    decoFades.forEach((entry, index) => {
      const rank = decoRank.get(index) ?? index;
      const start = INTRO.decoAt + rank * INTRO.decoStep;
      entry.mesh.scale.setScalar(entry.baseScale * (INTRO.decoFrom + (1 - INTRO.decoFrom) * introEase(elapsed, start, INTRO.decoDur)));
      if (introActive) entry.material.opacity = entry.baseOpacity * introEase(elapsed, start, 0.18);
      entry.material.opacity = readTween(`deco.${index}`, now, entry.material.opacity);
    });
    nebulaFades.forEach((entry, index) => {
      if (introActive) entry.material.opacity = entry.baseOpacity * introEase(elapsed, INTRO.nebulaAt, INTRO.nebulaDur);
      entry.material.opacity = readTween(`nebula.${index}`, now, entry.material.opacity);
    });
    if (introActive) axisMaterial.uniforms.opacity.value = introEase(elapsed, INTRO.axisAt, INTRO.axisDur);
    axisMaterial.uniforms.opacity.value = readTween('axis', now, axisMaterial.uniforms.opacity.value);

    updateSweep(elapsed);

    const shaderTime = reducedMotion ? 0 : elapsed;
    for (const material of twinkleMaterials) material.uniforms.time.value = shaderTime;

    let cameraZ = baseCameraZ;
    if (!reducedMotion) cameraZ += 0.5 * (1 - introEase(elapsed, 0, 2.6, cubicOut));
    if (pulseStart !== null) {
      cameraZ += pulseOffset(now - pulseStart);
      if (now - pulseStart >= 2) pulseStart = null;
    }
    const sway = reducedMotion ? 0 : clamp01((elapsed - 3) / 2);
    camera.position.set(Math.sin(elapsed * 0.2) * 0.1 * sway, Math.cos(elapsed * 0.17) * 0.06 * sway, cameraZ);

    renderer.render(scene, camera);
  }

  function updateSweep(elapsed: number) {
    const progress = clamp01((elapsed - INTRO.sweepAt) / INTRO.sweepDur);
    if (reducedMotion || elapsed < INTRO.sweepAt || progress >= 1 || mode === 'collapsing' || mode === 'detail' || mode === 'resetting') {
      sweep.visible = false;
      return;
    }
    sweep.visible = true;
    sweepMaterial.uniforms.u_theta.value = -0.6 + progress * INTRO.sweepTurns * Math.PI * 2;
    sweepMaterial.uniforms.u_intensity.value = Math.sin(Math.PI * progress);
  }

  renderer.setAnimationLoop(tick);

  function activate(_id: Lobby3DEntryId) {
    if (mode !== 'idle') return;
    const now = performance.now() / 1000;
    mode = 'collapsing';
    modeAt = now;
    iconRoot.visible = false;
    clearHover();
    speedBurstUntil = now + 1;
    if (!reducedMotion) pulseStart = now;
    slideGalaxy('collapsed', now);
  }

  function reset() {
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

  return { activate, reset, destroy };
}
