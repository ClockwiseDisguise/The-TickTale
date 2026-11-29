// Demo-only scene. Three.js is loaded from a CDN so this preview needs no new
// workspace dependency; swap the import to `three` once the package is added.
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.174.0/build/three.module.js';

export type LobbyEntryId = 'play' | 'simulation' | 'wiki' | 'friends';
export type LobbyCorner = 'tl' | 'tr' | 'bl' | 'br';

export interface EntrySlot {
  id: LobbyEntryId;
  angle: number;
}

export interface EntryAnchor {
  id: LobbyEntryId;
  x: number;
  y: number;
  scale: number;
  near: number;
}

export interface LobbySceneOptions {
  slots: EntrySlot[];
  onPick(id: LobbyEntryId): void;
  onHover(id: LobbyEntryId | null): void;
  onFrame(anchors: EntryAnchor[]): void;
}

export interface LobbyScene {
  setMode(mode: '3d' | '2d'): void;
  setHover(id: LobbyEntryId | null): void;
  setActive(id: LobbyEntryId | null): void;
  setCorner(corner: LobbyCorner | null): void;
  settledScreen(id: LobbyEntryId): { x: number; y: number } | null;
  destroy(): void;
}

const ENTRY_RADIUS = 1.78;
const ORB_Z = 0.14;
const GALAXY_TILT = new THREE.Euler(-0.96, -0.16, -0.12);
const STAGE_Z = 5.15;
const FLAT_Z = 4.35;
const FLAT_FOV = 45;
const CORNER_ANGLE: Record<LobbyCorner, number> = {
  tl: (3 * Math.PI) / 4,
  tr: Math.PI / 4,
  bl: (-3 * Math.PI) / 4,
  br: -Math.PI / 4,
};

interface Orb {
  id: LobbyEntryId;
  group: THREE.Group;
  sigil: THREE.Mesh;
  glow: THREE.Mesh;
  material: THREE.ShaderMaterial;
  glowMaterial: THREE.MeshBasicMaterial;
  angle: number;
  hover: number;
}

function smoothstep(value: number) {
  return value * value * (3 - 2 * value);
}

function createStarSprite(core: string, mid: string, edge: string) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, core);
  gradient.addColorStop(0.28, mid);
  gradient.addColorStop(1, edge);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createStarRing(config: {
  innerRadius: number;
  outerRadius: number;
  starCounts: number;
  opacity: number;
  size: number;
  color: THREE.Color;
}) {
  const { innerRadius, outerRadius, starCounts, opacity, size, color } = config;
  const geometry = new THREE.BufferGeometry();
  const positions = new Float32Array(starCounts * 3);
  const colors = new Float32Array(starCounts * 3);
  const offsets = new Float32Array(starCounts);
  const frequencies = new Float32Array(starCounts);

  for (let i = 0; i < starCounts; i += 1) {
    const i3 = i * 3;
    const angle = Math.random() * Math.PI * 2;
    const radius = innerRadius + Math.random() * (outerRadius - innerRadius);
    const randomOffset = (Math.random() - 0.5) * 0.5 * (outerRadius - innerRadius);
    const finalRadius = radius + randomOffset;
    positions[i3] = Math.cos(angle) * finalRadius;
    positions[i3 + 1] = Math.sin(angle) * finalRadius;
    positions[i3 + 2] = (Math.random() - 0.5) * 0.04;

    const warmth = Math.random();
    colors[i3] = color.r * (0.74 + warmth * 0.18);
    colors[i3 + 1] = color.g * (0.8 + warmth * 0.2);
    colors[i3 + 2] = color.b * (0.88 + warmth * 0.24);

    offsets[i] = Math.random() * Math.PI * 2;
    frequencies[i] = 0.6 + Math.random() * 1.3;
  }

  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('offset', new THREE.BufferAttribute(offsets, 1));
  geometry.setAttribute('frequency', new THREE.BufferAttribute(frequencies, 1));

  const material = new THREE.ShaderMaterial({
    uniforms: {
      time: { value: 0 },
      size: { value: size },
      opacity: { value: opacity },
      glowIntensity: { value: 1.15 },
      glowSpeed: { value: 1.4 },
      fixedGlowRadius: { value: 0.14 },
      gradientGlowRadius: { value: 0.3 },
    },
    vertexShader: /* glsl */ `
      uniform float size;
      attribute float offset;
      attribute float frequency;
      varying float vOffset;
      varying float vFrequency;
      varying vec3 vColor;
      void main() {
        vOffset = offset;
        vFrequency = frequency;
        vColor = color;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = size;
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float time;
      uniform float glowIntensity;
      uniform float glowSpeed;
      uniform float fixedGlowRadius;
      uniform float gradientGlowRadius;
      uniform float opacity;
      varying float vOffset;
      varying float vFrequency;
      varying vec3 vColor;
      void main() {
        vec2 coord = gl_PointCoord - 0.5;
        float len = length(coord);
        if (len > 0.5) discard;

        float fixedGlow = step(len, fixedGlowRadius);
        float gradientGlow = 1.0 - smoothstep(fixedGlowRadius, fixedGlowRadius + gradientGlowRadius, len);
        float glowAnimation = sin(time * glowSpeed * vFrequency + vOffset) * 0.5 + 0.5;
        gradientGlow *= glowAnimation * glowIntensity;
        float brightness = sin(time * vFrequency + vOffset) * 0.28 + 0.72;
        vec3 finalColor = vColor * brightness * (fixedGlow + gradientGlow);
        gl_FragColor = vec4(finalColor, opacity);
      }
    `,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    vertexColors: true,
  });

  return new THREE.Points(geometry, material);
}

function createCircleTexture(url: string) {
  const texture = new THREE.TextureLoader().load(url);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function addDecorativeCircle(
  galaxy: THREE.Group,
  url: string,
  size: number,
  opacity: number,
  speed: number,
  tint: number,
  z: number,
) {
  const material = new THREE.MeshBasicMaterial({
    map: createCircleTexture(url),
    color: new THREE.Color(tint),
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
  mesh.scale.set(size, size, 1);
  mesh.position.z = z;
  mesh.userData.spin = speed;
  galaxy.add(mesh);
  return mesh;
}

function createClockFaceTexture() {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const c = size / 2;
  ctx.translate(c, c);

  const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, c);
  halo.addColorStop(0, 'rgba(255,246,222,0.9)');
  halo.addColorStop(0.16, 'rgba(246,197,101,0.42)');
  halo.addColorStop(0.44, 'rgba(246,197,101,0.1)');
  halo.addColorStop(1, 'rgba(246,197,101,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(-c, -c, size, size);

  for (const [radius, width, alpha] of [[0.94, 2, 0.5], [0.78, 1.5, 0.7], [0.68, 1, 0.35]] as const) {
    ctx.beginPath();
    ctx.arc(0, 0, c * radius, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(255,231,178,${alpha})`;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  for (let i = 0; i < 12; i += 1) {
    const angle = (i / 12) * Math.PI * 2;
    const major = i % 3 === 0;
    const from = c * 0.79;
    const to = c * (major ? 0.89 : 0.84);
    ctx.beginPath();
    ctx.moveTo(Math.cos(angle) * from, Math.sin(angle) * from);
    ctx.lineTo(Math.cos(angle) * to, Math.sin(angle) * to);
    ctx.strokeStyle = major ? 'rgba(255,244,214,0.95)' : 'rgba(255,231,178,0.55)';
    ctx.lineWidth = major ? 5 : 2;
    ctx.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createHand(length: number, width: number, color: number, opacity: number) {
  const geometry = new THREE.PlaneGeometry(width, length);
  geometry.translate(0, length / 2, 0);
  return new THREE.Mesh(
    geometry,
    new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
}

function createOrb() {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uHover: { value: 0 },
      uActive: { value: 0 },
      uColor: { value: new THREE.Color('#d9b26e') },
      uColorHot: { value: new THREE.Color('#fff1c9') },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uHover;
      uniform float uActive;
      uniform vec3 uColor;
      uniform vec3 uColorHot;
      varying vec2 vUv;
      void main() {
        vec2 st = vUv * 2.0 - 1.0;
        float r = length(st);
        if (r > 0.99) discard;

        float breathe = sin(uTime * 1.3) * 0.5 + 0.5;
        float heat = clamp(uHover * 0.85 + uActive + breathe * 0.12, 0.0, 1.0);
        vec3 color = mix(uColor, uColorHot, heat);

        float ring = 1.0 - smoothstep(0.012, 0.035, abs(r - 0.82));
        float innerRing = 1.0 - smoothstep(0.005, 0.018, abs(r - 0.6));
        float fill = (1.0 - smoothstep(0.0, 0.82, r)) * (0.05 + 0.1 * heat);
        float core = exp(-r * r * 42.0) * (0.25 + 0.55 * heat);

        float diamonds = 0.0;
        for (int i = 0; i < 4; i++) {
          float angle = float(i) * 1.5707963;
          vec2 dir = vec2(cos(angle), sin(angle));
          vec2 p = st - dir * 0.9;
          float d = abs(p.x) + abs(p.y);
          diamonds = max(diamonds, 1.0 - smoothstep(0.035, 0.055, d));
        }

        float alpha = clamp(ring * 0.95 + innerRing * 0.4 + diamonds * 0.9 + fill + core, 0.0, 1.0);
        vec3 outColor = color * (0.8 + diamonds * 0.6 + core * 0.5);
        gl_FragColor = vec4(outColor, alpha);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: false,
  });

  const sigil = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.46), material);

  const glowMaterial = new THREE.MeshBasicMaterial({
    map: createStarSprite('rgba(255,255,255,1)', 'rgba(255,236,196,0.65)', 'rgba(255,236,196,0)'),
    color: new THREE.Color('#f6c565'),
    transparent: true,
    opacity: 0.16,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 1.15), glowMaterial);

  const group = new THREE.Group();
  group.add(glow);
  group.add(sigil);
  return { group, sigil, glow, material, glowMaterial };
}

export function createLobbyScene(container: HTMLElement, options: LobbySceneOptions): LobbyScene {
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 80);

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.className = 'l3d-canvas';
  container.appendChild(renderer.domElement);

  const galaxy = new THREE.Group();
  galaxy.rotation.copy(GALAXY_TILT);
  scene.add(galaxy);

  const starRing = createStarRing({ innerRadius: 0.62, outerRadius: 0.98, starCounts: 1800, opacity: 0.72, size: 9, color: new THREE.Color('#ccd8ee') });
  const midInnerRing = createStarRing({ innerRadius: 1.16, outerRadius: 1.42, starCounts: 2600, opacity: 0.48, size: 8, color: new THREE.Color('#b6c6e2') });
  const midOuterRing = createStarRing({ innerRadius: 1.55, outerRadius: 2.36, starCounts: 4600, opacity: 0.32, size: 7.5, color: new THREE.Color('#8fa3c6') });
  const outerRing = createStarRing({ innerRadius: 2.32, outerRadius: 3.02, starCounts: 4600, opacity: 0.24, size: 7, color: new THREE.Color('#798bb0') });
  galaxy.add(starRing, midInnerRing, midOuterRing, outerRing);

  const circles = [
    addDecorativeCircle(galaxy, '/lobby-3d/circle-A.png', 1.55, 0.55, 0.06, 0xf3d59b, 0.02),
    addDecorativeCircle(galaxy, '/lobby-3d/circle-B.png', 3.15, 0.34, -0.035, 0xe6be7a, 0.01),
    addDecorativeCircle(galaxy, '/lobby-3d/circle-C.png', 4.7, 0.3, 0.028, 0xdcb277, 0),
    addDecorativeCircle(galaxy, '/lobby-3d/circle-G.png', 6.1, 0.26, -0.02, 0xcfa86c, -0.01),
  ];

  const orbitGeometry = new THREE.RingGeometry(ENTRY_RADIUS - 0.004, ENTRY_RADIUS + 0.004, 160);
  const orbitLine = new THREE.Mesh(
    orbitGeometry,
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#f6c565'), transparent: true, opacity: 0.18, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
  );
  orbitLine.position.z = 0.05;
  galaxy.add(orbitLine);

  const clockFace = new THREE.Mesh(
    new THREE.PlaneGeometry(1.9, 1.9),
    new THREE.MeshBasicMaterial({ map: createClockFaceTexture(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  clockFace.position.z = 0.015;
  galaxy.add(clockFace);

  const hands = new THREE.Group();
  const minuteHand = createHand(0.55, 0.012, 0xfff0cd, 0.9);
  const hourHand = createHand(0.34, 0.02, 0xffe4a5, 0.9);
  hands.add(minuteHand, hourHand);
  hands.position.z = 0.04;
  galaxy.add(hands);

  const centerCap = new THREE.Mesh(
    new THREE.CircleGeometry(0.028, 24),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff1c9'), transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  centerCap.position.z = 0.045;
  galaxy.add(centerCap);

  const starSprite = createStarSprite('rgba(236,243,255,1)', 'rgba(158,182,222,0.4)', 'rgba(158,182,222,0)');
  const starCount = 1300;
  const starPositions = new Float32Array(starCount * 3);
  const starColors = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i += 1) {
    const i3 = i * 3;
    starPositions[i3] = (Math.random() - 0.5) * 30;
    starPositions[i3 + 1] = (Math.random() - 0.5) * 18;
    starPositions[i3 + 2] = -4 - Math.random() * 20;
    const tint = Math.random();
    starColors[i3] = 0.5 + tint * 0.16;
    starColors[i3 + 1] = 0.57 + tint * 0.18;
    starColors[i3 + 2] = 0.7 + tint * 0.2;
  }
  const starGeometry = new THREE.BufferGeometry();
  starGeometry.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
  starGeometry.setAttribute('color', new THREE.BufferAttribute(starColors, 3));
  const starField = new THREE.Points(
    starGeometry,
    new THREE.PointsMaterial({ size: 0.16, map: starSprite, vertexColors: true, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }),
  );
  scene.add(starField);

  const orbs: Orb[] = options.slots.map(slot => {
    const orb = createOrb();
    orb.group.position.set(Math.cos(slot.angle) * ENTRY_RADIUS, Math.sin(slot.angle) * ENTRY_RADIUS, ORB_Z);
    orb.group.userData.entryId = slot.id;
    orb.sigil.userData.entryId = slot.id;
    galaxy.add(orb.group);
    return {
      id: slot.id,
      group: orb.group,
      sigil: orb.sigil,
      glow: orb.glow,
      material: orb.material,
      glowMaterial: orb.glowMaterial,
      angle: slot.angle,
      hover: 0,
    };
  });

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2(-2, -2);
  const pointerSmooth = new THREE.Vector2(0, 0);
  let hovered: LobbyEntryId | null = null;
  let active: LobbyEntryId | null = null;
  let mode: '3d' | '2d' = '3d';
  let corner: LobbyCorner | null = null;
  let roll = 0;
  let flatten = 0;
  let width = 1;
  let height = 1;
  let frame = 0;
  let disposed = false;
  const clock = new THREE.Clock();

  function resize() {
    width = container.clientWidth || window.innerWidth;
    height = container.clientHeight || window.innerHeight;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }
  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(container);

  function localPointer(event: PointerEvent) {
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  }

  function pickAt(): LobbyEntryId | null {
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(orbs.map(orb => orb.sigil), false);
    return (hits[0]?.object.userData.entryId as LobbyEntryId | undefined) ?? null;
  }

  function applyHover(next: LobbyEntryId | null) {
    if (next === hovered) return;
    hovered = next;
    renderer.domElement.style.cursor = next ? 'pointer' : '';
    options.onHover(next);
  }

  function onPointerMove(event: PointerEvent) {
    localPointer(event);
    pointerSmooth.set(pointer.x, pointer.y);
    applyHover(pickAt());
  }

  function onPointerLeave() {
    pointer.set(-2, -2);
    pointerSmooth.set(0, 0);
    applyHover(null);
  }

  function onClick(event: MouseEvent) {
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    const id = pickAt();
    if (id) options.onPick(id);
  }

  renderer.domElement.addEventListener('pointermove', onPointerMove);
  renderer.domElement.addEventListener('pointerleave', onPointerLeave);
  renderer.domElement.addEventListener('click', onClick);

  const projected = new THREE.Vector3();
  const anchors: EntryAnchor[] = [];
  let elapsed = 0;

  function settledScreen(id: LobbyEntryId) {
    const orb = orbs.find(item => item.id === id);
    if (!orb) return null;
    const halfHeight = FLAT_Z * Math.tan(((FLAT_FOV / 2) * Math.PI) / 180);
    const halfWidth = halfHeight * (width / height);
    const depth = FLAT_Z / (FLAT_Z - ORB_Z);
    const x = (Math.cos(orb.angle) * ENTRY_RADIUS * depth) / halfWidth;
    const y = (Math.sin(orb.angle) * ENTRY_RADIUS * depth) / halfHeight;
    return {
      x: (x * 0.5 + 0.5) * width,
      y: (0.5 - y * 0.5) * height,
    };
  }

  function animate() {
    if (disposed) return;
    frame = requestAnimationFrame(animate);
    const delta = Math.min(clock.getDelta(), 0.05);
    elapsed += delta;

    const flattenTarget = mode === '2d' ? 1 : 0;
    const flattenRate = reduceMotion ? 90 : 3.4;
    flatten += (flattenTarget - flatten) * (1 - Math.exp(-delta * flattenRate));
    if (Math.abs(flatten - flattenTarget) < 0.001) flatten = flattenTarget;
    const eased = smoothstep(flatten);

    starRing.material.uniforms.time.value = elapsed;
    midInnerRing.material.uniforms.time.value = elapsed;
    midOuterRing.material.uniforms.time.value = elapsed;
    outerRing.material.uniforms.time.value = elapsed;

    for (const circle of circles) circle.rotation.z += (circle.userData.spin as number) * delta;

    const drift = reduceMotion ? 0 : 0.028;
    for (const orb of orbs) {
      orb.angle += drift * delta;
      orb.group.position.x = Math.cos(orb.angle) * ENTRY_RADIUS;
      orb.group.position.y = Math.sin(orb.angle) * ENTRY_RADIUS;
      const target = orb.id === hovered || orb.id === active ? 1 : 0;
      orb.hover += (target - orb.hover) * (1 - Math.exp(-delta * 14));
      orb.material.uniforms.uTime.value = elapsed;
      orb.material.uniforms.uHover.value = orb.hover;
      orb.material.uniforms.uActive.value = orb.id === active ? 1 : 0;
      const scale = 1 + orb.hover * 0.14;
      orb.sigil.scale.set(scale, scale, scale);
      orb.glowMaterial.opacity = 0.14 + orb.hover * 0.34;
    }

    minuteHand.rotation.z = -elapsed * 0.09 - 0.6;
    hourHand.rotation.z = -elapsed * 0.0075 - 2.1;

    let rollTarget = 0;
    if (corner) {
      const focused = orbs.find(orb => orb.id === active);
      if (focused) {
        const error = CORNER_ANGLE[corner] - (focused.angle + roll);
        rollTarget = roll + Math.atan2(Math.sin(error), Math.cos(error));
      }
    }
    roll += (rollTarget - roll) * (1 - Math.exp(-delta * (reduceMotion ? 90 : 5)));

    galaxy.rotation.x = THREE.MathUtils.lerp(GALAXY_TILT.x, 0, eased);
    galaxy.rotation.y = THREE.MathUtils.lerp(GALAXY_TILT.y, 0, eased);
    galaxy.rotation.z = THREE.MathUtils.lerp(GALAXY_TILT.z, 0, eased) + roll;

    const swayX = reduceMotion ? 0 : pointerSmooth.x * 0.22;
    const swayY = reduceMotion ? 0 : pointerSmooth.y * 0.12;
    const cameraX = THREE.MathUtils.lerp(swayX, 0, eased);
    const cameraY = THREE.MathUtils.lerp(0.62 + swayY, 0, eased);
    const cameraZ = THREE.MathUtils.lerp(STAGE_Z, FLAT_Z, eased);
    camera.position.set(cameraX, cameraY, cameraZ);
    camera.lookAt(0, THREE.MathUtils.lerp(-0.05, 0, eased), 0);
    camera.updateMatrixWorld();

    galaxy.position.set(0, 0, 0);
    galaxy.updateMatrixWorld(true);

    starField.position.x = pointerSmooth.x * 0.25;
    starField.position.y = pointerSmooth.y * 0.18;

    renderer.render(scene, camera);

    anchors.length = 0;
    for (const orb of orbs) {
      orb.group.getWorldPosition(projected);
      const distance = camera.position.distanceTo(projected);
      projected.project(camera);
      anchors.push({
        id: orb.id,
        x: (projected.x * 0.5 + 0.5) * width,
        y: (-projected.y * 0.5 + 0.5) * height,
        scale: THREE.MathUtils.clamp(5.4 / distance, 0.82, 1.12),
        near: THREE.MathUtils.clamp(1.18 - (distance - 4.2) * 0.16, 0.55, 1),
      });
    }
    options.onFrame(anchors);
  }
  animate();

  return {
    setMode(next) {
      mode = next;
    },
    setHover(next) {
      applyHover(next);
    },
    setActive(next) {
      active = next;
    },
    setCorner(next) {
      corner = next;
    },
    settledScreen,
    destroy() {
      disposed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      renderer.domElement.removeEventListener('click', onClick);
      scene.traverse(object => {
        const mesh = object as THREE.Mesh;
        mesh.geometry?.dispose();
        const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(material)) material.forEach(item => item.dispose());
        else material?.dispose();
      });
      starSprite.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
