// The G-buffer, rasterized: one draw per object. Vertices come from the shared vertex pool;
// passA (root constant) is the object's index in the instance list.
#include "common.hlsli"

struct VOut {
  float4 pos : SV_Position;
  float3 world : WORLD;
  float3 prevWorld : PREVWORLD;
  float3 normal : NORMAL;
  float2 uv : TEXCOORD0;
  nointerpolation uint inst : INSTANCE;
};

VOut vs(uint vid : SV_VertexID) {
  Inst x = instances[passA];
  Vtx v = vertices[x.vertexOffset + vid];
  VOut o;
  o.world = objToWorld(x, v.p);
  o.prevWorld = objToWorldPrev(x, v.p);
  o.normal = normalToWorld(x, v.n);
  o.uv = v.uv;
  o.inst = passA;
  o.pos = mul(float4(o.world, 1.0), viewProj);
  return o;
}

struct POut {
  float4 normalRough : SV_Target0;  // world normal, roughness (packed for Ray Reconstruction)
  float4 albedo : SV_Target1;       // diffuse albedo
  float4 specAlbedo : SV_Target2;   // specular albedo
  float2 motion : SV_Target3;       // pixels, from this frame to the last
  uint id : SV_Target4;             // instance + 1
  float4 base : SV_Target5;         // base color (sRGB target), metalness
};

POut ps(VOut i, bool front : SV_IsFrontFace) {
  Inst x = instances[i.inst];
  Mat m = material(x.material);
  uint2 px = uint2(i.pos.xy);
  // see-through by chance: the frames add up to the right amount
  if (m.m2.w < 0.999) {
    seed(px, 7);
    if (rand() > m.m2.w) discard;
  }
  float3 v = normalize(camPos - i.world);
  float3 n = normalize(i.normal);
  float3 dpx = ddx(i.world), dpy = ddy(i.world);
  float3 ng = normalize(cross(dpy, dpx));
  if (dot(ng, v) < 0.0) ng = -ng;
  if (dot(n, ng) < 0.0) n = -n;
  float3 base = m.m0.rgb;
  if (m.m2.z >= 0.0) {
    float2 uv = i.uv * m.m3.zw;
    float4 tex = maps.Sample(sWrap, float3(uv, m.m2.z));
    base = pow(tex.rgb, 2.2);
    float bump = m.m3.y * 3.0;
    if (bump > 0.0) {
      // three.js's bump mapping from screen-space height derivatives
      float2 dx = ddx(uv), dy = ddy(uv);
      float h = tex.a;
      float hx = maps.Sample(sWrap, float3(uv + dx, m.m2.z)).a - h, hy = maps.Sample(sWrap, float3(uv + dy, m.m2.z)).a - h;
      float3 sx = normalize(dpx), sy = normalize(dpy);
      float3 r1 = cross(sy, n), r2 = cross(n, sx);
      float det = dot(sx, r1);
      float3 grad = sign(det) * (hx * bump * r1 + hy * bump * r2);
      float3 q = normalize(abs(det) * n - grad);
      if (dot(q, v) > 0.0) n = q;
    }
  }
  float metal = m.m0.w, rough = m.m1.w, trans = m.m2.x;
  float3 f0 = lerp(0.04, base, metal);
  POut o;
  o.normalRough = float4(n, rough);
  o.albedo = float4(base * (1.0 - metal) * (1.0 - trans), 1.0);
  o.specAlbedo = float4(envBRDFApprox2(f0, rough * rough, dot(n, v)), 1.0);
  float4 now = mul(float4(i.world, 1.0), viewProjNJ), was = mul(float4(i.prevWorld, 1.0), prevViewProjNJ);
  float2 a = now.xy / now.w, b = was.xy / max(was.w, 1e-6);
  float2 pa = float2(a.x * 0.5 + 0.5, 0.5 - a.y * 0.5) * renderSize, pb = float2(b.x * 0.5 + 0.5, 0.5 - b.y * 0.5) * renderSize;
  o.motion = was.w > 0.0 ? pb - pa : float2(0, 0);
  o.id = i.inst + 1;
  o.base = float4(base, metal);
  return o;
}
