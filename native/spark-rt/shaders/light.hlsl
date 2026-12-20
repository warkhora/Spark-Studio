// Lighting, one thread per pixel, starting from the G-buffer's surface. lighting: 0 Real-Time
// (direct light with sharp ray-traced shadows, sky light: no noise, no denoiser), 1 Ray Tracing
// (soft shadows, traced reflections, global illumination by preset; denoised by NRD's ReBLUR),
// 2 Path Tracing (full paths, like the WebGL path tracer; denoised by NRD's ReLAX). The sun's
// shadow goes to NRD's SIGMA in both. See signals.hlsli for what goes where.
#include "common.hlsli"
#include "signals.hlsli"

RWTexture2D<float4> outDiff : register(u0);          // IN_DIFF_RADIANCE_HITDIST
RWTexture2D<float4> outSpec : register(u1);          // IN_SPEC_RADIANCE_HITDIST
RWTexture2D<float> outPenumbra : register(u2);       // IN_PENUMBRA
RWTexture2D<float4> outTranslucency : register(u3);  // IN_TRANSLUCENCY
RWTexture2D<float4> outSun : register(u4);           // the sun's light without its shadow
RWTexture2D<float4> outExtra : register(u5);         // light that isn't denoised (glow; all of Real-Time's)
RWTexture2D<float> outViewZ : register(u6);          // IN_VIEWZ

// how far the last tracePath's first ray went before it hit something (1e30: into the sky)
static float firstHit;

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
      if (b == 0) firstHit = 1e30;
      L += T * min(sky(d, 0), 12.0);
      break;
    }
    if (b == 0) firstHit = t;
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

// the primary surface's light, apart for the denoisers: D diffuse and S specular (both still
// times the surface's color), with the first bounce's hit distances
struct Split {
  float3 D, S;
  float dHit, sHit;
};

// the lamps (every light but the sun), each with a soft shadow ray
void lamps(Surface s, float3 v, inout float3 D, inout float3 S) {
  float3 f0 = lerp(0.04, s.base, s.metal);
  float a = max(max(s.rough * s.rough, 0.002), 0.02);
  float3 start = s.p + s.ng * 1e-3;
  for (int j = 0; j < (int)lightCount; j++) {
    float3 l, power, dl, sl;
    float dst;
    if (!lightSample(j, s.p, true, l, power, dst)) continue;
    if (dot(s.ng, l) <= 0.0) continue;
    lightSplit(s.n, v, s.base, f0, s.metal, a, l, power, dl, sl);
    if (lum(dl + sl) <= 1e-6) continue;
    float3 vis = visibility(start, l, dst);
    D += dl * vis;
    S += sl * vis;
  }
}

// the sun: its light without the shadow (exact), and one shadow ray toward a point on its disc,
// packed for SIGMA (which turns those into a soft shadow)
void sunLight(Surface s, float3 v, out float3 unshadowed, out float penumbra, out float4 translucency) {
  unshadowed = 0;
  penumbra = 0;  // NRD: 0 where the surface faces away from the light
  translucency = SIGMA_FrontEnd_PackTranslucency(0.0, 0.0);
  if (hasSun < 0.5 || dot(s.ng, sunDir) <= 0.0 || dot(s.n, sunDir) <= 0.0) return;
  float3 f0 = lerp(0.04, s.base, s.metal);
  float a = max(max(s.rough * s.rough, 0.002), 0.02);
  unshadowed = lightFrom(s.n, v, s.base, f0, s.metal, a, sunDir, sunColor) * (1.0 - s.trans);
  float3 l, power;
  float dst, t;
  float3 through;
  lightSample(-1, s.p, true, l, power, dst);
  shadowRay(s.p + s.ng * 1e-3, l, t, through);
  float occluder = t < 1e29 ? t : NRD_FP16_MAX;
  penumbra = SIGMA_FrontEnd_PackPenumbra(occluder, tan(sunSize));
  translucency = SIGMA_FrontEnd_PackTranslucency(occluder, through);
}

// a ray along a GGX lobe facet: its direction, and its weight (Fresnel and shadowing over the
// sampling's own masking); false when it points into the surface
bool specularRay(Surface s, float3 v, float a, float3 f0, float nv, out float3 r, out float3 w) {
  float3 h = facet(v, s.n, a);
  r = reflect(-v, h);
  w = 0;
  float nl = dot(s.n, r);
  if (nl <= 0.0 || dot(r, s.ng) <= 0.0) return false;
  float lv = lambda(nv, a * a), ll = lambda(max(nl, 1e-4), a * a);
  w = fresnel(f0, max(dot(v, h), 0.0)) * ((1.0 + lv) / (1.0 + lv + ll));
  return true;
}

Split rayTraced(Surface s, float3 d, uint q) {
  // q: 0 low, 1 medium, 2 high
  float3 v = -d;
  float3 f0 = lerp(0.04, s.base, s.metal);
  float nv = max(dot(s.n, v), 1e-3);
  float a = max(s.rough * s.rough, 0.002);
  float3 fr = fresnel(f0, nv);
  Split o;
  o.D = 0;
  o.S = 0;
  o.dHit = NRD_FP16_MAX;
  o.sHit = NRD_FP16_MAX;
  lamps(s, v, o.D, o.S);
  uint deeper = q == 2 ? 1 : 0;
  float3 start = s.p + s.ng * 1e-3;
  // diffuse light: from the sky (low), or one bounce of global illumination (medium, high)
  float3 diffuseAlbedo = (1.0 - fr) * (1.0 - s.metal) * s.base;
  if (q == 0) {
    o.D += skyDiffuse(s.n) * diffuseAlbedo;
  } else if (lum(diffuseAlbedo) > 1e-4) {
    float3 g = cosine(s.n);
    if (dot(g, s.ng) > 0.0) {
      o.D += diffuseAlbedo * tracePath(start, g, deeper, true, 0);
      o.dHit = firstHit;
    } else {
      o.dHit = 0;
    }
  }
  // reflections: traced, except the roughest surfaces on low
  if (q == 0 && s.rough > 0.6) {
    o.S += skySpecular(reflect(d, s.n), s.rough) * envBRDFApprox2(f0, a, nv);
  } else {
    float3 r, w;
    if (specularRay(s, v, a, f0, nv, r, w)) {
      o.S += w * tracePath(start, r, deeper, true, 0);
      o.sHit = firstHit;
    } else {
      o.sHit = 0;
    }
  }
  if (s.coat > 0.0) {
    float c = s.coat * (0.04 + 0.96 * pow(1.0 - nv, 5.0));
    o.S += c * tracePath(start, reflect(d, s.n), 0, true, 0);
  }
  o.D *= 1.0 - s.trans;
  o.S *= 1.0 - s.trans;
  if (s.trans > 0.0) {
    // into the glass and out the other side, then lit: with the specular light
    float eta = 1.0 / max(s.ior, 1.0);
    float3 h = s.rough > 0.03 ? facet(v, s.n, a) : s.n;
    float c = max(dot(v, h), 1e-4);
    float f = dielectric(c, eta);
    float3 rr = refract(d, h, eta);
    float3 through = dot(rr, rr) > 0.5 ? s.base * tracePath(s.p - s.ng * 1e-3, normalize(rr), 2 + deeper, true, 0) : 0;
    float3 back = tracePath(start, reflect(d, h), deeper, true, 0);
    o.S += s.trans * (through * (1.0 - f) + back * f);
  }
  return o;
}

// full paths: from the primary surface one diffuse and one specular path every frame (NRD wants
// both lobes in every pixel), lamps sampled directly, the sun to SIGMA
Split pathTraced(Surface s, float3 d) {
  float3 v = -d;
  float3 f0 = lerp(0.04, s.base, s.metal);
  float nv = max(dot(s.n, v), 1e-3);
  float a = max(s.rough * s.rough, 0.002);
  float3 fr = fresnel(f0, nv);
  uint left = max(bounces, 1u) - 1;
  float3 start = s.p + s.ng * 1e-3;
  Split o;
  o.D = 0;
  o.S = 0;
  o.dHit = 0;
  o.sHit = 0;
  float opaque = 1.0 - s.trans;
  if (opaque > 0.0) {
    lamps(s, v, o.D, o.S);
    float coat = s.coat > 0.0 ? s.coat * (0.04 + 0.96 * pow(1.0 - nv, 5.0)) : 0.0;
    if (coat > 0.0) o.S += coat * tracePath(start, reflect(d, facet(v, s.n, 0.006)), left, false, 0);
    float3 diffuseAlbedo = (1.0 - fr) * (1.0 - s.metal) * s.base;
    if (lum(diffuseAlbedo) > 1e-4) {
      float3 g = cosine(s.n);
      if (dot(g, s.ng) > 0.0) {
        o.D += (1.0 - coat) * diffuseAlbedo * tracePath(start, g, left, false, 0);
        o.dHit = firstHit;
      }
    }
    float3 r, w;
    if (specularRay(s, v, a, f0, nv, r, w)) {
      o.S += (1.0 - coat) * w * tracePath(start, r, left, false, 0);
      o.sHit = firstHit;
    }
    o.D *= opaque;
    o.S *= opaque;
  }
  if (s.trans > 0.0) {
    // glass: in or off it, by chance (Fresnel), as the WebGL path tracer does
    float eta = 1.0 / max(s.ior, 1.0);
    float3 h = s.rough > 0.03 ? facet(v, s.n, a) : s.n;
    float c = max(dot(v, h), 1e-4);
    float3 rr = refract(d, h, eta), o2 = start, d2, T = 1.0;
    if (rand() < dielectric(c, eta) || dot(rr, rr) < 0.5) {
      d2 = reflect(d, h);
    } else {
      d2 = normalize(rr);
      o2 = s.p - s.ng * 1e-3;
      T = s.base;
    }
    o.S += s.trans * T * tracePath(o2, d2, left, false, 0);
    if (opaque <= 0.0) o.sHit = firstHit;
  }
  return o;
}

float3 safe(float3 x) { return x.r + x.g + x.b < 1e6 ? min(x, 40.0) : 0.0; }  // NaN or a firefly

[numthreads(8, 8, 1)]
void main(uint2 px : SV_DispatchThreadID) {
  if (px.x >= (uint)renderSize.x || px.y >= (uint)renderSize.y) return;
  float3 d = viewRay(px);
  uint id = gId[px];
  float4 diff = 0, spec = 0, sun = 0, extra = 0, translucency = SIGMA_FrontEnd_PackTranslucency(0.0, 0.0);
  float penumbra = 0, viewZ = kSkyViewZ;
  if (id != 0) {
    Surface s = primary(px, id, d);
    viewZ = -dot(s.p - camPos, camFwd);  // right-handed view space: in front of the camera is -z
    if (lighting == 0) {
      seed(px, 0);
      extra = float4(safe(realTime(s, d)), 1);
    } else {
      uint n = max(spp, 1u);
      float3 D = 0, S = 0;
      float dHit = 0, sHit = 0;
      for (uint k = 0; k < n; k++) {
        seed(px, k);
        Split x;
        if (lighting == 1) x = rayTraced(s, d, preset);
        else x = pathTraced(s, d);
        D += safe(x.D);
        S += safe(x.S);
        dHit += min(x.dHit, NRD_FP16_MAX);
        sHit += min(x.sHit, NRD_FP16_MAX);
      }
      D /= float(n);
      S /= float(n);
      dHit /= float(n);
      sHit /= float(n);
      float3 sunL;
      seed(px, 9);
      sunLight(s, -d, sunL, penumbra, translucency);
      sun = float4(sunL, 1);
      extra = float4(s.glow * (lighting == 1 ? 1.0 - s.trans : 1.0), 1);
      // divided by the surface's color: NRD smooths light, not texture
      float3 diffF, specF;
      demodulation(s.n, -d, s.base, s.metal, s.rough, s.trans, diffF, specF);
      D /= diffF;
      S /= specF;
      if (lighting == 1) {
        diff = REBLUR_FrontEnd_PackRadianceAndNormHitDist(D, REBLUR_FrontEnd_GetNormHitDist(dHit, viewZ, kHitDistParams, 1.0), true);
        spec = REBLUR_FrontEnd_PackRadianceAndNormHitDist(S, REBLUR_FrontEnd_GetNormHitDist(sHit, viewZ, kHitDistParams, nrdRoughness(s.rough, s.trans)), true);
      } else {
        diff = RELAX_FrontEnd_PackRadianceAndHitDist(D, dHit, true);
        spec = RELAX_FrontEnd_PackRadianceAndHitDist(S, sHit, true);
      }
    }
  }
  outDiff[px] = diff;
  outSpec[px] = spec;
  outPenumbra[px] = penumbra;
  outTranslucency[px] = translucency;
  outSun[px] = sun;
  outExtra[px] = extra;
  outViewZ[px] = viewZ;
}
