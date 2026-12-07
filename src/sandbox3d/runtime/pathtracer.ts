/* Progressive path tracing in WebGL2: global illumination, soft shadows, reflections, glass and
   glowing surfaces. The scene's triangles go into one BVH (three-mesh-bvh) that the shader walks.
   Every pass adds one ray per pixel to the average; the picture keeps getting cleaner until the
   target is reached or something moves. */

import * as THREE from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import { BVHShaderGLSL, CENTER, FloatVertexAttributeTexture, MeshBVH, MeshBVHUniformStruct, SAH } from "three-mesh-bvh";
import { TEXTURE_SIZE, type SparkMaterial } from "./materials";

const MAX_LIGHTS = 8;
const MAX_MAPS = 32;
const TEXELS = 4;

const frag = /* glsl */ `
precision highp float;
precision highp int;
precision highp usampler2D;
precision highp sampler2DArray;
#define BVH_STACK_DEPTH 48
${BVHShaderGLSL.common_functions}
${BVHShaderGLSL.bvh_struct_definitions}
${BVHShaderGLSL.bvh_ray_functions}
uniform BVH bvh;
uniform sampler2D attrNormal;
uniform sampler2D attrUv;
uniform sampler2D materials;
uniform sampler2DArray maps;
uniform sampler2D env;
uniform sampler2D prev;
uniform float envIntensity;
uniform vec3 background;
uniform bool plainBackground;
uniform vec3 sunDir;
uniform vec3 sunColor;
uniform float sunSize;
uniform int lightCount;
uniform vec4 lightPos[${MAX_LIGHTS}];
uniform vec4 lightColor[${MAX_LIGHTS}];
uniform vec4 lightDir[${MAX_LIGHTS}];
uniform mat4 camWorld;
uniform mat4 camInvProj;
uniform vec2 resolution;
uniform int frame;
uniform int bounces;
uniform bool hasScene;
uniform vec4 fog;
uniform vec3 fogColor;
out vec4 outColor;

const float PI = 3.14159265359;
uint rng;
float rand() {
  rng = rng * 747796405u + 2891336453u;
  uint w = ((rng >> ((rng >> 28u) + 4u)) ^ rng) * 277803737u;
  return float((w >> 22u) ^ w) / 4294967296.0;
}
uint hash(uint x) { x ^= x >> 16u; x *= 0x7feb352du; x ^= x >> 15u; x *= 0x846ca68bu; x ^= x >> 16u; return x; }

vec3 sky(vec3 d) {
  return texture(env, vec2(atan(d.z, d.x) * 0.15915494 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * 0.31830989 + 0.5)).rgb * envIntensity;
}
void basis(vec3 n, out vec3 t, out vec3 b) {
  float s = n.z >= 0.0 ? 1.0 : -1.0;
  float a = -1.0 / (s + n.z);
  float k = n.x * n.y * a;
  t = vec3(1.0 + s * n.x * n.x * a, s * k, -s * n.x);
  b = vec3(k, s + n.y * n.y * a, -n.y);
}
vec3 cosine(vec3 n) {
  vec3 t, b;
  basis(n, t, b);
  float r = sqrt(rand()), p = 2.0 * PI * rand();
  float x = r * cos(p), y = r * sin(p);
  return normalize(t * x + b * y + n * sqrt(max(0.0, 1.0 - x * x - y * y)));
}
/* a microfacet's normal, seen from v (Heitz) */
vec3 facet(vec3 v, vec3 n, float a) {
  vec3 t, b;
  basis(n, t, b);
  vec3 w = normalize(vec3(a * dot(v, t), a * dot(v, b), max(1e-4, dot(v, n))));
  vec3 t1 = w.z < 0.9999 ? normalize(cross(vec3(0.0, 0.0, 1.0), w)) : vec3(1.0, 0.0, 0.0);
  vec3 t2 = cross(w, t1);
  float r = sqrt(rand()), p = 2.0 * PI * rand();
  float x = r * cos(p), y = r * sin(p), s = 0.5 * (1.0 + w.z);
  y = (1.0 - s) * sqrt(max(0.0, 1.0 - x * x)) + s * y;
  vec3 h = x * t1 + y * t2 + sqrt(max(0.0, 1.0 - x * x - y * y)) * w;
  h = normalize(vec3(a * h.x, a * h.y, max(1e-6, h.z)));
  return normalize(t * h.x + b * h.y + n * h.z);
}
float lambda(float c, float a2) { return 0.5 * (sqrt(1.0 + a2 * (1.0 - c * c) / max(1e-6, c * c)) - 1.0); }
vec3 fresnel(vec3 f0, float c) { return f0 + (1.0 - f0) * pow(clamp(1.0 - c, 0.0, 1.0), 5.0); }
float dielectric(float c, float eta) {
  float g = 1.0 - eta * eta * (1.0 - c * c);
  if (g <= 0.0) return 1.0;
  g = sqrt(g);
  float a = (eta * c - g) / (eta * c + g), b = (c - eta * g) / (c + eta * g);
  return 0.5 * (a * a + b * b);
}
/* specular part for a known light direction */
vec3 ggx(vec3 n, vec3 v, vec3 l, vec3 f0, float a) {
  vec3 h = normalize(v + l);
  float nh = max(dot(n, h), 0.0), nl = max(dot(n, l), 1e-4), nv = max(dot(n, v), 1e-4);
  float a2 = a * a, k = nh * nh * (a2 - 1.0) + 1.0;
  return fresnel(f0, max(dot(v, h), 0.0)) * (a2 / (PI * k * k)) / (4.0 * nl * nv * (1.0 + lambda(nl, a2) + lambda(nv, a2)));
}
vec4 mat(int m, int i) { return texelFetch(materials, ivec2(i, m), 0); }

bool hit(vec3 o, vec3 d, out uvec4 face, out vec3 ng, out vec3 bary, out float side, out float t) {
  face = uvec4(0u);
  ng = vec3(0.0);
  bary = vec3(0.0);
  side = 1.0;
  t = 0.0;
  return hasScene && bvhIntersectFirstHit(bvh, o, d, face, ng, bary, side, t);
}
/* how much light gets through (glass lets some) */
vec3 through(vec3 o, vec3 d, float far) {
  vec3 k = vec3(1.0);
  for (int i = 0; i < 4; i++) {
    uvec4 face; vec3 ng, bary; float side, t;
    if (!hit(o, d, face, ng, bary, side, t) || t > far) return k;
    int m = int(texelFetch1D(attrNormal, face.x).w + 0.5);
    vec4 c = mat(m, 2);
    if (c.x < 0.05 && c.w > 0.99) return vec3(0.0);
    k *= c.x > 0.05 ? mat(m, 0).rgb * c.x * 0.92 : vec3(1.0 - c.w);
    o += d * (t + 1e-3);
    far -= t;
  }
  return vec3(0.0);
}
vec3 lightFrom(vec3 p, vec3 n, vec3 v, vec3 base, vec3 f0, float metal, float a, vec3 l, vec3 power, float far) {
  float nl = dot(n, l);
  if (nl <= 0.0) return vec3(0.0);
  vec3 f = fresnel(f0, max(dot(v, normalize(v + l)), 0.0));
  vec3 brdf = (1.0 - f) * (1.0 - metal) * base / PI + ggx(n, v, l, f0, max(a, 0.02));
  vec3 e = brdf * power * nl;
  if (max(e.r, max(e.g, e.b)) < 1e-4) return vec3(0.0);
  return min(e, vec3(20.0)) * through(p, l, far);
}

vec3 radiance(vec3 o, vec3 d) {
  vec3 L = vec3(0.0), T = vec3(1.0);
  int skips = 0;
  for (int b = 0; b <= bounces; b++) {
    uvec4 face; vec3 ng, bary; float side, t;
    if (!hit(o, d, face, ng, bary, side, t)) {
      vec3 e = b == 0 && plainBackground ? background : sky(d);
      L += T * (b == 0 ? e : min(e, vec3(12.0)));
      break;
    }
    vec3 p = o + d * t;
    if (b == 0 && fog.x > 0.5) {
      float k = smoothstep(fog.y, fog.z, t);
      L += T * k * fogColor;
      T *= 1.0 - k;
    }
    vec4 n0 = texelFetch1D(attrNormal, face.x);
    int m = int(n0.w + 0.5);
    vec4 m0 = mat(m, 0), m1 = mat(m, 1), m2 = mat(m, 2), m3 = mat(m, 3);
    if (m2.w < 0.999 && rand() > m2.w) {
      o = p + d * 1e-3;
      if (skips++ < 8) b--;
      continue;
    }
    vec3 n = normalize(textureSampleBarycoord(attrNormal, bary, face.xyz).xyz);
    if (dot(n, ng) < 0.0) n = dot(n, d) > 0.0 ? -n : n;
    vec3 base = m0.rgb;
    float metal = m0.w, rough = m1.w, trans = m2.x, coat = m3.x;
    if (m2.z >= 0.0) {
      vec2 uv0 = texelFetch1D(attrUv, face.x).xy, uv1 = texelFetch1D(attrUv, face.y).xy, uv2 = texelFetch1D(attrUv, face.z).xy;
      vec2 rep = m3.zw, uv = (uv0 * bary.x + uv1 * bary.y + uv2 * bary.z) * rep;
      vec4 px = texture(maps, vec3(uv, m2.z));
      base = pow(px.rgb, vec3(2.2));
      if (m3.y > 0.0) {
        vec3 p0 = texelFetch1D(bvh.position, face.x).xyz, p1 = texelFetch1D(bvh.position, face.y).xyz, p2 = texelFetch1D(bvh.position, face.z).xyz;
        vec2 d1 = (uv1 - uv0) * rep, d2 = (uv2 - uv0) * rep;
        float det = d1.x * d2.y - d2.x * d1.y;
        if (abs(det) > 1e-10) {
          vec3 tu = normalize(((p1 - p0) * d2.y - (p2 - p0) * d1.y) / det), tv = normalize(((p2 - p0) * d1.x - (p1 - p0) * d2.x) / det);
          float e = 1.0 / ${TEXTURE_SIZE}.0;
          float hu = texture(maps, vec3(uv + vec2(e, 0.0), m2.z)).a - px.a, hv = texture(maps, vec3(uv + vec2(0.0, e), m2.z)).a - px.a;
          vec3 q = normalize(n - m3.y * 4.0 * (hu * tu + hv * tv));
          if (dot(q, d) < 0.0) n = q;
        }
      }
    }
    L += T * m1.rgb * (m2.z >= 0.0 && dot(m1.rgb, m1.rgb) > 0.0 ? base : vec3(1.0));
    if (b == bounces) break;
    float a = max(rough * rough, 0.002);
    vec3 v = -d;

    if (trans > 0.0 && rand() < trans) {
      float eta = side > 0.0 ? 1.0 / m2.y : m2.y;
      vec3 h = rough > 0.03 ? facet(v, n, a) : n;
      float c = max(dot(v, h), 1e-4);
      vec3 r = refract(d, h, eta);
      if (rand() < dielectric(c, eta) || dot(r, r) < 0.5) {
        d = reflect(d, h);
        o = p + ng * 1e-3;
      } else {
        d = normalize(r);
        o = p - ng * 1e-3;
        if (side > 0.0) T *= base;
      }
      continue;
    }

    vec3 f0 = mix(vec3(0.04), base, metal);
    vec3 start = p + ng * 1e-3;
    if (sunColor.r + sunColor.g + sunColor.b > 0.0) {
      vec3 s, q;
      basis(sunDir, s, q);
      float r = sunSize * sqrt(rand()), k = 2.0 * PI * rand();
      L += T * lightFrom(start, n, v, base, f0, metal, a, normalize(sunDir + s * r * cos(k) + q * r * sin(k)), sunColor, 1e19);
    }
    if (lightCount > 0) {
      int i = min(int(rand() * float(lightCount)), lightCount - 1);
      float z = rand() * 2.0 - 1.0, k = 2.0 * PI * rand();
      vec3 to = lightPos[i].xyz + lightPos[i].w * vec3(sqrt(1.0 - z * z) * vec2(cos(k), sin(k)), z) - p;
      float dist = length(to);
      to /= dist;
      vec3 power = lightColor[i].rgb * float(lightCount) / max(dist * dist, 0.01);
      if (lightColor[i].w > 0.5) power *= smoothstep(lightDir[i].w, mix(lightDir[i].w, 1.0, 0.35), dot(-to, lightDir[i].xyz));
      L += T * lightFrom(start, n, v, base, f0, metal, a, to, power, dist - 1e-2);
    }

    float nv = max(dot(n, v), 1e-3);
    if (coat > 0.0) {
      float fc = coat * (0.04 + 0.96 * pow(1.0 - nv, 5.0));
      if (rand() < fc) {
        d = reflect(d, facet(v, n, 0.006));
        if (dot(d, ng) <= 0.0) break;
        o = start;
        continue;
      }
    }
    vec3 f = fresnel(f0, nv);
    float pick = metal > 0.99 ? 1.0 : clamp(max(f.r, max(f.g, f.b)), 0.08, 0.95);
    if (rand() < pick) {
      vec3 h = facet(v, n, a);
      d = reflect(d, h);
      float nl = dot(n, d);
      if (nl <= 0.0 || dot(d, ng) <= 0.0) break;
      float lv = lambda(nv, a * a), ll = lambda(nl, a * a);
      T *= fresnel(f0, max(dot(v, h), 0.0)) * ((1.0 + lv) / (1.0 + lv + ll)) / pick;
    } else {
      d = cosine(n);
      if (dot(d, ng) <= 0.0) break;
      T *= (1.0 - f) * (1.0 - metal) * base / (1.0 - pick);
    }
    o = start;
    if (b > 2) {
      float q = clamp(max(T.r, max(T.g, T.b)), 0.05, 1.0);
      if (rand() > q) break;
      T /= q;
    }
  }
  return L;
}

void main() {
  rng = hash(uint(gl_FragCoord.x) + hash(uint(gl_FragCoord.y) + hash(uint(frame))));
  // a soft pixel: edges come out smooth
  vec2 j = vec2(rand() + rand(), rand() + rand()) - 0.5;
  vec2 ndc = (gl_FragCoord.xy - 0.5 + j) / resolution * 2.0 - 1.0;
  vec3 o, d;
  ndcToCameraRay(ndc, camWorld, camInvProj, o, d);
  vec3 c = radiance(o, normalize(d));
  if (any(isnan(c)) || any(isinf(c))) c = vec3(0.0);
  c = min(c, vec3(40.0));
  vec4 was = frame > 0 ? texelFetch(prev, ivec2(gl_FragCoord.xy), 0) : vec4(0.0);
  outColor = vec4(mix(was.rgb, c, 1.0 / float(frame + 1)), 1.0);
}
`;

/* while there are few rays per pixel, neighbours that look alike help each other out */
const show = /* glsl */ `
uniform sampler2D map;
uniform float strength;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(map, vUv).rgb;
  if (strength > 0.01) {
    vec2 px = 1.0 / vec2(textureSize(map, 0));
    vec3 key = c / (1.0 + c), sum = vec3(0.0);
    float w = 0.0, reach = 1.0 + 3.0 * strength;
    for (int i = 0; i < 28; i++) {
      float a = float(i) * 2.39996, r = sqrt(float(i) / 28.0) * reach;
      vec3 s = texture2D(map, vUv + vec2(cos(a), sin(a)) * r * px).rgb;
      vec3 e = s / (1.0 + s) - key;
      float k = exp(-dot(e, e) / (0.02 * strength + 0.0005));
      sum += s * k;
      w += k;
    }
    c = sum / w;
  }
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export interface TraceWorld {
  env: THREE.Texture;
  envIntensity: number;
  background: THREE.Color | null;
  sun: { direction: THREE.Vector3; color: THREE.Color } | null;
  fog: { color: THREE.Color; near: number; far: number } | null;
}

export class PathTracer {
  samples = 0;
  triangles = 0;
  private a: THREE.WebGLRenderTarget;
  private b: THREE.WebGLRenderTarget;
  private quad: FullScreenQuad;
  private view: FullScreenQuad;
  private mat: THREE.ShaderMaterial;
  private struct = new MeshBVHUniformStruct();
  private normals = new FloatVertexAttributeTexture();
  private uvs = new FloatVertexAttributeTexture();
  private maps: THREE.DataArrayTexture | null = null;
  private table: THREE.DataTexture | null = null;
  private tile = 0;
  private split = 1;
  private bvh: MeshBVH | null = null;

  constructor(private renderer: THREE.WebGLRenderer) {
    const rt = () => new THREE.WebGLRenderTarget(4, 4, { type: THREE.FloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, generateMipmaps: false });
    this.a = rt();
    this.b = rt();
    const u = (value: unknown) => ({ value });
    this.mat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: "void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }",
      fragmentShader: frag,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      uniforms: {
        bvh: u(this.struct),
        attrNormal: u(this.normals),
        attrUv: u(this.uvs),
        materials: u(null),
        maps: u(null),
        env: u(null),
        prev: u(null),
        envIntensity: u(1),
        background: u(new THREE.Color()),
        plainBackground: u(false),
        sunDir: u(new THREE.Vector3(0, 1, 0)),
        sunColor: u(new THREE.Color(0, 0, 0)),
        sunSize: u(0.03),
        lightCount: u(0),
        lightPos: u(Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector4())),
        lightColor: u(Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector4())),
        lightDir: u(Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector4())),
        camWorld: u(new THREE.Matrix4()),
        camInvProj: u(new THREE.Matrix4()),
        resolution: u(new THREE.Vector2()),
        frame: u(0),
        bounces: u(4),
        hasScene: u(false),
        fog: u(new THREE.Vector4()),
        fogColor: u(new THREE.Color()),
      },
    });
    this.quad = new FullScreenQuad(this.mat);
    this.view = new FullScreenQuad(
      new THREE.ShaderMaterial({
        vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
        fragmentShader: show,
        depthTest: false,
        depthWrite: false,
        uniforms: { map: u(null), strength: u(0) },
      })
    );
  }

  /** start compiling early: it can take a few seconds the first time */
  async warm(): Promise<void> {
    const scene = new THREE.Scene();
    scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat));
    await this.renderer.compileAsync(scene, new THREE.OrthographicCamera());
  }

  setSize(w: number, h: number) {
    if (this.a.width === w && this.a.height === h) return;
    this.a.setSize(w, h);
    this.b.setSize(w, h);
    this.reset();
  }

  reset() {
    this.samples = 0;
    this.tile = 0;
  }

  /** collect what the scene looks like right now */
  update(scene: THREE.Scene, world: TraceWorld, hidden: (o: THREE.Object3D) => boolean) {
    scene.updateMatrixWorld(true);
    const meshes: THREE.Mesh[] = [];
    const lights: (THREE.PointLight | THREE.SpotLight)[] = [];
    const visit = (o: THREE.Object3D) => {
      if (!o.visible || hidden(o)) return;
      if (o instanceof THREE.Mesh && o.geometry?.attributes.position?.count) meshes.push(o);
      if ((o instanceof THREE.PointLight || o instanceof THREE.SpotLight) && o.intensity > 0) lights.push(o);
      o.children.forEach(visit);
    };
    visit(scene);

    const u = this.mat.uniforms;
    const mats = new Map<THREE.Material, number>();
    let count = 0;
    let corners = 0;
    for (const m of meshes) {
      count += m.geometry.attributes.position.count;
      corners += m.geometry.index?.count ?? m.geometry.attributes.position.count;
    }
    const P = new Float32Array(count * 3), N = new Float32Array(count * 4), U = new Float32Array(count * 2), I = new Uint32Array(corners);
    let v = 0, c = 0;
    const p = new THREE.Vector3(), nm = new THREE.Matrix3();
    for (const m of meshes) {
      const material = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.Material;
      if (!mats.has(material)) mats.set(material, mats.size);
      const id = mats.get(material)!;
      let g = m.geometry;
      if ((material as SparkMaterial).flatShading) {
        g = g.index ? g.toNonIndexed() : g.clone();
        g.computeVertexNormals();
      }
      const pa = g.attributes.position, na = g.attributes.normal, ua = g.attributes.uv;
      nm.getNormalMatrix(m.matrixWorld);
      const mirrored = m.matrixWorld.determinant() < 0;
      const first = v;
      for (let i = 0; i < pa.count; i++, v++) {
        p.fromBufferAttribute(pa, i).applyMatrix4(m.matrixWorld).toArray(P, v * 3);
        if (na) p.fromBufferAttribute(na, i).applyNormalMatrix(nm).toArray(N, v * 4);
        N[v * 4 + 3] = id;
        if (ua) {
          U[v * 2] = ua.getX(i);
          U[v * 2 + 1] = ua.getY(i);
        }
      }
      const start = c;
      if (g.index) for (let i = 0; i < g.index.count; i++) I[c++] = first + g.index.getX(i);
      else for (let i = 0; i < pa.count; i++) I[c++] = first + i;
      if (mirrored)
        for (let i = start; i < c; i += 3) {
          const x = I[i + 1];
          I[i + 1] = I[i + 2];
          I[i + 2] = x;
        }
    }
    u.hasScene.value = c >= 3;
    this.triangles = Math.floor(c / 3);
    if (c >= 3) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(P.subarray(0, v * 3), 3));
      g.setIndex(new THREE.BufferAttribute(I.subarray(0, c - (c % 3)), 1));
      this.bvh = new MeshBVH(g, { strategy: c < 900_000 ? SAH : CENTER, maxLeafSize: 4 } as ConstructorParameters<typeof MeshBVH>[1]);
      this.struct.updateFrom(this.bvh);
      this.normals.updateFrom(new THREE.BufferAttribute(N, 4));
      this.uvs.updateFrom(new THREE.BufferAttribute(U, 2));
    }
    this.packMaterials([...mats.keys()]);

    lights.slice(0, MAX_LIGHTS).forEach((l, i) => {
      l.getWorldPosition(p);
      u.lightPos.value[i].set(p.x, p.y, p.z, 0.12);
      const k = l.intensity;
      const spot = l instanceof THREE.SpotLight;
      u.lightColor.value[i].set(l.color.r * k, l.color.g * k, l.color.b * k, spot ? 1 : 0);
      if (spot) {
        const d = l.target.getWorldPosition(new THREE.Vector3()).sub(p).normalize();
        u.lightDir.value[i].set(d.x, d.y, d.z, Math.cos(l.angle));
      }
    });
    u.lightCount.value = Math.min(MAX_LIGHTS, lights.length);
    u.env.value = world.env;
    u.envIntensity.value = world.envIntensity;
    u.plainBackground.value = !!world.background;
    if (world.background) u.background.value.copy(world.background);
    if (world.sun) {
      u.sunDir.value.copy(world.sun.direction).normalize();
      u.sunColor.value.copy(world.sun.color);
    } else u.sunColor.value.setRGB(0, 0, 0);
    u.fog.value.set(world.fog ? 1 : 0, world.fog?.near ?? 0, world.fog?.far ?? 1, 0);
    if (world.fog) u.fogColor.value.copy(world.fog.color);
    this.reset();
  }

  private packMaterials(list: THREE.Material[]) {
    const rows = Math.max(1, list.length);
    const d = new Float32Array(rows * TEXELS * 4);
    const layers = new Map<string, number>();
    const pixels: Uint8ClampedArray[] = [];
    list.forEach((raw, i) => {
      const m = raw as SparkMaterial;
      const o = i * TEXELS * 4;
      const k = m.color ?? new THREE.Color(0.8, 0.8, 0.8);
      const paint = m.userData?.painted;
      let layer = -1;
      if (paint) {
        layer = layers.get(paint.key) ?? -1;
        if (layer < 0 && pixels.length < MAX_MAPS) {
          layer = pixels.length;
          layers.set(paint.key, layer);
          pixels.push(paint.pixels);
        }
      }
      const e = m.emissive, p = m.emissiveIntensity ?? 0;
      d.set([k.r, k.g, k.b, m.metalness ?? 0], o);
      d.set([e ? e.r * p : 0, e ? e.g * p : 0, e ? e.b * p : 0, m.roughness ?? 0.8], o + 4);
      d.set([m.transmission ?? 0, m.ior ?? 1.5, layer, m.transparent ? m.opacity : 1], o + 8);
      const rep = m.userData?.repeat ?? [1, 1];
      d.set([m.clearcoat ?? 0, m.bumpMap ? m.bumpScale / 3 : 0, rep[0], rep[1]], o + 12);
    });
    this.table?.dispose();
    this.table = new THREE.DataTexture(d, TEXELS, rows, THREE.RGBAFormat, THREE.FloatType);
    this.table.needsUpdate = true;
    this.mat.uniforms.materials.value = this.table;
    this.maps?.dispose();
    const n = Math.max(1, pixels.length);
    const size = pixels.length ? TEXTURE_SIZE : 1;
    const all = new Uint8Array(size * size * 4 * n);
    pixels.forEach((x, i) => all.set(x, i * size * size * 4));
    this.maps = new THREE.DataArrayTexture(all, size, size, n);
    this.maps.format = THREE.RGBAFormat;
    this.maps.wrapS = this.maps.wrapT = THREE.RepeatWrapping;
    this.maps.minFilter = this.maps.magFilter = THREE.LinearFilter;
    this.maps.needsUpdate = true;
    this.mat.uniforms.maps.value = this.maps;
  }

  /** one more ray per pixel, in `tiles`² pieces; true when a full pass is done */
  sample(camera: THREE.PerspectiveCamera, bounces: number, tiles = 1): boolean {
    const u = this.mat.uniforms;
    camera.updateMatrixWorld();
    u.camWorld.value.copy(camera.matrixWorld);
    u.camInvProj.value.copy(camera.projectionMatrixInverse);
    u.resolution.value.set(this.a.width, this.a.height);
    u.frame.value = this.samples;
    u.bounces.value = bounces;
    u.prev.value = this.a.texture;
    const r = this.renderer;
    const was = r.getRenderTarget();
    // a pass that has begun keeps its pieces
    if (!this.tile) this.split = Math.max(1, tiles);
    const n = this.split;
    const x = this.tile % n, y = Math.floor(this.tile / n) % n;
    const w = Math.ceil(this.b.width / n), h = Math.ceil(this.b.height / n);
    this.b.scissorTest = n > 1;
    this.b.scissor.set(x * w, y * h, w, h);
    r.setRenderTarget(this.b);
    const auto = r.autoClear;
    r.autoClear = false;
    this.quad.render(r);
    r.autoClear = auto;
    r.setRenderTarget(was);
    this.tile++;
    if (this.tile < n * n) return false;
    this.tile = 0;
    [this.a, this.b] = [this.b, this.a];
    this.samples++;
    return true;
  }

  /** draw the picture so far */
  present() {
    const m = this.view.material as THREE.ShaderMaterial;
    m.uniforms.map.value = this.a.texture;
    m.uniforms.strength.value = Math.max(0, Math.min(1, 1.1 - Math.log2(1 + this.samples) / 8.5));
    this.view.render(this.renderer);
  }
}
