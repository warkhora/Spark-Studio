#include "denoisers.h"

namespace {
DXGI_FORMAT dxgi(nrd::Format f) {
  using F = nrd::Format;
  switch (f) {
    case F::R8_UNORM: return DXGI_FORMAT_R8_UNORM;
    case F::R8_SNORM: return DXGI_FORMAT_R8_SNORM;
    case F::R8_UINT: return DXGI_FORMAT_R8_UINT;
    case F::R8_SINT: return DXGI_FORMAT_R8_SINT;
    case F::RG8_UNORM: return DXGI_FORMAT_R8G8_UNORM;
    case F::RG8_SNORM: return DXGI_FORMAT_R8G8_SNORM;
    case F::RG8_UINT: return DXGI_FORMAT_R8G8_UINT;
    case F::RG8_SINT: return DXGI_FORMAT_R8G8_SINT;
    case F::RGBA8_UNORM: return DXGI_FORMAT_R8G8B8A8_UNORM;
    case F::RGBA8_SNORM: return DXGI_FORMAT_R8G8B8A8_SNORM;
    case F::RGBA8_UINT: return DXGI_FORMAT_R8G8B8A8_UINT;
    case F::RGBA8_SINT: return DXGI_FORMAT_R8G8B8A8_SINT;
    case F::RGBA8_SRGB: return DXGI_FORMAT_R8G8B8A8_UNORM_SRGB;
    case F::R16_UNORM: return DXGI_FORMAT_R16_UNORM;
    case F::R16_SNORM: return DXGI_FORMAT_R16_SNORM;
    case F::R16_UINT: return DXGI_FORMAT_R16_UINT;
    case F::R16_SINT: return DXGI_FORMAT_R16_SINT;
    case F::R16_SFLOAT: return DXGI_FORMAT_R16_FLOAT;
    case F::RG16_UNORM: return DXGI_FORMAT_R16G16_UNORM;
    case F::RG16_SNORM: return DXGI_FORMAT_R16G16_SNORM;
    case F::RG16_UINT: return DXGI_FORMAT_R16G16_UINT;
    case F::RG16_SINT: return DXGI_FORMAT_R16G16_SINT;
    case F::RG16_SFLOAT: return DXGI_FORMAT_R16G16_FLOAT;
    case F::RGBA16_UNORM: return DXGI_FORMAT_R16G16B16A16_UNORM;
    case F::RGBA16_SNORM: return DXGI_FORMAT_R16G16B16A16_SNORM;
    case F::RGBA16_UINT: return DXGI_FORMAT_R16G16B16A16_UINT;
    case F::RGBA16_SINT: return DXGI_FORMAT_R16G16B16A16_SINT;
    case F::RGBA16_SFLOAT: return DXGI_FORMAT_R16G16B16A16_FLOAT;
    case F::R32_UINT: return DXGI_FORMAT_R32_UINT;
    case F::R32_SINT: return DXGI_FORMAT_R32_SINT;
    case F::R32_SFLOAT: return DXGI_FORMAT_R32_FLOAT;
    case F::RG32_UINT: return DXGI_FORMAT_R32G32_UINT;
    case F::RG32_SINT: return DXGI_FORMAT_R32G32_SINT;
    case F::RG32_SFLOAT: return DXGI_FORMAT_R32G32_FLOAT;
    case F::RGB32_UINT: return DXGI_FORMAT_R32G32B32_UINT;
    case F::RGB32_SINT: return DXGI_FORMAT_R32G32B32_SINT;
    case F::RGB32_SFLOAT: return DXGI_FORMAT_R32G32B32_FLOAT;
    case F::RGBA32_UINT: return DXGI_FORMAT_R32G32B32A32_UINT;
    case F::RGBA32_SINT: return DXGI_FORMAT_R32G32B32A32_SINT;
    case F::RGBA32_SFLOAT: return DXGI_FORMAT_R32G32B32A32_FLOAT;
    case F::R10_G10_B10_A2_UNORM: return DXGI_FORMAT_R10G10B10A2_UNORM;
    case F::R10_G10_B10_A2_UINT: return DXGI_FORMAT_R10G10B10A2_UINT;
    case F::R11_G11_B10_UFLOAT: return DXGI_FORMAT_R11G11B10_FLOAT;
    case F::R9_G9_B9_E5_UFLOAT: return DXGI_FORMAT_R9G9B9E5_SHAREDEXP;
    default: return DXGI_FORMAT_UNKNOWN;
  }
}
}  // namespace

void Denoisers::init(Gpu& gpu) {
  const nrd::DenoiserDesc list[] = {
      {kReblur, nrd::Denoiser::REBLUR_DIFFUSE_SPECULAR},
      {kRelax, nrd::Denoiser::RELAX_DIFFUSE_SPECULAR},
      {kSigma, nrd::Denoiser::SIGMA_SHADOW_TRANSLUCENCY},
  };
  nrd::InstanceCreationDesc c{};
  c.denoisers = list;
  c.denoisersNum = (uint32_t)std::size(list);
  if (nrd::CreateInstance(c, inst_) != nrd::Result::SUCCESS || !inst_) throw std::runtime_error("NVIDIA's denoisers (NRD) couldn't start");
  const nrd::InstanceDesc& d = *nrd::GetInstanceDesc(*inst_);

  // one root signature for every NRD pass, as NRD suggests: its constants straight from memory,
  // its two samplers built in, a table of inputs and a table of outputs as big as the biggest pass needs
  texMax_ = std::max(1u, d.descriptorPoolDesc.perSetTexturesMaxNum);
  uavMax_ = std::max(1u, d.descriptorPoolDesc.perSetStorageTexturesMaxNum);
  for (uint32_t i = 0; i < d.pipelinesNum; i++) {
    uint32_t t = 0, u = 0;
    for (uint32_t k = 0; k < d.pipelines[i].resourceRangesNum; k++) {
      auto& r = d.pipelines[i].resourceRanges[k];
      (r.descriptorType == nrd::DescriptorType::TEXTURE ? t : u) += r.descriptorsNum;
    }
    texMax_ = std::max(texMax_, t);
    uavMax_ = std::max(uavMax_, u);
  }
  D3D12_DESCRIPTOR_RANGE1 ranges[2]{};
  ranges[0].RangeType = D3D12_DESCRIPTOR_RANGE_TYPE_SRV;
  ranges[0].NumDescriptors = texMax_;
  ranges[0].BaseShaderRegister = d.resourcesBaseRegisterIndex;
  ranges[0].RegisterSpace = d.resourcesSpaceIndex;
  ranges[0].Flags = D3D12_DESCRIPTOR_RANGE_FLAG_DESCRIPTORS_VOLATILE | D3D12_DESCRIPTOR_RANGE_FLAG_DATA_VOLATILE;
  ranges[1] = ranges[0];
  ranges[1].RangeType = D3D12_DESCRIPTOR_RANGE_TYPE_UAV;
  ranges[1].NumDescriptors = uavMax_;
  D3D12_ROOT_PARAMETER1 params[3]{};
  params[0].ParameterType = D3D12_ROOT_PARAMETER_TYPE_CBV;
  params[0].Descriptor.ShaderRegister = d.constantBufferRegisterIndex;
  params[0].Descriptor.RegisterSpace = d.constantBufferAndSamplersSpaceIndex;
  params[0].Descriptor.Flags = D3D12_ROOT_DESCRIPTOR_FLAG_DATA_VOLATILE;
  params[1].ParameterType = D3D12_ROOT_PARAMETER_TYPE_DESCRIPTOR_TABLE;
  params[1].DescriptorTable = {1, &ranges[0]};
  params[2].ParameterType = D3D12_ROOT_PARAMETER_TYPE_DESCRIPTOR_TABLE;
  params[2].DescriptorTable = {1, &ranges[1]};
  std::vector<D3D12_STATIC_SAMPLER_DESC> samplers(d.samplersNum);
  for (uint32_t i = 0; i < d.samplersNum; i++) {
    auto& s = samplers[i];
    s.Filter = d.samplers[i] == nrd::Sampler::LINEAR_CLAMP ? D3D12_FILTER_MIN_MAG_MIP_LINEAR : D3D12_FILTER_MIN_MAG_MIP_POINT;
    s.AddressU = s.AddressV = s.AddressW = D3D12_TEXTURE_ADDRESS_MODE_CLAMP;
    s.MaxLOD = D3D12_FLOAT32_MAX;
    s.ShaderRegister = d.samplersBaseRegisterIndex + i;
    s.RegisterSpace = d.constantBufferAndSamplersSpaceIndex;
    s.ShaderVisibility = D3D12_SHADER_VISIBILITY_ALL;
  }
  D3D12_VERSIONED_ROOT_SIGNATURE_DESC rs{};
  rs.Version = D3D_ROOT_SIGNATURE_VERSION_1_1;
  rs.Desc_1_1.NumParameters = 3;
  rs.Desc_1_1.pParameters = params;
  rs.Desc_1_1.NumStaticSamplers = (UINT)samplers.size();
  rs.Desc_1_1.pStaticSamplers = samplers.data();
  ComPtr<ID3DBlob> blob, err;
  if (FAILED(D3D12SerializeVersionedRootSignature(&rs, &blob, &err)))
    throw std::runtime_error(err ? (const char*)err->GetBufferPointer() : "NRD root signature");
  check(gpu.device->CreateRootSignature(0, blob->GetBufferPointer(), blob->GetBufferSize(), IID_PPV_ARGS(&rs_)), "NRD root signature");

  psos_.resize(d.pipelinesNum);
  for (uint32_t i = 0; i < d.pipelinesNum; i++) {
    const auto& cs = d.pipelines[i].computeShaderDXIL;
    if (!cs.bytecode || !cs.size) throw std::runtime_error("NRD was built without its DXIL shaders");
    D3D12_COMPUTE_PIPELINE_STATE_DESC p{};
    p.pRootSignature = rs_.Get();
    p.CS = {cs.bytecode, (SIZE_T)cs.size};
    check(gpu.device->CreateComputePipelineState(&p, IID_PPV_ARGS(&psos_[i])), d.pipelines[i].shaderIdentifier);
  }
}

void Denoisers::resize(Gpu& gpu, uint32_t w, uint32_t h) {
  if (!inst_ || (w == w_ && h == h_)) return;
  for (auto& r : permanent_) gpu.release(r);
  for (auto& r : transient_) gpu.release(r);
  permanent_.clear();
  transient_.clear();
  const nrd::InstanceDesc& d = *nrd::GetInstanceDesc(*inst_);
  auto make = [&](const nrd::TextureDesc& t, const wchar_t* name) {
    uint32_t f = std::max<uint32_t>(1, t.downsampleFactor);
    Res r = gpu.texture((w + f - 1) / f, (h + f - 1) / f, dxgi(t.format), D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS, name);
    gpu.srvTex(r);
    gpu.uavTex(r);
    return r;
  };
  for (uint32_t i = 0; i < d.permanentPoolSize; i++) permanent_.push_back(make(d.permanentPool[i], L"NRD history"));
  for (uint32_t i = 0; i < d.transientPoolSize; i++) transient_.push_back(make(d.transientPool[i], L"NRD scratch"));
  w_ = w;
  h_ = h;
}

void Denoisers::settings(nrd::Identifier id, const void* s) {
  if (inst_) nrd::SetDenoiserSettings(*inst_, id, s);
}

void Denoisers::run(Gpu& gpu, const nrd::CommonSettings& common, const nrd::Identifier* ids, uint32_t n) {
  if (!inst_ || !n) return;
  if (nrd::SetCommonSettings(*inst_, common) != nrd::Result::SUCCESS) {
    if (!warned_) logLine("NRD refused this frame's camera settings");
    warned_ = true;
    return;
  }
  const nrd::DispatchDesc* list = nullptr;
  uint32_t count = 0;
  if (nrd::GetComputeDispatches(*inst_, ids, n, list, count) != nrd::Result::SUCCESS) return;
  const nrd::InstanceDesc& d = *nrd::GetInstanceDesc(*inst_);

  gpu.cl->SetComputeRootSignature(rs_.Get());
  D3D12_GPU_VIRTUAL_ADDRESS cb = 0;
  std::vector<int> srvs, uavs;
  for (uint32_t i = 0; i < count; i++) {
    const nrd::DispatchDesc& x = list[i];
    const nrd::PipelineDesc& p = d.pipelines[x.pipelineIndex];
    srvs.clear();
    uavs.clear();
    bool ok = true;
    for (uint32_t k = 0; k < x.resourcesNum; k++) {
      const nrd::ResourceDesc& r = x.resources[k];
      Res* res = r.type == nrd::ResourceType::TRANSIENT_POOL   ? (r.indexInPool < transient_.size() ? &transient_[r.indexInPool] : nullptr)
                 : r.type == nrd::ResourceType::PERMANENT_POOL ? (r.indexInPool < permanent_.size() ? &permanent_[r.indexInPool] : nullptr)
                                                               : user_[(size_t)r.type];
      if (!res || !*res) {
        if (!warned_) logLine(std::string("NRD needs a texture spark-rt didn't give it: ") + nrd::GetResourceTypeString(r.type));
        warned_ = true;
        ok = false;
        break;
      }
      if (r.descriptorType == nrd::DescriptorType::TEXTURE) {
        gpu.transition(*res, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
        srvs.push_back(res->srv);
      } else {
        gpu.transition(*res, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
        uavs.push_back(res->uav);
      }
    }
    if (!ok) continue;
    // a pass reads what the one before it wrote
    gpu.uavBarrierAll();
    gpu.flushBarriers();
    if (x.constantBufferDataSize && (!x.constantBufferDataMatchesPreviousDispatch || !cb))
      cb = gpu.dynamic(x.constantBufferData, x.constantBufferDataSize, 256);
    if (p.hasConstantData && cb) gpu.cl->SetComputeRootConstantBufferView(0, cb);
    gpu.cl->SetComputeRootDescriptorTable(1, gpu.table(srvs.data(), (uint32_t)srvs.size(), texMax_, false));
    gpu.cl->SetComputeRootDescriptorTable(2, gpu.table(uavs.data(), (uint32_t)uavs.size(), uavMax_, true));
    gpu.cl->SetPipelineState(psos_[x.pipelineIndex].Get());
    gpu.cl->Dispatch(x.gridWidth, x.gridHeight, 1);
  }
  gpu.uavBarrierAll();
  gpu.flushBarriers();
  gpu.restoreState();
}

void Denoisers::shutdown(Gpu& gpu) {
  for (auto& r : permanent_) gpu.release(r);
  for (auto& r : transient_) gpu.release(r);
  permanent_.clear();
  transient_.clear();
  psos_.clear();
  rs_.Reset();
  if (inst_) nrd::DestroyInstance(*inst_);
  inst_ = nullptr;
  w_ = h_ = 0;
}

std::string Denoisers::version() const {
  const nrd::LibraryDesc* l = nrd::GetLibraryDesc();
  return l ? std::to_string(l->versionMajor) + "." + std::to_string(l->versionMinor) + "." + std::to_string(l->versionBuild) : "";
}
