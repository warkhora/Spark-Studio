/* The path tracer's shaders. One frame:
     trace     a ray or more per pixel: light, and what it landed on (normal, distance, color, motion)
     temporal  blend with the last frames, following the camera and everything that moves
     wavelet   three edge-avoiding blur passes: noise goes, edges stay (SVGF)
     compose   put the surface colors back
     resolve   anti-aliasing over time, at full size
     raw       while nothing moves: the plain average, which ends up exactly right
     present   tone mapping, onto the screen */

import { TEXTURE_SIZE } from "./materials";

export const MAX_LIGHTS = 8;
const head = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler2DArray;
`;
const oct = /* glsl */ `
vec2 octa(vec3 n) { n /= abs(n.x) + abs(n.y) + abs(n.z); return n.z >= 0.0 ? n.xy : (1.0 - abs(n.yx)) * vec2(n.x >= 0.0 ? 1.0 : -1.0, n.y >= 0.0 ? 1.0 : -1.0); }
vec3 unocta(vec2 e) { vec3 n = vec3(e, 1.0 - abs(e.x) - abs(e.y)); float t = max(-n.z, 0.0); n.xy += vec2(n.x >= 0.0 ? -t : t, n.y >= 0.0 ? -t : t); return normalize(n); }
float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
`;

export const VERTEX = "void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }";

export const TRACE = /* glsl */ `${head}
uniform sampler2D nodes;
uniform sampler2D triPos;
uniform sampler2D triNormal;
uniform sampler2D top;
uniform int instances;
uniform int topRoot;
uniform sampler2D materials;
uniform sampler2DArray maps;
uniform sampler2D env;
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
uniform mat4 viewProj;
uniform mat4 prevViewProj;
uniform vec3 prevCam;
uniform vec2 resolution;
uniform vec2 jitter;
uniform int frame;
uniform int bounces;
uniform int rays;
uniform vec4 fog;
uniform vec3 fogColor;
layout(location = 0) out vec4 outLight;
layout(location = 1) out vec4 outGuide;
layout(location = 2) out vec4 outAlbedo;
layout(location = 3) out vec4 outMotion;
${oct}
const float PI = 3.14159265359;
uint rng;
float rand() {
  rng = rng * 747796405u + 2891336453u;
  uint w = ((rng >> ((rng >> 28u) + 4u)) ^ rng) * 277803737u;
  return float((w >> 22u) ^ w) / 4294967296.0;
}
uint hash(uint x) { x ^= x >> 16u; x *= 0x7feb352du; x ^= x >> 15u; x *= 0x846ca68bu; x ^= x >> 16u; return x; }

/* what the last ray landed on */
float hT;
int hInst;
int hTri;
vec2 hUv;
/* what the pixel shows, for the denoiser */
vec3 gAlbedo;
vec3 gNormal;
vec3 gPos;
vec3 gPrev;
float gDist;
float gId;
float gRough;

vec4 row(int inst, int i) { return texelFetch(top, ivec2(i, inst), 0); }
vec4 tri(sampler2D t, int i, int k) { return texelFetch(t, ivec2((i & 1023) * 3 + k, i >> 10), 0); }
vec4 mat(int m, int i) { return texelFetch(materials, ivec2(i, m), 0); }

/* walk the tree: first over the objects, then, in an object's own space, over its triangles */
bool trace(vec3 o, vec3 d, float far, bool shadow) {
  hT = far;
  hInst = -1;
  hTri = 0;
  hUv = vec2(0.0);
  if (instances == 0) return false;
  vec3 safe = vec3(abs(d.x) < 1e-8 ? 1e-8 : d.x, abs(d.y) < 1e-8 ? 1e-8 : d.y, abs(d.z) < 1e-8 ? 1e-8 : d.z);
  vec3 ro = o, rd = safe, inv = 1.0 / safe;
  int stack[40];
  int sp = 0, base = 0, inst = -1, cur = topRoot;
  bool solid = true;
  for (int it = 0; it < 1200; it++) {
    bool pop = true;
    if (cur >= 0) {
      vec4 a, b, c, e;
      if (inst < 0) {
        ivec2 p = ivec2((cur & 1) * 4, instances + (cur >> 1));
        a = texelFetch(top, p, 0); b = texelFetch(top, p + ivec2(1, 0), 0); c = texelFetch(top, p + ivec2(2, 0), 0); e = texelFetch(top, p + ivec2(3, 0), 0);
      } else {
        ivec2 p = ivec2((cur & 511) * 4, cur >> 9);
        a = texelFetch(nodes, p, 0); b = texelFetch(nodes, p + ivec2(1, 0), 0); c = texelFetch(nodes, p + ivec2(2, 0), 0); e = texelFetch(nodes, p + ivec2(3, 0), 0);
      }
      vec3 l0 = (a.xyz - ro) * inv, l1 = (b.xyz - ro) * inv, r0 = (c.xyz - ro) * inv, r1 = (e.xyz - ro) * inv;
      vec3 ln = min(l0, l1), lf = max(l0, l1), rn = min(r0, r1), rf = max(r0, r1);
      float lNear = max(max(ln.x, ln.y), max(ln.z, 0.0)), lFar = min(min(lf.x, lf.y), min(lf.z, hT));
      float rNear = max(max(rn.x, rn.y), max(rn.z, 0.0)), rFar = min(min(rf.x, rf.y), min(rf.z, hT));
      bool left = lNear <= lFar * 1.0000004, right = rNear <= rFar * 1.0000004;
      int li = int(a.w), ri = int(b.w);
      if (left || right) {
        bool swap = !left || (right && rNear < lNear);
        cur = swap ? ri : li;
        if (left && right && sp < 40) stack[sp++] = swap ? li : ri;
        pop = false;
      }
    } else {
      int k = -cur - 1;
      if (inst < 0) {
        inst = k >> 3;
        vec4 x = row(inst, 0), y = row(inst, 1), z = row(inst, 2), q = row(inst, 6);
        ro = vec3(dot(x, vec4(o, 1.0)), dot(y, vec4(o, 1.0)), dot(z, vec4(o, 1.0)));
        rd = vec3(dot(x.xyz, safe), dot(y.xyz, safe), dot(z.xyz, safe));
        rd = vec3(abs(rd.x) < 1e-12 ? 1e-12 : rd.x, abs(rd.y) < 1e-12 ? 1e-12 : rd.y, abs(rd.z) < 1e-12 ? 1e-12 : rd.z);
        inv = 1.0 / rd;
        cur = int(q.x);
        solid = q.w > 0.5;
        base = sp;
        pop = false;
      } else {
        int first = k >> 3, n = (k & 7) + 1;
        for (int j = 0; j < n; j++) {
          vec3 p0 = tri(triPos, first + j, 0).xyz, e1 = tri(triPos, first + j, 1).xyz - p0, e2 = tri(triPos, first + j, 2).xyz - p0;
          vec3 h = cross(rd, e2);
          float f = dot(e1, h);
          if (f != 0.0) {
            f = 1.0 / f;
            vec3 s = ro - p0;
            float u = f * dot(s, h);
            vec3 q = cross(s, e1);
            float v = f * dot(rd, q), t = f * dot(e2, q);
            if (u >= 0.0 && v >= 0.0 && u + v <= 1.0 && t > 0.0 && t < hT) {
              hT = t;
              hInst = inst;
              hTri = first + j;
              hUv = vec2(u, v);
              if (shadow && solid) return true;
            }
          }
        }
      }
    }
    if (pop) {
      if (inst >= 0 && sp == base) {
        inst = -1;
        ro = o;
        rd = safe;
        inv = 1.0 / safe;
      }
      if (sp == 0) break;
      cur = stack[--sp];
    }
  }
  return hInst >= 0;
}

vec3 sky(vec3 d) {
  return textureLod(env, vec2(atan(d.z, d.x) * 0.15915494 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * 0.31830989 + 0.5), 0.0).rgb * envIntensity;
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
vec3 lightFrom(vec3 n, vec3 v, vec3 base, vec3 f0, float metal, float a, vec3 l, vec3 power) {
  float nl = dot(n, l);
  if (nl <= 0.0) return vec3(0.0);
  vec3 h = normalize(v + l);
  float nh = max(dot(n, h), 0.0), nv = max(dot(n, v), 1e-4), a2 = a * a, k = nh * nh * (a2 - 1.0) + 1.0;
  vec3 f = fresnel(f0, max(dot(v, h), 0.0));
  vec3 spec = f * (a2 / (PI * k * k)) / (4.0 * max(nl, 1e-4) * nv * (1.0 + lambda(max(nl, 1e-4), a2) + lambda(nv, a2)));
  return min(((1.0 - f) * (1.0 - metal) * base / PI + spec) * power * nl, vec3(20.0));
}

vec3 radiance(vec3 o, vec3 d, bool first) {
  vec3 o0 = o, d0 = d, L = vec3(0.0), T = vec3(1.0);
  int b = 0, skips = 0, marches = 0;
  // the light being asked for, and where the path goes on after the answer
  bool asking = false, last = false;
  vec3 ask = vec3(0.0), nextO = vec3(0.0), nextD = vec3(0.0);
  float far = 0.0;
  // mirrors and glass: the denoiser looks at what is seen in them
  bool chain = first, glass = false;
  vec3 tint = vec3(1.0);
  float dist = 0.0, primary = 0.0;
  for (int i = 0; i < 72; i++) {
    bool any = trace(o, d, asking ? far : 1e18, asking);
    if (asking) {
      if (any) {
        int m = int(row(hInst, 6).y);
        vec4 c = mat(m, 2);
        if ((c.x >= 0.05 || c.w <= 0.99) && marches < 4) {
          marches++;
          ask *= c.x >= 0.05 ? mat(m, 0).rgb * c.x * 0.92 : vec3(1.0 - c.w);
          o += d * (hT + 1e-3);
          far -= hT + 1e-3;
          if (far > 0.0) continue;
        } else ask = vec3(0.0);
      }
      L += ask;
      asking = false;
      if (last) break;
      o = nextO;
      d = nextD;
      continue;
    }
    if (!any) {
      vec3 e = b == 0 && plainBackground ? background : sky(d);
      L += T * (b == 0 ? e : min(e, vec3(12.0)));
      if (chain) gAlbedo = max(tint * e, vec3(0.02));
      if (chain && !glass) {
        gNormal = -d0;
        gPos = gPrev = o0 + d0 * 1e4;
        gDist = 1e4;
        gId = primary * 1000.0;
        gRough = 1.0;
      }
      break;
    }
    vec3 p = o + d * hT;
    int inst = hInst, id = hTri;
    vec4 w0 = row(inst, 0), w1 = row(inst, 1), w2 = row(inst, 2), w6 = row(inst, 6);
    int m = int(w6.y);
    vec4 m0 = mat(m, 0), m1 = mat(m, 1), m2 = mat(m, 2), m3 = mat(m, 3);
    if (m2.w < 0.999 && rand() > m2.w) {
      o = p + d * 1e-3;
      dist += hT;
      if (skips++ < 8) continue;
      break;
    }
    vec4 q0 = tri(triPos, id, 0), q1 = tri(triPos, id, 1), q2 = tri(triPos, id, 2);
    vec4 r0 = tri(triNormal, id, 0), r1 = tri(triNormal, id, 1), r2 = tri(triNormal, id, 2);
    vec3 e1 = q1.xyz - q0.xyz, e2 = q2.xyz - q0.xyz, bary = vec3(1.0 - hUv.x - hUv.y, hUv);
    // normals go to the world with the transposed inverse
    mat3 toWorld = mat3(w0.xyz, w1.xyz, w2.xyz);
    vec3 ng = normalize(toWorld * cross(e1, e2));
    float side = dot(ng, d) < 0.0 ? 1.0 : -1.0;
    ng *= side;
    vec3 n = normalize(toWorld * (r0.xyz * bary.x + r1.xyz * bary.y + r2.xyz * bary.z));
    if (dot(n, ng) < 0.0) n = -n;
    if (dot(n, d) > -1e-3) n = normalize(n - d * (dot(n, d) + 1e-2));
    vec3 base = m0.rgb;
    float metal = m0.w, rough = m1.w, trans = m2.x, coat = m3.x, t = hT;
    if (m2.z >= 0.0) {
      vec2 rep = m3.zw, u0 = vec2(q0.w, q1.w) * rep, u1 = vec2(q2.w, r0.w) * rep, u2 = vec2(r1.w, r2.w) * rep;
      vec2 uv = u0 * bary.x + u1 * bary.y + u2 * bary.z, d1 = u1 - u0, d2 = u2 - u0;
      float det = d1.x * d2.y - d2.x * d1.y;
      // far away the picture gets softer instead of flickering
      vec3 local = vec3(dot(w0.xyz, d), dot(w1.xyz, d), dot(w2.xyz, d));
      float px = (dist + t) * 2.0 * abs(camInvProj[1][1]) / resolution.y / max(0.2, -dot(ng, d)) * length(local);
      float lod = max(0.0, log2(max(1e-6, px * ${TEXTURE_SIZE}.0 * sqrt(abs(det) / max(1e-12, length(cross(e1, e2)))))) + (b > 0 ? 1.0 : 0.0));
      vec4 tex = textureLod(maps, vec3(uv, m2.z), lod);
      base = pow(tex.rgb, vec3(2.2));
      if (m3.y > 0.0 && abs(det) > 1e-10 && lod < 5.0) {
        vec3 tu = normalize(toWorld * ((e1 * d2.y - e2 * d1.y) / det)), tv = normalize(toWorld * ((e2 * d1.x - e1 * d2.x) / det));
        float k = exp2(floor(lod)) / ${TEXTURE_SIZE}.0;
        float hu = textureLod(maps, vec3(uv + vec2(k, 0.0), m2.z), lod).a - tex.a, hv = textureLod(maps, vec3(uv + vec2(0.0, k), m2.z), lod).a - tex.a;
        vec3 q = normalize(n - m3.y * 4.0 * (hu * tu + hv * tv));
        if (dot(q, d) < 0.0) n = q;
      }
    }
    vec3 glow = m1.rgb * (m2.z >= 0.0 && dot(m1.rgb, m1.rgb) > 0.0 ? base : vec3(1.0));
    bool mirror = (trans > 0.5 && rough < 0.15) || (metal > 0.9 && rough < 0.12);
    float f = 0.0;
    if (b == 0 && fog.x > 0.5) {
      f = smoothstep(fog.y, fog.z, t);
      L += T * f * fogColor;
      T *= 1.0 - f;
    }
    if (chain) {
      dist += t;
      vec3 c = tint * mix(base + 0.04 + glow, fogColor, f);
      if (primary == 0.0) primary = w6.z;
      gAlbedo = max(c, vec3(0.02));
      if (!glass) {
        gNormal = n;
        gDist = dist;
        gRough = rough;
        gId = primary == w6.z ? primary * 1000.0 : primary * 1000.0 + mod(w6.z, 999.0) + 1.0;
      }
      if (b == 0) {
        vec4 at = vec4(dot(w0, vec4(p, 1.0)), dot(w1, vec4(p, 1.0)), dot(w2, vec4(p, 1.0)), 1.0);
        gPos = p;
        gPrev = vec3(dot(row(inst, 3), at), dot(row(inst, 4), at), dot(row(inst, 5), at));
      } else if (!glass) gPos = gPrev = o0 + d0 * dist;
      // each ray through glass may bend or bounce: only the color comes from behind it
      glass = glass || trans > 0.5;
      chain = mirror && b < 4;
    }
    L += T * glow;
    if (b == bounces) break;
    b++;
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
        if (side > 0.0) {
          T *= base;
          tint *= base;
        }
      }
      continue;
    }

    vec3 f0 = mix(vec3(0.04), base, metal);
    vec3 start = p + ng * 1e-3;
    // one light for this point, the brighter ones more often
    vec3 pick = vec3(0.0), dir = vec3(0.0);
    float total = 0.0, chosen = 0.0, reach = 0.0;
    for (int j = -1; j < lightCount; j++) {
      vec3 l, power;
      float dst = 1e17;
      if (j < 0) {
        vec3 s, q;
        basis(sunDir, s, q);
        float r = sunSize * sqrt(rand()), k = 2.0 * PI * rand();
        l = normalize(sunDir + s * r * cos(k) + q * r * sin(k));
        power = sunColor;
      } else {
        float z = rand() * 2.0 - 1.0, k = 2.0 * PI * rand();
        l = lightPos[j].xyz + lightPos[j].w * vec3(sqrt(1.0 - z * z) * vec2(cos(k), sin(k)), z) - p;
        dst = length(l);
        l /= dst;
        power = lightColor[j].rgb / max(dst * dst, 0.01);
        if (lightColor[j].w > 0.5) power *= smoothstep(lightDir[j].w, mix(lightDir[j].w, 1.0, 0.35), dot(-l, lightDir[j].xyz));
        dst -= 1e-2;
      }
      vec3 e = lightFrom(n, v, base, f0, metal, max(a, 0.02), l, power);
      float w = dot(ng, l) > 0.0 ? lum(e) : 0.0;
      total += w;
      if (w > 0.0 && rand() * total <= w) {
        pick = e;
        dir = l;
        reach = dst;
        chosen = w;
      }
    }
    ask = chosen > 1e-5 ? T * pick * (total / chosen) : vec3(0.0);

    // and where the path goes next
    float nv = max(dot(n, v), 1e-3);
    last = false;
    nextO = start;
    vec3 fr = fresnel(f0, nv);
    float spec = metal > 0.99 ? 1.0 : clamp(max(fr.r, max(fr.g, fr.b)), 0.08, 0.95);
    if (coat > 0.0 && rand() < coat * (0.04 + 0.96 * pow(1.0 - nv, 5.0))) {
      nextD = reflect(d, facet(v, n, 0.006));
    } else if (rand() < spec) {
      vec3 h = facet(v, n, a);
      nextD = reflect(d, h);
      float nl = dot(n, nextD);
      if (nl <= 0.0) last = true;
      float lv = lambda(nv, a * a), ll = lambda(max(nl, 1e-4), a * a);
      vec3 k = fresnel(f0, max(dot(v, h), 0.0)) * ((1.0 + lv) / (1.0 + lv + ll)) / spec;
      T *= k;
      tint *= base;
    } else {
      nextD = cosine(n);
      T *= (1.0 - fr) * (1.0 - metal) * base / (1.0 - spec);
    }
    if (dot(nextD, ng) <= 0.0) last = true;
    if (b > 2 && !last) {
      float q = clamp(max(T.r, max(T.g, T.b)), 0.05, 1.0);
      if (rand() > q) last = true;
      T /= q;
    }
    if (ask.r + ask.g + ask.b > 1e-4) {
      asking = true;
      marches = 0;
      o = start;
      d = dir;
      far = reach;
    } else {
      if (last) break;
      o = nextO;
      d = nextD;
    }
  }
  return L;
}

void main() {
  rng = hash(uint(gl_FragCoord.x) + hash(uint(gl_FragCoord.y) + hash(uint(frame))));
  vec2 ndc = (gl_FragCoord.xy + jitter) / resolution * 2.0 - 1.0;
  vec4 near = camInvProj * vec4(ndc, -1.0, 1.0);
  vec3 o = camWorld[3].xyz, d = normalize(mat3(camWorld) * (near.xyz / near.w));
  gAlbedo = vec3(1.0);
  gNormal = vec3(0.0, 1.0, 0.0);
  gPos = gPrev = o + d;
  gDist = 1e4;
  gId = 0.0;
  gRough = 1.0;
  vec3 sum = vec3(0.0);
  for (int s = 0; s < rays; s++) {
    vec3 c = radiance(o, d, s == 0);
    if (!(c.r + c.g + c.b < 1e6)) c = vec3(0.0);
    sum += min(c, vec3(40.0));
  }
  outLight = vec4(min(sum / float(rays) / gAlbedo, vec3(64.0)), 1.0);
  outGuide = vec4(octa(gNormal), gDist, gId);
  outAlbedo = vec4(gAlbedo, gRough);
  vec4 now = viewProj * vec4(gPos, 1.0), was = prevViewProj * vec4(gPrev, 1.0);
  vec2 move = was.w > 0.0 ? (was.xy / was.w - now.xy / now.w) * 0.5 : vec2(8.0);
  outMotion = vec4(move, min(distance(gPrev, prevCam), 2e4), 1.0);
}
`;

export const TEMPORAL = /* glsl */ `${head}
uniform sampler2D light;
uniform sampler2D guide;
uniform sampler2D albedo;
uniform sampler2D motion;
uniform sampler2D prevLight;
uniform sampler2D prevMoments;
uniform sampler2D prevGuide;
uniform float longest;
uniform bool still;
layout(location = 0) out vec4 outLight;
layout(location = 1) out vec4 outMoments;
${oct}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 g = texelFetch(guide, p, 0), mv = texelFetch(motion, p, 0);
  vec3 c = texelFetch(light, p, 0).rgb, n = unocta(g.xy);
  vec2 size = vec2(textureSize(prevGuide, 0));
  vec2 at = (gl_FragCoord.xy / vec2(textureSize(guide, 0)) + mv.xy) * size - 0.5;
  vec2 f = fract(at);
  if (still) f = step(0.5, f);
  ivec2 q = ivec2(floor(at));
  vec4 was = vec4(0.0);
  vec2 mom = vec2(0.0);
  float sum = 0.0;
  for (int i = 0; i < 4; i++) {
    ivec2 o = ivec2(i & 1, i >> 1), s = q + o;
    float w = (o.x == 1 ? f.x : 1.0 - f.x) * (o.y == 1 ? f.y : 1.0 - f.y);
    if (w < 1e-3 || s.x < 0 || s.y < 0 || s.x >= int(size.x) || s.y >= int(size.y)) continue;
    vec4 h = texelFetch(prevGuide, s, 0);
    if (h.w != g.w || abs(h.z - mv.z) > 0.08 * mv.z + 0.02 || dot(unocta(h.xy), n) < 0.7) continue;
    was += texelFetch(prevLight, s, 0) * w;
    mom += texelFetch(prevMoments, s, 0).xy * w;
    sum += w;
  }
  float l = lum(c), count = 0.0;
  if (sum > 0.05) {
    was /= sum;
    mom /= sum;
    // reflections change with the angle: they trust the past less while the camera moves
    float limit = still ? longest : longest * mix(0.25, 1.0, smoothstep(0.05, 0.45, texelFetch(albedo, p, 0).a));
    count = min(was.a, max(3.0, limit) - 1.0);
  } else {
    was = vec4(0.0);
    mom = vec2(0.0);
  }
  float a = 1.0 / (count + 1.0);
  // a single very bright sample waits until others agree
  if (count > 2.0) {
    float top = mom.x + 6.0 * sqrt(max(0.0, mom.y - mom.x * mom.x)) + 1.0;
    if (l > top) c *= top / l;
    l = min(l, top);
  }
  mom = mix(mom, vec2(l, min(l * l, 4096.0)), a);
  float spread = max(0.0, mom.y - mom.x * mom.x);
  outLight = vec4(mix(was.rgb, c, a), count + 1.0);
  outMoments = vec4(mom, count < 4.0 ? max(spread, mom.y + 0.05) * (count < 2.0 ? 16.0 : 4.0) : spread / (count + 1.0), 1.0);
}
`;

export const WAVELET = /* glsl */ `${head}
uniform sampler2D light;
uniform sampler2D moments;
uniform sampler2D guide;
uniform int reach;
uniform bool first;
layout(location = 0) out vec4 outLight;
${oct}
float spread(ivec2 p) { return first ? texelFetch(moments, p, 0).z : texelFetch(light, p, 0).a; }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), size = textureSize(light, 0) - 1;
  vec4 g = texelFetch(guide, p, 0);
  vec3 c = texelFetch(light, p, 0).rgb, n = unocta(g.xy);
  vec2 slope = vec2(dFdx(g.z), dFdy(g.z));
  if (g.w < 0.5) {
    outLight = vec4(c, 0.0);
    return;
  }
  float var = 0.0;
  for (int y = -1; y <= 1; y++)
    for (int x = -1; x <= 1; x++) var += spread(clamp(p + ivec2(x, y), ivec2(0), size)) * (x == 0 ? 0.5 : 0.25) * (y == 0 ? 0.5 : 0.25);
  float l = lum(c), phi = 4.0 * sqrt(max(0.0, var)) + 0.004;
  float steep = min(max(abs(slope.x), abs(slope.y)), 0.1 * g.z);
  vec3 sum = c * 0.140625;
  float total = 0.140625, sv = spread(p) * 0.140625 * 0.140625;
  for (int y = -2; y <= 2; y++)
    for (int x = -2; x <= 2; x++) {
      if (x == 0 && y == 0) continue;
      ivec2 s = p + ivec2(x, y) * reach;
      if (s.x < 0 || s.y < 0 || s.x > size.x || s.y > size.y) continue;
      vec4 h = texelFetch(guide, s, 0);
      if (h.w != g.w) continue;
      vec4 v = texelFetch(light, s, 0);
      float kx = x == 0 ? 0.375 : abs(x) == 1 ? 0.25 : 0.0625, ky = y == 0 ? 0.375 : abs(y) == 1 ? 0.25 : 0.0625;
      float w = kx * ky * pow(max(0.0, dot(n, unocta(h.xy))), 64.0);
      w *= exp(-abs(h.z - g.z) / (steep * length(vec2(x, y)) * float(reach) + 0.002 * g.z + 1e-4) - abs(lum(v.rgb) - l) / phi);
      sum += v.rgb * w;
      total += w;
      sv += (first ? texelFetch(moments, s, 0).z : v.a) * w * w;
    }
  outLight = vec4(sum / total, sv / (total * total));
}
`;

export const COMPOSE = /* glsl */ `${head}
uniform sampler2D light;
uniform sampler2D albedo;
layout(location = 0) out vec4 outColor;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  outColor = vec4(texelFetch(light, p, 0).rgb * texelFetch(albedo, p, 0).rgb, 1.0);
}
`;

export const RESOLVE = /* glsl */ `${head}
uniform sampler2D color;
uniform sampler2D guide;
uniform sampler2D motion;
uniform sampler2D history;
uniform vec2 resolution;
uniform vec2 jitter;
uniform float blend;
uniform bool fresh;
uniform bool still;
layout(location = 0) out vec4 outColor;
vec3 squash(vec3 c) { return c / (1.0 + max(c.r, max(c.g, c.b))); }
vec3 unsquash(vec3 c) { return c / max(1e-4, 1.0 - max(c.r, max(c.g, c.b))); }
void main() {
  vec2 uv = gl_FragCoord.xy / resolution, size = vec2(textureSize(color, 0));
  vec3 now = squash(textureLod(color, uv - jitter / size, 0.0).rgb);
  if (fresh) {
    outColor = vec4(unsquash(now), 1.0);
    return;
  }
  ivec2 p = ivec2(uv * size), q = p;
  vec3 m1 = vec3(0.0), m2 = vec3(0.0);
  float near = 1e9;
  for (int y = -1; y <= 1; y++)
    for (int x = -1; x <= 1; x++) {
      ivec2 s = clamp(p + ivec2(x, y), ivec2(0), ivec2(size) - 1);
      vec3 c = squash(texelFetch(color, s, 0).rgb);
      m1 += c;
      m2 += c * c;
      float z = texelFetch(guide, s, 0).z;
      if (z < near) {
        near = z;
        q = s;
      }
    }
  m1 /= 9.0;
  vec3 dev = sqrt(max(vec3(0.0), m2 / 9.0 - m1 * m1)) * (still ? 3.0 : 1.4) + 0.002;
  vec2 from = uv + texelFetch(motion, q, 0).xy;
  if (any(lessThan(from, vec2(0.0))) || any(greaterThan(from, vec2(1.0)))) {
    outColor = vec4(unsquash(now), 1.0);
    return;
  }
  vec3 was = clamp(squash(textureLod(history, from, 0.0).rgb), m1 - dev, m1 + dev);
  outColor = vec4(unsquash(mix(was, now, blend)), 1.0);
}
`;

export const RAW = /* glsl */ `${head}
uniform sampler2D light;
uniform sampler2D albedo;
uniform sampler2D history;
uniform float blend;
layout(location = 0) out vec4 outColor;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 c = texelFetch(light, p, 0).rgb * texelFetch(albedo, p, 0).rgb;
  outColor = vec4(blend >= 1.0 ? c : mix(texelFetch(history, p, 0).rgb, c, blend), 1.0);
}
`;

export const PRESENT = /* glsl */ `
uniform sampler2D map;
uniform sampler2D raw;
uniform float settled;
uniform vec2 resolution;
void main() {
  vec2 uv = gl_FragCoord.xy / resolution;
  gl_FragColor = vec4(mix(texture2D(map, uv).rgb, texture2D(raw, uv).rgb, settled), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
