// HDR light to the picture: exposure, three.js's ACES Filmic curve, then sRGB, so it matches the
// in-app renderer.
#include "common.hlsli"

Texture2D<float4> hdr : register(t13);
RWTexture2D<float4> ldr : register(u0);

float3 rrtAndOdtFit(float3 v) {
  float3 a = v * (v + 0.0245786) - 0.000090537;
  float3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}
float3 acesFilmic(float3 c) {
  c *= exposure / 0.6;
  // three.js writes these GLSL matrices by columns
  c = float3(0.59719, 0.07600, 0.02840) * c.x + float3(0.35458, 0.90834, 0.13383) * c.y + float3(0.04823, 0.01566, 0.83777) * c.z;
  c = rrtAndOdtFit(c);
  c = float3(1.60475, -0.10208, -0.00327) * c.x + float3(-0.53108, 1.10813, -0.07276) * c.y + float3(-0.07367, -0.00605, 1.07602) * c.z;
  return saturate(c);
}
float3 toSrgb(float3 c) { return lerp(c * 12.92, 1.055 * pow(max(c, 0.0), 1.0 / 2.4) - 0.055, step(0.0031308, c)); }

[numthreads(8, 8, 1)]
void main(uint2 px : SV_DispatchThreadID) {
  if (px.x >= (uint)outputSize.x || px.y >= (uint)outputSize.y) return;
  // the same size, or smaller when DLSS didn't upscale it: then it is stretched
  float3 c = hdr.SampleLevel(sClamp, (float2(px) + 0.5) / outputSize, 0).rgb;
  if (!(c.r + c.g + c.b < 1e9)) c = 0;
  ldr[px] = float4(toSrgb(acesFilmic(max(c, 0.0))), 1);
}
