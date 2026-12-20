#include "renderer.h"
#include <DirectXPackedVector.h>
#include <algorithm>
#include <sstream>

#include "gbuffer_vs.h"
#include "gbuffer_ps.h"
#include "light_cs.h"
#include "temporal_cs.h"
#include "atrous_cs.h"
#include "remod_cs.h"
#include "tonemap_cs.h"
#include "overlay_vs.h"
#include "overlay_ps.h"

namespace {
constexpr DXGI_FORMAT kBackFormat = DXGI_FORMAT_R8G8B8A8_UNORM;
constexpr DXGI_FORMAT kGFormats[6] = {DXGI_FORMAT_R16G16B16A16_FLOAT, DXGI_FORMAT_R8G8B8A8_UNORM, DXGI_FORMAT_R8G8B8A8_UNORM,
                                       DXGI_FORMAT_R16G16_FLOAT, DXGI_FORMAT_R32_UINT, DXGI_FORMAT_R8G8B8A8_UNORM_SRGB};
const float kClear[6][4] = {{0, 0, 1, 1}, {1, 1, 1, 1}, {0, 0, 0, 1}, {0, 0, 0, 0}, {0, 0, 0, 0}, {1, 1, 1, 0}};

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

void toSl(sl::float4x4& out, const mat4& m) {
  for (int i = 0; i < 4; i++) out.row[i] = sl::float4(m.m[i][0], m.m[i][1], m.m[i][2], m.m[i][3]);
}

sl::DLSSMode slMode(uint32_t m) {
  switch (m) {
    case 1: return sl::DLSSMode::eMaxQuality;
    case 2: return sl::DLSSMode::eBalanced;
    case 3: return sl::DLSSMode::eMaxPerformance;
    case 4: return sl::DLSSMode::eUltraPerformance;
    case 5: return sl::DLSSMode::eDLAA;
    default: return sl::DLSSMode::eOff;
  }
}
const char* modeName(uint32_t m) {
  switch (m) {
    case 1: return "Quality";
    case 2: return "Balanced";
    case 3: return "Performance";
    case 4: return "Ultra Performance";
    case 5: return "DLAA";
    default: return "Off";
  }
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

void Renderer::init(HWND hwnd, Dlss* dlss) {
  hwnd_ = hwnd;
  dlss_ = dlss;
  gpu.init([dlss](ID3D12Device* d) { dlss->setDevice(d); }, [dlss](void** i) { dlss->upgrade(i); });
  if (!gpu.rayTracing()) throw std::runtime_error("This graphics card doesn't support DirectX Raytracing 1.1");
  dlss->attach(gpu.luid, gpu.adapterName);
  createPipelines();
}

void Renderer::createPipelines() {
  auto* d = gpu.device.Get();
  auto* rs = gpu.rootSig.Get();
  lightPso_ = computePso(d, rs, g_light_cs, sizeof g_light_cs, "lighting pipeline");
  temporalPso_ = computePso(d, rs, g_temporal_cs, sizeof g_temporal_cs, "temporal pipeline");
  atrousPso_ = computePso(d, rs, g_atrous_cs, sizeof g_atrous_cs, "a-trous pipeline");
  remodPso_ = computePso(d, rs, g_remod_cs, sizeof g_remod_cs, "remodulate pipeline");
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
  g.NumRenderTargets = 6;
  for (int i = 0; i < 6; i++) g.RTVFormats[i] = kGFormats[i];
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

void Renderer::configure(const SettingsData& st, bool force) {
  if (!force && configured_ && !memcmp(&st, &settings_, sizeof st)) return;
  const auto& c = dlss_->caps;
  bool rr = c.rr && st.rr && st.lighting != 0;
  bool sr = !rr && c.sr && st.srMode != 0;
  sl::DLSSMode mode = sl::DLSSMode::eOff;
  if (rr) mode = st.srMode ? slMode(st.srMode) : sl::DLSSMode::eDLAA;
  else if (sr) mode = slMode(st.srMode);
  uint32_t rw = outW_, rh = outH_;
  if (rr) {
    sl::DLSSDOptions o{};
    o.mode = mode;
    o.outputWidth = outW_;
    o.outputHeight = outH_;
    o.colorBuffersHDR = sl::Boolean::eTrue;
    o.normalRoughnessMode = sl::DLSSDNormalRoughnessMode::ePacked;
    sl::DLSSDOptimalSettings os{};
    if (slDLSSDGetOptimalSettings(o, os) == sl::Result::eOk && os.optimalRenderWidth && os.optimalRenderHeight) {
      rw = os.optimalRenderWidth;
      rh = os.optimalRenderHeight;
    }
  } else if (sr) {
    sl::DLSSOptions o{};
    o.mode = mode;
    o.outputWidth = outW_;
    o.outputHeight = outH_;
    o.colorBuffersHDR = sl::Boolean::eTrue;
    sl::DLSSOptimalSettings os{};
    if (slDLSSGetOptimalSettings(o, os) == sl::Result::eOk && os.optimalRenderWidth && os.optimalRenderHeight) {
      rw = os.optimalRenderWidth;
      rh = os.optimalRenderHeight;
    }
  }
  // what is turned off gives its memory back
  if (dlss_->ready() && ((rrOn_ && !rr) || (srOn_ && !sr))) {
    gpu.waitIdle();
    if (rrOn_ && !rr) slFreeResources(sl::kFeatureDLSS_RR, dlss_->viewport);
    if (srOn_ && !sr) slFreeResources(sl::kFeatureDLSS, dlss_->viewport);
  }
  rrOn_ = rr;
  srOn_ = sr;
  dlssMode_ = (uint32_t)mode;
  renW_ = std::max(1u, rw);
  renH_ = std::max(1u, rh);

  // frame generation: the swap chain is made again whenever it turns on or off
  uint32_t fg = c.fg ? st.fg : 0;
  if (fg == 7 && !c.dynamic) fg = c.fgMax + 1;
  bool loaded = fg != 0;
  if (swap_ && loaded != dlss_->frameGenerationLoaded()) {
    dlss_->frameGenerationOptions(0, 0);
    releaseSwapchain();
    dlss_->setFrameGenerationLoaded(loaded);
    createSwapchain();
  }
  dlss_->frameGenerationOptions(fg, st.dynamicTarget);
  fgWanted_ = fg;

  settings_ = st;
  configured_ = true;
  reset_ = true;
  createTargets();
}

void Renderer::createTargets() {
  auto D = D3D12_RESOURCE_FLAG_NONE;
  auto RT = D3D12_RESOURCE_FLAG_ALLOW_RENDER_TARGET, UA = D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS;
  (void)D;
  if (renW_ != targetsRenW_ || renH_ != targetsRenH_) {
    gpu.waitIdle();
    for (Res* r : {&depth_, &normalRough_, &albedo_, &specAlbedo_, &motion_, &id_, &base_, &radiance_, &accum_, &hist_[0], &hist_[1],
                   &guide_[0], &guide_[1], &denoiseA_, &denoiseB_, &hdr_})
      gpu.release(*r);
    uint32_t w = renW_, h = renH_;
    depth_ = gpu.texture(w, h, DXGI_FORMAT_D32_FLOAT, D3D12_RESOURCE_FLAG_ALLOW_DEPTH_STENCIL, L"depth");
    gpu.dsvFor(depth_);
    gpu.srvTex(depth_);
    Res* g[6] = {&normalRough_, &albedo_, &specAlbedo_, &motion_, &id_, &base_};
    const wchar_t* names[6] = {L"normal+roughness", L"diffuse albedo", L"specular albedo", L"motion", L"id", L"base color"};
    for (int i = 0; i < 6; i++) {
      *g[i] = gpu.texture(w, h, kGFormats[i], RT, names[i], 1, 1, kClear[i]);
      gpu.rtvFor(*g[i]);
      gpu.srvTex(*g[i]);
    }
    auto uav = [&](Res& r, DXGI_FORMAT f, const wchar_t* n) {
      r = gpu.texture(w, h, f, UA, n);
      gpu.srvTex(r);
      gpu.uavTex(r);
    };
    uav(radiance_, DXGI_FORMAT_R16G16B16A16_FLOAT, L"radiance");
    uav(accum_, DXGI_FORMAT_R32G32B32A32_FLOAT, L"accumulation");
    uav(hist_[0], DXGI_FORMAT_R16G16B16A16_FLOAT, L"history 0");
    uav(hist_[1], DXGI_FORMAT_R16G16B16A16_FLOAT, L"history 1");
    uav(guide_[0], DXGI_FORMAT_R16G16B16A16_FLOAT, L"guide 0");
    uav(guide_[1], DXGI_FORMAT_R16G16B16A16_FLOAT, L"guide 1");
    uav(denoiseA_, DXGI_FORMAT_R16G16B16A16_FLOAT, L"denoise A");
    uav(denoiseB_, DXGI_FORMAT_R16G16B16A16_FLOAT, L"denoise B");
    uav(hdr_, DXGI_FORMAT_R16G16B16A16_FLOAT, L"HDR");
    targetsRenW_ = w;
    targetsRenH_ = h;
    historyValid_ = false;
  }
  if (outW_ != targetsOutW_ || outH_ != targetsOutH_) {
    gpu.waitIdle();
    gpu.release(hdrOut_);
    gpu.release(ldr_);
    hdrOut_ = gpu.texture(outW_, outH_, DXGI_FORMAT_R16G16B16A16_FLOAT, UA, L"HDR (output size)");
    gpu.srvTex(hdrOut_);
    gpu.uavTex(hdrOut_);
    ldr_ = gpu.texture(outW_, outH_, DXGI_FORMAT_R8G8B8A8_UNORM, UA, L"picture");
    gpu.srvTex(ldr_);
    gpu.uavTex(ldr_);
    targetsOutW_ = outW_;
    targetsOutH_ = outH_;
  }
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

std::vector<int> Renderer::sceneSrvs() {
  return {depth_.srv, normalRough_.srv, albedo_.srv, specAlbedo_.srv, motion_.srv, id_.srv, tlas_.srv, vpool_.srv, ipool_.srv,
          materials_.srv, maps_.srv, env_.srv, base_.srv, -1, -1, -1};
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
  return outW_ && s.hasFrame && s.frame.still && accumulated_ + 1 < frameCap();
}

// DLSS keeps its own history and settles within about a hundred frames
uint32_t Renderer::frameCap() const {
  return (rrOn_ || srOn_) && dlss_ && dlss_->ready() ? std::min(sampleCap(), 128u) : sampleCap();
}

// ---------------------------------------------------------------- a frame

bool Renderer::render(Scene& s) {
  if (!outW_ || !outH_ || !s.hasFrame) return false;
  if (!swap_) {
    createSwapchain();
    resizePending_ = false;
    configure(s.settings, true);
  } else if (resizePending_) {
    // frame generation goes off for any change to the window, then back on
    dlss_->frameGenerationOptions(0, 0);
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

  dlss_->beginFrame();
  sl::FrameToken* token = dlss_->token();
  dlss_->marker(sl::PCLMarker::eSimulationStart);
  dlss_->marker(sl::PCLMarker::eSimulationEnd);
  dlss_->marker(sl::PCLMarker::eRenderSubmitStart);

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
  // sub-pixel jitter, in render pixels: the picture moves jx to the right and jy down, which is
  // what DLSS's jitterOffset means (the same pixel space and directions as the motion vectors).
  // This projection is right-handed (clip w = -z), so the shear's sign is the opposite of the
  // DLSS guide's left-handed example: before 8.0.1 it moved the picture left and up while DLSS
  // was told right and down, and DLSS shook and flickered whenever frames were drawn.
  float jx = halton(frameIndex_ % 32, 2) - 0.5f, jy = halton(frameIndex_ % 32, 3) - 0.5f;
  mat4 projJ = proj;
  projJ.m[2][0] -= 2.f * jx / float(renW_);
  projJ.m[2][1] += 2.f * jy / float(renH_);
  mat4 vp = view * proj, vpJ = view * projJ;
  // a camera cut (a jump, a big turn, a new field of view) or another scene: nothing from before
  // can be reused, so the denoiser's and DLSS's histories start over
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
    historyValid_ = false;
    accumulated_ = 0;
  }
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
  // DLSS needs each frame's own (jittered) light: the still picture adds up only without it
  bool dlssOn = (rrOn_ || srOn_) && dlss_->ready() && token;
  cb.accumulated = dlssOn ? 0 : accumulated_;
  cb.spp = settings_.lighting == 1 && settings_.rtPreset == 2 ? 2 : 1;
  cb.materialCount = materialCount_;
  cb.textureCount = textureCount_;
  cb.textureSize = textureSize_;
  auto cbVa = gpu.constants(&cb, sizeof cb);

  // Streamline's camera, every frame (matrices without jitter, row vectors)
  bool sl = dlss_->ready() && token;
  if (sl) {
    sl::Constants c{};
    toSl(c.cameraViewToClip, proj);
    toSl(c.clipToCameraView, inverse(proj));
    toSl(c.clipToLensClip, mat4{});
    mat4 clipToPrev = inverse(vp) * prevViewProj_;
    toSl(c.clipToPrevClip, clipToPrev);
    toSl(c.prevClipToClip, inverse(clipToPrev));
    c.jitterOffset = sl::float2(jx, jy);
    c.mvecScale = sl::float2(1.f / float(renW_), 1.f / float(renH_));
    c.cameraPinholeOffset = sl::float2(0, 0);
    c.cameraPos = sl::float3(cp.x, cp.y, cp.z);
    c.cameraUp = sl::float3(up.x, up.y, up.z);
    c.cameraRight = sl::float3(right.x, right.y, right.z);
    c.cameraFwd = sl::float3(fwd.x, fwd.y, fwd.z);
    c.cameraNear = nearZ;
    c.cameraFar = farZ;
    c.cameraFOV = f.fovY;
    c.cameraAspectRatio = aspect;
    c.motionVectorsInvalidValue = 0.f;
    c.depthInverted = sl::Boolean::eFalse;
    c.cameraMotionIncluded = sl::Boolean::eTrue;
    c.motionVectors3D = sl::Boolean::eFalse;
    c.reset = reset_ ? sl::Boolean::eTrue : sl::Boolean::eFalse;
    c.orthographicProjection = sl::Boolean::eFalse;
    c.motionVectorsDilated = sl::Boolean::eFalse;
    c.motionVectorsJittered = sl::Boolean::eFalse;
    slSetConstants(c, *token, dlss_->viewport);
  }

  // ---- G-buffer
  Res* g[6] = {&normalRough_, &albedo_, &specAlbedo_, &motion_, &id_, &base_};
  D3D12_CPU_DESCRIPTOR_HANDLE rtvs[6];
  for (int i = 0; i < 6; i++) {
    gpu.transition(*g[i], D3D12_RESOURCE_STATE_RENDER_TARGET);
    rtvs[i] = gpu.rtvHandle(g[i]->rtv);
  }
  gpu.transition(depth_, D3D12_RESOURCE_STATE_DEPTH_WRITE);
  gpu.flushBarriers();
  for (int i = 0; i < 6; i++) gpu.cl->ClearRenderTargetView(rtvs[i], kClear[i], 0, nullptr);
  auto dsv = gpu.dsvHandle(depth_.dsv);
  gpu.cl->ClearDepthStencilView(dsv, D3D12_CLEAR_FLAG_DEPTH, 1.f, 0, 0, nullptr);
  gpu.cl->OMSetRenderTargets(6, rtvs, FALSE, &dsv);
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
    gpu.bind(false, cbVa, srvs, {}, instVa, lightVa);
    for (uint32_t i = 0; i < gpuInstances_.size(); i++) {
      const GpuMesh& m = meshes_[drawMesh_[i]];
      gpu.rootConstants(false, &i, 1);
      gpu.cl->DrawIndexedInstanced(m.indexCount, 1, m.indexOffset, 0, 0);
    }
  }

  // ---- lighting
  for (int i = 0; i < 6; i++) gpu.transition(*g[i], D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
  gpu.transition(depth_, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
  gpu.transition(radiance_, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
  gpu.transition(accum_, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
  auto srvs = sceneSrvs();
  dispatch(lightPso_.Get(), renW_, renH_, cbVa, srvs, {radiance_.uav, accum_.uav}, nullptr, 0, instVa, lightVa);

  // ---- denoise and upscale
  Res* hdrSrc = &hdr_;
  bool rr = rrOn_ && sl, sr = srOn_ && sl;
  sl::Extent renderExt{0, 0, renW_, renH_}, outExt{0, 0, outW_, outH_};
  if (rr) {
    gpu.transition(radiance_, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
    gpu.transition(hdrOut_, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
    gpu.flushBarriers();
    sl::Resource rDepth(sl::ResourceType::eTex2d, depth_.get(), nullptr, nullptr, depth_.state);
    sl::Resource rMotion(sl::ResourceType::eTex2d, motion_.get(), nullptr, nullptr, motion_.state);
    sl::Resource rColor(sl::ResourceType::eTex2d, radiance_.get(), nullptr, nullptr, radiance_.state);
    sl::Resource rAlbedo(sl::ResourceType::eTex2d, albedo_.get(), nullptr, nullptr, albedo_.state);
    sl::Resource rSpec(sl::ResourceType::eTex2d, specAlbedo_.get(), nullptr, nullptr, specAlbedo_.state);
    sl::Resource rNormal(sl::ResourceType::eTex2d, normalRough_.get(), nullptr, nullptr, normalRough_.state);
    sl::Resource rOut(sl::ResourceType::eTex2d, hdrOut_.get(), nullptr, nullptr, hdrOut_.state);
    sl::ResourceTag tags[] = {
        sl::ResourceTag(&rDepth, sl::kBufferTypeDepth, sl::ResourceLifecycle::eValidUntilPresent, &renderExt),
        sl::ResourceTag(&rMotion, sl::kBufferTypeMotionVectors, sl::ResourceLifecycle::eValidUntilPresent, &renderExt),
        sl::ResourceTag(&rColor, sl::kBufferTypeScalingInputColor, sl::ResourceLifecycle::eValidUntilEvaluate, &renderExt),
        sl::ResourceTag(&rAlbedo, sl::kBufferTypeAlbedo, sl::ResourceLifecycle::eValidUntilEvaluate, &renderExt),
        sl::ResourceTag(&rSpec, sl::kBufferTypeSpecularAlbedo, sl::ResourceLifecycle::eValidUntilEvaluate, &renderExt),
        sl::ResourceTag(&rNormal, sl::kBufferTypeNormalRoughness, sl::ResourceLifecycle::eValidUntilEvaluate, &renderExt),
        sl::ResourceTag(&rOut, sl::kBufferTypeScalingOutputColor, sl::ResourceLifecycle::eValidUntilEvaluate, &outExt),
    };
    slSetTagForFrame(*token, dlss_->viewport, tags, (uint32_t)std::size(tags), gpu.cl.Get());
    sl::DLSSDOptions o{};
    o.mode = (sl::DLSSMode)dlssMode_;
    o.outputWidth = outW_;
    o.outputHeight = outH_;
    o.colorBuffersHDR = sl::Boolean::eTrue;
    o.normalRoughnessMode = sl::DLSSDNormalRoughnessMode::ePacked;
    toSl(o.worldToCameraView, view);
    toSl(o.cameraViewToWorld, camWorld);
    slDLSSDSetOptions(dlss_->viewport, o);
    const sl::BaseStructure* inputs[] = {&dlss_->viewport};
    sl::Result r = slEvaluateFeature(sl::kFeatureDLSS_RR, *token, inputs, 1, gpu.cl.Get());
    gpu.restoreState();
    if (r == sl::Result::eOk) hdrSrc = &hdrOut_;
    else rr = false;
  }
  // Real-Time light has no noise: with DLSS Super Resolution it goes to DLSS as drawn, jitter and all
  bool raw = !rr && sr && settings_.lighting == 0;
  if (!rr && !raw) {
    uint32_t cur = histIndex_, prev = histIndex_ ^ 1;
    gpu.transition(radiance_, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
    gpu.transition(hist_[prev], D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
    gpu.transition(guide_[prev], D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
    gpu.transition(hist_[cur], D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
    gpu.transition(guide_[cur], D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
    auto t = srvs;
    t[13] = radiance_.srv;
    t[14] = hist_[prev].srv;
    t[15] = guide_[prev].srv;
    // passA: there is a history. passB 1: moving, follow the motion vectors with a short history;
    // 0: still, the light pass's own average of passD frames, blended with the last moving
    // history (kept as it was), which fades as frames add up: no noisy jump when the camera stops.
    // With DLSS Super Resolution after it, always "moving": DLSS needs fresh frames. So too when
    // the light pass isn't adding up (DLSS was asked for but couldn't run this frame).
    // passC: Real-Time light (no ghosting)
    bool moving = accumulated_ == 0 || sr || cb.accumulated == 0;
    uint32_t pc[8] = {historyValid_ ? 1u : 0u, moving ? 1u : 0u, settings_.lighting == 0 ? 1u : 0u, cb.accumulated + 1, 0, 0, 0, 0};
    dispatch(temporalPso_.Get(), renW_, renH_, cbVa, t, {hist_[cur].uav, guide_[cur].uav}, pc, 8, instVa, lightVa);
    Res* src = &hist_[cur];
    // a short history is still noisy: it keeps the full smoothing
    uint32_t added = moving ? std::min(accumulated_, 7u) : accumulated_;
    int passes = settings_.lighting == 0 ? 0 : added < 8 ? 3 : added < 32 ? 2 : added < 128 ? 1 : 0;
    if (settings_.lighting == 2 && added < 8) passes = 4;
    float strength = settings_.lighting == 2 ? 1.0f : 0.7f;
    for (int k = 0; k < passes; k++) {
      Res* dst = (k % 2 == 0) ? &denoiseA_ : &denoiseB_;
      gpu.transition(*src, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
      gpu.transition(*dst, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
      t[13] = src->srv;
      uint32_t a[8] = {1u << k, 0, 0, 0, 0, 0, 0, 0};
      memcpy(&a[4], &strength, 4);
      dispatch(atrousPso_.Get(), renW_, renH_, cbVa, t, {dst->uav}, a, 8, instVa, lightVa);
      src = dst;
    }
    gpu.transition(*src, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
    gpu.transition(hdr_, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
    t[13] = src->srv;
    dispatch(remodPso_.Get(), renW_, renH_, cbVa, t, {hdr_.uav}, nullptr, 0, instVa, lightVa);
    // still frames leave the last moving history where it is, for the next ones to blend with
    if (moving) {
      histIndex_ ^= 1;
      historyValid_ = true;
    }
    hdrSrc = &hdr_;
  }
  if (!rr && sr) {
    Res* in = raw ? &radiance_ : &hdr_;
    if (raw) hdrSrc = &radiance_;
    {
      gpu.transition(*in, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
      gpu.transition(hdrOut_, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
      gpu.flushBarriers();
      sl::Resource rDepth(sl::ResourceType::eTex2d, depth_.get(), nullptr, nullptr, depth_.state);
      sl::Resource rMotion(sl::ResourceType::eTex2d, motion_.get(), nullptr, nullptr, motion_.state);
      sl::Resource rColor(sl::ResourceType::eTex2d, in->get(), nullptr, nullptr, in->state);
      sl::Resource rOut(sl::ResourceType::eTex2d, hdrOut_.get(), nullptr, nullptr, hdrOut_.state);
      sl::ResourceTag tags[] = {
          sl::ResourceTag(&rDepth, sl::kBufferTypeDepth, sl::ResourceLifecycle::eValidUntilPresent, &renderExt),
          sl::ResourceTag(&rMotion, sl::kBufferTypeMotionVectors, sl::ResourceLifecycle::eValidUntilPresent, &renderExt),
          sl::ResourceTag(&rColor, sl::kBufferTypeScalingInputColor, sl::ResourceLifecycle::eValidUntilEvaluate, &renderExt),
          sl::ResourceTag(&rOut, sl::kBufferTypeScalingOutputColor, sl::ResourceLifecycle::eValidUntilEvaluate, &outExt),
      };
      slSetTagForFrame(*token, dlss_->viewport, tags, (uint32_t)std::size(tags), gpu.cl.Get());
      sl::DLSSOptions o{};
      o.mode = (sl::DLSSMode)dlssMode_;
      o.outputWidth = outW_;
      o.outputHeight = outH_;
      o.colorBuffersHDR = sl::Boolean::eTrue;
      slDLSSSetOptions(dlss_->viewport, o);
      const sl::BaseStructure* inputs[] = {&dlss_->viewport};
      if (slEvaluateFeature(sl::kFeatureDLSS, *token, inputs, 1, gpu.cl.Get()) == sl::Result::eOk) hdrSrc = &hdrOut_;
      gpu.restoreState();
    }
  }

  // ---- tone mapping (the render size is upscaled by sampling when DLSS didn't run)
  gpu.transition(*hdrSrc, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
  gpu.transition(ldr_, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
  {
    auto t = srvs;
    t[13] = hdrSrc->srv;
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

  // frame generation reads depth, motion and the picture without the handles at present time
  if (sl && dlss_->frameGenerationLoaded()) {
    sl::Resource rDepth(sl::ResourceType::eTex2d, depth_.get(), nullptr, nullptr, depth_.state);
    sl::Resource rMotion(sl::ResourceType::eTex2d, motion_.get(), nullptr, nullptr, motion_.state);
    sl::Resource rHudless(sl::ResourceType::eTex2d, ldr_.get(), nullptr, nullptr, ldr_.state);
    sl::ResourceTag tags[] = {
        sl::ResourceTag(&rDepth, sl::kBufferTypeDepth, sl::ResourceLifecycle::eValidUntilPresent, &renderExt),
        sl::ResourceTag(&rMotion, sl::kBufferTypeMotionVectors, sl::ResourceLifecycle::eValidUntilPresent, &renderExt),
        sl::ResourceTag(&rHudless, sl::kBufferTypeHUDLessColor, sl::ResourceLifecycle::eValidUntilPresent, &outExt),
    };
    slSetTagForFrame(*token, dlss_->viewport, tags, (uint32_t)std::size(tags), gpu.cl.Get());
  }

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
  dlss_->marker(sl::PCLMarker::eRenderSubmitEnd);
  gpu.submit();
  dlss_->marker(sl::PCLMarker::ePresentStart);
  bool vsync = settings_.vsync != 0;
  HRESULT hr = swap_->Present(vsync ? 1 : 0, (!vsync && gpu.tearing) ? DXGI_PRESENT_ALLOW_TEARING : 0);
  dlss_->marker(sl::PCLMarker::ePresentEnd);
  statPresented_ += dlss_->framesPresented();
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
  const auto& c = dlss_->caps;
  std::ostringstream o;
  o << "{\"t\":\"caps\",\"ok\":true,\"backend\":\"D3D12 DXR\",\"dxr\":\"1.1\",\"adapter\":\"" << esc(narrow(gpu.adapterName)) << "\""
    << ",\"vendor\":" << gpu.vendor << ",\"series\":\"" << esc(c.series) << "\",\"streamline\":" << (c.streamline ? "true" : "false")
    << ",\"why\":\"" << esc(c.why) << "\",\"sr\":" << (c.sr ? "true" : "false") << ",\"rr\":" << (c.rr ? "true" : "false")
    << ",\"fg\":" << (c.fg ? "true" : "false") << ",\"fgMax\":" << c.fgMax << ",\"dynamic\":" << (c.dynamic ? "true" : "false")
    << ",\"srWhy\":\"" << esc(c.srWhy) << "\",\"rrWhy\":\"" << esc(c.rrWhy) << "\",\"fgWhy\":\"" << esc(c.fgWhy) << "\""
    << ",\"dlss5\":false,\"dlss5Why\":\"Needs NVIDIA's DLSS 5 SDK, not public yet\",\"tearing\":" << (gpu.tearing ? "true" : "false") << "}";
  return o.str();
}

std::string Renderer::statusJson() {
  auto now = std::chrono::steady_clock::now();
  double secs = std::chrono::duration<double>(now - statSince_).count();
  if (secs > 0.01) {
    fps_ = statFrames_ / secs;
    uint32_t presented = 1;
    dlss_->frameGenerationState(presented, fgStatus_);
    // NVIDIA's frame generation only runs while its window's top-level window is the active one
    if (fgStatus_.empty() && dlss_->frameGenerationLoaded()) {
      HWND root = GetAncestor(hwnd_, GA_ROOT), fg = GetForegroundWindow();
      if (fg != root && fg != GetWindow(root, GW_OWNER)) fgStatus_ = "paused while Spark Studio isn't the active window";
    }
    presentedFps_ = statPresented_ / secs;
  }
  statSince_ = now;
  statFrames_ = 0;
  statPresented_ = 0;
  std::string lighting = settings_.lighting == 0 ? "Real-Time" : settings_.lighting == 1 ? std::string("Ray traced (") + (settings_.rtPreset == 0 ? "Low" : settings_.rtPreset == 1 ? "Medium" : "High") + ")" : "Path traced";
  std::string dl;
  auto add = [&](const std::string& x) { dl += (dl.empty() ? "" : " + ") + x; };
  if (rrOn_) {
    add("RR");
    if (dlssMode_ != (uint32_t)sl::DLSSMode::eDLAA) add(std::string("SR ") + modeName(settings_.srMode));
  } else if (srOn_) {
    add(settings_.srMode == 5 ? "DLAA" : std::string("SR ") + modeName(settings_.srMode));
  }
  if (fgWanted_) add(fgWanted_ == 7 ? "Dynamic MFG" : fgWanted_ == 2 ? "FG 2x" : "MFG " + std::to_string(fgWanted_) + "x");
  if (dl.empty()) dl = "Off";
  std::ostringstream o;
  o.setf(std::ios::fixed);
  o.precision(1);
  o << "{\"t\":\"status\",\"fps\":" << fps_ << ",\"presented\":" << presentedFps_ << ",\"gpuMs\":" << gpu.gpuMs << ",\"render\":[" << renW_ << ","
    << renH_ << "],\"output\":[" << outW_ << "," << outH_ << "],\"lighting\":\"" << esc(lighting) << "\",\"dlss\":\"" << esc(dl)
    << "\",\"samples\":" << accumulated_ + 1 << ",\"fgStatus\":\"" << esc(fgStatus_) << "\"}";
  return o.str();
}

void Renderer::shutdown() {
  if (!gpu.device) return;
  gpu.waitIdle();
  if (swap_) {
    dlss_->frameGenerationOptions(0, 0);
    releaseSwapchain();
  }
}
