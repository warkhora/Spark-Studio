// Shared by every spark-rt shader. Matrices are row_major and used as mul(v, M) (row vectors),
// except instance transforms, which are three.js-style rows used as dot(row, float4(p, 1)).
#ifndef SPARK_COMMON
#define SPARK_COMMON

static const float PI = 3.14159265;

cbuffer Frame : register(b0) {
  row_major float4x4 viewProj;      // with this frame's sub-pixel jitter (only while the picture adds up)
  row_major float4x4 invViewProj;   // with jitter
  row_major float4x4 viewProjNJ;    // without jitter
  row_major float4x4 prevViewProjNJ;
  float3 camPos; float nearZ;
  float3 camRight; float farZ;
  float3 camUp; float tanHalfFov;
  float3 camFwd; float aspect;
  float3 sunDir; float sunSize;
  float3 sunColor; float hasSun;
  float3 background; float plainBackground;
  float3 fogColor; float fogOn;
  float fogNear; float fogFar; float envIntensity; float envMips;
  float2 renderSize; float2 outputSize;
  float2 jitter; float exposure; float time;
  uint frameIndex; uint lighting; uint preset; uint bounces;
  uint lightCount; uint accumulated; uint spp; uint materialCount;
  uint textureCount; uint textureSize; uint flags; uint pad0;
};

cbuffer Pass : register(b1) {
  uint passA; uint passB; uint passC; uint passD;
  float passF0; float passF1; float passF2; float passF3;
};

struct Inst {
  float4 world[3];
  float4 prevWorld[3];
  float4 normalM[3];
  uint material; uint object; uint iflags; uint vertexOffset;
  uint indexOffset; uint ipad0; uint ipad1; uint ipad2;
};
struct Light { float3 pos; float radius; float3 color; float spot; float3 dir; float cosAngle; };
struct Vtx { float3 p; float3 n; float2 uv; };

StructuredBuffer<Inst> instances : register(t0, space1);
StructuredBuffer<Light> lights : register(t1, space1);

Texture2D<float> gDepth : register(t0);
Texture2D<float4> gNormalRough : register(t1);
Texture2D<float2> gMotion : register(t4);
Texture2D<uint> gId : register(t5);
RaytracingAccelerationStructure scene : register(t6);
StructuredBuffer<Vtx> vertices : register(t7);
StructuredBuffer<uint> indices : register(t8);
StructuredBuffer<float4> materials : register(t9);
Texture2DArray<float4> maps : register(t10);
Texture2D<float4> env : register(t11);
Texture2D<float4> gBase : register(t12);  // base color (linear) + metalness

SamplerState sWrap : register(s0);
SamplerState sSky : register(s1);
SamplerState sPoint : register(s2);
SamplerState sClamp : register(s3);

// ---- random numbers ----
uint hash(uint x) {
  x ^= x >> 16; x *= 0x7feb352dU; x ^= x >> 15; x *= 0x846ca68bU; x ^= x >> 16;
  return x;
}
static uint rng;
float rand() {
  rng = rng * 747796405u + 2891336453u;
  uint w = ((rng >> ((rng >> 28u) + 4u)) ^ rng) * 277803737u;
  return float((w >> 22u) ^ w) * (1.0 / 4294967296.0);
}
void seed(uint2 px, uint s) { rng = hash(px.x + hash(px.y + hash(frameIndex * 16u + s))); }

float lum(float3 c) { return dot(c, float3(0.2126, 0.7152, 0.0722)); }

// ---- the sky ----
float3 sky(float3 d, float lod) {
  float2 uv = float2(atan2(d.z, d.x) * 0.15915494 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * 0.31830989 + 0.5);
  return env.SampleLevel(sSky, uv, lod).rgb * envIntensity;
}
float3 backdrop(float3 d) { return plainBackground > 0.5 ? background : sky(d, 0); }
float3 skyDiffuse(float3 n) { return sky(n, max(0.0, envMips - 2.0)); }
float3 skySpecular(float3 r, float rough) { return sky(r, rough * max(0.0, envMips - 2.0)); }

// ---- shading helpers (the same as the WebGL path tracer's) ----
void basis(float3 n, out float3 t, out float3 b) {
  float s = n.z >= 0.0 ? 1.0 : -1.0;
  float a = -1.0 / (s + n.z);
  float k = n.x * n.y * a;
  t = float3(1.0 + s * n.x * n.x * a, s * k, -s * n.x);
  b = float3(k, s + n.y * n.y * a, -n.y);
}
float3 cosine(float3 n) {
  float3 t, b;
  basis(n, t, b);
  float r = sqrt(rand()), p = 2.0 * PI * rand();
  float x = r * cos(p), y = r * sin(p);
  return normalize(t * x + b * y + n * sqrt(max(0.0, 1.0 - x * x - y * y)));
}
// a microfacet's normal, seen from v (Heitz)
float3 facet(float3 v, float3 n, float a) {
  float3 t, b;
  basis(n, t, b);
  float3 w = normalize(float3(a * dot(v, t), a * dot(v, b), max(1e-4, dot(v, n))));
  float3 t1 = w.z < 0.9999 ? normalize(cross(float3(0, 0, 1), w)) : float3(1, 0, 0);
  float3 t2 = cross(w, t1);
  float r = sqrt(rand()), p = 2.0 * PI * rand();
  float x = r * cos(p), y = r * sin(p), s = 0.5 * (1.0 + w.z);
  y = (1.0 - s) * sqrt(max(0.0, 1.0 - x * x)) + s * y;
  float3 h = x * t1 + y * t2 + sqrt(max(0.0, 1.0 - x * x - y * y)) * w;
  h = normalize(float3(a * h.x, a * h.y, max(1e-6, h.z)));
  return normalize(t * h.x + b * h.y + n * h.z);
}
float lambda(float c, float a2) { return 0.5 * (sqrt(1.0 + a2 * (1.0 - c * c) / max(1e-6, c * c)) - 1.0); }
float3 fresnel(float3 f0, float c) { return f0 + (1.0 - f0) * pow(saturate(1.0 - c), 5.0); }
float dielectric(float c, float eta) {
  float g = 1.0 - eta * eta * (1.0 - c * c);
  if (g <= 0.0) return 1.0;
  g = sqrt(g);
  float a = (eta * c - g) / (eta * c + g), b = (c - eta * g) / (c + eta * g);
  return 0.5 * (a * a + b * b);
}
float3 lightFrom(float3 n, float3 v, float3 base, float3 f0, float metal, float a, float3 l, float3 power) {
  float nl = dot(n, l);
  if (nl <= 0.0) return 0;
  float3 h = normalize(v + l);
  float nh = max(dot(n, h), 0.0), nv = max(dot(n, v), 1e-4), a2 = a * a, k = nh * nh * (a2 - 1.0) + 1.0;
  float3 f = fresnel(f0, max(dot(v, h), 0.0));
  float3 spec = f * (a2 / (PI * k * k)) / (4.0 * max(nl, 1e-4) * nv * (1.0 + lambda(max(nl, 1e-4), a2) + lambda(nv, a2)));
  return min(((1.0 - f) * (1.0 - metal) * base / PI + spec) * power * nl, 20.0);
}
// the same, the diffuse and the specular part apart (each kept under the same cap)
void lightSplit(float3 n, float3 v, float3 base, float3 f0, float metal, float a, float3 l, float3 power, out float3 diff, out float3 spec) {
  diff = 0;
  spec = 0;
  float nl = dot(n, l);
  if (nl <= 0.0) return;
  float3 h = normalize(v + l);
  float nh = max(dot(n, h), 0.0), nv = max(dot(n, v), 1e-4), a2 = a * a, k = nh * nh * (a2 - 1.0) + 1.0;
  float3 f = fresnel(f0, max(dot(v, h), 0.0));
  float3 s = f * (a2 / (PI * k * k)) / (4.0 * max(nl, 1e-4) * nv * (1.0 + lambda(max(nl, 1e-4), a2) + lambda(nv, a2)));
  diff = min((1.0 - f) * (1.0 - metal) * base / PI * power * nl, 20.0);
  spec = min(s * power * nl, 20.0);
}
// specular albedo, a fit to the split-sum integral (Ray Tracing Gems, chapter 32)
float3 envBRDFApprox2(float3 specularColor, float alpha, float NoV) {
  NoV = abs(NoV);
  float4 X = float4(1.0, NoV, NoV * NoV, NoV * NoV * NoV);
  float4 Y = float4(1.0, alpha, alpha * alpha, alpha * alpha * alpha);
  float2x2 M1 = float2x2(0.99044, -1.28514, 1.29678, -0.755907);
  float3x3 M2 = float3x3(1.0, 2.92338, 59.4188, 20.3225, -27.0302, 222.592, 121.563, 626.13, 316.627);
  float2x2 M3 = float2x2(0.0365463, 3.32707, 9.0632, -9.04756);
  float3x3 M4 = float3x3(1.0, 3.59685, -1.36772, 9.04401, -16.3174, 9.22949, 5.56589, 19.7886, -20.2123);
  float bias = dot(mul(M1, X.xy), Y.xy) * rcp(dot(mul(M2, X.xyw), Y.xyw));
  float scale = dot(mul(M3, X.xy), Y.xy) * rcp(dot(mul(M4, X.xzw), Y.xyw));
  bias *= saturate(specularColor.g * 50.0);
  return mad(specularColor, max(0.0, scale), max(0.0, bias));
}

// ---- materials: 4 float4 each, packed like the WebGL path tracer's table ----
// [color.rgb, metalness] [emissive rgb, roughness] [transmission, ior, map layer, opacity] [clearcoat, bump/3, repeat u, repeat v]
struct Mat { float4 m0, m1, m2, m3; };
Mat material(uint i) {
  Mat m;
  i = min(i, max(materialCount, 1u) - 1u);
  m.m0 = materials[i * 4 + 0];
  m.m1 = materials[i * 4 + 1];
  m.m2 = materials[i * 4 + 2];
  m.m3 = materials[i * 4 + 3];
  return m;
}

float3 objToWorld(Inst x, float3 p) { float4 q = float4(p, 1); return float3(dot(x.world[0], q), dot(x.world[1], q), dot(x.world[2], q)); }
float3 objToWorldPrev(Inst x, float3 p) { float4 q = float4(p, 1); return float3(dot(x.prevWorld[0], q), dot(x.prevWorld[1], q), dot(x.prevWorld[2], q)); }
float3 normalToWorld(Inst x, float3 n) { return normalize(float3(dot(x.normalM[0].xyz, n), dot(x.normalM[1].xyz, n), dot(x.normalM[2].xyz, n))); }
float3 dirToWorld(Inst x, float3 d) { return float3(dot(x.world[0].xyz, d), dot(x.world[1].xyz, d), dot(x.world[2].xyz, d)); }

// a surface somewhere in the world, with everything shading needs
struct Surface {
  float3 p, n, ng;      // position, shading normal (towards the viewer), geometric normal (towards the viewer)
  float3 base, glow;
  float metal, rough, trans, ior, coat, opacity;
  float side;           // 1 when hit from outside
  uint inst;
};

Surface surfaceAt(uint instIndex, uint prim, float2 bary2, float3 rayDir, float t, float3 origin) {
  Inst x = instances[instIndex];
  Mat m = material(x.material);
  uint i0 = indices[x.indexOffset + prim * 3 + 0], i1 = indices[x.indexOffset + prim * 3 + 1], i2 = indices[x.indexOffset + prim * 3 + 2];
  Vtx v0 = vertices[x.vertexOffset + i0], v1 = vertices[x.vertexOffset + i1], v2 = vertices[x.vertexOffset + i2];
  float3 bary = float3(1.0 - bary2.x - bary2.y, bary2.x, bary2.y);
  Surface s;
  s.inst = instIndex;
  s.p = origin + rayDir * t;
  float3 e1 = v1.p - v0.p, e2 = v2.p - v0.p;
  float3 ng = normalToWorld(x, cross(e1, e2));
  s.side = dot(ng, rayDir) < 0.0 ? 1.0 : -1.0;
  ng *= s.side;
  float3 n = normalToWorld(x, v0.n * bary.x + v1.n * bary.y + v2.n * bary.z);
  if (dot(n, ng) < 0.0) n = -n;
  if (dot(n, rayDir) > -1e-3) n = normalize(n - rayDir * (dot(n, rayDir) + 1e-2));
  s.base = m.m0.rgb;
  s.metal = m.m0.w;
  s.rough = m.m1.w;
  s.trans = m.m2.x;
  s.ior = m.m2.y;
  s.opacity = m.m2.w;
  s.coat = m.m3.x;
  if (m.m2.z >= 0.0) {
    float2 uv = (v0.uv * bary.x + v1.uv * bary.y + v2.uv * bary.z) * m.m3.zw;
    // farther away and at grazing angles the picture gets softer instead of flickering
    float px = t * 2.0 * tanHalfFov / renderSize.y / max(0.2, abs(dot(ng, rayDir)));
    float2 d1 = (v1.uv - v0.uv) * m.m3.zw, d2 = (v2.uv - v0.uv) * m.m3.zw;
    float area = abs(d1.x * d2.y - d2.x * d1.y);
    float world = length(cross(dirToWorld(x, e1), dirToWorld(x, e2)));
    float lod = max(0.0, log2(max(1e-6, px * float(textureSize) * sqrt(area / max(1e-12, world)))) + 1.0);
    float4 tex = maps.SampleLevel(sWrap, float3(uv, m.m2.z), lod);
    s.base = pow(tex.rgb, 2.2);
  }
  s.glow = m.m1.rgb * (m.m2.z >= 0.0 && dot(m.m1.rgb, m.m1.rgb) > 0.0 ? s.base : 1.0);
  s.n = n;
  s.ng = ng;
  return s;
}

// ---- ray queries ----
// the closest surface; see-through materials are skipped by chance, like the WebGL path tracer does
bool traceClosest(float3 o, float3 d, float tMax, out uint inst, out uint prim, out float2 bary, out float t) {
  inst = 0; prim = 0; bary = 0; t = 0;
  RayDesc r;
  r.Origin = o; r.Direction = d; r.TMin = 1e-4; r.TMax = tMax;
  RayQuery<RAY_FLAG_NONE> q;
  q.TraceRayInline(scene, RAY_FLAG_NONE, 0xFF, r);
  while (q.Proceed()) {
    if (q.CandidateType() == CANDIDATE_NON_OPAQUE_TRIANGLE) {
      Inst x = instances[q.CandidateInstanceID()];
      float opacity = materials[min(x.material, max(materialCount, 1u) - 1u) * 4 + 2].w;
      if (opacity >= 0.999 || rand() < opacity) q.CommitNonOpaqueTriangleHit();
    }
  }
  if (q.CommittedStatus() != COMMITTED_TRIANGLE_HIT) return false;
  inst = q.CommittedInstanceID();
  prim = q.CommittedPrimitiveIndex();
  bary = q.CommittedTriangleBarycentrics();
  t = q.CommittedRayT();
  return true;
}

// how much light gets from o along d for tMax: glass and see-through things tint it
float3 visibility(float3 o, float3 d, float tMax) {
  RayDesc r;
  r.Origin = o; r.Direction = d; r.TMin = 1e-4; r.TMax = tMax;
  RayQuery<RAY_FLAG_ACCEPT_FIRST_HIT_AND_END_SEARCH> q;
  q.TraceRayInline(scene, RAY_FLAG_NONE, 0x01, r);  // what casts no shadow (a light's bulb) lets the light through
  float3 through = 1.0;
  while (q.Proceed()) {
    if (q.CandidateType() == CANDIDATE_NON_OPAQUE_TRIANGLE) {
      Inst x = instances[q.CandidateInstanceID()];
      Mat m = material(x.material);
      if (m.m2.x >= 0.05) through *= m.m0.rgb * m.m2.x * 0.92;
      else through *= 1.0 - m.m2.w;
      if (max(through.r, max(through.g, through.b)) < 0.01) q.CommitNonOpaqueTriangleHit();
    }
  }
  return q.CommittedStatus() == COMMITTED_TRIANGLE_HIT ? 0.0 : through;
}

// for the sun's shadow (SIGMA): how far along d the first thing in the way is (1e30: nothing),
// and how much light gets through (glass tints it, anything solid stops it)
void shadowRay(float3 o, float3 d, out float tHit, out float3 through) {
  RayDesc r;
  r.Origin = o; r.Direction = d; r.TMin = 1e-4; r.TMax = 1e30;
  RayQuery<RAY_FLAG_ACCEPT_FIRST_HIT_AND_END_SEARCH> q;
  q.TraceRayInline(scene, RAY_FLAG_NONE, 0x01, r);
  through = 1.0;
  tHit = 1e30;
  while (q.Proceed()) {
    if (q.CandidateType() == CANDIDATE_NON_OPAQUE_TRIANGLE) {
      Inst x = instances[q.CandidateInstanceID()];
      Mat m = material(x.material);
      if (m.m2.x >= 0.05) through *= m.m0.rgb * m.m2.x * 0.92;
      else through *= 1.0 - m.m2.w;
      tHit = min(tHit, q.CandidateTriangleRayT());
      if (max(through.r, max(through.g, through.b)) < 0.01) q.CommitNonOpaqueTriangleHit();
    }
  }
  if (q.CommittedStatus() == COMMITTED_TRIANGLE_HIT) {
    through = 0.0;
    tHit = min(tHit, q.CommittedRayT());
  }
}

// ---- lights ----
// the light from one of the lights (-1 = the sun), with a soft edge when soft is set
bool lightSample(int j, float3 p, bool soft, out float3 l, out float3 power, out float dst) {
  l = 0; power = 0; dst = 0;
  if (j < 0) {
    if (hasSun < 0.5) return false;
    l = sunDir;
    if (soft) {
      float3 s, q;
      basis(sunDir, s, q);
      float r = sunSize * sqrt(rand()), k = 2.0 * PI * rand();
      l = normalize(sunDir + s * r * cos(k) + q * r * sin(k));
    }
    power = sunColor;
    dst = 1e17;
    return true;
  }
  Light L = lights[j];
  float3 at = L.pos;
  if (soft) {
    float z = rand() * 2.0 - 1.0, k = 2.0 * PI * rand();
    at += L.radius * float3(sqrt(1.0 - z * z) * float2(cos(k), sin(k)), z);
  }
  l = at - p;
  dst = length(l);
  l /= max(dst, 1e-6);
  power = L.color / max(dst * dst, 0.01);
  if (L.spot > 0.5) power *= smoothstep(L.cosAngle, lerp(L.cosAngle, 1.0, 0.35), dot(-l, L.dir));
  dst -= 1e-2;
  return true;
}

// every light, each with a shadow ray
float3 directAll(Surface s, float3 v, bool soft) {
  float3 f0 = lerp(0.04, s.base, s.metal);
  float a = max(max(s.rough * s.rough, 0.002), 0.02);
  float3 start = s.p + s.ng * 1e-3, sum = 0;
  for (int j = -1; j < (int)lightCount; j++) {
    float3 l, power;
    float dst;
    if (!lightSample(j, s.p, soft, l, power, dst)) continue;
    if (dot(s.ng, l) <= 0.0) continue;
    float3 e = lightFrom(s.n, v, s.base, f0, s.metal, a, l, power);
    if (lum(e) <= 1e-6) continue;
    sum += e * visibility(start, l, dst);
  }
  return sum;
}

// one light, picked by how much it gives, with a shadow ray (for the bounces)
float3 directOne(Surface s, float3 v) {
  float3 f0 = lerp(0.04, s.base, s.metal);
  float a = max(max(s.rough * s.rough, 0.002), 0.02);
  float3 pick = 0, dir = 0;
  float total = 0, chosen = 0, reach = 0;
  for (int j = -1; j < (int)lightCount; j++) {
    float3 l, power;
    float dst;
    if (!lightSample(j, s.p, true, l, power, dst)) continue;
    float3 e = lightFrom(s.n, v, s.base, f0, s.metal, a, l, power);
    float w = dot(s.ng, l) > 0.0 ? lum(e) : 0.0;
    total += w;
    if (w > 0.0 && rand() * total <= w) { pick = e; dir = l; reach = dst; chosen = w; }
  }
  if (chosen <= 1e-5) return 0;
  return pick * (total / chosen) * visibility(s.p + s.ng * 1e-3, dir, reach);
}

float fogAmount(float dist) { return fogOn > 0.5 ? smoothstep(fogNear, fogFar, dist) : 0.0; }

float3 worldFromDepth(uint2 px, float depth) {
  float2 ndc = float2((px.x + 0.5) / renderSize.x * 2.0 - 1.0, 1.0 - (px.y + 0.5) / renderSize.y * 2.0);
  float4 w = mul(float4(ndc, depth, 1.0), invViewProj);
  return w.xyz / w.w;
}
float3 viewRay(uint2 px) {
  float3 far = worldFromDepth(px, 1.0);
  return normalize(far - camPos);
}

float3 unpackColor(uint c) { return float3(c & 255, (c >> 8) & 255, (c >> 16) & 255) / 255.0; }

#endif
