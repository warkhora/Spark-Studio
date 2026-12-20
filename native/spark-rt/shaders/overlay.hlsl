// The selection outline and the move/rotate/scale handles, drawn on top of the picture.
#include "common.hlsli"

struct OverlayVertex { float3 p; uint rgba; };
StructuredBuffer<OverlayVertex> overlay : register(t0, space1);

struct VOut { float4 pos : SV_Position; float4 color : COLOR; };

VOut vs(uint vid : SV_VertexID) {
  OverlayVertex v = overlay[vid + passA];
  VOut o;
  o.pos = mul(float4(v.p, 1.0), viewProjNJ);
  o.color = float4(v.rgba & 255, (v.rgba >> 8) & 255, (v.rgba >> 16) & 255, (v.rgba >> 24) & 255) / 255.0;
  return o;
}

float4 ps(VOut i) : SV_Target { return i.color; }
