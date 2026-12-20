// The frame: G-buffer (raster) -> lighting (DXR inline ray queries) -> NVIDIA's denoisers (NRD:
// ReBLUR or ReLAX for the light, SIGMA for the sun's shadow) -> composite (and, while nothing
// moves, the average of the frames so far) -> tone mapping -> handles -> present.
#pragma once
#include "gpu.h"
#include "scene.h"
#include "denoisers.h"
#include <chrono>
#include <unordered_map>

#pragma pack(push, 4)
struct FrameCB {
  mat4 viewProj, invViewProj, viewProjNJ, prevViewProjNJ;
  float camPos[3]; float nearZ;
  float camRight[3]; float farZ;
  float camUp[3]; float tanHalfFov;
  float camFwd[3]; float aspect;
  float sunDir[3]; float sunSize;
  float sunColor[3]; float hasSun;
  float background[3]; float plainBackground;
  float fogColor[3]; float fogOn;
  float fogNear, fogFar, envIntensity, envMips;
  float renderW, renderH, outputW, outputH;
  float jitterX, jitterY, exposure, time;
  uint32_t frameIndex, lighting, preset, bounces;
  uint32_t lightCount, accumulated, spp, materialCount;
  uint32_t textureCount, textureSize, flags, pad0;
};
struct GpuInstance {
  float world[12], prevWorld[12], normalM[12];
  uint32_t material, object, flags, vertexOffset;
  uint32_t indexOffset, pad[3];
};
#pragma pack(pop)
static_assert(sizeof(GpuInstance) == 176, "matches the shaders' Inst");

class Renderer {
 public:
  void init(HWND hwnd);
  void setOutput(uint32_t w, uint32_t h);  // the window's size in pixels
  // draws a frame and presents it; false when there was nothing to draw
  bool render(Scene& s);
  // still adding up a better picture
  bool wantsFrames(const Scene& s) const;
  void snapshot(uint32_t id) { snapshots_.push_back(id); }
  std::string capsJson() const;
  std::string statusJson();
  void shutdown();

  Gpu gpu;
  std::vector<std::pair<uint32_t, std::vector<uint8_t>>> takeSnapshots();

 private:
  struct GpuMesh { uint32_t vertexOffset = 0, indexOffset = 0, vertexCount = 0, indexCount = 0; Res blas; };

  void createPipelines();
  void createSwapchain();
  void releaseSwapchain();
  void configure(const SettingsData& st, bool force);
  void createTargets();
  void uploadScene(Scene& s);
  void uploadMeshes(Scene& s);
  void uploadTextures(Scene& s);
  void uploadEnv(Scene& s);
  void dispatch(ID3D12PipelineState* pso, uint32_t w, uint32_t h, D3D12_GPU_VIRTUAL_ADDRESS cb, const std::vector<int>& srvs,
                const std::vector<int>& uavs, const uint32_t* consts = nullptr, uint32_t nConsts = 0, D3D12_GPU_VIRTUAL_ADDRESS buf0 = 0,
                D3D12_GPU_VIRTUAL_ADDRESS buf1 = 0);
  std::vector<int> sceneSrvs();
  uint32_t sampleCap() const;
  float plainWeight(uint32_t accumulated) const;
  void runDenoisers(const mat4& view, const mat4& proj, float jx, float jy, const float3& sunDir, bool sigma);

  HWND hwnd_ = nullptr;
  ComPtr<IDXGISwapChain4> swap_;
  Res back_[3];
  static constexpr uint32_t kBackBuffers = 3;
  uint32_t outW_ = 0, outH_ = 0, renW_ = 0, renH_ = 0;
  uint32_t targetsRenW_ = 0, targetsRenH_ = 0;
  bool resizePending_ = false;

  ComPtr<ID3D12PipelineState> gbufferPso_, overlayTriPso_, overlayLinePso_;
  ComPtr<ID3D12PipelineState> lightPso_, compositePso_, tonemapPso_;

  // G-buffer
  Res depth_, normalRough_, motion_, id_, base_, nrdNormal_;
  // the light pass's output: NRD's inputs, and what isn't denoised
  Res diffIn_, specIn_, penumbra_, translucency_, sun_, extra_, viewZ_;
  // NRD's output, the averages of still frames, the picture before and after tone mapping
  Res diffOut_, specOut_, shadowOut_, avgDenoised_, avgPlain_, hdr_, ldr_;
  Denoisers nrd_;
  uint32_t nrdFrame_ = 0;
  bool nrdReady_ = false, nrdRestart_ = true;
  mat4 nrdView_, nrdProj_;  // the camera when NRD last ran
  float nrdJitter_[2] = {};
  std::chrono::steady_clock::time_point nrdLast_{};

  // the scene on the GPU
  std::unordered_map<uint32_t, GpuMesh> meshes_;
  Res vpool_, ipool_, materials_, maps_, env_, tlas_, tlasScratch_;
  uint32_t materialCount_ = 0, textureCount_ = 0, textureSize_ = 1, envMips_ = 1;
  std::vector<GpuInstance> gpuInstances_;
  std::vector<uint32_t> drawMesh_;  // per uploaded instance: its mesh

  // settings in effect
  SettingsData settings_{};
  bool configured_ = false;
  bool reset_ = true;

  mat4 prevViewProj_;
  float3 lastCamPos_{}, lastCamFwd_{0, 0, -1};
  float lastFov_ = 0;
  bool havePrev_ = false;
  uint32_t frameIndex_ = 0, accumulated_ = 0;
  std::vector<uint32_t> snapshots_;
  std::vector<std::pair<uint32_t, std::vector<uint8_t>>> snapshotData_;

  // numbers for the HUD
  std::chrono::steady_clock::time_point statSince_ = std::chrono::steady_clock::now();
  uint32_t statFrames_ = 0;
  double fps_ = 0;
};
