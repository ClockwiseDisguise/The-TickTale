import * as THREE from 'three';
import type { Lobby3DEntryId } from './entries';
import { createAxisStarsMaterial, createIconMaterial, createStarRingMaterial, createSkyMaterial, type IconMaterial, type StarRingMaterial } from './shaders';

const ASSET_BASE = '/lobby3d/';
// Projection fitted to the 16:9 viewport without the letterbox bars.
export const TILT: readonly [number, number, number] = [-1.21, -0.279, -0.039];
const STAR_COLOR = new THREE.Color(0.46, 0.52, 0.78);
// The continuous inner stroke of circle-C.png is 533 px from its center.
const OUTER_TRACK_RADIUS_UV = 533 / 1428;

export interface WheelSceneEntrySlots {
  inner: readonly (Lobby3DEntryId | null)[];
  outer: readonly (Lobby3DEntryId | null)[];
}

export interface WheelGeometryOptions {
  entries: WheelSceneEntrySlots;
  icons: Map<Lobby3DEntryId, HTMLCanvasElement>;
  compact: boolean;
}

interface FadingMesh {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  baseOpacity: number;
  baseScale: number;
  delay: number;
  duration: number;
}

export interface IconNode {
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

export function buildWheelGeometry(options: WheelGeometryOptions, resources: {
  assets: THREE.LoadingManager;
  pixelRatio: number;
  anisotropy: number;
  track<T extends { dispose(): void }>(item: T): T;
}) {
  const { compact } = options;
  const { assets, pixelRatio, anisotropy, track } = resources;
  const scene = new THREE.Scene();
  const textureLoader = new THREE.TextureLoader(assets);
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
    return { material, baseOpacity: opacity };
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

  const starRings = [
    addStarRing(starLayer, 0.57, 0.9, 800, 0.33, STAR_COLOR, 5),
    addStarRing(starLayer, 1.12, 1.35, 800, 0.27, STAR_COLOR, 5),
    addStarRing(starLayer, 1.42, 2.24, 4800, 0.24, STAR_COLOR, 5),
    addStarRing(starLayer, 2.16, 3.0, 5200, 0.34, STAR_COLOR, 5),
  ];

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
    });
  }

  if (!compact) {
    addIconRing(options.entries.outer, () => outerTrack.mesh.scale.x * OUTER_TRACK_RADIUS_UV, outerTrack.mesh.position.z, -0.75, 6);
    addIconRing(options.entries.inner, () => 0.89, 0.125, 0.32, 0);
  }

  return {
    scene, skyMaterial, wheelRoot, galaxy, iconRoot, iconNodes,
    stars: { starRings, twinkleMaterials, axisMaterial },
    decorations: { circles, ringItems, decoFades, satellite, backing },
  };
}
