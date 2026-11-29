import * as THREE from 'three';
import type { Lobby3DEntryId } from './entries';
import { createAxisStarsMaterial, createIconMaterial, createStarRingMaterial, type IconMaterial, type StarRingMaterial } from './shaders';
import { clamp01, elasticOut, linear, power1Out, sineInOut, type Ease } from './tween';

const ASSET_BASE = '/lobby3d/';
const TILT: readonly [number, number, number] = [-1.1, -0.18, -0.18];
const STAR_COLOR = new THREE.Color(0.59, 0.70, 0.85);
// const STAR_COLOR = new THREE.Color(0.47, 0.19, 0.87);
const INTRO_DELAY = 2.5;
const INTRO_DURATION = 5;
const INTERACTIVE_AT = 3;
const ICON_ORBIT_SPEED = 0.06;
const HOVER_SCALE = 1.2;
const HOVER_SCALE_DURATION = 0.2;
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
}

interface IconNode {
  id: Lobby3DEntryId | null;
  key: string;
  mesh: THREE.Mesh;
  material: IconMaterial;
  angle: number;
  radius: number;
  scale: number;
}

export function createWheelScene(host: HTMLElement, options: WheelSceneOptions): WheelScene {
  const { compact, reducedMotion } = options;
  const pixelRatio = Math.min(window.devicePixelRatio || 1, compact ? 1.25 : 2);
  // Opaque like the reference renderer: additive star halos would otherwise composite
  // onto the transparent canvas as dark squares.
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(pixelRatio);
  renderer.setClearColor(0x020106, 1);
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
    const material = track(createStarRingMaterial({ opacity, pixelRatio }));
    const points = new THREE.Points(starRingGeometry(inner, outer, starCount(count), color), material);
    points.frustumCulled = false;
    points.renderOrder = renderOrder;
    parent.add(points);
    twinkleMaterials.push(material);
    return material;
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

  addStarRing(background, 0.9, 3.0, 360, 1, new THREE.Color(0xffffff), 2);

  const meteorTexture = loadTexture('meteor.webp');
  const meteor = new THREE.Mesh(
    track(new THREE.PlaneGeometry(1, 1)),
    track(new THREE.MeshBasicMaterial({ map: meteorTexture, transparent: true, opacity: 0.25, side: THREE.DoubleSide, depthWrite: false })),
  );
  meteor.position.set(-5, 2.92, -3);
  meteor.scale.set(8.33, 8.33, 1);
  meteor.renderOrder = -30;
  scene.add(meteor);

  const galaxy = new THREE.Group();
  galaxy.rotation.set(TILT[0], TILT[1], TILT[2]);
  scene.add(galaxy);

  const starBase = [0.8, 0.6, 0.5, 0.6];
  const starMaterials = [
    addStarRing(galaxy, 0.57, 0.9, 1500, starBase[0]!, STAR_COLOR, 5),
    addStarRing(galaxy, 1.12, 1.35, 1500, starBase[1]!, STAR_COLOR, 5),
    addStarRing(galaxy, 1.5, 2.3, 5000, starBase[2]!, STAR_COLOR, 5),
    addStarRing(galaxy, 2.2, 3.0, 5000, starBase[3]!, STAR_COLOR, 5),
  ];

  const circleGeometry = track(new THREE.PlaneGeometry(1, 1));
  const fadingMeshes: FadingMesh[] = [];
  function addDecorativePlane(file: string, size: number, opacity: number, z: number, position: [number, number] = [0, 0], speed = 0) {
    const material = track(new THREE.MeshBasicMaterial({ map: loadTexture(file), alphaMap: alphaTexture, transparent: true, side: THREE.DoubleSide, alphaTest: 0.1, opacity, depthWrite: false }));
    const mesh = new THREE.Mesh(circleGeometry, material);
    mesh.scale.set(size, size, 1);
    mesh.position.set(position[0], position[1], z);
    mesh.renderOrder = speed === 0 ? 12 : 10;
    galaxy.add(mesh);
    fadingMeshes.push({ mesh, material, baseOpacity: opacity });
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

  const nebulaTexture = loadTexture('space-purple-dream.webp');
  function addNebula(scale: number, opacity: number, brightness: number, z: number, rotationX: number) {
    const material = track(new THREE.MeshBasicMaterial({ map: nebulaTexture, transparent: true, opacity, depthWrite: false }));
    material.color.setRGB(brightness, brightness, brightness);
    const mesh = new THREE.Mesh(track(new THREE.PlaneGeometry(2, 2)), material);
    mesh.scale.setScalar(scale);
    mesh.position.set(-0.55, 0.1, z);
    mesh.rotation.x = rotationX;
    mesh.renderOrder = 1;
    galaxy.add(mesh);
    fadingMeshes.push({ mesh, material, baseOpacity: opacity });
  }
  addNebula(5, 0.95, 2.8, -0.35, 0);
  addNebula(2.8, 0.9, 2, -0.5, 0.1);

  const axisGeometry = track(new THREE.BufferGeometry());
  {
    const vertices: number[] = [];
    const length = 5.5;
    const spacing = 0.02;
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
  galaxy.add(axisStars);

  const emptyTexture = track(new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1, THREE.RGBAFormat));
  emptyTexture.needsUpdate = true;

  const iconRoot = new THREE.Group();
  iconRoot.rotation.set(TILT[0], TILT[1], TILT[2]);
  scene.add(iconRoot);
  const iconGeometry = track(new THREE.PlaneGeometry(0.2, 0.2));
  const iconNodes: IconNode[] = [];
  const pickables: THREE.Mesh[] = [];
  const nodeById = new Map<Lobby3DEntryId, IconNode>();

  function addIconRing(ids: readonly (Lobby3DEntryId | null)[], radius: number) {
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
      iconRoot.add(mesh);
      const node: IconNode = {
        id,
        key: `icon.${iconNodes.length}`,
        mesh,
        material,
        angle: (index / ids.length) * Math.PI * 2,
        radius,
        scale: 1,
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
    addIconRing(options.entries.inner, 0.6);
    addIconRing(options.entries.outer, 1.5);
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
      hovered.material.uniforms.u_borderColor.value.copy(normalBorder);
      hovered.material.uniforms.u_backgroundColor.value.copy(normalBackground);
    }
    hovered = node;
    if (node) {
      setTween(node.key, node.scale, HOVER_SCALE, HOVER_SCALE_DURATION, power1Out, now);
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
    fadingMeshes.forEach((entry, index) => {
      setTween(`mesh.${index}`, entry.material.opacity, target === 'rest' ? entry.baseOpacity : 0.2, duration, sineInOut, now);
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

    if (mode === 'intro' && elapsed >= INTERACTIVE_AT) mode = 'idle';
    if (mode === 'collapsing' && now - modeAt >= 2) mode = 'detail';
    if (mode === 'resetting' && now - modeAt >= 2.5) {
      mode = 'idle';
      iconRoot.visible = true;
    }

    const backgroundProgress = reducedMotion ? 1 : power1Out(clamp01(elapsed / 3));
    background.position.y = 10 * (1 - backgroundProgress);
    backgroundMaterial.opacity = 0.3 * backgroundProgress;
    moonMaterial.opacity = 0.3 * backgroundProgress;

    const introScale = reducedMotion ? 1 : elasticOut(clamp01((elapsed - INTRO_DELAY) / INTRO_DURATION));
    galaxy.scale.setScalar(introScale);
    iconRoot.scale.setScalar(introScale);

    if (!reducedMotion) {
      orbitAngle += ICON_ORBIT_SPEED * delta;
      const targetSpeed = now < speedBurstUntil ? 10 : 1;
      extraSpeed += (targetSpeed - extraSpeed) * (1 - Math.exp(-6.3 * delta));
      for (const circle of circles) circle.mesh.rotation.z += circle.speed * 0.6 * extraSpeed * delta;
      for (const item of ringItems) item.mesh.rotation.z += item.speed * 0.6 * delta;
      meteor.rotation.z += 0.018 * delta;
    }

    for (const node of iconNodes) {
      const angle = node.angle + orbitAngle;
      node.mesh.position.x = Math.cos(angle) * node.radius;
      node.mesh.position.y = Math.sin(angle) * node.radius;
      node.scale = readTween(node.key, now, node.scale);
      node.mesh.scale.setScalar(node.scale);
    }

    galaxy.rotation.set(readTween('galaxy.x', now, galaxy.rotation.x), readTween('galaxy.y', now, galaxy.rotation.y), readTween('galaxy.z', now, galaxy.rotation.z));
    galaxy.position.z = readTween('galaxy.depth', now, galaxy.position.z);
    starMaterials.forEach((material, index) => {
      material.uniforms.opacity.value = readTween(`star.${index}`, now, material.uniforms.opacity.value);
    });
    fadingMeshes.forEach((entry, index) => {
      entry.material.opacity = readTween(`mesh.${index}`, now, entry.material.opacity);
    });
    axisMaterial.uniforms.opacity.value = readTween('axis', now, axisMaterial.uniforms.opacity.value);

    const shaderTime = reducedMotion ? 0 : elapsed;
    for (const material of twinkleMaterials) material.uniforms.time.value = shaderTime;

    let cameraZ = baseCameraZ;
    if (!reducedMotion && elapsed < 13) {
      cameraZ = elapsed < 3 ? baseCameraZ - linear(elapsed / 3) : baseCameraZ - 1 + linear((elapsed - 3) / 10);
    }
    if (pulseStart !== null) {
      cameraZ += pulseOffset(now - pulseStart);
      if (now - pulseStart >= 2) pulseStart = null;
    }
    const sway = reducedMotion ? 0 : clamp01((elapsed - 12) / 3);
    camera.position.set(Math.sin(elapsed * 0.2) * 0.1 * sway, Math.cos(elapsed * 0.17) * 0.06 * sway, cameraZ);

    renderer.render(scene, camera);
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
