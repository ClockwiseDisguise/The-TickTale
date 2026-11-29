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

export type IconMaterial = MaterialWithUniforms<{
  u_texture: THREE.Texture;
  u_borderWidth: number;
  u_borderColor: THREE.Color;
  u_borderSmoothness: number;
  u_borderRadius: number;
  u_rhombusSize: number;
  u_rhombusOffset: number;
  u_backgroundColor: THREE.Color;
}>;

export function createStarRingMaterial({ opacity, pixelRatio, size = 12.5 }: { opacity: number; pixelRatio: number; size?: number }): StarRingMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      time: { value: 0 },
      size: { value: size },
      opacity: { value: opacity },
      glowIntensity: { value: 2.5 },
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
    depthWrite: true,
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

export function createIconMaterial(texture: THREE.Texture, empty = false): IconMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      u_texture: { value: texture },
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
        vec4 modelPosition = modelMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * viewMatrix * modelPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      varying vec2 v_uv;
      uniform sampler2D u_texture;
      uniform float u_borderWidth;
      uniform vec3 u_borderColor;
      uniform float u_borderSmoothness;
      uniform float u_borderRadius;
      uniform float u_rhombusSize;
      uniform float u_rhombusOffset;
      uniform vec3 u_backgroundColor;

      float rhombusSDF(vec2 st) {
        float x = abs(st.x);
        float y = abs(st.y);
        return y < (-1.0 * x + u_rhombusSize) ? 0.0 : 1.0;
      }

      void main() {
        vec2 st = v_uv * 2.0 - 1.0;
        float radius = 1.0 - u_borderRadius;
        float circleDist = length(st) - radius;
        bool isInBorder = abs(circleDist) < u_borderWidth;

        vec2 rhombusPositions[4];
        rhombusPositions[0] = vec2(0.0, u_rhombusOffset);
        rhombusPositions[1] = vec2(0.0, -u_rhombusOffset);
        rhombusPositions[2] = vec2(u_rhombusOffset, 0.0);
        rhombusPositions[3] = vec2(-u_rhombusOffset, 0.0);

        bool isInRhombus = false;
        for (int i = 0; i < 4; i++) {
          if (rhombusSDF(st - rhombusPositions[i]) < 0.01) {
            isInRhombus = true;
            break;
          }
        }

        if (isInBorder || isInRhombus) {
          gl_FragColor = vec4(u_borderColor, 1.0);
          return;
        }
        if (circleDist > 0.0) discard;

        vec4 text_color = texture2D(u_texture, v_uv);
        text_color.a -= 0.2;
        if (text_color.a < 0.2) {
          gl_FragColor = vec4(u_backgroundColor, 1.0);
          return;
        }
        gl_FragColor = text_color;
      }
    `,
    transparent: false,
    blending: THREE.AdditiveBlending,
  }) as IconMaterial;
}
