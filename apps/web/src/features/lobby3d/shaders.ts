import * as THREE from 'three';

type MaterialWithUniforms<TValues> = THREE.ShaderMaterial & {
  uniforms: { [K in keyof TValues]: THREE.IUniform<TValues[K]> };
};

export type StarRingMaterial = MaterialWithUniforms<{
  time: number;
  size: number;
  opacity: number;
  glowIntensity: number;
  glowSpeed: number;
  fixedGlowRadius: number;
  gradientGlowRadius: number;
  pixelRatio: number;
}>;

export type AxisStarsMaterial = MaterialWithUniforms<{
  pixelRatio: number;
  opacity: number;
  uColor: THREE.Color;
}>;

export type SweepMaterial = MaterialWithUniforms<{
  u_theta: number;
  u_intensity: number;
  u_rim: number;
  u_core: number;
  u_halo: number;
  u_tail: number;
}>;

export type IconMaterial = MaterialWithUniforms<{
  u_texture: THREE.Texture;
  u_opacity: number;
  u_spin: number;
  u_rhombusOpacity: number;
  u_borderWidth: number;
  u_borderColor: THREE.Color;
  u_borderSmoothness: number;
  u_borderRadius: number;
  u_rhombusSize: number;
  u_rhombusOffset: number;
  u_backgroundColor: THREE.Color;
}>;

export function createStarRingMaterial({ opacity, pixelRatio, size = 10 }: { opacity: number; pixelRatio: number; size?: number }): StarRingMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      time: { value: 0 },
      size: { value: size },
      opacity: { value: opacity },
      glowIntensity: { value: 1.8 },
      glowSpeed: { value: 1.73 },
      fixedGlowRadius: { value: 0.08 },
      gradientGlowRadius: { value: 0.15 },
      pixelRatio: { value: pixelRatio },
    },
    vertexShader: /* glsl */ `
      uniform float size;
      uniform float pixelRatio;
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
        gl_PointSize = size * pixelRatio;
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float time;
      uniform float opacity;
      uniform float glowIntensity;
      uniform float glowSpeed;
      uniform float fixedGlowRadius;
      uniform float gradientGlowRadius;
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
        float brightness = (sin(time * vFrequency + vOffset) + 1.0) / 2.0;
        vec3 finalColor = vColor * brightness * (fixedGlow + gradientGlow);
        gl_FragColor = vec4(finalColor, opacity);
      }
    `,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    vertexColors: true,
  }) as StarRingMaterial;
}

export function createAxisStarsMaterial(pixelRatio: number): AxisStarsMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      pixelRatio: { value: pixelRatio },
      opacity: { value: 1 },
      uColor: { value: new THREE.Color('#9b9b9b') },
    },
    vertexShader: /* glsl */ `
      uniform float pixelRatio;
      void main() {
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        gl_PointSize = 3.0 * pixelRatio;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float opacity;
      void main() {
        gl_FragColor = vec4(uColor, opacity);
      }
    `,
    transparent: true,
    depthWrite: false,
  }) as AxisStarsMaterial;
}

// A comet of light riding the outer rim: bright head plus a decaying tail, with a
// thin core line and a soft halo so the sweep reads on the textured ring.
export function createSweepMaterial(rim: number): SweepMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      u_theta: { value: 0 },
      u_intensity: { value: 0 },
      u_rim: { value: rim },
      u_core: { value: 0.009 },
      u_halo: { value: 0.05 },
      u_tail: { value: 0.3 },
    },
    vertexShader: /* glsl */ `
      varying vec2 v_p;
      void main() {
        v_p = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform float u_theta;
      uniform float u_intensity;
      uniform float u_rim;
      uniform float u_core;
      uniform float u_halo;
      uniform float u_tail;
      varying vec2 v_p;
      const float PI = 3.14159265;
      const float TAU = 6.28318531;
      void main() {
        float r = length(v_p);
        float d = mod(atan(v_p.y, v_p.x) - u_theta + PI, TAU) - PI;
        float head = exp(-pow(d / u_tail, 2.0));
        float trail = d < 0.0 ? exp(d / (u_tail * 2.5)) : 0.0;
        float core = exp(-pow((r - u_rim) / u_core, 2.0));
        float halo = exp(-pow((r - u_rim) / u_halo, 2.0));
        float glow = (head + trail * 0.5) * (core + 0.45 * halo) + 0.06 * halo;
        glow *= u_intensity;
        vec3 color = mix(vec3(0.66, 0.82, 1.0), vec3(1.0), head);
        gl_FragColor = vec4(color * glow, glow);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  }) as SweepMaterial;
}

export function createIconMaterial(texture: THREE.Texture, empty = false): IconMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      u_texture: { value: texture },
      u_opacity: { value: 1 },
      u_spin: { value: 0 },
      u_rhombusOpacity: { value: 0 },
      u_borderWidth: { value: empty ? 0.02 : 0.01 },
      u_borderColor: { value: new THREE.Color(empty ? '#8a8299' : '#c9c5c5') },
      u_borderSmoothness: { value: 0.01 },
      u_borderRadius: { value: 0.1 },
      u_rhombusSize: { value: 0.1 },
      u_rhombusOffset: { value: 0.9 },
      u_backgroundColor: { value: new THREE.Color(empty ? '#0b0812' : '#1e1e25') },
    },
    vertexShader: /* glsl */ `
      varying vec2 v_uv;
      void main() {
        v_uv = uv;
        // Billboard in view space: the quad stays at its orbit slot but never rotates
        // away from the camera, so icons read as circles instead of tilted ellipses.
        float iconScale = length(modelMatrix[0].xyz);
        vec4 mvPosition = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        mvPosition.xy += position.xy * iconScale;
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      varying vec2 v_uv;
      uniform sampler2D u_texture;
      uniform float u_opacity;
      uniform float u_spin;
      uniform float u_rhombusOpacity;
      uniform float u_borderWidth;
      uniform vec3 u_borderColor;
      uniform float u_borderSmoothness;
      uniform float u_borderRadius;
      uniform float u_rhombusSize;
      uniform float u_rhombusOffset;
      uniform vec3 u_backgroundColor;

      void main() {
        vec2 st = v_uv * 2.0 - 1.0;
        float radius = 1.0 - u_borderRadius;
        float circleDist = length(st) - radius;
        bool isInBorder = abs(circleDist) < u_borderWidth;

        // Only the diamonds spin; the ring and glyph stay put, so rotate the
        // sampling space instead of the quad.
        float cs = cos(u_spin);
        float sn = sin(u_spin);
        vec2 spun = mat2(cs, sn, -sn, cs) * st;

        vec2 rhombusPositions[4];
        rhombusPositions[0] = vec2(0.0, u_rhombusOffset);
        rhombusPositions[1] = vec2(0.0, -u_rhombusOffset);
        rhombusPositions[2] = vec2(u_rhombusOffset, 0.0);
        rhombusPositions[3] = vec2(-u_rhombusOffset, 0.0);

        float diamondDist = 1e3;
        for (int i = 0; i < 4; i++) {
          vec2 q = spun - rhombusPositions[i];
          diamondDist = min(diamondDist, abs(q.x) + abs(q.y) - u_rhombusSize);
        }

        float diamondCore = (1.0 - smoothstep(-0.004, 0.004, diamondDist)) * u_rhombusOpacity;
        float diamondHalo = exp(-max(diamondDist, 0.0) * 10.0) * u_rhombusOpacity;

        // Premultiplied additive accumulation: alpha stays 1 so the halo can
        // spill past the rim without being scaled by the panel's opacity.
        vec3 accum = u_borderColor * (diamondCore + diamondHalo * 0.75);

        if (isInBorder) {
          accum += u_borderColor * u_opacity;
        } else if (circleDist <= 0.0) {
          vec4 text_color = texture2D(u_texture, v_uv);
          text_color.a -= 0.2;
          if (text_color.a < 0.2) {
            accum += u_backgroundColor * u_opacity;
          } else {
            accum += text_color.rgb * text_color.a * u_opacity;
          }
        }

        if (accum.r + accum.g + accum.b < 0.003) discard;
        gl_FragColor = vec4(accum, 1.0);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
  }) as IconMaterial;
}
