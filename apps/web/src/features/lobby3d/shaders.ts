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
  u_opacity: number;
  u_spin: number;
  u_rhombusOpacity: number;
  u_flash: number;
  u_ornament: boolean;
  u_borderColor: THREE.Color;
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
      gradientGlowRadius: { value: 0.205 },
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
        gl_PointSize = size * pixelRatio * clamp(4.3 / -mvPosition.z, 0.65, 1.65);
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
        float gradientGlow = exp(-len * len / (gradientGlowRadius * gradientGlowRadius));
        float glowAnimation = sin(time * glowSpeed * vFrequency + vOffset) * 0.5 + 0.5;
        gradientGlow *= glowAnimation * glowIntensity;
        float brightness = (sin(time * vFrequency + vOffset) + 1.0) / 2.0;
        vec3 finalColor = vColor * brightness * (fixedGlow * .84 + gradientGlow);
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
        gl_PointSize = 1.2 * pixelRatio;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float opacity;
      void main() {
        gl_FragColor = vec4(uColor, 0.38 * opacity);
      }
    `,
    transparent: true,
    depthWrite: false,
  }) as AxisStarsMaterial;
}

// Screen-space sky keeps the clouds stationary while the dial rises.
export function createSkyMaterial(clouds: THREE.Texture) {
  return new THREE.ShaderMaterial({
    uniforms: { clouds: { value: clouds }, night: { value: 0 } },
    depthWrite: false,
    depthTest: false,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0., 1.);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform sampler2D clouds;
      uniform float night;
      void main() {
        vec2 p = vec2(vUv.x, 1. - vUv.y);
        vec3 mist = texture2D(clouds, vec2(.47 + p.x * .44, .72 - p.y * .38)).rgb;
        float west = exp(-4. * length(p - vec2(.04, .34)));
        float dust = texture2D(clouds, .15 + .65 * vUv).r;
        float band = exp(-55. * pow(abs(p.y + p.x * .91 - 1.64), 2.));
        vec3 sky = mix(vec3(.095,.153,.318), vec3(.008,.018,.045), night);
        sky *= 1. - .56 * p.x;
        sky += west * (vec3(.052,.04,.14) + mist * vec3(.035,.035,.08));
        sky += vec3(.19,.09,.32) * band * (.6 + dust * 3.) * (1. - .48 * night);
        sky += mist * (.099 - .055 * night);
        gl_FragColor = vec4(sky, 1.);
      }
    `,
  });
}

export function createIconMaterial(texture: THREE.Texture, empty = false): IconMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      u_texture: { value: texture },
      u_opacity: { value: 1 },
      u_spin: { value: 0 },
      u_rhombusOpacity: { value: 0 },
      u_flash: { value: 0 },
      u_ornament: { value: empty },
      u_borderColor: { value: new THREE.Color(empty ? '#8a8299' : '#c9c5c5') },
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
      uniform float u_flash;
      uniform bool u_ornament;
      uniform vec3 u_borderColor;
      uniform vec3 u_backgroundColor;

      void main() {
        // The outer half of the quad is reserved for the ignition halo.
        vec2 st = (v_uv * 2.0 - 1.0) * 2.0;
        float r = length(st);
        float aa = max(fwidth(r), .005);
        float disc = 1. - smoothstep(1. - aa, 1. + aa, r);
        float rim = 1. - smoothstep(.009, .009 + aa, abs(r - .97));

        // Only the diamonds spin; the ring and glyph stay put, so rotate the
        // sampling space instead of the quad.
        float cs = cos(u_spin);
        float sn = sin(u_spin);
        vec2 spun = mat2(cs, sn, -sn, cs) * st;

        vec2 rhombusPositions[4];
        rhombusPositions[0] = vec2(0.0, 1.0);
        rhombusPositions[1] = vec2(0.0, -1.0);
        rhombusPositions[2] = vec2(1.0, 0.0);
        rhombusPositions[3] = vec2(-1.0, 0.0);

        float diamondDist = 1e3;
        for (int i = 0; i < 4; i++) {
          vec2 q = spun - rhombusPositions[i];
          diamondDist = min(diamondDist, abs(q.x) + abs(q.y) - 0.1);
        }

        float diamondCore = (1.0 - smoothstep(-0.004, 0.004, diamondDist)) * u_rhombusOpacity;
        float diamondHalo = exp(-max(diamondDist, 0.0) * 10.0) * u_rhombusOpacity;

        float ink = texture2D(u_texture, st * .6 + .5).a;
        if (u_ornament) {
          // Inactive slots carry an engraved compass rose.
          float a = atan(st.y, st.x + .00001);
          float point = .21 + .45 * pow(abs(cos(4. * a)), 6.);
          ink = .58 * (1. - smoothstep(point - aa, point + aa, r));
          ink += .46 * (1. - smoothstep(.01, .01 + aa, abs(r - .45)));
        }
        vec3 silver = vec3(.66,.65,.71) * (.84 + st.y * .15);
        vec3 badge = mix(u_backgroundColor + .04 * pow(r, 5.), silver, ink);
        badge += rim * u_borderColor * .72;
        badge += u_flash * vec3(.19,.14,.32) * (1. + ink);
        float diamond = diamondCore + diamondHalo * .54;
        float halo = u_flash * exp(-4. * max(0., r - 1.)) * (1. - smoothstep(1.6, 2., r));
        vec3 color = mix(vec3(.48,.39,.86), badge, disc) + u_borderColor * diamond;
        float alpha = max(disc, max(halo * .72, diamond));
        gl_FragColor = vec4(color, u_opacity * alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
  }) as IconMaterial;
}
