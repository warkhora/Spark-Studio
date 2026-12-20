#include "gpu.h"

namespace {
constexpr uint32_t kCpuHeap = 8192, kGpuRing = 65536, kRtvHeap = 128, kDsvHeap = 16;
constexpr uint32_t kSrvTable = 24, kUavTable = 12;
constexpr size_t kCbRing = 24u << 20;

D3D12_HEAP_PROPERTIES heap(D3D12_HEAP_TYPE t) {
  D3D12_HEAP_PROPERTIES h{};
  h.Type = t;
  return h;
}
D3D12_RESOURCE_DESC bufferDesc(uint64_t size, D3D12_RESOURCE_FLAGS f) {
  D3D12_RESOURCE_DESC d{};
  d.Dimension = D3D12_RESOURCE_DIMENSION_BUFFER;
  d.Width = std::max<uint64_t>(size, 4);
  d.Height = 1;
  d.DepthOrArraySize = 1;
  d.MipLevels = 1;
  d.SampleDesc.Count = 1;
  d.Layout = D3D12_TEXTURE_LAYOUT_ROW_MAJOR;
  d.Flags = f;
  return d;
}
uint32_t bytesOf(DXGI_FORMAT f) {
  switch (f) {
    case DXGI_FORMAT_R32G32B32A32_FLOAT: return 16;
    case DXGI_FORMAT_R16G16B16A16_FLOAT: case DXGI_FORMAT_R32G32_FLOAT: return 8;
    case DXGI_FORMAT_R8G8B8A8_UNORM: case DXGI_FORMAT_R16G16_FLOAT: case DXGI_FORMAT_R32_FLOAT: case DXGI_FORMAT_R32_UINT:
    case DXGI_FORMAT_D32_FLOAT: case DXGI_FORMAT_R10G10B10A2_UNORM: case DXGI_FORMAT_R11G11B10_FLOAT: return 4;
    case DXGI_FORMAT_R16_FLOAT: return 2;
    case DXGI_FORMAT_R8_UNORM: return 1;
    default: return 4;
  }
}
}  // namespace

void Gpu::init() {
  // SPARK_RT_DEBUG=1: Direct3D's debug layer (needs Windows' "Graphics Tools"), its messages to the log
  char dbg[8] = {};
  if (GetEnvironmentVariableA("SPARK_RT_DEBUG", dbg, sizeof dbg) && dbg[0] == '1') {
    ComPtr<ID3D12Debug> d;
    if (SUCCEEDED(D3D12GetDebugInterface(IID_PPV_ARGS(&d)))) d->EnableDebugLayer();
    else logLine("SPARK_RT_DEBUG: the Direct3D debug layer isn't installed");
  }
  check(CreateDXGIFactory2(0, IID_PPV_ARGS(&factory)), "CreateDXGIFactory2");

  // the fastest graphics card that does DXR 1.1
  ComPtr<IDXGIAdapter1> a;
  for (UINT i = 0; factory->EnumAdapterByGpuPreference(i, DXGI_GPU_PREFERENCE_HIGH_PERFORMANCE, IID_PPV_ARGS(&a)) != DXGI_ERROR_NOT_FOUND; i++) {
    DXGI_ADAPTER_DESC1 d;
    a->GetDesc1(&d);
    if (d.Flags & DXGI_ADAPTER_FLAG_SOFTWARE) continue;
    ComPtr<ID3D12Device5> probe;
    if (FAILED(D3D12CreateDevice(a.Get(), D3D_FEATURE_LEVEL_12_1, IID_PPV_ARGS(&probe)))) continue;
    D3D12_FEATURE_DATA_D3D12_OPTIONS5 o5{};
    probe->CheckFeatureSupport(D3D12_FEATURE_D3D12_OPTIONS5, &o5, sizeof o5);
    bool dxr = o5.RaytracingTier >= D3D12_RAYTRACING_TIER_1_1;
    if (!adapter || dxr) {
      adapter = a;
      adapterName = d.Description;
      vendor = d.VendorId;
      luid = d.AdapterLuid;
      if (dxr) break;
    }
  }
  if (!adapter) throw std::runtime_error("No Direct3D 12 graphics card was found");
  check(D3D12CreateDevice(adapter.Get(), D3D_FEATURE_LEVEL_12_1, IID_PPV_ARGS(&device)), "D3D12CreateDevice");
  device.As(&infoQueue);  // only with the debug layer
  BOOL allow = FALSE;
  if (SUCCEEDED(factory->CheckFeatureSupport(DXGI_FEATURE_PRESENT_ALLOW_TEARING, &allow, sizeof allow))) tearing = allow;

  D3D12_COMMAND_QUEUE_DESC q{};
  q.Type = D3D12_COMMAND_LIST_TYPE_DIRECT;
  check(device->CreateCommandQueue(&q, IID_PPV_ARGS(&queue)), "CreateCommandQueue");
  for (auto& al : allocators) check(device->CreateCommandAllocator(D3D12_COMMAND_LIST_TYPE_DIRECT, IID_PPV_ARGS(&al)), "CreateCommandAllocator");
  check(device->CreateCommandList(0, D3D12_COMMAND_LIST_TYPE_DIRECT, allocators[0].Get(), nullptr, IID_PPV_ARGS(&cl)), "CreateCommandList");
  cl->Close();
  check(device->CreateFence(0, D3D12_FENCE_FLAG_NONE, IID_PPV_ARGS(&fence)), "CreateFence");
  fenceEvent = CreateEventW(nullptr, FALSE, FALSE, nullptr);

  auto makeHeap = [&](D3D12_DESCRIPTOR_HEAP_TYPE t, uint32_t n, bool visible, ComPtr<ID3D12DescriptorHeap>& h) {
    D3D12_DESCRIPTOR_HEAP_DESC d{};
    d.Type = t;
    d.NumDescriptors = n;
    d.Flags = visible ? D3D12_DESCRIPTOR_HEAP_FLAG_SHADER_VISIBLE : D3D12_DESCRIPTOR_HEAP_FLAG_NONE;
    check(device->CreateDescriptorHeap(&d, IID_PPV_ARGS(&h)), "CreateDescriptorHeap");
  };
  makeHeap(D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV, kCpuHeap, false, cpuHeap);
  makeHeap(D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV, kGpuRing, true, gpuHeap);
  makeHeap(D3D12_DESCRIPTOR_HEAP_TYPE_RTV, kRtvHeap, false, rtvHeap);
  makeHeap(D3D12_DESCRIPTOR_HEAP_TYPE_DSV, kDsvHeap, false, dsvHeap);
  cbvInc = device->GetDescriptorHandleIncrementSize(D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV);
  rtvInc = device->GetDescriptorHandleIncrementSize(D3D12_DESCRIPTOR_HEAP_TYPE_RTV);
  dsvInc = device->GetDescriptorHandleIncrementSize(D3D12_DESCRIPTOR_HEAP_TYPE_DSV);

  // empty views for table slots a pass doesn't use
  nullSrv = allocCpu();
  D3D12_SHADER_RESOURCE_VIEW_DESC sd{};
  sd.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
  sd.ViewDimension = D3D12_SRV_DIMENSION_TEXTURE2D;
  sd.Shader4ComponentMapping = D3D12_DEFAULT_SHADER_4_COMPONENT_MAPPING;
  sd.Texture2D.MipLevels = 1;
  device->CreateShaderResourceView(nullptr, &sd, cpu(nullSrv));
  nullUav = allocCpu();
  D3D12_UNORDERED_ACCESS_VIEW_DESC ud{};
  ud.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
  ud.ViewDimension = D3D12_UAV_DIMENSION_TEXTURE2D;
  device->CreateUnorderedAccessView(nullptr, nullptr, &ud, cpu(nullUav));

  // one root signature for every pass: constants, small constants, a table of inputs, a table of outputs
  D3D12_DESCRIPTOR_RANGE1 ranges[2]{};
  ranges[0].RangeType = D3D12_DESCRIPTOR_RANGE_TYPE_SRV;
  ranges[0].NumDescriptors = kSrvTable;
  ranges[0].Flags = D3D12_DESCRIPTOR_RANGE_FLAG_DESCRIPTORS_VOLATILE | D3D12_DESCRIPTOR_RANGE_FLAG_DATA_VOLATILE;
  ranges[1].RangeType = D3D12_DESCRIPTOR_RANGE_TYPE_UAV;
  ranges[1].NumDescriptors = kUavTable;
  ranges[1].Flags = D3D12_DESCRIPTOR_RANGE_FLAG_DESCRIPTORS_VOLATILE | D3D12_DESCRIPTOR_RANGE_FLAG_DATA_VOLATILE;
  D3D12_ROOT_PARAMETER1 params[6]{};
  params[0].ParameterType = D3D12_ROOT_PARAMETER_TYPE_CBV;
  params[0].Descriptor.ShaderRegister = 0;
  params[0].Descriptor.Flags = D3D12_ROOT_DESCRIPTOR_FLAG_DATA_VOLATILE;
  params[1].ParameterType = D3D12_ROOT_PARAMETER_TYPE_32BIT_CONSTANTS;
  params[1].Constants.ShaderRegister = 1;
  params[1].Constants.Num32BitValues = 16;
  params[2].ParameterType = D3D12_ROOT_PARAMETER_TYPE_DESCRIPTOR_TABLE;
  params[2].DescriptorTable = {1, &ranges[0]};
  params[3].ParameterType = D3D12_ROOT_PARAMETER_TYPE_DESCRIPTOR_TABLE;
  params[3].DescriptorTable = {1, &ranges[1]};
  for (int i = 0; i < 2; i++) {
    params[4 + i].ParameterType = D3D12_ROOT_PARAMETER_TYPE_SRV;
    params[4 + i].Descriptor.ShaderRegister = i;
    params[4 + i].Descriptor.RegisterSpace = 1;
    params[4 + i].Descriptor.Flags = D3D12_ROOT_DESCRIPTOR_FLAG_DATA_VOLATILE;
  }
  // s0 linear wrap (painted textures), s1 sky (wraps around, clamps at the poles), s2 point clamp, s3 linear clamp
  D3D12_STATIC_SAMPLER_DESC samplers[4]{};
  const D3D12_TEXTURE_ADDRESS_MODE W = D3D12_TEXTURE_ADDRESS_MODE_WRAP, C = D3D12_TEXTURE_ADDRESS_MODE_CLAMP;
  const D3D12_TEXTURE_ADDRESS_MODE us[4] = {W, W, C, C}, vs[4] = {W, C, C, C};
  for (int i = 0; i < 4; i++) {
    samplers[i].Filter = i == 2 ? D3D12_FILTER_MIN_MAG_MIP_POINT : D3D12_FILTER_MIN_MAG_MIP_LINEAR;
    samplers[i].AddressU = us[i];
    samplers[i].AddressV = vs[i];
    samplers[i].AddressW = C;
    samplers[i].MaxLOD = D3D12_FLOAT32_MAX;
    samplers[i].ShaderRegister = i;
    samplers[i].ShaderVisibility = D3D12_SHADER_VISIBILITY_ALL;
  }
  D3D12_VERSIONED_ROOT_SIGNATURE_DESC rs{};
  rs.Version = D3D_ROOT_SIGNATURE_VERSION_1_1;
  rs.Desc_1_1.NumParameters = 6;
  rs.Desc_1_1.Flags = D3D12_ROOT_SIGNATURE_FLAG_NONE;
  rs.Desc_1_1.pParameters = params;
  rs.Desc_1_1.NumStaticSamplers = 4;
  rs.Desc_1_1.pStaticSamplers = samplers;
  ComPtr<ID3DBlob> blob, err;
  if (FAILED(D3D12SerializeVersionedRootSignature(&rs, &blob, &err))) throw std::runtime_error(err ? (const char*)err->GetBufferPointer() : "root signature");
  check(device->CreateRootSignature(0, blob->GetBufferPointer(), blob->GetBufferSize(), IID_PPV_ARGS(&rootSig)), "CreateRootSignature");

  for (uint32_t i = 0; i < kFrames; i++) {
    auto hp = heap(D3D12_HEAP_TYPE_UPLOAD);
    auto bd = bufferDesc(kCbRing, D3D12_RESOURCE_FLAG_NONE);
    check(device->CreateCommittedResource(&hp, D3D12_HEAP_FLAG_NONE, &bd, D3D12_RESOURCE_STATE_GENERIC_READ, nullptr, IID_PPV_ARGS(&cbRing_[i])), "constant ring");
    D3D12_RANGE none{0, 0};
    cbRing_[i]->Map(0, &none, (void**)&cbMapped_[i]);
  }

  D3D12_QUERY_HEAP_DESC qd{};
  qd.Type = D3D12_QUERY_HEAP_TYPE_TIMESTAMP;
  qd.Count = 2 * kFrames;
  check(device->CreateQueryHeap(&qd, IID_PPV_ARGS(&queries)), "CreateQueryHeap");
  queryReadback = readback(8 * 2 * kFrames);
}

void Gpu::timestamp(uint32_t which) { cl->EndQuery(queries.Get(), D3D12_QUERY_TYPE_TIMESTAMP, frame * 2 + which); }

void Gpu::resolveTimestamps() {
  cl->ResolveQueryData(queries.Get(), D3D12_QUERY_TYPE_TIMESTAMP, frame * 2, 2, queryReadback.get(), frame * 16);
}

bool Gpu::rayTracing() const {
  D3D12_FEATURE_DATA_D3D12_OPTIONS5 o5{};
  device->CheckFeatureSupport(D3D12_FEATURE_D3D12_OPTIONS5, &o5, sizeof o5);
  return o5.RaytracingTier >= D3D12_RAYTRACING_TIER_1_1;
}

uint64_t Gpu::signal() {
  queue->Signal(fence.Get(), ++fenceValue);
  return fenceValue;
}

void Gpu::begin() {
  frame = (frame + 1) % kFrames;
  if (fence->GetCompletedValue() < frameFence[frame]) {
    fence->SetEventOnCompletion(frameFence[frame], fenceEvent);
    WaitForSingleObject(fenceEvent, 2000);
  }
  // what the GPU finished with can go
  uint64_t done = fence->GetCompletedValue();
  std::erase_if(dead_, [&](const Dead& d) { return d.fence <= done; });
  // this slot's last frame is done: read how long it took
  {
    uint64_t* t = nullptr;
    D3D12_RANGE rr{frame * 16, frame * 16 + 16};
    if (frameFence[frame] && SUCCEEDED(queryReadback.r->Map(0, &rr, (void**)&t))) {
      uint64_t freq = 0;
      queue->GetTimestampFrequency(&freq);
      uint64_t a = t[frame * 2], b = t[frame * 2 + 1];
      if (freq && b > a) gpuMs = double(b - a) * 1000.0 / double(freq);
      D3D12_RANGE none{0, 0};
      queryReadback.r->Unmap(0, &none);
    }
  }
  allocators[frame]->Reset();
  cl->Reset(allocators[frame].Get(), nullptr);
  restoreState();
  cbNext_ = 0;
}

void Gpu::restoreState() {
  ID3D12DescriptorHeap* heaps[] = {gpuHeap.Get()};
  cl->SetDescriptorHeaps(1, heaps);
  cl->SetComputeRootSignature(rootSig.Get());
  cl->SetGraphicsRootSignature(rootSig.Get());
}

void Gpu::logDebugMessages() {
  if (!infoQueue) return;
  UINT64 n = infoQueue->GetNumStoredMessages();
  for (UINT64 i = 0; i < n && i < 64; i++) {
    SIZE_T size = 0;
    infoQueue->GetMessage(i, nullptr, &size);
    std::vector<uint8_t> b(size);
    auto* m = reinterpret_cast<D3D12_MESSAGE*>(b.data());
    if (SUCCEEDED(infoQueue->GetMessage(i, m, &size)) && m->Severity <= D3D12_MESSAGE_SEVERITY_WARNING) logLine(std::string("D3D12: ") + m->pDescription);
  }
  infoQueue->ClearStoredMessages();
}

void Gpu::submit() {
  flushBarriers();
  HRESULT closed = cl->Close();
  logDebugMessages();
  check(closed, "Close command list");
  ID3D12CommandList* lists[] = {cl.Get()};
  queue->ExecuteCommandLists(1, lists);
  frameFence[frame] = signal();
}

void Gpu::waitIdle() {
  uint64_t v = signal();
  fence->SetEventOnCompletion(v, fenceEvent);
  WaitForSingleObject(fenceEvent, 5000);
  dead_.clear();
}

int Gpu::allocCpu() {
  if (!cpuFree.empty()) {
    int s = cpuFree.back();
    cpuFree.pop_back();
    return s;
  }
  if (cpuNext >= kCpuHeap) throw std::runtime_error("out of descriptors");
  return (int)cpuNext++;
}
D3D12_CPU_DESCRIPTOR_HANDLE Gpu::cpu(int slot) const {
  auto h = cpuHeap->GetCPUDescriptorHandleForHeapStart();
  h.ptr += size_t(slot) * cbvInc;
  return h;
}
D3D12_CPU_DESCRIPTOR_HANDLE Gpu::rtvHandle(int slot) const {
  auto h = rtvHeap->GetCPUDescriptorHandleForHeapStart();
  h.ptr += size_t(slot) * rtvInc;
  return h;
}
D3D12_CPU_DESCRIPTOR_HANDLE Gpu::dsvHandle(int slot) const {
  auto h = dsvHeap->GetCPUDescriptorHandleForHeapStart();
  h.ptr += size_t(slot) * dsvInc;
  return h;
}

Res Gpu::texture(uint32_t w, uint32_t h, DXGI_FORMAT f, D3D12_RESOURCE_FLAGS flags, const wchar_t* name, uint32_t layers, uint32_t mips, const float* clearColor) {
  Res r;
  D3D12_RESOURCE_DESC d{};
  d.Dimension = D3D12_RESOURCE_DIMENSION_TEXTURE2D;
  d.Width = std::max(1u, w);
  d.Height = std::max(1u, h);
  d.DepthOrArraySize = (UINT16)layers;
  d.MipLevels = (UINT16)mips;
  d.Format = f;
  d.SampleDesc.Count = 1;
  d.Flags = flags;
  D3D12_CLEAR_VALUE clear{};
  clear.Format = f;
  bool rt = flags & D3D12_RESOURCE_FLAG_ALLOW_RENDER_TARGET, ds = flags & D3D12_RESOURCE_FLAG_ALLOW_DEPTH_STENCIL;
  if (ds) clear.DepthStencil.Depth = 1.f;
  else if (clearColor) memcpy(clear.Color, clearColor, 16);
  auto hp = heap(D3D12_HEAP_TYPE_DEFAULT);
  r.state = ds ? D3D12_RESOURCE_STATE_DEPTH_WRITE : D3D12_RESOURCE_STATE_COMMON;
  check(device->CreateCommittedResource(&hp, D3D12_HEAP_FLAG_NONE, &d, r.state, (rt || ds) ? &clear : nullptr, IID_PPV_ARGS(&r.r)), "CreateCommittedResource (texture)");
  if (name) r.r->SetName(name);
  r.format = f;
  r.w = (uint32_t)d.Width;
  r.h = d.Height;
  r.layers = layers;
  r.mips = mips;
  return r;
}

Res Gpu::buffer(uint64_t size, bool uav, const wchar_t* name, uint32_t stride, D3D12_RESOURCE_STATES initial) {
  Res r;
  auto hp = heap(D3D12_HEAP_TYPE_DEFAULT);
  auto d = bufferDesc(alignUp64(size, 256), uav ? D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS : D3D12_RESOURCE_FLAG_NONE);
  check(device->CreateCommittedResource(&hp, D3D12_HEAP_FLAG_NONE, &d, initial, nullptr, IID_PPV_ARGS(&r.r)), "CreateCommittedResource (buffer)");
  if (name) r.r->SetName(name);
  r.state = initial;
  r.size = d.Width;
  (void)stride;
  return r;
}

void Gpu::upload(Res& dst, const void* data, uint64_t size, uint64_t offset) {
  if (!size) return;
  ComPtr<ID3D12Resource> up;
  auto hp = heap(D3D12_HEAP_TYPE_UPLOAD);
  auto d = bufferDesc(size, D3D12_RESOURCE_FLAG_NONE);
  check(device->CreateCommittedResource(&hp, D3D12_HEAP_FLAG_NONE, &d, D3D12_RESOURCE_STATE_GENERIC_READ, nullptr, IID_PPV_ARGS(&up)), "upload buffer");
  void* p;
  D3D12_RANGE none{0, 0};
  up->Map(0, &none, &p);
  memcpy(p, data, size);
  up->Unmap(0, nullptr);
  transition(dst, D3D12_RESOURCE_STATE_COPY_DEST);
  flushBarriers();
  cl->CopyBufferRegion(dst.get(), offset, up.Get(), 0, size);
  keep(up);
}

void Gpu::uploadTexture(Res& dst, const void* data, uint32_t bpp, uint32_t layer, uint32_t mip) {
  uint32_t w = std::max(1u, dst.w >> mip), h = std::max(1u, dst.h >> mip);
  uint32_t pitch = alignUp(w * bpp, D3D12_TEXTURE_DATA_PITCH_ALIGNMENT);
  uint64_t size = uint64_t(pitch) * h;
  ComPtr<ID3D12Resource> up;
  auto hp = heap(D3D12_HEAP_TYPE_UPLOAD);
  auto d = bufferDesc(size, D3D12_RESOURCE_FLAG_NONE);
  check(device->CreateCommittedResource(&hp, D3D12_HEAP_FLAG_NONE, &d, D3D12_RESOURCE_STATE_GENERIC_READ, nullptr, IID_PPV_ARGS(&up)), "texture upload");
  uint8_t* p;
  D3D12_RANGE none{0, 0};
  up->Map(0, &none, (void**)&p);
  for (uint32_t y = 0; y < h; y++) memcpy(p + size_t(y) * pitch, (const uint8_t*)data + size_t(y) * w * bpp, size_t(w) * bpp);
  up->Unmap(0, nullptr);
  transition(dst, D3D12_RESOURCE_STATE_COPY_DEST);
  flushBarriers();
  D3D12_TEXTURE_COPY_LOCATION to{}, from{};
  to.pResource = dst.get();
  to.Type = D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX;
  to.SubresourceIndex = mip + layer * dst.mips;
  from.pResource = up.Get();
  from.Type = D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT;
  from.PlacedFootprint.Footprint = {dst.format, w, h, 1, pitch};
  cl->CopyTextureRegion(&to, 0, 0, 0, &from, nullptr);
  keep(up);
}

Res Gpu::readback(uint64_t size) {
  Res r;
  auto hp = heap(D3D12_HEAP_TYPE_READBACK);
  auto d = bufferDesc(size, D3D12_RESOURCE_FLAG_NONE);
  check(device->CreateCommittedResource(&hp, D3D12_HEAP_FLAG_NONE, &d, D3D12_RESOURCE_STATE_COPY_DEST, nullptr, IID_PPV_ARGS(&r.r)), "readback buffer");
  r.state = D3D12_RESOURCE_STATE_COPY_DEST;
  r.size = size;
  return r;
}

void Gpu::keep(ComPtr<ID3D12Resource> r) { dead_.push_back({fenceValue + 1, std::move(r)}); }

void Gpu::release(Res& r) {
  if (!r.r) return;
  freeViews(r);
  keep(r.r);
  r = Res{};
}

void Gpu::transition(Res& r, D3D12_RESOURCE_STATES s) {
  if (!r.r || r.state == s) return;
  D3D12_RESOURCE_BARRIER b{};
  b.Type = D3D12_RESOURCE_BARRIER_TYPE_TRANSITION;
  b.Transition.pResource = r.get();
  b.Transition.StateBefore = r.state;
  b.Transition.StateAfter = s;
  b.Transition.Subresource = D3D12_RESOURCE_BARRIER_ALL_SUBRESOURCES;
  barriers_.push_back(b);
  r.state = s;
}

void Gpu::uavBarrier(Res& r) {
  D3D12_RESOURCE_BARRIER b{};
  b.Type = D3D12_RESOURCE_BARRIER_TYPE_UAV;
  b.UAV.pResource = r.get();
  barriers_.push_back(b);
}

void Gpu::uavBarrierAll() {
  D3D12_RESOURCE_BARRIER b{};
  b.Type = D3D12_RESOURCE_BARRIER_TYPE_UAV;
  barriers_.push_back(b);
}

void Gpu::flushBarriers() {
  if (barriers_.empty()) return;
  cl->ResourceBarrier((UINT)barriers_.size(), barriers_.data());
  barriers_.clear();
}

int Gpu::srvTex(Res& r, DXGI_FORMAT f, bool array) {
  if (r.srv < 0) r.srv = allocCpu();
  D3D12_SHADER_RESOURCE_VIEW_DESC d{};
  d.Format = f != DXGI_FORMAT_UNKNOWN ? f : (r.format == DXGI_FORMAT_D32_FLOAT ? DXGI_FORMAT_R32_FLOAT : r.format);
  d.Shader4ComponentMapping = D3D12_DEFAULT_SHADER_4_COMPONENT_MAPPING;
  if (array || r.layers > 1) {
    d.ViewDimension = D3D12_SRV_DIMENSION_TEXTURE2DARRAY;
    d.Texture2DArray.MipLevels = r.mips;
    d.Texture2DArray.ArraySize = r.layers;
  } else {
    d.ViewDimension = D3D12_SRV_DIMENSION_TEXTURE2D;
    d.Texture2D.MipLevels = r.mips;
  }
  device->CreateShaderResourceView(r.get(), &d, cpu(r.srv));
  return r.srv;
}

int Gpu::srvBuffer(Res& r, uint32_t stride, uint64_t count) {
  if (r.srv < 0) r.srv = allocCpu();
  D3D12_SHADER_RESOURCE_VIEW_DESC d{};
  d.ViewDimension = D3D12_SRV_DIMENSION_BUFFER;
  d.Shader4ComponentMapping = D3D12_DEFAULT_SHADER_4_COMPONENT_MAPPING;
  d.Buffer.NumElements = (UINT)std::max<uint64_t>(1, count);
  d.Buffer.StructureByteStride = stride;
  device->CreateShaderResourceView(r.get(), &d, cpu(r.srv));
  return r.srv;
}

int Gpu::srvRaw(Res& r) {
  if (r.srv < 0) r.srv = allocCpu();
  D3D12_SHADER_RESOURCE_VIEW_DESC d{};
  d.ViewDimension = D3D12_SRV_DIMENSION_BUFFER;
  d.Format = DXGI_FORMAT_R32_TYPELESS;
  d.Shader4ComponentMapping = D3D12_DEFAULT_SHADER_4_COMPONENT_MAPPING;
  d.Buffer.NumElements = (UINT)(r.size / 4);
  d.Buffer.Flags = D3D12_BUFFER_SRV_FLAG_RAW;
  device->CreateShaderResourceView(r.get(), &d, cpu(r.srv));
  return r.srv;
}

int Gpu::srvAccel(Res& r) {
  if (r.srv < 0) r.srv = allocCpu();
  D3D12_SHADER_RESOURCE_VIEW_DESC d{};
  d.ViewDimension = D3D12_SRV_DIMENSION_RAYTRACING_ACCELERATION_STRUCTURE;
  d.Shader4ComponentMapping = D3D12_DEFAULT_SHADER_4_COMPONENT_MAPPING;
  d.RaytracingAccelerationStructure.Location = r.va();
  device->CreateShaderResourceView(nullptr, &d, cpu(r.srv));
  return r.srv;
}

int Gpu::uavTex(Res& r, DXGI_FORMAT f, uint32_t mip) {
  if (r.uav < 0) r.uav = allocCpu();
  D3D12_UNORDERED_ACCESS_VIEW_DESC d{};
  d.Format = f != DXGI_FORMAT_UNKNOWN ? f : r.format;
  d.ViewDimension = D3D12_UAV_DIMENSION_TEXTURE2D;
  d.Texture2D.MipSlice = mip;
  device->CreateUnorderedAccessView(r.get(), nullptr, &d, cpu(r.uav));
  return r.uav;
}

int Gpu::rtvFor(Res& r) {
  if (r.rtv < 0) {
    if (!rtvFree.empty()) { r.rtv = rtvFree.back(); rtvFree.pop_back(); }
    else r.rtv = (int)rtvNext++;
  }
  device->CreateRenderTargetView(r.get(), nullptr, rtvHandle(r.rtv));
  return r.rtv;
}

int Gpu::dsvFor(Res& r) {
  if (r.dsv < 0) {
    if (!dsvFree.empty()) { r.dsv = dsvFree.back(); dsvFree.pop_back(); }
    else r.dsv = (int)dsvNext++;
  }
  D3D12_DEPTH_STENCIL_VIEW_DESC d{};
  d.Format = DXGI_FORMAT_D32_FLOAT;
  d.ViewDimension = D3D12_DSV_DIMENSION_TEXTURE2D;
  device->CreateDepthStencilView(r.get(), &d, dsvHandle(r.dsv));
  return r.dsv;
}

void Gpu::freeViews(Res& r) {
  if (r.srv >= 0) cpuFree.push_back(r.srv);
  if (r.uav >= 0) cpuFree.push_back(r.uav);
  if (r.rtv >= 0) rtvFree.push_back(r.rtv);
  if (r.dsv >= 0) dsvFree.push_back(r.dsv);
  r.srv = r.uav = r.rtv = r.dsv = -1;
}

D3D12_GPU_DESCRIPTOR_HANDLE Gpu::table(const int* slots, uint32_t n, bool uav) { return table(slots, n, uav ? kUavTable : kSrvTable, uav); }

D3D12_GPU_DESCRIPTOR_HANDLE Gpu::table(const int* slots, uint32_t n, uint32_t count, bool uav) {
  count = std::max(count, 1u);
  if (ringNext + count > kGpuRing) ringNext = 0;
  uint32_t at = ringNext;
  ringNext += count;
  auto dst = gpuHeap->GetCPUDescriptorHandleForHeapStart();
  dst.ptr += size_t(at) * cbvInc;
  for (uint32_t i = 0; i < count; i++) {
    int s = i < n && slots[i] >= 0 ? slots[i] : (uav ? nullUav : nullSrv);
    D3D12_CPU_DESCRIPTOR_HANDLE d = dst;
    d.ptr += size_t(i) * cbvInc;
    device->CopyDescriptorsSimple(1, d, cpu(s), D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV);
  }
  auto g = gpuHeap->GetGPUDescriptorHandleForHeapStart();
  g.ptr += uint64_t(at) * cbvInc;
  return g;
}

void Gpu::bind(bool compute, D3D12_GPU_VIRTUAL_ADDRESS cb, const std::vector<int>& srvs, const std::vector<int>& uavs,
               D3D12_GPU_VIRTUAL_ADDRESS buf0, D3D12_GPU_VIRTUAL_ADDRESS buf1) {
  flushBarriers();
  auto ts = table(srvs.data(), (uint32_t)srvs.size(), false);
  auto tu = table(uavs.data(), (uint32_t)uavs.size(), true);
  // an unused root buffer still needs a valid address
  if (!buf0) buf0 = cbRing_[frame]->GetGPUVirtualAddress();
  if (!buf1) buf1 = cbRing_[frame]->GetGPUVirtualAddress();
  if (compute) {
    cl->SetComputeRootConstantBufferView(0, cb);
    cl->SetComputeRootDescriptorTable(2, ts);
    cl->SetComputeRootDescriptorTable(3, tu);
    cl->SetComputeRootShaderResourceView(4, buf0);
    cl->SetComputeRootShaderResourceView(5, buf1);
  } else {
    cl->SetGraphicsRootConstantBufferView(0, cb);
    cl->SetGraphicsRootDescriptorTable(2, ts);
    cl->SetGraphicsRootDescriptorTable(3, tu);
    cl->SetGraphicsRootShaderResourceView(4, buf0);
    cl->SetGraphicsRootShaderResourceView(5, buf1);
  }
}

void Gpu::rootConstants(bool compute, const uint32_t* v, uint32_t n) {
  if (compute) cl->SetComputeRoot32BitConstants(1, n, v, 0);
  else cl->SetGraphicsRoot32BitConstants(1, n, v, 0);
}

D3D12_GPU_VIRTUAL_ADDRESS Gpu::dynamic(const void* data, size_t size, uint32_t align) {
  size_t at = alignUp64(cbNext_, align);
  if (at + size > kCbRing) throw std::runtime_error("too much data for one frame");
  if (size) memcpy(cbMapped_[frame] + at, data, size);
  cbNext_ = at + std::max<size_t>(size, 16);
  return cbRing_[frame]->GetGPUVirtualAddress() + at;
}

Res Gpu::blas(D3D12_GPU_VIRTUAL_ADDRESS vb, uint32_t vertices, D3D12_GPU_VIRTUAL_ADDRESS ib, uint32_t indices, bool opaque) {
  D3D12_RAYTRACING_GEOMETRY_DESC g{};
  g.Type = D3D12_RAYTRACING_GEOMETRY_TYPE_TRIANGLES;
  g.Flags = opaque ? D3D12_RAYTRACING_GEOMETRY_FLAG_OPAQUE : D3D12_RAYTRACING_GEOMETRY_FLAG_NONE;
  g.Triangles.VertexBuffer = {vb, 32};
  g.Triangles.VertexFormat = DXGI_FORMAT_R32G32B32_FLOAT;
  g.Triangles.VertexCount = vertices;
  g.Triangles.IndexBuffer = ib;
  g.Triangles.IndexCount = indices;
  g.Triangles.IndexFormat = DXGI_FORMAT_R32_UINT;
  D3D12_BUILD_RAYTRACING_ACCELERATION_STRUCTURE_INPUTS in{};
  in.Type = D3D12_RAYTRACING_ACCELERATION_STRUCTURE_TYPE_BOTTOM_LEVEL;
  in.Flags = D3D12_RAYTRACING_ACCELERATION_STRUCTURE_BUILD_FLAG_PREFER_FAST_TRACE;
  in.NumDescs = 1;
  in.DescsLayout = D3D12_ELEMENTS_LAYOUT_ARRAY;
  in.pGeometryDescs = &g;
  D3D12_RAYTRACING_ACCELERATION_STRUCTURE_PREBUILD_INFO info{};
  device->GetRaytracingAccelerationStructurePrebuildInfo(&in, &info);
  Res out = buffer(info.ResultDataMaxSizeInBytes, true, L"BLAS", 0, D3D12_RESOURCE_STATE_RAYTRACING_ACCELERATION_STRUCTURE);
  Res scratch = buffer(info.ScratchDataSizeInBytes, true, L"BLAS scratch");
  transition(scratch, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
  flushBarriers();
  D3D12_BUILD_RAYTRACING_ACCELERATION_STRUCTURE_DESC b{};
  b.Inputs = in;
  b.DestAccelerationStructureData = out.va();
  b.ScratchAccelerationStructureData = scratch.va();
  cl->BuildRaytracingAccelerationStructure(&b, 0, nullptr);
  uavBarrier(out);
  keep(scratch.r);
  return out;
}

void Gpu::tlas(Res& out, Res& scratch, D3D12_GPU_VIRTUAL_ADDRESS instances, uint32_t count) {
  D3D12_BUILD_RAYTRACING_ACCELERATION_STRUCTURE_INPUTS in{};
  in.Type = D3D12_RAYTRACING_ACCELERATION_STRUCTURE_TYPE_TOP_LEVEL;
  in.Flags = D3D12_RAYTRACING_ACCELERATION_STRUCTURE_BUILD_FLAG_PREFER_FAST_BUILD;
  in.NumDescs = count;
  in.DescsLayout = D3D12_ELEMENTS_LAYOUT_ARRAY;
  in.InstanceDescs = instances;
  D3D12_RAYTRACING_ACCELERATION_STRUCTURE_PREBUILD_INFO info{};
  device->GetRaytracingAccelerationStructurePrebuildInfo(&in, &info);
  if (!out || out.size < info.ResultDataMaxSizeInBytes) {
    release(out);
    out = buffer(std::max<uint64_t>(info.ResultDataMaxSizeInBytes * 2, 65536), true, L"TLAS", 0, D3D12_RESOURCE_STATE_RAYTRACING_ACCELERATION_STRUCTURE);
  }
  if (!scratch || scratch.size < info.ScratchDataSizeInBytes) {
    release(scratch);
    scratch = buffer(std::max<uint64_t>(info.ScratchDataSizeInBytes * 2, 65536), true, L"TLAS scratch");
    transition(scratch, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
  }
  flushBarriers();
  D3D12_BUILD_RAYTRACING_ACCELERATION_STRUCTURE_DESC b{};
  b.Inputs = in;
  b.DestAccelerationStructureData = out.va();
  b.ScratchAccelerationStructureData = scratch.va();
  cl->BuildRaytracingAccelerationStructure(&b, 0, nullptr);
  uavBarrier(out);
  flushBarriers();
  srvAccel(out);
}

// keep bytesOf referenced for builds where it isn't used elsewhere
uint32_t formatBytes(DXGI_FORMAT f) { return bytesOf(f); }
