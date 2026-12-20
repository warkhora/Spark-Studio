// The lighting put back together after NVIDIA's denoisers: diffuse and specular light times the
// surface's color again, the sun times SIGMA's soft shadow, plus the glow, then fog.
//   Moving (passC = 0): the denoised picture as it is.
//   Still (passC = frames already added up): the frames are averaged, two ways at once: the
//   denoised pictures, and the plain noisy ones (which become the exact picture as they add up).
//   What is shown slides smoothly from the first to the second, so the picture never jumps:
//   before 8.1 a denoiser that got weaker in steps (at 8, 32 and 128 frames) made it pop. Each
//   pixel slides on its own, as soon as its plain average has settled (its standard error, from
//   the running mean of its brightness squared, kept in the plain average's alpha), and all of
//   them by the time passF0 reaches 1: smooth walls go first, glass and sparkle last.
//   The sub-pixel jitter of still frames is averaged away the same way (anti-aliasing).
#include "common.hlsli"
#include "signals.hlsli"

Texture2D<float4> nrdDiff : register(t13);    // OUT_DIFF_RADIANCE_HITDIST
Texture2D<float4> nrdSpec : register(t14);    // OUT_SPEC_RADIANCE_HITDIST
Texture2D<float4> nrdShadow : register(t15);  // OUT_SHADOW_TRANSLUCENCY
Texture2D<float4> rawDiff : register(t16);    // the light pass's own (noisy) output
Texture2D<float4> rawSpec : register(t17);
Texture2D<float4> rawShadow : register(t18);  // its IN_TRANSLUCENCY: one shadow ray
Texture2D<float4> sunLight : register(t19);
Texture2D<float4> extraLight : register(t20);
RWTexture2D<float4> averageDenoised : register(u0);
RWTexture2D<float4> averagePlain : register(u1);
RWTexture2D<float4> outHdr : register(u2);

// passA: 0 nothing denoised (Real-Time), 1 ReBLUR, 2 ReLAX. passB: SIGMA ran. passC: frames
// already added up. passF0: how much of the plain average is shown (0 to 1)
float3 shadowOf(float4 t) { return lerp(t.yzw, 1.0, t.x); }

[numthreads(8, 8, 1)]
void main(uint2 px : SV_DispatchThreadID) {
  if (px.x >= (uint)renderSize.x || px.y >= (uint)renderSize.y) return;
  float3 d = viewRay(px);
  uint id = gId[px];
  float3 den, plain;
  if (id == 0) {
    den = plain = backdrop(d);
  } else {
    den = plain = extraLight[px].rgb;
    if (passA != 0) {
      Mat m = material(instances[id - 1].material);
      float4 nr = gNormalRough[px], bm = gBase[px];
      float3 diffF, specF;
      demodulation(normalize(nr.xyz), -d, bm.rgb, bm.a, nr.w, m.m2.x, diffF, specF);
      float3 sun = sunLight[px].rgb;
      float3 s1 = shadowOf(rawShadow[px]);
      float3 s0 = passB != 0 ? shadowOf(SIGMA_BackEnd_UnpackShadow(nrdShadow[px])) : s1;
      float3 dIn, sIn, dOut, sOut;
      if (passA == 1) {
        dIn = REBLUR_BackEnd_UnpackRadianceAndNormHitDist(rawDiff[px]).rgb;
        sIn = REBLUR_BackEnd_UnpackRadianceAndNormHitDist(rawSpec[px]).rgb;
        dOut = REBLUR_BackEnd_UnpackRadianceAndNormHitDist(nrdDiff[px]).rgb;
        sOut = REBLUR_BackEnd_UnpackRadianceAndNormHitDist(nrdSpec[px]).rgb;
      } else {
        dIn = rawDiff[px].rgb;
        sIn = rawSpec[px].rgb;
        dOut = RELAX_BackEnd_UnpackRadiance(nrdDiff[px]).rgb;
        sOut = RELAX_BackEnd_UnpackRadiance(nrdSpec[px]).rgb;
      }
      den += sun * s0 + max(dOut, 0.0) * diffF + max(sOut, 0.0) * specF;
      plain += sun * s1 + max(dIn, 0.0) * diffF + max(sIn, 0.0) * specF;
    }
    float f = fogAmount(distance(worldFromDepth(px, gDepth[px]), camPos));
    den = lerp(den, fogColor, f);
    plain = lerp(plain, fogColor, f);
  }
  if (!(den.r + den.g + den.b < 1e9)) den = 0;
  if (!(plain.r + plain.g + plain.b < 1e9)) plain = 0;
  float L = lum(plain);
  float4 a = float4(den, 1), b = float4(plain, L * L);
  if (passC > 0) {
    float k = 1.0 / float(passC + 1);
    a = lerp(averageDenoised[px], a, k);
    b = lerp(averagePlain[px], b, k);
  }
  averageDenoised[px] = a;
  averagePlain[px] = b;
  float w = saturate(passF0);
  if (passA != 0 && passC >= 16) {
    // how far the plain average may still be off, on a scale like the eye's (L / (1 + L))
    float m = lum(b.rgb);
    float se = sqrt(max(b.w - m * m, 0.0) / float(passC + 1)) / ((1.0 + m) * (1.0 + m));
    float rel = se / (m / (1.0 + m) + 0.05);
    w = max(w, (1.0 - smoothstep(0.01, 0.03, rel)) * smoothstep(16.0, 64.0, float(passC)));
  }
  outHdr[px] = float4(lerp(a.rgb, b.rgb, w), 1);
}
