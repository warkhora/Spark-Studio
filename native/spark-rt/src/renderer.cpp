#include "renderer.h"
#include <DirectXPackedVector.h>
#include <algorithm>
#include <sstream>

#include "gbuffer_vs.h"
#include "gbuffer_ps.h"
#include "light_cs.h"
#include "composite_cs.h"
#include "tonemap_cs.h"
#include "overlay_vs.h"
#include "overlay_ps.h"

namespace {
constexpr DXGI_FORMAT kBackFormat = DXGI_FORMAT_R8G8B8A8_UNORM;
// G-buffer: normal + roughness, motion, instance id, base color + metalness, NRD's normal + roughness
constexpr int kG = 5;
constexpr DXGI_FORMAT kGFormats[kG] = {DXGI_FORMAT_R16G16B16A16_FLOAT, DXGI_FORMAT_R16G16_FLOAT, DXGI_FORMAT_R32_UINT, DXGI_FORMAT_R8G8B8A8_UNORM_SRGB,
                                       DXGI_FORMAT_R10G10B10A2_UNORM};
const float kClear[kG][4] = {{0, 0, 1, 1}, {0, 0, 0, 0}, {0, 0, 0, 0}, {1, 1, 1, 0}, {0, 0, 0, 0}};

std::string esc(const std::string& s) {
  std::string o;
  for (char c : s) {
    if (c == '"' || c == '\\') { o += '\\'; o += c; }
    else if ((unsigned char)c < 0x20) { char b[8]; snprintf(b, sizeof b, "\\u%04x", c); o += b; }
    else o += c;
  }
  return o;
}

float halton(uint32_t i, uint32_t b) {
  float f = 1, r = 0;
  for (i += 1; i; i /= b) {
    f /= float(b);
    r += f * float(i % b);
  }
  return r;
}

ComPtr<ID3D12PipelineState> computePso(ID3D12Device* d, ID3D12RootSignature* rs, const void* b, size_t n, const char* name) {
  D3D12_COMPUTE_PIPELINE_STATE_DESC desc{};
  desc.pRootSignature = rs;
  desc.CS = {b, n};
  ComPtr<ID3D12PipelineState> p;
  check(d->CreateComputePipelineState(&desc, IID_PPV_ARGS(&p)), name);
  return p;
}

// box-filtered mip chain of an RGBA8 image
std::vector<uint8_t> halve8(const uint8_t* src, uint32_t w, uint32_t h) {
  uint32_t nw = std::max(1u, w / 2), nh = std::max(1u, h / 2);
  std::vector<uint8_t> out(size_t(nw) * nh * 4);
  for (uint32_t y = 0; y < nh; y++)
    for (uint32_t x = 0; x < nw; x++)
      for (int c = 0; c < 4; c++) {
        uint32_t x0 = std::min(x * 2, w - 1), x1 = std::min(x * 2 + 1, w - 1), y0 = std::min(y * 2, h - 1), y1 = std::min(y * 2 + 1, h - 1);
        uint32_t s = src[(size_t(y0) * w + x0) * 4 + c] + src[(size_t(y0) * w + x1) * 4 + c] + src[(size_t(y1) * w + x0) * 4 + c] + src[(size_t(y1) * w + x1) * 4 + c];
        out[(size_t(y) * nw + x) * 4 + c] = uint8_t((s + 2) / 4);
      }
  return out;
}
std::vector<float> halveF(const float* src, uint32_t w, uint32_t h) {
  uint32_t nw = std::max(1u, w / 2), nh = std::max(1u, h / 2);
  std::vector<float> out(size_t(nw) * nh * 4);
  for (uint32_t y = 0; y < nh; y++)
    for (uint32_t x = 0; x < nw; x++)
      for (int c = 0; c < 4; c++) {
        uint32_t x0 = std::min(x * 2, w - 1), x1 = std::min(x * 2 + 1, w - 1), y0 = std::min(y * 2, h - 1), y1 = std::min(y * 2 + 1, h - 1);
        out[(size_t(y) * nw + x) * 4 + c] = 0.25f * (src[(size_t(y0) * w + x0) * 4 + c] + src[(size_t(y0) * w + x1) * 4 + c] +
                                                     src[(size_t(y1) * w + x0) * 4 + c] + src[(size_t(y1) * w + x1) * 4 + c]);
      }
  return out;
}
std::vector<uint16_t> toHalf(const std::vector<float>& f) {
  std::vector<uint16_t> h(f.size());
  for (size_t i = 0; i < f.size(); i++) h[i] = DirectX::PackedVector::XMConvertFloatToHalf(std::isfinite(f[i]) ? std::min(f[i], 60000.f) : 0.f);
  return h;
}
uint32_t mipCount(uint32_t w, uint32_t h) {
  uint32_t n = 1;
  while (w > 1 || h > 1) { w = std::max(1u, w / 2); h = std::max(1u, h / 2); n++; }
  return n;
}
}  // namespace

void Renderer::init(HWND hwnd) {
  hwnd_ = hwnd;
  gpu.init();
  if (!gpu.rayTracing()) throw std::runtime_error("This graphics card doesn't support DirectX Raytracing 1.1");
  createPipelines();
  nrd_.init(gpu);
  nrd::ReblurSettings reblur{};
  reblur.enableAntiFirefly = true;
  nrd_.settings(Denoisers::kReblur, &reblur);
  nrd::RelaxSettings relax{};
  relax.enableAntiFirefly = true;
  nrd_.settings(Denoisers::kRelax, &relax);
  // what NRD reads and writes, by its names
  nrd_.bind(nrd::ResourceType::IN_MV, &motion_);
  nrd_.bind(nrd::ResourceType::IN_NORMAL_ROUGHNESS, &nrdNormal_);
  nrd_.bind(nrd::ResourceType::IN_VIEWZ, &viewZ_);
  nrd_.bind(nrd::ResourceType::IN_DIFF_RADIANCE_HITDIST, &diffIn_);
  nrd_.bind(nrd::ResourceType::IN_SPEC_RADIANCE_HITDIST, &specIn_);
  nrd_.bind(nrd::ResourceType::IN_PENUMBRA, &penumbra_);
  nrd_.bind(nrd::ResourceType::IN_TRANSLUCENCY, &translucency_);
  nrd_.bind(nrd::ResourceType::OUT_DIFF_RADIANCE_HITDIST, &diffOut_);
  nrd_.bind(nrd::ResourceType::OUT_SPEC_RADIANCE_HITDIST, &specOut_);
  nrd_.bind(nrd::ResourceType::OUT_SHADOW_TRANSLUCENCY, &shadowOut_);
}

void Renderer::createPipelines() {
  auto* d = gpu.device.Get();
  auto* rs = gpu.rootSig.Get();
  lightPso_ = computePso(d, rs, g_light_cs, sizeof g_light_cs, "lighting pipeline");
  compositePso_ = computePso(d, rs, g_composite_cs, sizeof g_composite_cs, "composite pipeline");
  tonemapPso_ = computePso(d, rs, g_tonemap_cs, sizeof g_tonemap_cs, "tonemap pipeline");

  D3D12_GRAPHICS_PIPELINE_STATE_DESC g{};
  g.pRootSignature = rs;
  g.VS = {g_gbuffer_vs, sizeof g_gbuffer_vs};
  g.PS = {g_gbuffer_ps, sizeof g_gbuffer_ps};
  for (auto& t : g.BlendState.RenderTarget) t.RenderTargetWriteMask = D3D12_COLOR_WRITE_ENABLE_ALL;
  g.SampleMask = UINT_MAX;
  g.RasterizerState.FillMode = D3D12_FILL_MODE_SOLID;
  g.RasterizerState.CullMode = D3D12_CULL_MODE_NONE;
  g.RasterizerState.DepthClipEnable = TRUE;
  g.DepthStencilState.DepthEnable = TRUE;
  g.DepthStencilState.DepthWriteMask = D3D12_DEPTH_WRITE_MASK_ALL;
  g.DepthStencilState.DepthFunc = D3D12_COMPARISON_FUNC_LESS;
  g.PrimitiveTopologyType = D3D12_PRIMITIVE_TOPOLOGY_TYPE_TRIANGLE;
  g.NumRenderTargets = kG;
  for (int i = 0; i < kG; i++) g.RTVFormats[i] = kGFormats[i];
  g.DSVFormat = DXGI_FORMAT_D32_FLOAT;
  g.SampleDesc.Count = 1;
  check(d->CreateGraphicsPipelineState(&g, IID_PPV_ARGS(&gbufferPso_)), "G-buffer pipeline");

  D3D12_GRAPHICS_PIPELINE_STATE_DESC o{};
  o.pRootSignature = rs;
  o.VS = {g_overlay_vs, sizeof g_overlay_vs};
  o.PS = {g_overlay_ps, sizeof g_overlay_ps};
  auto& b = o.BlendState.RenderTarget[0];
  b.BlendEnable = TRUE;
  b.SrcBlend = D3D12_BLEND_SRC_ALPHA;
  b.DestBlend = D3D12_BLEND_INV_SRC_ALPHA;
  b.BlendOp = D3D12_BLEND_OP_ADD;
  b.SrcBlendAlpha = D3D12_BLEND_ONE;
  b.DestBlendAlpha = D3D12_BLEND_INV_SRC_ALPHA;
  b.BlendOpAlpha = D3D12_BLEND_OP_ADD;
  b.RenderTargetWriteMask = D3D12_COLOR_WRITE_ENABLE_ALL;
  o.SampleMask = UINT_MAX;
  o.RasterizerState.FillMode = D3D12_FILL_MODE_SOLID;
  o.RasterizerState.CullMode = D3D12_CULL_MODE_NONE;
  o.RasterizerState.DepthClipEnable = FALSE;
  o.RasterizerState.AntialiasedLineEnable = TRUE;
  o.PrimitiveTopologyType = D3D12_PRIMITIVE_TOPOLOGY_TYPE_TRIANGLE;
  o.NumRenderTargets = 1;
  o.RTVFormats[0] = kBackFormat;
  o.SampleDesc.Count = 1;
  check(d->CreateGraphicsPipelineState(&o, IID_PPV_ARGS(&overlayTriPso_)), "overlay pipeline");
  o.PrimitiveTopologyType = D3D12_PRIMITIVE_TOPOLOGY_TYPE_LINE;
  check(d->CreateGraphicsPipelineState(&o, IID_PPV_ARGS(&overlayLinePso_)), "overlay line pipeline");
}

// ---------------------------------------------------------------- swap chain and sizes

void Renderer::createSwapchain() {
  DXGI_SWAP_CHAIN_DESC1 d{};
  d.Width = std::max(1u, outW_);
  d.Height = std::max(1u, outH_);
  d.Format = kBackFormat;
  d.SampleDesc.Count = 1;
  d.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT;
  d.BufferCount = kBackBuffers;
  d.Scaling = DXGI_SCALING_STRETCH;
  d.SwapEffect = DXGI_SWAP_EFFECT_FLIP_DISCARD;
  d.AlphaMode = DXGI_ALPHA_MODE_IGNORE;
  d.Flags = gpu.tearing ? DXGI_SWAP_CHAIN_FLAG_ALLOW_TEARING : 0;
  ComPtr<IDXGISwapChain1> sc;
  check(gpu.factory->CreateSwapChainForHwnd(gpu.queue.Get(), hwnd_, &d, nullptr, nullptr, &sc), "CreateSwapChainForHwnd");
  gpu.factory->MakeWindowAssociation(hwnd_, DXGI_MWA_NO_ALT_ENTER | DXGI_MWA_NO_WINDOW_CHANGES);
  check(sc.As(&swap_), "IDXGISwapChain4");
  for (uint32_t i = 0; i < kBackBuffers; i++) {
    check(swap_->GetBuffer(i, IID_PPV_ARGS(&back_[i].r)), "GetBuffer");
    back_[i].state = D3D12_RESOURCE_STATE_PRESENT;
    back_[i].format = kBackFormat;
    back_[i].w = d.Width;
    back_[i].h = d.Height;
    gpu.rtvFor(back_[i]);
  }
}

void Renderer::releaseSwapchain() {
  gpu.waitIdle();
  for (auto& b : back_) {
    gpu.freeViews(b);
    b = Res{};
  }
  swap_.Reset();
}

void Renderer::setOutput(uint32_t w, uint32_t h) {
  w = std::max(1u, w);
  h = std::max(1u, h);
  if (w == outW_ && h == outH_) return;
  outW_ = w;
  outH_ = h;
  resizePending_ = true;
}

// spark-rt draws at the window's own size: NRD denoises, the still frames add up to the
// anti-aliased picture (there is no upscaler)
void Renderer::configure(const SettingsData& st, bool force) {
  if (!force && configured_ && !memcmp(&st, &settings_, sizeof st)) return;
  renW_ = std::max(1u, outW_);
  renH_ = std::max(1u, outH_);
  // vsync alone doesn't change the picture
  bool same = configured_ && st.lighting == settings_.lighting && st.rtPreset == settings_.rtPreset && st.bounces == settings_.bounces;
  settings_ = st;
  configured_ = true;
  if (!same || force) reset_ = true;
  createTargets();
}

void Renderer::createTargets() {
  if (renW_ == targetsRenW_ && renH_ == targetsRenH_) return;
  auto RT = D3D12_RESOURCE_FLAG_ALLOW_RENDER_TARGET, UA = D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS;
  gpu.waitIdle();
  for (Res* r : {&depth_, &normalRough_, &motion_, &id_, &base_, &nrdNormal_, &diffIn_, &specIn_, &penumbra_, &translucency_, &sun_, &extra_, &viewZ_,
                 &diffOut_, &specOut_, &shadowOut_, &avgDenoised_, &avgPlain_, &hdr_, &ldr_})
    gpu.release(*r);
  uint32_t w = renW_, h = renH_;
  depth_ = gpu.texture(w, h, DXGI_FORMAT_D32_FLOAT, D3D12_RESOURCE_FLAG_ALLOW_DEPTH_STENCIL, L"depth");
  gpu.dsvFor(depth_);
  gpu.srvTex(depth_);
  Res* g[kG] = {&normalRough_, &motion_, &id_, &base_, &nrdNormal_};
  const wchar_t* names[kG] = {L"normal+roughness", L"motion", L"id", L"base color", L"normal+roughness (NRD)"};
  for (int i = 0; i < kG; i++) {
    // motion is also NRD's IN_MV, which ReBLUR's temporal stabilization binds read-write (it may
    // patch the vectors in place): without UAV access that pass made the command list invalid
    bool mv = g[i] == &motion_;
    *g[i] = gpu.texture(w, h, kGFormats[i], mv ? RT | UA : RT, names[i], 1, 1, kClear[i]);
    gpu.rtvFor(*g[i]);
    gpu.srvTex(*g[i]);
    if (mv) gpu.uavTex(*g[i]);
  }
  auto uav = [&](Res& r, DXGI_FORMAT f, const wchar_t* n) {
    r = gpu.texture(w, h, f, UA, n);
    gpu.srvTex(r);
    gpu.uavTex(r);
  };
  uav(diffIn_, DXGI_FORMAT_R16G16B16A16_FLOAT, L"diffuse light (NRD input)");
  uav(specIn_, DXGI_FORMAT_R16G16B16A16_FLOAT, L"specular light (NRD input)");
  uav(penumbra_, DXGI_FORMAT_R16_FLOAT, L"sun penumbra (NRD input)");
  uav(translucency_, DXGI_FORMAT_R8G8B8A8_UNORM, L"sun translucency (NRD input)");
  uav(viewZ_, DXGI_FORMAT_R32_FLOAT, L"view z (NRD input)");
  uav(sun_, DXGI_FORMAT_R16G16B16A16_FLOAT, L"sun without shadow");
  uav(extra_, DXGI_FORMAT_R16G16B16A16_FLOAT, L"light not denoised");
  uav(diffOut_, DXGI_FORMAT_R16G16B16A16_FLOAT, L"diffuse light (NRD)");
  uav(specOut_, DXGI_FORMAT_R16G16B16A16_FLOAT, L"specular light (NRD)");
  uav(shadowOut_, DXGI_FORMAT_R8G8B8A8_UNORM, L"sun shadow (NRD)");
  uav(avgDenoised_, DXGI_FORMAT_R32G32B32A32_FLOAT, L"average of denoised frames");
  uav(avgPlain_, DXGI_FORMAT_R32G32B32A32_FLOAT, L"average of plain frames");
  uav(hdr_, DXGI_FORMAT_R16G16B16A16_FLOAT, L"HDR");
  uav(ldr_, DXGI_FORMAT_R8G8B8A8_UNORM, L"picture");
  nrd_.resize(gpu, w, h);
  targetsRenW_ = w;
  targetsRenH_ = h;
  reset_ = true;
}

// ---------------------------------------------------------------- the scene

void Renderer::uploadMeshes(Scene& s) {
  for (auto& [id, m] : meshes_) gpu.release(m.blas);
  meshes_.clear();
  gpu.release(vpool_);
  gpu.release(ipool_);
  std::vector<Vertex> vs;
  std::vector<uint32_t> is;
  for (auto& [id, m] : s.meshes) {
    GpuMesh g;
    g.vertexOffset = (uint32_t)vs.size();
    g.indexOffset = (uint32_t)is.size();
    g.vertexCount = (uint32_t)m.vertices.size();
    g.indexCount = (uint32_t)(m.indices.size() / 3 * 3);
    vs.insert(vs.end(), m.vertices.begin(), m.vertices.end());
    is.insert(is.end(), m.indices.begin(), m.indices.begin() + g.indexCount);
    meshes_[id] = std::move(g);
  }
  if (vs.empty()) vs.push_back(Vertex{});
  if (is.empty()) is.assign(3, 0);
  vpool_ = gpu.buffer(vs.size() * sizeof(Vertex), false, L"vertices");
  ipool_ = gpu.buffer(is.size() * 4, false, L"indices");
  gpu.upload(vpool_, vs.data(), vs.size() * sizeof(Vertex));
  gpu.upload(ipool_, is.data(), is.size() * 4);
  gpu.transition(vpool_, D3D12_RESOURCE_STATE_ALL_SHADER_RESOURCE);
  gpu.transition(ipool_, D3D12_RESOURCE_STATE_ALL_SHADER_RESOURCE | D3D12_RESOURCE_STATE_INDEX_BUFFER);
  gpu.flushBarriers();
  gpu.srvBuffer(vpool_, sizeof(Vertex), vs.size());
  gpu.srvBuffer(ipool_, 4, is.size());
  for (auto& [id, g] : meshes_) {
    if (g.indexCount < 3 || g.vertexCount < 3) continue;
    g.blas = gpu.blas(vpool_.va() + uint64_t(g.vertexOffset) * sizeof(Vertex), g.vertexCount, ipool_.va() + uint64_t(g.indexOffset) * 4, g.indexCount, true);
  }
  gpu.flushBarriers();
}

void Renderer::uploadTextures(Scene& s) {
  gpu.release(maps_);
  uint32_t n = std::max(1u, s.textureCount), size = s.textureCount ? s.textureSize : 1;
  uint32_t mips = mipCount(size, size);
  maps_ = gpu.texture(size, size, DXGI_FORMAT_R8G8B8A8_UNORM, D3D12_RESOURCE_FLAG_NONE, L"painted textures", n, mips);
  for (uint32_t layer = 0; layer < n; layer++) {
    std::vector<uint8_t> level;
    if (s.textureCount) level.assign(s.textures.begin() + size_t(layer) * size * size * 4, s.textures.begin() + size_t(layer + 1) * size * size * 4);
    else level = {255, 255, 255, 0};
    uint32_t w = size;
    for (uint32_t m = 0; m < mips; m++) {
      gpu.uploadTexture(maps_, level.data(), 4, layer, m);
      if (m + 1 < mips) {
        level = halve8(level.data(), w, w);
        w = std::max(1u, w / 2);
      }
    }
  }
  gpu.transition(maps_, D3D12_RESOURCE_STATE_ALL_SHADER_RESOURCE);
  gpu.srvTex(maps_, DXGI_FORMAT_UNKNOWN, true);
  textureCount_ = s.textureCount;
  textureSize_ = size;
}

void Renderer::uploadEnv(Scene& s) {
  gpu.release(env_);
  uint32_t w = s.envW, h = s.envH;
  std::vector<float> level;
  if (w && h && s.env.size() >= size_t(w) * h * 4) level.assign(s.env.begin(), s.env.begin() + size_t(w) * h * 4);
  else { w = h = 1; level = {0.5f, 0.5f, 0.5f, 1}; }
  uint32_t mips = mipCount(w, h);
  env_ = gpu.texture(w, h, DXGI_FORMAT_R16G16B16A16_FLOAT, D3D12_RESOURCE_FLAG_NONE, L"environment", 1, mips);
  uint32_t lw = w, lh = h;
  for (uint32_t m = 0; m < mips; m++) {
    auto half = toHalf(level);
    gpu.uploadTexture(env_, half.data(), 8, 0, m);
    if (m + 1 < mips) {
      level = halveF(level.data(), lw, lh);
      lw = std::max(1u, lw / 2);
      lh = std::max(1u, lh / 2);
    }
  }
  gpu.transition(env_, D3D12_RESOURCE_STATE_ALL_SHADER_RESOURCE);
  gpu.srvTex(env_);
  envMips_ = mips;
}

void Renderer::uploadScene(Scene& s) {
  if (s.meshesChanged || !vpool_) {
    uploadMeshes(s);
    s.meshesChanged = false;
  }
  if (s.materialsChanged || !materials_) {
    gpu.release(materials_);
    std::vector<float> m = s.materials;
    if (m.empty()) m = {0.8f, 0.8f, 0.8f, 0, 0, 0, 0, 0.5f, 0, 1.5f, -1, 1, 0, 0, 1, 1};
    materials_ = gpu.buffer(m.size() * 4, false, L"materials");
    gpu.upload(materials_, m.data(), m.size() * 4);
    gpu.transition(materials_, D3D12_RESOURCE_STATE_ALL_SHADER_RESOURCE);
    gpu.srvBuffer(materials_, 16, m.size() / 4);
    materialCount_ = (uint32_t)(m.size() / 16);
    s.materialsChanged = false;
  }
  if (s.texturesChanged || !maps_) {
    uploadTextures(s);
    s.texturesChanged = false;
  }
  if (s.envChanged || !env_) {
    uploadEnv(s);
    s.envChanged = false;
  }
  gpu.flushBarriers();
}

// t0..t12; t13 on are each pass's own (up to t23)
std::vector<int> Renderer::sceneSrvs() {
  std::vector<int> t = {depth_.srv, normalRough_.srv, -1, -1, motion_.srv, id_.srv, tlas_.srv, vpool_.srv, ipool_.srv, materials_.srv, maps_.srv, env_.srv, base_.srv};
  t.resize(24, -1);
  return t;
}

void Renderer::dispatch(ID3D12PipelineState* pso, uint32_t w, uint32_t h, D3D12_GPU_VIRTUAL_ADDRESS cb, const std::vector<int>& srvs,
                        const std::vector<int>& uavs, const uint32_t* consts, uint32_t nConsts, D3D12_GPU_VIRTUAL_ADDRESS buf0,
                        D3D12_GPU_VIRTUAL_ADDRESS buf1) {
  gpu.cl->SetPipelineState(pso);
  gpu.bind(true, cb, srvs, uavs, buf0, buf1);
  uint32_t zero[8] = {};
  gpu.rootConstants(true, consts ? consts : zero, consts ? nConsts : 8);
  gpu.cl->Dispatch((w + 7) / 8, (h + 7) / 8, 1);
}

uint32_t Renderer::sampleCap() const {
  switch (settings_.lighting) {
    case 0: return 32;
    case 1: return settings_.rtPreset == 0 ? 256 : settings_.rtPreset == 1 ? 512 : 1024;
    default: return 4096;
  }
}

// More frames of the same picture, to add up: only once the page says nothing moves. While
// something moves, one frame per update from the page: drawing the same camera again between
// updates made the picture alternate between "just moved" and "adding up" frames (flicker).
bool Renderer::wantsFrames(const Scene& s) const {
  return outW_ && s.hasFrame && s.frame.still && accumulated_ + 1 < sampleCap();
}

// While still, how much of the plain average of the frames is shown at least (the rest: the
// average of the denoised frames). 0 for the first 16, then smoothly to 1 at half the frame cap:
// small steps, never a jump (spark-rt's own denoiser before 8.1 got weaker in steps at 8, 32 and
// 128 frames, and the picture popped there). Pixels whose plain average settles sooner switch
// sooner (composite.hlsl). From then on NRD isn't needed.
float Renderer::plainWeight(uint32_t n) const {
  float a = 16.f, b = std::max(64.f, float(sampleCap()) * 0.5f);
  float t = std::clamp((float(n) - a) / (b - a), 0.f, 1.f);
  return t * t * (3.f - 2.f * t);
}

void Renderer::runDenoisers(const mat4& view, const mat4& proj, float jx, float jy, const float3& sunDir, bool sigma) {
  nrd::CommonSettings c{};
  // NRD wants column-major matrices for column vectors: the same memory as spark-rt's row-major
  // ones for row vectors
  bool prev = !nrdRestart_ && nrdFrame_ > 0;
  memcpy(c.viewToClipMatrix, proj.m, 64);
  memcpy(c.viewToClipMatrixPrev, prev ? nrdProj_.m : proj.m, 64);
  memcpy(c.worldToViewMatrix, view.m, 64);
  memcpy(c.worldToViewMatrixPrev, prev ? nrdView_.m : view.m, 64);
  // motion is in pixels, from this frame to the last: in UV, prev = uv + motion / size
  c.motionVectorScale[0] = 1.f / float(renW_);
  c.motionVectorScale[1] = 1.f / float(renH_);
  c.motionVectorScale[2] = 0.f;
  // NRD's jitter is where a pixel's sample is (in pixels): opposite to how the picture moves
  c.cameraJitter[0] = -jx;
  c.cameraJitter[1] = -jy;
  c.cameraJitterPrev[0] = prev ? nrdJitter_[0] : -jx;
  c.cameraJitterPrev[1] = prev ? nrdJitter_[1] : -jy;
  c.resourceSize[0] = c.resourceSizePrev[0] = c.rectSize[0] = c.rectSizePrev[0] = (uint16_t)renW_;
  c.resourceSize[1] = c.resourceSizePrev[1] = c.rectSize[1] = c.rectSizePrev[1] = (uint16_t)renH_;
  auto now = std::chrono::steady_clock::now();
  float ms = std::chrono::duration<float, std::milli>(now - nrdLast_).count();
  c.timeDeltaBetweenFrames = prev ? std::clamp(ms, 1.f, 100.f) : 0.f;
  c.denoisingRange = 500000.f;  // the sky is at -1e6 (signals.hlsli): NRD leaves it alone
  c.frameIndex = nrdFrame_;
  c.accumulationMode = nrdRestart_ ? nrd::AccumulationMode::CLEAR_AND_RESTART : nrd::AccumulationMode::CONTINUE;
  if (sigma) {
    nrd::SigmaSettings sg{};
    sg.lightDirection[0] = sunDir.x;
    sg.lightDirection[1] = sunDir.y;
    sg.lightDirection[2] = sunDir.z;
    nrd_.settings(Denoisers::kSigma, &sg);
  }
  nrd::Identifier ids[2] = {settings_.lighting == 1 ? Denoisers::kReblur : Denoisers::kRelax, Denoisers::kSigma};
  nrd_.run(gpu, c, ids, sigma ? 2 : 1);
  nrdProj_ = proj;
  nrdView_ = view;
  nrdJitter_[0] = -jx;
  nrdJitter_[1] = -jy;
  nrdLast_ = now;
  nrdFrame_++;
  nrdRestart_ = false;
}

// ---------------------------------------------------------------- a frame

bool Renderer::render(Scene& s) {
  if (!outW_ || !outH_ || !s.hasFrame) return false;
  if (!swap_) {
    createSwapchain();
    resizePending_ = false;
    configure(s.settings, true);
  } else if (resizePending_) {
    gpu.waitIdle();
    for (auto& b : back_) {
      gpu.freeViews(b);
      b = Res{};
    }
    check(swap_->ResizeBuffers(kBackBuffers, outW_, outH_, kBackFormat, gpu.tearing ? DXGI_SWAP_CHAIN_FLAG_ALLOW_TEARING : 0), "ResizeBuffers");
    for (uint32_t i = 0; i < kBackBuffers; i++) {
      check(swap_->GetBuffer(i, IID_PPV_ARGS(&back_[i].r)), "GetBuffer");
      back_[i].state = D3D12_RESOURCE_STATE_PRESENT;
      back_[i].format = kBackFormat;
      back_[i].w = outW_;
      back_[i].h = outH_;
      gpu.rtvFor(back_[i]);
    }
    resizePending_ = false;
    configure(s.settings, true);
  }
  if (s.settingsChanged) {
    configure(s.settings, false);
    s.settingsChanged = false;
  }

  if (s.moved || reset_) accumulated_ = 0;
  else accumulated_ = std::min(accumulated_ + 1, sampleCap());

  gpu.begin();
  gpu.timestamp(0);
  uploadScene(s);

  // ---- instances and the ray tracing structure
  gpuInstances_.clear();
  drawMesh_.clear();
  std::vector<D3D12_RAYTRACING_INSTANCE_DESC> descs;
  for (auto& x : s.instances) {
    auto it = meshes_.find(x.mesh);
    if (it == meshes_.end() || !it->second.blas) continue;
    const mat4& m = x.world;
    float det = m.m[0][0] * (m.m[1][1] * m.m[2][2] - m.m[1][2] * m.m[2][1]) - m.m[0][1] * (m.m[1][0] * m.m[2][2] - m.m[1][2] * m.m[2][0]) +
                m.m[0][2] * (m.m[1][0] * m.m[2][1] - m.m[1][1] * m.m[2][0]);
    if (!(std::fabs(det) > 1e-15f)) continue;
    GpuInstance g{};
    mat4 inv = inverse(m);
    for (int r = 0; r < 3; r++)
      for (int c = 0; c < 4; c++) {
        g.world[r * 4 + c] = m.m[c][r];
        g.prevWorld[r * 4 + c] = x.prevWorld.m[c][r];
        g.normalM[r * 4 + c] = c < 3 ? inv.m[r][c] : 0.f;
      }
    g.material = x.material;
    g.object = x.object;
    g.flags = x.flags;
    g.vertexOffset = it->second.vertexOffset;
    g.indexOffset = it->second.indexOffset;
    D3D12_RAYTRACING_INSTANCE_DESC d{};
    memcpy(d.Transform, g.world, sizeof d.Transform);
    d.InstanceID = (UINT)gpuInstances_.size();
    // mask 1: blocks light (shadow rays), 2: seen by every other ray
    d.InstanceMask = (x.flags & 2) ? 0x02 : 0x03;
    d.Flags = D3D12_RAYTRACING_INSTANCE_FLAG_TRIANGLE_CULL_DISABLE |
              ((x.flags & 1) ? D3D12_RAYTRACING_INSTANCE_FLAG_FORCE_NON_OPAQUE : D3D12_RAYTRACING_INSTANCE_FLAG_FORCE_OPAQUE);
    d.AccelerationStructure = it->second.blas.va();
    descs.push_back(d);
    gpuInstances_.push_back(g);
    drawMesh_.push_back(x.mesh);
  }
  auto instVa = gpu.dynamic(gpuInstances_.empty() ? (const void*)&gpu : gpuInstances_.data(), std::max<size_t>(1, gpuInstances_.size()) * sizeof(GpuInstance));
  auto lightVa = gpu.dynamic(s.lights.empty() ? (const void*)&gpu : s.lights.data(), std::max<size_t>(1, s.lights.size()) * sizeof(LightData));
  auto descVa = gpu.dynamic(descs.empty() ? (const void*)&gpu : descs.data(), std::max<size_t>(1, descs.size()) * sizeof(D3D12_RAYTRACING_INSTANCE_DESC), 16);
  gpu.tlas(tlas_, tlasScratch_, descVa, (uint32_t)descs.size());

  // ---- the camera
  const FrameData& f = s.frame;
  mat4 camWorld = mat4::from(f.camera);
  mat4 view = inverse(camWorld);
  float aspect = float(outW_) / float(outH_);
  float nearZ = std::max(f.nearZ, 1e-4f), farZ = std::max(f.farZ, nearZ * 2);
  mat4 proj = perspectiveRH(f.fovY, aspect, nearZ, farZ);
  // a camera cut (a jump, a big turn, a new field of view) or another scene: nothing from before
  // can be reused, so the denoisers' histories and the average start over
  if (s.cut) {
    reset_ = true;
    s.cut = false;
  }
  {
    float3 cpos = camWorld.row3(3), cfwd = norm3(camWorld.row3(2) * -1.f);
    if (havePrev_) {
      float3 dp = cpos - lastCamPos_;
      float jump = std::sqrt(dp.x * dp.x + dp.y * dp.y + dp.z * dp.z);
      float turn = cfwd.x * lastCamFwd_.x + cfwd.y * lastCamFwd_.y + cfwd.z * lastCamFwd_.z;
      if (jump > 10.f || turn < 0.866f || std::fabs(f.fovY - lastFov_) > 0.02f) reset_ = true;
    }
    lastCamPos_ = cpos;
    lastCamFwd_ = cfwd;
    lastFov_ = f.fovY;
  }
  if (reset_) {
    accumulated_ = 0;
    nrdRestart_ = true;
  }
  // Sub-pixel jitter only while the picture adds up (still frames 1, 2, ...): their average is
  // the anti-aliased picture. Before 8.1 every frame was jittered (Halton, 32 frames), moving or
  // not, with nothing after it to undo that once DLSS was off: each frame the picture shifted by
  // up to half a pixel and its edges and textures shimmered (the flicker, measured at 12-15% of
  // pixels changing each frame). The first still frame is the moving one's pose, so stopping
  // shows no jump. In render pixels: the picture moves jx to the right and jy down (the
  // projection is right-handed, clip w = -z, hence the shear's signs).
  float jx = 0, jy = 0;
  if (accumulated_ > 0) {
    jx = halton((accumulated_ - 1) % 1024, 2) - 0.5f;
    jy = halton((accumulated_ - 1) % 1024, 3) - 0.5f;
  }
  mat4 projJ = proj;
  projJ.m[2][0] -= 2.f * jx / float(renW_);
  projJ.m[2][1] += 2.f * jy / float(renH_);
  mat4 vp = view * proj, vpJ = view * projJ;
  if (!havePrev_ || reset_) prevViewProj_ = vp;

  FrameCB cb{};
  cb.viewProj = vpJ;
  cb.invViewProj = inverse(vpJ);
  cb.viewProjNJ = vp;
  cb.prevViewProjNJ = prevViewProj_;
  float3 cp = camWorld.row3(3), right = norm3(camWorld.row3(0)), up = norm3(camWorld.row3(1)), fwd = norm3(camWorld.row3(2) * -1.f);
  memcpy(cb.camPos, &cp, 12);
  memcpy(cb.camRight, &right, 12);
  memcpy(cb.camUp, &up, 12);
  memcpy(cb.camFwd, &fwd, 12);
  cb.nearZ = nearZ;
  cb.farZ = farZ;
  cb.tanHalfFov = std::tan(f.fovY * 0.5f);
  cb.aspect = aspect;
  float3 sd = norm3(float3(f.sunDir[0], f.sunDir[1], f.sunDir[2]));
  memcpy(cb.sunDir, &sd, 12);
  cb.sunSize = 0.03f;
  memcpy(cb.sunColor, f.sunColor, 12);
  cb.hasSun = (f.sunColor[0] + f.sunColor[1] + f.sunColor[2]) > 0 ? 1.f : 0.f;
  memcpy(cb.background, f.background, 12);
  cb.plainBackground = f.plainBackground ? 1.f : 0.f;
  memcpy(cb.fogColor, f.fogColor, 12);
  cb.fogOn = f.fogOn ? 1.f : 0.f;
  cb.fogNear = f.fogNear;
  cb.fogFar = std::max(f.fogFar, f.fogNear + 1e-3f);
  cb.envIntensity = f.envIntensity;
  cb.envMips = float(envMips_);
  cb.renderW = float(renW_);
  cb.renderH = float(renH_);
  cb.outputW = float(outW_);
  cb.outputH = float(outH_);
  cb.jitterX = jx;
  cb.jitterY = jy;
  cb.exposure = f.exposure;
  cb.frameIndex = frameIndex_;
  cb.lighting = settings_.lighting;
  cb.preset = std::min(settings_.rtPreset, 2u);
  cb.bounces = std::clamp(settings_.bounces, 1u, 12u);
  cb.lightCount = (uint32_t)s.lights.size();
  cb.accumulated = accumulated_;
  cb.spp = settings_.lighting == 1 && settings_.rtPreset == 2 ? 2 : 1;
  cb.materialCount = materialCount_;
  cb.textureCount = textureCount_;
  cb.textureSize = textureSize_;
  auto cbVa = gpu.constants(&cb, sizeof cb);

  // ---- G-buffer
  Res* g[kG] = {&normalRough_, &motion_, &id_, &base_, &nrdNormal_};
  D3D12_CPU_DESCRIPTOR_HANDLE rtvs[kG];
  for (int i = 0; i < kG; i++) {
    gpu.transition(*g[i], D3D12_RESOURCE_STATE_RENDER_TARGET);
    rtvs[i] = gpu.rtvHandle(g[i]->rtv);
  }
  gpu.transition(depth_, D3D12_RESOURCE_STATE_DEPTH_WRITE);
  gpu.flushBarriers();
  for (int i = 0; i < kG; i++) gpu.cl->ClearRenderTargetView(rtvs[i], kClear[i], 0, nullptr);
  auto dsv = gpu.dsvHandle(depth_.dsv);
  gpu.cl->ClearDepthStencilView(dsv, D3D12_CLEAR_FLAG_DEPTH, 1.f, 0, 0, nullptr);
  gpu.cl->OMSetRenderTargets(kG, rtvs, FALSE, &dsv);
  D3D12_VIEWPORT vpt{0, 0, float(renW_), float(renH_), 0, 1};
  D3D12_RECT sc{0, 0, (LONG)renW_, (LONG)renH_};
  gpu.cl->RSSetViewports(1, &vpt);
  gpu.cl->RSSetScissorRects(1, &sc);
  if (!gpuInstances_.empty()) {
    gpu.cl->SetPipelineState(gbufferPso_.Get());
    gpu.cl->IASetPrimitiveTopology(D3D_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
    D3D12_INDEX_BUFFER_VIEW ib{ipool_.va(), (UINT)ipool_.size, DXGI_FORMAT_R32_UINT};
    gpu.cl->IASetIndexBuffer(&ib);
    std::vector<int> srvs = {-1, -1, -1, -1, -1, -1, -1, vpool_.srv, ipool_.srv, materials_.srv, maps_.srv, env_.srv, -1};
    srvs.resize(24, -1);
    gpu.bind(false, cbVa, srvs, {}, instVa, lightVa);
    for (uint32_t i = 0; i < gpuInstances_.size(); i++) {
      const GpuMesh& m = meshes_[drawMesh_[i]];
      gpu.rootConstants(false, &i, 1);
      gpu.cl->DrawIndexedInstanced(m.indexCount, 1, m.indexOffset, 0, 0);
    }
  }

  // ---- lighting
  for (int i = 0; i < kG; i++) gpu.transition(*g[i], D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
  gpu.transition(depth_, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
  Res* lit[7] = {&diffIn_, &specIn_, &penumbra_, &translucency_, &sun_, &extra_, &viewZ_};
  for (Res* r : lit) gpu.transition(*r, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
  auto srvs = sceneSrvs();
  dispatch(lightPso_.Get(), renW_, renH_, cbVa, srvs, {diffIn_.uav, specIn_.uav, penumbra_.uav, translucency_.uav, sun_.uav, extra_.uav, viewZ_.uav},
           nullptr, 0, instVa, lightVa);

  // ---- NVIDIA's denoisers: ReBLUR (ray traced) or ReLAX (path traced) for the light, SIGMA for
  // the sun's shadow. Not once the picture is the plain average of still frames alone.
  float plain = plainWeight(accumulated_);
  bool denoise = settings_.lighting != 0 && plain < 1.f;
  bool sigma = denoise && cb.hasSun > 0.5f;
  if (denoise) runDenoisers(view, proj, jx, jy, sd, sigma);

  // ---- put together (and averaged while still)
  {
    for (Res* r : {&diffOut_, &specOut_, &shadowOut_, &diffIn_, &specIn_, &translucency_, &sun_, &extra_}) gpu.transition(*r, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
    for (Res* r : {&avgDenoised_, &avgPlain_, &hdr_}) gpu.transition(*r, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
    auto t = srvs;
    t[13] = diffOut_.srv;
    t[14] = specOut_.srv;
    t[15] = shadowOut_.srv;
    t[16] = diffIn_.srv;
    t[17] = specIn_.srv;
    t[18] = translucency_.srv;
    t[19] = sun_.srv;
    t[20] = extra_.srv;
    // passA: how the light pass packed its light (0: nothing to denoise), passB: SIGMA ran,
    // passC: frames already added up, passF0: how much of the plain average is shown
    uint32_t pc[8] = {std::min(settings_.lighting, 2u), sigma ? 1u : 0u, accumulated_, 0, 0, 0, 0, 0};
    memcpy(&pc[4], &plain, 4);
    dispatch(compositePso_.Get(), renW_, renH_, cbVa, t, {avgDenoised_.uav, avgPlain_.uav, hdr_.uav}, pc, 8, instVa, lightVa);
  }

  // ---- tone mapping
  gpu.transition(hdr_, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
  gpu.transition(ldr_, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
  {
    auto t = srvs;
    t[13] = hdr_.srv;
    dispatch(tonemapPso_.Get(), outW_, outH_, cbVa, t, {ldr_.uav}, nullptr, 0, instVa, lightVa);
  }

  // ---- to the window, with the handles on top
  uint32_t bi = swap_->GetCurrentBackBufferIndex();
  Res& bb = back_[bi];
  gpu.transition(ldr_, D3D12_RESOURCE_STATE_COPY_SOURCE);
  gpu.transition(bb, D3D12_RESOURCE_STATE_COPY_DEST);
  gpu.flushBarriers();
  gpu.cl->CopyResource(bb.get(), ldr_.get());
  uint32_t nt = (uint32_t)s.overlayTris.size(), nl = (uint32_t)s.overlayLines.size();
  if (nt + nl) {
    std::vector<OverlayVertex> ov(s.overlayTris);
    ov.insert(ov.end(), s.overlayLines.begin(), s.overlayLines.end());
    auto ovVa = gpu.dynamic(ov.data(), ov.size() * sizeof(OverlayVertex), 16);
    gpu.transition(bb, D3D12_RESOURCE_STATE_RENDER_TARGET);
    gpu.flushBarriers();
    auto rtv = gpu.rtvHandle(bb.rtv);
    gpu.cl->OMSetRenderTargets(1, &rtv, FALSE, nullptr);
    D3D12_VIEWPORT ovp{0, 0, float(outW_), float(outH_), 0, 1};
    D3D12_RECT osc{0, 0, (LONG)outW_, (LONG)outH_};
    gpu.cl->RSSetViewports(1, &ovp);
    gpu.cl->RSSetScissorRects(1, &osc);
    std::vector<int> none(13, -1);
    if (nt) {
      gpu.cl->SetPipelineState(overlayTriPso_.Get());
      gpu.cl->IASetPrimitiveTopology(D3D_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
      gpu.bind(false, cbVa, none, {}, ovVa, 0);
      uint32_t first = 0;
      gpu.rootConstants(false, &first, 1);
      gpu.cl->DrawInstanced(nt, 1, 0, 0);
    }
    if (nl) {
      gpu.cl->SetPipelineState(overlayLinePso_.Get());
      gpu.cl->IASetPrimitiveTopology(D3D_PRIMITIVE_TOPOLOGY_LINELIST);
      gpu.bind(false, cbVa, none, {}, ovVa, 0);
      gpu.rootConstants(false, &nt, 1);
      gpu.cl->DrawInstanced(nl, 1, 0, 0);
    }
  }
  s.overlayChanged = false;

  // a copy for Spark (the frozen frame under menus, pictures)
  Res shot;
  uint32_t shotPitch = 0;
  if (!snapshots_.empty()) {
    shotPitch = alignUp(outW_ * 4, D3D12_TEXTURE_DATA_PITCH_ALIGNMENT);
    shot = gpu.readback(uint64_t(shotPitch) * outH_);
    gpu.transition(bb, D3D12_RESOURCE_STATE_COPY_SOURCE);
    gpu.flushBarriers();
    D3D12_TEXTURE_COPY_LOCATION to{}, from{};
    to.pResource = shot.get();
    to.Type = D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT;
    to.PlacedFootprint.Footprint = {kBackFormat, outW_, outH_, 1, shotPitch};
    from.pResource = bb.get();
    from.Type = D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX;
    from.SubresourceIndex = 0;
    gpu.cl->CopyTextureRegion(&to, 0, 0, 0, &from, nullptr);
  }

  gpu.transition(bb, D3D12_RESOURCE_STATE_PRESENT);
  gpu.timestamp(1);
  gpu.resolveTimestamps();
  gpu.submit();
  bool vsync = settings_.vsync != 0;
  HRESULT hr = swap_->Present(vsync ? 1 : 0, (!vsync && gpu.tearing) ? DXGI_PRESENT_ALLOW_TEARING : 0);
  if (hr == DXGI_ERROR_DEVICE_REMOVED || hr == DXGI_ERROR_DEVICE_RESET) {
    HRESULT why = gpu.device->GetDeviceRemovedReason();
    char b[96];
    snprintf(b, sizeof b, "The graphics driver stopped the renderer (0x%08lx)", (unsigned long)why);
    throw std::runtime_error(b);
  }

  if (shot) {
    gpu.waitIdle();
    uint8_t* p = nullptr;
    D3D12_RANGE all{0, size_t(shotPitch) * outH_};
    if (SUCCEEDED(shot.r->Map(0, &all, (void**)&p))) {
      std::vector<uint8_t> px(size_t(outW_) * outH_ * 4 + 8);
      memcpy(px.data(), &outW_, 4);
      memcpy(px.data() + 4, &outH_, 4);
      for (uint32_t y = 0; y < outH_; y++) memcpy(px.data() + 8 + size_t(y) * outW_ * 4, p + size_t(y) * shotPitch, size_t(outW_) * 4);
      D3D12_RANGE none{0, 0};
      shot.r->Unmap(0, &none);
      for (uint32_t id : snapshots_) snapshotData_.push_back({id, px});
    }
    snapshots_.clear();
    gpu.release(shot);
  }

  prevViewProj_ = vp;
  havePrev_ = true;
  reset_ = false;
  frameIndex_++;
  statFrames_++;
  s.endFrame();
  return true;
}

std::vector<std::pair<uint32_t, std::vector<uint8_t>>> Renderer::takeSnapshots() {
  std::vector<std::pair<uint32_t, std::vector<uint8_t>>> out;
  out.swap(snapshotData_);
  return out;
}

// ---------------------------------------------------------------- what Spark is told

std::string Renderer::capsJson() const {
  std::ostringstream o;
  o << "{\"t\":\"caps\",\"ok\":true,\"backend\":\"D3D12 DXR\",\"dxr\":\"1.1\",\"adapter\":\"" << esc(narrow(gpu.adapterName)) << "\""
    << ",\"vendor\":" << gpu.vendor << ",\"denoiser\":\"NRD " << esc(nrd_.version()) << "\",\"tearing\":" << (gpu.tearing ? "true" : "false") << "}";
  return o.str();
}

std::string Renderer::statusJson() {
  auto now = std::chrono::steady_clock::now();
  double secs = std::chrono::duration<double>(now - statSince_).count();
  if (secs > 0.01) fps_ = statFrames_ / secs;
  statSince_ = now;
  statFrames_ = 0;
  std::string lighting = settings_.lighting == 0 ? "Real-Time" : settings_.lighting == 1 ? std::string("Ray traced (") + (settings_.rtPreset == 0 ? "Low" : settings_.rtPreset == 1 ? "Medium" : "High") + ")" : "Path traced";
  std::string den = settings_.lighting == 0 ? "" : settings_.lighting == 1 ? "ReBLUR" : "ReLAX";
  std::ostringstream o;
  o.setf(std::ios::fixed);
  o.precision(1);
  o << "{\"t\":\"status\",\"fps\":" << fps_ << ",\"gpuMs\":" << gpu.gpuMs << ",\"render\":[" << renW_ << "," << renH_ << "],\"output\":[" << outW_ << ","
    << outH_ << "],\"lighting\":\"" << esc(lighting) << "\",\"denoiser\":\"" << den << "\",\"samples\":" << accumulated_ + 1 << "}";
  return o.str();
}

void Renderer::shutdown() {
  if (!gpu.device) return;
  gpu.waitIdle();
  nrd_.shutdown(gpu);
  if (swap_) releaseSwapchain();
}
