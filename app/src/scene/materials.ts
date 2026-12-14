import * as THREE from "three";

/** Uniforms shared by every material: time, staged reveal, resection plane. */
export const shared = {
  uTime: { value: 0 },
  /** fragments above this RAS z are hidden (scene 1 sweep); +inf = all shown */
  uRevealZ: { value: 1e6 },
  /** resection surface (see resection/surface.ts): world -> local frame, grid half size, 3x3 heights */
  uCutW2L: { value: new THREE.Matrix4() },
  uCutS: { value: 60 },
  uCutH: { value: [0, 0, 0, 0, 0, 0, 0, 0, 0] as number[] },
  /** +1 / -1: sign of the plane function on the resected (tumor) side */
  uResectSign: { value: 1 },
  uResectOn: { value: 0 },
  uHideResected: { value: 0 },
};

const commonVert = /* glsl */ `
  varying vec3 vWorld;
  varying vec3 vObj;
  varying vec3 vNormalW;
  varying vec3 vNormalO;
  varying vec3 vViewDir;
  #ifdef COMMITTED
  attribute float aCutFace;
  attribute float aRim;
  varying float vCutFace;
  varying float vRim;
  #endif
  void main() {
    #ifdef COMMITTED
    vCutFace = aCutFace;
    vRim = aRim;
    #endif
    vec4 w = modelMatrix * vec4(position, 1.0);
    vObj = position;
    vNormalO = normal;
    vWorld = w.xyz;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - w.xyz);
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

const commonFrag = /* glsl */ `
  uniform float uTime;
  uniform float uRevealZ;
  uniform mat4 uCutW2L;
  uniform float uCutS;
  uniform float uCutH[9];
  uniform float uResectSign;
  uniform float uResectOn;
  uniform float uHideResected;
  varying vec3 vWorld;
  varying vec3 vObj;
  varying vec3 vNormalW;
  varying vec3 vNormalO;
  varying vec3 vViewDir;
  // f(p) = z_local - h(u, v): biquadratic 3x3 height grid, clamped outside the grid
  float cutF(vec3 p) {
    vec3 l = (uCutW2L * vec4(p, 1.0)).xyz;
    vec2 t = clamp(l.xy / uCutS, -1.0, 1.0);
    vec3 lu = vec3(0.5 * t.x * (t.x - 1.0), 1.0 - t.x * t.x, 0.5 * t.x * (t.x + 1.0));
    vec3 lv = vec3(0.5 * t.y * (t.y - 1.0), 1.0 - t.y * t.y, 0.5 * t.y * (t.y + 1.0));
    vec3 r = vec3(dot(lu, vec3(uCutH[0], uCutH[1], uCutH[2])),
                  dot(lu, vec3(uCutH[3], uCutH[4], uCutH[5])),
                  dot(lu, vec3(uCutH[6], uCutH[7], uCutH[8])));
    return l.z - dot(lv, r);
  }
  // object-space position: pieces lifted out after a committed cut keep their colouring
  float planeSide() { return cutF(vObj) * uResectSign; } // > 0: resected side
  void revealAndClip(float clipByPlane) {
    if (vWorld.z > uRevealZ) discard;
    if (clipByPlane > 0.5 && uResectOn > 0.5 && uHideResected > 0.5 && planeSide() > 0.0) discard;
  }
  float revealEdge() { return smoothstep(6.0, 0.0, abs(vWorld.z - uRevealZ)); }
`;

export interface SolidOptions {
  color: string;
  opacity?: number;
  clipByPlane?: boolean;
  pulse?: boolean;
}

/** Lit surface with a soft rim. Opaque by default; transparent when opacity < 1. */
export function solidMaterial(o: SolidOptions): THREE.ShaderMaterial {
  const opacity = o.opacity ?? 1;
  const m = new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uColor: { value: new THREE.Color(o.color) },
      uOpacity: { value: opacity },
      uHighlight: { value: 0 },
      uPulse: { value: o.pulse ? 1 : 0 },
      uClipByPlane: { value: o.clipByPlane ? 1 : 0 },
      uTintResected: { value: o.clipByPlane ? 1 : 0 },
    },
    vertexShader: commonVert,
    fragmentShader: commonFrag + /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uHighlight;
      uniform float uPulse;
      uniform float uClipByPlane;
      uniform float uTintResected;
      void main() {
        revealAndClip(uClipByPlane);
        vec3 n = normalize(vNormalW);
        if (!gl_FrontFacing) n = -n;
        vec3 l1 = normalize(vec3(0.4, 0.8, 0.6));
        vec3 l2 = normalize(vec3(-0.6, -0.3, 0.4));
        float diff = 0.55 * max(dot(n, l1), 0.0) + 0.25 * max(dot(n, l2), 0.0) + 0.3;
        vec3 h = normalize(l1 + vViewDir);
        float spec = pow(max(dot(n, h), 0.0), 40.0) * 0.35;
        float rim = pow(1.0 - abs(dot(n, vViewDir)), 3.0);
        vec3 base = uColor;
        if (uTintResected > 0.5 && uResectOn > 0.5 && planeSide() > 0.0) base = mix(base, vec3(0.96, 0.25, 0.37), 0.55);
        vec3 c = base * diff + spec + rim * 0.35 * mix(base, vec3(1.0), 0.5);
        float pulse = uPulse * (0.5 + 0.5 * sin(uTime * 3.0));
        c += base * pulse * 0.45;
        c += vec3(0.13, 0.83, 0.93) * (rim * 1.4 + 0.15) * uHighlight;
        c += vec3(0.13, 0.83, 0.93) * revealEdge();
        gl_FragColor = vec4(c, uOpacity);
      }
    `,
    transparent: opacity < 1,
    depthWrite: opacity >= 1,
    side: THREE.DoubleSide,
  });
  return m;
}

export interface GlassOptions {
  color: string;
  intensity?: number;
  power?: number;
  /** animated scan band (hologram) */
  scan?: boolean;
}

/**
 * Additive fresnel shell. Additive blending is order-independent, so nested
 * glass layers (skin, bones, liver) need no sorting (PRD section 4).
 */
export function glassMaterial(o: GlassOptions): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uColor: { value: new THREE.Color(o.color) },
      uOpacity: { value: 1 },
      uIntensity: { value: o.intensity ?? 1 },
      uPower: { value: o.power ?? 2.5 },
      uScan: { value: o.scan ? 1 : 0 },
      uHighlight: { value: 0 },
    },
    vertexShader: commonVert,
    fragmentShader: commonFrag + /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uIntensity;
      uniform float uPower;
      uniform float uScan;
      uniform float uHighlight;
      void main() {
        revealAndClip(0.0);
        vec3 n = normalize(vNormalW);
        float f = pow(1.0 - abs(dot(n, vViewDir)), uPower);
        float scan = 0.0;
        if (uScan > 0.5) {
          float band = fract(vWorld.z / 220.0 - uTime * 0.08);
          scan = smoothstep(0.0, 0.02, band) * smoothstep(0.06, 0.02, band) * 0.6;
          f *= 0.85 + 0.15 * sin(vWorld.z * 0.8);
        }
        vec3 c = uColor * (f + 0.03 + scan) * uIntensity;
        c += vec3(0.13, 0.83, 0.93) * (f * 1.5 + 0.1) * uHighlight;
        c += vec3(0.13, 0.83, 0.93) * revealEdge() * 0.6;
        gl_FragColor = vec4(c * uOpacity, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

export interface TerritoryTextures {
  portal: THREE.Data3DTexture;
  hepatic: THREE.Data3DTexture;
  /** world (RAS mm) -> normalized texture coordinates */
  worldToTex: THREE.Matrix4;
  lostPortal: THREE.DataTexture;
  lostHepatic: THREE.DataTexture;
}

/**
 * Glass liver (fresnel + thickness-like body tint). During resection it colours
 * the resected side crimson, the remnant teal and, using the territory volumes,
 * the devascularised / congested remnant purple with moving stripes (F3).
 */
export function liverMaterial(color: string, terr?: TerritoryTextures, committed = false): THREE.ShaderMaterial {
  const dummy3 = new THREE.Data3DTexture(new Uint8Array(1), 1, 1, 1);
  dummy3.format = THREE.RedFormat;
  dummy3.needsUpdate = true;
  const dummy2 = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  dummy2.needsUpdate = true;
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    defines: committed ? { COMMITTED: 1 } : {},
    uniforms: {
      ...shared,
      uColor: { value: new THREE.Color(color) },
      uOpacity: { value: 1 },
      uHighlight: { value: 0 },
      uHasTerr: { value: terr ? 1 : 0 },
      uClipByPlane: { value: 1 },
      /** 0: colour by the cut surface; +1 / -1: whole mesh is the removed / kept piece */
      uForceSide: { value: 0 },
      uTerrP: { value: terr?.portal ?? dummy3 },
      uTerrH: { value: terr?.hepatic ?? dummy3 },
      uLostP: { value: terr?.lostPortal ?? dummy2 },
      uLostH: { value: terr?.lostHepatic ?? dummy2 },
      uWorldToTex: { value: terr?.worldToTex ?? new THREE.Matrix4() },
    },
    vertexShader: commonVert,
    fragmentShader: commonFrag + /* glsl */ `
      precision highp sampler3D;
      layout(location = 0) out highp vec4 outColor;
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uHighlight;
      uniform float uHasTerr;
      uniform float uClipByPlane;
      uniform float uForceSide;
      uniform sampler3D uTerrP;
      uniform sampler3D uTerrH;
      uniform sampler2D uLostP;
      uniform sampler2D uLostH;
      uniform mat4 uWorldToTex;
      #ifdef COMMITTED
      varying float vCutFace;
      varying float vRim;
      #endif
      float lost(sampler3D terr, sampler2D flags, vec3 p) {
        vec3 t = (uWorldToTex * vec4(p, 1.0)).xyz;
        if (any(lessThan(t, vec3(0.0))) || any(greaterThan(t, vec3(1.0)))) return 0.0;
        float id = texture(terr, t).r * 255.0;
        if (id < 0.5) return 0.0;
        return texture(flags, vec2((id + 0.5) / 256.0, 0.5)).r;
      }
      void main() {
        revealAndClip(uClipByPlane);
        vec3 n = normalize(vNormalW);
        float ndv = abs(dot(n, vViewDir));
        float f = pow(1.0 - ndv, 2.2);
        vec3 base = uColor;
        float body = 0.10;
        vec3 c;
        if (uResectOn > 0.5) {
          float side = uForceSide != 0.0 ? uForceSide : planeSide();
          vec3 tint = side > 0.0 ? vec3(0.96, 0.25, 0.37) : vec3(0.37, 0.92, 0.83);
          base = mix(uColor, tint, 0.75);
          body = side > 0.0 ? 0.22 : 0.08;
          if (side <= 0.0 && uHasTerr > 0.5) {
            vec3 q = vObj - normalize(vNormalO) * 1.5; // sample just inside the surface
            float lp = lost(uTerrP, uLostP, q);
            float lh = lost(uTerrH, uLostH, q);
            float l = max(lp, lh);
            if (l > 0.5) {
              float stripe = step(0.5, fract((vWorld.x + vWorld.y + vWorld.z) / 7.0 - uTime * 0.4));
              base = mix(vec3(0.35, 0.12, 0.55), vec3(0.62, 0.30, 0.95), stripe);
              body = 0.35;
            }
          }
          // glowing line where the cut meets the liver surface. Faces lying in the
          // cut (after a committed boolean) are parallel to it and do not glow.
          #ifdef COMMITTED
          // exact cut faces from the mesh boolean: dim tissue, glowing rim
          c = base * (f * 1.1 + mix(body, 0.05, vCutFace));
          c += vec3(0.13, 0.83, 0.93) * smoothstep(0.2, 1.0, vRim) * 1.6;
          #else
          float d = abs(cutF(vObj));
          c = base * (f * 1.1 + body);
          c += vec3(0.13, 0.83, 0.93) * smoothstep(1.2, 0.0, d) * 1.5;
          #endif
        } else {
          c = base * (f * 1.2 + body);
        }
        c += vec3(0.13, 0.83, 0.93) * (f + 0.05) * uHighlight;
        c += vec3(0.13, 0.83, 0.93) * revealEdge() * 0.6;
        outColor = vec4(c * uOpacity, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}
