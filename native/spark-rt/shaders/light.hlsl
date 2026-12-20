// Lighting, one thread per pixel, starting from the G-buffer's surface. lighting: 0 Real-Time
// (direct light with sharp ray-traced shadows, sky light), 1 Ray Tracing (soft shadows, traced
// reflections, global illumination by preset), 2 Path Tracing (full paths, like the WebGL path tracer).
#include "common.hlsli"

RWTexture2D<float4> outRadiance : register(u0);
RWTexture2D<float4> accum : register(u1);

// from surface s, hit along d: adds direct light (unless the ray went into glass) and picks
// the next ray. false: the path ends here
bool scatter(Surface s, float3 d, inout float3 L, inout float3 T, out float3 o2, out float3 d2, uint b) {
  float a = max(s.rough * s.rough, 0.002);
  float3 v = -d;
  o2 = s.p + s.ng * 1e-3;
  d2 = d;
  if (s.trans > 0.0 && rand() < s.trans) {
    float eta = s.side > 0.0 ? 1.0 / s.ior : s.ior;
    float3 h = s.rough > 0.03 ? facet(v, s.n, a) : s.n;
    float c = max(dot(v, h), 1e-4);
    float3 r = refract(d, h, eta);
    if (rand() < dielectric(c, eta) || dot(r, r) < 0.5) {
      d2 = reflect(d, h);
    } else {
      d2 = normalize(r);
      o2 = s.p - s.ng * 1e-3;
      if (s.side > 0.0) T *= s.base;
    }
    return true;
  }
  float3 f0 = lerp(0.04, s.base, s.metal);
  L += T * directOne(s, v);
  float nv = max(dot(s.n, v), 1e-3);
  float3 fr = fresnel(f0, nv);
  float spec = s.metal > 0.99 ? 1.0 : clamp(max(fr.r, max(fr.g, fr.b)), 0.08, 0.95);
  if (s.coat > 0.0 && rand() < s.coat * (0.04 + 0.96 * pow(1.0 - nv, 5.0))) {
    d2 = reflect(d, facet(v, s.n, 0.006));
  } else if (rand() < spec) {
    float3 h = facet(v, s.n, a);
    d2 = reflect(d, h);
    float nl = dot(s.n, d2);
    if (nl <= 0.0) return false;
    float lv = lambda(nv, a * a), ll = lambda(max(nl, 1e-4), a * a);
    T *= fresnel(f0, max(dot(v, h), 0.0)) * ((1.0 + lv) / (1.0 + lv + ll)) / spec;
  } else {
    d2 = cosine(s.n);
    T *= (1.0 - fr) * (1.0 - s.metal) * s.base / (1.0 - spec);
  }
  if (dot(d2, s.ng) <= 0.0) return false;
  if (b > 2) {
    float q = clamp(max(T.r, max(T.g, T.b)), 0.05, 1.0);
    if (rand() > q) return false;
    T /= q;
  }
  return true;
}

// what the rest of the light around a point roughly adds, for paths cut short
float3 ambient(Surface s, float3 v) {
  float3 f0 = lerp(0.04, s.base, s.metal);
  float nv = max(dot(s.n, v), 1e-3);
  float3 fr = fresnel(f0, nv);
  return skyDiffuse(s.n) * (1.0 - fr) * (1.0 - s.metal) * s.base * (1.0 - s.trans) +
         skySpecular(reflect(-v, s.n), s.rough) * envBRDFApprox2(f0, s.rough * s.rough, nv);
}

// the light coming back along a ray. left: how many more surfaces may scatter it;
// approx: at the last one, add direct light and the sky's light instead of stopping
float3 tracePath(float3 o, float3 d, uint left, bool approx, uint bStart) {
  float3 L = 0, T = 1;
  for (uint b = 0; b < 24; b++) {
    uint inst, prim;
    float2 bary;
    float t;
    if (!traceClosest(o, d, 1e30, inst, prim, bary, t)) {
      L += T * min(sky(d, 0), 12.0);
      break;
    }
    Surface s = surfaceAt(inst, prim, bary, d, t, o);
    L += T * s.glow;
    if (b >= left) {
      if (approx) L += T * (directOne(s, -d) + ambient(s, -d));
      break;
    }
    float3 o2, d2;
    if (!scatter(s, d, L, T, o2, d2, bStart + b + 1)) break;
    o = o2;
    d = d2;
  }
  return L;
}

// straight through glass without chance (Real-Time): what is behind it, lit by every light
float3 seeThrough(Surface s, float3 d) {
  float3 tint = 1;
  float3 o = s.p - s.ng * 1e-3;
  float eta = 1.0 / max(s.ior, 1.0);
  float3 r = refract(d, s.n, eta);
  d = dot(r, r) > 0.5 ? normalize(r) : d;
  tint *= s.base;
  for (int i = 0; i < 4; i++) {
    uint inst, prim;
    float2 bary;
    float t;
    if (!traceClosest(o, d, 1e30, inst, prim, bary, t)) return tint * sky(d, 0);
    Surface q = surfaceAt(inst, prim, bary, d, t, o);
    if (q.trans < 0.5) return tint * (q.glow + directAll(q, -d, false) + ambient(q, -d));
    // the far side of the glass: out again
    float e = q.side > 0.0 ? 1.0 / max(q.ior, 1.0) : max(q.ior, 1.0);
    float3 r2 = refract(d, q.n, e);
    if (dot(r2, r2) > 0.5) d = normalize(r2);
    o = q.p + d * 1e-3;
    if (q.side > 0.0) tint *= q.base;
  }
  return tint * sky(d, 0);
}

// the primary surface, from the G-buffer
Surface primary(uint2 px, uint id, float3 d) {
  Inst x = instances[id - 1];
  Mat m = material(x.material);
  float4 nr = gNormalRough[px];
  float4 bm = gBase[px];
  Surface s;
  s.inst = id - 1;
  s.p = worldFromDepth(px, gDepth[px]);
  s.n = normalize(nr.xyz);
  s.ng = s.n;
  s.base = bm.rgb;
  s.metal = bm.a;
  s.rough = nr.w;
  s.trans = m.m2.x;
  s.ior = m.m2.y;
  s.opacity = 1.0;
  s.coat = m.m3.x;
  s.side = 1.0;
  s.glow = m.m1.rgb * (m.m2.z >= 0.0 && dot(m.m1.rgb, m.m1.rgb) > 0.0 ? s.base : 1.0);
  return s;
}

float3 realTime(Surface s, float3 d) {
  float3 v = -d;
  float3 f0 = lerp(0.04, s.base, s.metal);
  float nv = max(dot(s.n, v), 1e-3);
  float3 L = s.glow + directAll(s, v, false) + ambient(s, v);
  if (s.trans > 0.0) {
    float f = dielectric(nv, 1.0 / max(s.ior, 1.0));
    float3 through = seeThrough(s, d) * (1.0 - f) + skySpecular(reflect(d, s.n), s.rough) * f;
    L = lerp(L, through, s.trans);
  }
  return L;
}

float3 rayTraced(Surface s, float3 d, uint q) {
  // q: 0 low, 1 medium, 2 high
  float3 v = -d;
  float3 f0 = lerp(0.04, s.base, s.metal);
  float nv = max(dot(s.n, v), 1e-3);
  float a = max(s.rough * s.rough, 0.002);
  float3 fr = fresnel(f0, nv);
  float3 L = s.glow + directAll(s, v, true);
  uint deeper = q == 2 ? 1 : 0;
  float3 start = s.p + s.ng * 1e-3;
  // diffuse light: from the sky (low), or one bounce of global illumination (medium, high)
  float3 diffuseAlbedo = (1.0 - fr) * (1.0 - s.metal) * s.base;
  if (q == 0) {
    L += skyDiffuse(s.n) * diffuseAlbedo;
  } else if (lum(diffuseAlbedo) > 1e-4) {
    float3 g = cosine(s.n);
    if (dot(g, s.ng) > 0.0) L += diffuseAlbedo * tracePath(start, g, deeper, true, 0);
  }
  // reflections: traced, except the roughest surfaces on low
  if (q == 0 && s.rough > 0.6) {
    L += skySpecular(reflect(d, s.n), s.rough) * envBRDFApprox2(f0, a, nv);
  } else {
    float3 h = facet(v, s.n, a);
    float3 r = reflect(d, h);
    float nl = dot(s.n, r);
    if (nl > 0.0 && dot(r, s.ng) > 0.0) {
      float lv = lambda(nv, a * a), ll = lambda(max(nl, 1e-4), a * a);
      float3 w = fresnel(f0, max(dot(v, h), 0.0)) * ((1.0 + lv) / (1.0 + lv + ll));
      L += w * tracePath(start, r, deeper, true, 0);
    }
  }
  if (s.coat > 0.0) {
    float c = s.coat * (0.04 + 0.96 * pow(1.0 - nv, 5.0));
    L += c * tracePath(start, reflect(d, s.n), 0, true, 0);
  }
  if (s.trans > 0.0) {
    // into the glass and out the other side, then lit
    float eta = 1.0 / max(s.ior, 1.0);
    float3 h = s.rough > 0.03 ? facet(v, s.n, a) : s.n;
    float c = max(dot(v, h), 1e-4);
    float f = dielectric(c, eta);
    float3 rr = refract(d, h, eta);
    float3 through = dot(rr, rr) > 0.5 ? s.base * tracePath(s.p - s.ng * 1e-3, normalize(rr), 2 + deeper, true, 0) : 0;
    float3 back = tracePath(start, reflect(d, h), deeper, true, 0);
    L = lerp(L, through * (1.0 - f) + back * f, s.trans);
  }
  return L;
}

float3 pathTraced(Surface s, float3 d) {
  float3 L = s.glow, T = 1;
  if (bounces == 0) return L;
  float3 o2, d2;
  if (scatter(s, d, L, T, o2, d2, 0)) L += T * tracePath(o2, d2, bounces - 1, false, 0);
  return L;
}

[numthreads(8, 8, 1)]
void main(uint2 px : SV_DispatchThreadID) {
  if (px.x >= (uint)renderSize.x || px.y >= (uint)renderSize.y) return;
  float3 d = viewRay(px);
  uint id = gId[px];
  float3 c;
  if (id == 0) {
    c = backdrop(d);
  } else {
    Surface s = primary(px, id, d);
    float dist = distance(s.p, camPos);
    uint n = lighting == 0 ? 1 : max(spp, 1u);
    c = 0;
    for (uint k = 0; k < n; k++) {
      seed(px, k);
      float3 x = lighting == 0 ? realTime(s, d) : lighting == 1 ? rayTraced(s, d, preset) : pathTraced(s, d);
      if (!(x.r + x.g + x.b < 1e6)) x = 0;  // NaN or a firefly
      c += min(x, 40.0);
    }
    c /= float(n);
    c = lerp(c, fogColor, fogAmount(dist));
  }
  // still: every frame adds to the picture (0 with DLSS, which needs this frame's light only)
  if (accumulated > 0) c = lerp(accum[px].rgb, c, 1.0 / float(accumulated + 1));
  accum[px] = float4(c, 1);
  outRadiance[px] = float4(c, 1);
}
