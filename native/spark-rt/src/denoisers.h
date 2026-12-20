// NVIDIA Real-Time Denoisers (NRD 4.18), run on spark-rt's own D3D12 device without NRI: NRD
// gives its compute passes (DXIL built into the library), the textures it keeps between frames
// and each frame's list of dispatches; this makes the pipelines and textures and records them.
//   ReBLUR (diffuse + specular)  ray traced lighting
//   ReLAX (diffuse + specular)   path traced lighting
//   SIGMA (shadow + translucency) the sun's shadow, in both
#pragma once
#include "gpu.h"
#include <NRD.h>

class Denoisers {
 public:
  static constexpr nrd::Identifier kReblur = 1, kRelax = 2, kSigma = 3;

  void init(Gpu& gpu);
  // NRD's own textures for this render size (they start over: the caller resets the history)
  void resize(Gpu& gpu, uint32_t w, uint32_t h);
  void shutdown(Gpu& gpu);
  // spark-rt's textures for NRD's inputs and outputs, by NRD's resource type
  void bind(nrd::ResourceType t, Res* r) { user_[(size_t)t] = r; }
  // records the passes of these denoisers for this frame, then gives the command list back as it was
  void run(Gpu& gpu, const nrd::CommonSettings& common, const nrd::Identifier* ids, uint32_t n);
  void settings(nrd::Identifier id, const void* s);
  std::string version() const;

 private:
  nrd::Instance* inst_ = nullptr;
  ComPtr<ID3D12RootSignature> rs_;
  std::vector<ComPtr<ID3D12PipelineState>> psos_;
  std::vector<Res> permanent_, transient_;
  Res* user_[(size_t)nrd::ResourceType::MAX_NUM] = {};
  uint32_t texMax_ = 1, uavMax_ = 1, w_ = 0, h_ = 0;
  bool warned_ = false;
};
