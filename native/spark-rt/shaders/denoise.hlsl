// spark-rt's own denoiser, used when DLSS Ray Reconstruction is off: light is divided by the
// surface color, blended with last frame's (moving) or added up (still), smoothed by edge-aware
// a-trous passes, then multiplied back.
#include "common.hlsli"

Texture2D<float4> inA : register(t13);
Texture2D<float4> inB : register(t14);
Texture2D<float4> inC : register(t15);
RWTexture2D<float4> outA : register(u0);
RWTexture2D<float4> outB : register(u1);

float linearDepth(float d) { return farZ * nearZ / (d * (nearZ - farZ) + farZ); }
float3 albedoAt(uint2 px) { return max(gAlbedo[px].rgb + gSpecAlbedo[px].rgb, 0.02); }

// passA: there is a history (inB, guide inC). passB 1 = moving: follow the motion vectors, keep a
// short history. 0 = still: inA is the light pass's own average of passD frames (unbiased, and
// anti-aliased by the jitter); it is blended with the last moving history, whose weight fades as
// frames add up, so the picture doesn't jump from smooth to noisy when the camera stops (8.0.1).
// passC: Real-Time light (clamp to this frame's neighbors: no ghosting).
[numthreads(8, 8, 1)]
void temporal(uint2 px : SV_DispatchThreadID) {
  uint2 size = uint2(renderSize);
  if (px.x >= size.x || px.y >= size.y) return;
  uint id = gId[px];
  float3 n = gNormalRough[px].xyz;
  float z = id ? linearDepth(gDepth[px]) : 1e6;
  outB[px] = float4(n, z);  // this frame's guide, for the next frame
  float3 rad = inA[px].rgb;
  if (id == 0) {
    outA[px] = float4(rad, 1);
    return;
  }
  float3 c = rad / albedoAt(px);
  float4 hist = 0;
  bool ok = false;
  if (passA) {
    float2 prev = float2(px) + 0.5 + (passB ? gMotion[px] : 0.0);
    if (all(prev >= 0.0) && all(prev < float2(size))) {
      uint2 q = uint2(prev);
      float4 g = inC[q];
      ok = dot(g.xyz, n) > 0.85 && abs(g.w - z) < 0.06 * z + 0.02;
      if (ok) hist = passB ? inB.SampleLevel(sClamp, prev / float2(size), 0) : inB[px];
    }
  }
  if (!ok || !(hist.r + hist.g + hist.b < 1e6)) {
    outA[px] = float4(c, 1);
    return;
  }
  if (!passB) {
    float frames = float(max(passD, 1u)), w = min(hist.a, 32.0);
    outA[px] = float4((c * frames + hist.rgb * w) / (frames + w), hist.a);
    return;
  }
  if (passC) {
    float3 lo = 1e9, hi = -1e9;
    for (int y = -1; y <= 1; y++)
      for (int x = -1; x <= 1; x++) {
        uint2 p = clamp(int2(px) + int2(x, y), 0, int2(size) - 1);
        float3 k = inA[p].rgb / albedoAt(p);
        lo = min(lo, k);
        hi = max(hi, k);
      }
    hist.rgb = clamp(hist.rgb, lo, hi);
  }
  float len = min(hist.a + 1.0, passC ? 12.0 : 32.0);
  outA[px] = float4(lerp(hist.rgb, c, 1.0 / len), len);
}

// passA: step (1, 2, 4, 8); passF0: how strongly to smooth (less as more frames add up)
[numthreads(8, 8, 1)]
void atrous(uint2 px : SV_DispatchThreadID) {
  uint2 size = uint2(renderSize);
  if (px.x >= size.x || px.y >= size.y) return;
  float4 center = inA[px];
  uint id = gId[px];
  if (id == 0) {
    outA[px] = center;
    return;
  }
  float3 n = gNormalRough[px].xyz;
  float z = linearDepth(gDepth[px]);
  float l = lum(center.rgb);
  // fewer frames behind a pixel: more smoothing
  float sigma = passF0 * (0.6 + 2.4 / sqrt(max(center.a, 1.0)));
  const float k[3] = {3.0 / 8.0, 1.0 / 4.0, 1.0 / 16.0};
  float3 sum = 0;
  float wsum = 0;
  int step = (int)passA;
  for (int y = -2; y <= 2; y++)
    for (int x = -2; x <= 2; x++) {
      int2 p = int2(px) + int2(x, y) * step;
      if (any(p < 0) || any(p >= int2(size))) continue;
      if (gId[p] == 0) continue;
      float4 c = inA[p];
      float w = k[abs(x)] * k[abs(y)];
      float3 nq = gNormalRough[p].xyz;
      float zq = linearDepth(gDepth[p]);
      w *= pow(saturate(dot(n, nq)), 64.0);
      w *= exp(-abs(z - zq) / (z * 0.015 * step + 1e-3));
      w *= exp(-abs(l - lum(c.rgb)) / (sigma * (l + 0.05) + 1e-4));
      sum += c.rgb * w;
      wsum += w;
    }
  outA[px] = float4(wsum > 0.0 ? sum / wsum : center.rgb, center.a);
}

// the smoothed light times the surface color again
[numthreads(8, 8, 1)]
void remodulate(uint2 px : SV_DispatchThreadID) {
  uint2 size = uint2(renderSize);
  if (px.x >= size.x || px.y >= size.y) return;
  float4 c = inA[px];
  outA[px] = gId[px] ? float4(c.rgb * albedoAt(px), 1) : float4(c.rgb, 1);
}
