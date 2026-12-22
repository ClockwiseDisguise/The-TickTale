import * as THREE from 'three';
import type { Lobby3DEntryId } from './entries';
import { power1Out, type Ease } from './tween';
import type { IconNode } from './wheelGeometry';

const HOVER_SCALE = 1.2;
const HOVER_SCALE_DURATION = 0.2;
const HOVER_SPIN = Math.PI / 2;
const HOVER_SPIN_DURATION = 0.45;
const HOVER_RHOMBUS_IN = 0.25;
const HOVER_RHOMBUS_OUT = 0.16;
const HOVER_LABEL_DELAY_MS = 60;

export function bindWheelInteraction(canvas: HTMLCanvasElement, camera: THREE.PerspectiveCamera,
  iconNodes: readonly IconNode[], options: {
    reducedMotion: boolean;
    isIdle(): boolean;
    onHover(id: Lobby3DEntryId | null): void;
    onPick(id: Lobby3DEntryId): void;
    setTween(key: string, from: number, to: number, duration: number, ease: Ease, now: number): void;
  }) {
  const { reducedMotion, isIdle, setTween } = options;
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
  function pickAt(event: PointerEvent): IconNode | null {
    if (!isIdle()) return null;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    for (const node of iconNodes) {
      if (!node.id) continue;
      projected.setFromMatrixPosition(node.mesh.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
      const radius = -0.085 * node.scale * camera.projectionMatrix.elements[5]! * rect.height / (2 * projected.z);
      projected.applyMatrix4(camera.projectionMatrix);
      const dx = event.clientX - rect.left - (1 + projected.x) * rect.width / 2;
      const dy = event.clientY - rect.top - (1 - projected.y) * rect.height / 2;
      if (Math.hypot(dx, dy) <= Math.max(14, radius)) return node;
    }
    return null;
  }

  function onPointerMove(event: PointerEvent) {
    if (event.pointerType === 'touch') return;
    if (!isIdle()) {
      canvas.style.cursor = 'default';
      return;
    }
    const node = pickAt(event);
    const id = node?.id ?? null;
    canvas.style.cursor = id ? 'pointer' : 'default';
    if (id === hoverCandidate) return;
    hoverCandidate = id;
    setVisualHover(node);
    if (hoverTimer !== null) window.clearTimeout(hoverTimer);
    hoverTimer = window.setTimeout(() => {
      hoverTimer = null;
      if (!isIdle()) return;
      announceHover(hoverCandidate);
    }, HOVER_LABEL_DELAY_MS);
  }

  function onPointerDown(event: PointerEvent) {
    if (event.button !== 0) return;
    pressId = pickAt(event)?.id ?? null;
  }

  function onPointerUp(event: PointerEvent) {
    if (event.button !== 0) return;
    const id = pickAt(event)?.id ?? null;
    const clicked = id && id === pressId ? id : null;
    pressId = null;
    if (clicked) options.onPick(clicked);
  }

  function onPointerCancel() {
    pressId = null;
  }

  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerleave', clearHover);
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerCancel);

  return {
    clearHover,
    dispose() {
      if (hoverTimer !== null) window.clearTimeout(hoverTimer);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerleave', clearHover);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerCancel);
    },
  };
}
