// What the lighting pass hands to NVIDIA's denoisers (NRD) and the composite pass puts back
// together. Ray traced and path traced light at the primary surface is split into:
//   diffuse and specular light (lamps, sky, bounces, glass), each divided by the surface's own
//     color (demodulated) and packed with the first bounce's hit distance: ReBLUR or ReLAX
//   the sun without its shadow (exact, no noise), and one soft shadow ray toward it: SIGMA
//   what needs no denoising (the surface's own glow)
// NRD.hlsli and its NRDConfig.hlsli come with the NRD SDK (native/third_party/nrd/Shaders).
#ifndef SPARK_SIGNALS
#define SPARK_SIGNALS

#include "NRD.hlsli"

// must match nrd::ReblurSettings::hitDistanceParameters (NRD's defaults)
static const float3 kHitDistParams = float3(3.0, 0.1, 20.0);
// view-space depth of the sky: past NRD's denoising range, so NRD leaves those pixels alone
static const float kSkyViewZ = -1e6;

// the roughness NRD sees: glass carries what it bends through it as well as what it mirrors, and
// a mirror-smooth lobe gets almost no blur and loses its history whenever the camera moves, so
// glass is treated as somewhat rough while moving (the still image sharpens it again)
float nrdRoughness(float rough, float trans) { return max(rough, 0.35 * saturate(trans)); }

// how much of the light the surface's color takes: the light is divided by these before NRD and
// multiplied by them after. Glass sends what goes through it with the specular light, uncolored.
void demodulation(float3 n, float3 v, float3 base, float metal, float rough, float trans, out float3 diffF, out float3 specF) {
  float3 f0 = lerp(0.04, base, metal);
  NRD_MaterialFactors(n, v, base * (1.0 - metal), f0, rough, diffF, specF);
  specF = lerp(specF, 1.0, saturate(trans));
}

#endif
