// NVIDIA Streamline: DLSS Super Resolution, Ray Reconstruction, Frame Generation (incl. Multi Frame
// Generation and Dynamic MFG), Reflex and PC Latency markers. Everything here is optional: when the
// NVIDIA files are missing, unsigned, or the graphics card can't do a feature, spark-rt still renders
// with DXR and tells Spark why the feature is off.
#pragma once
#include "common.h"
#include <sl.h>
#include <sl_dlss.h>
#include <sl_dlss_d.h>
#include <sl_dlss_g.h>
#include <sl_reflex.h>
#include <sl_pcl.h>

struct DlssCaps {
  bool streamline = false;  // the interposer loaded and slInit worked
  std::string why;          // why not
  bool sr = false, rr = false, fg = false, dynamic = false;
  uint32_t fgMax = 0;       // the most frames FG can generate per rendered frame (1 = 2x, 5 = 6x)
  std::string srWhy, rrWhy, fgWhy;
  std::string series;       // "RTX 50", "RTX 40", "RTX 30", "RTX 20", or ""
};

class Dlss {
 public:
  // before any D3D12 or DXGI call. dir: the folder with spark-rt.exe and the NVIDIA files
  bool load(const std::wstring& dir);
  bool ready() const { return caps.streamline; }
  // the moment the device exists
  void setDevice(ID3D12Device* device);
  // an interface Streamline hooks becomes its proxy (no change when Streamline isn't running)
  void upgrade(void** iface);
  // once the device and the command queue exist: what this graphics card can do
  void attach(LUID luid, const std::wstring& adapterName);
  // frames shown since the last call (more than one with frame generation)
  uint32_t framesPresented();
  void shutdown();

  // frame generation: the swap chain has to be made again whenever it is turned on or off
  void setFrameGenerationLoaded(bool on);
  bool frameGenerationLoaded() const { return fgLoaded_; }
  void frameGenerationOptions(uint32_t fg, float dynamicTarget);  // fg: 0 off, 2..6 multiplier, 7 dynamic
  void frameGenerationState(uint32_t& presented, std::string& status);

  // a frame
  void beginFrame();  // new frame token, Reflex sleep
  void marker(sl::PCLMarker m);
  sl::FrameToken* token() const { return token_; }
  sl::ViewportHandle viewport{0};

  DlssCaps caps;

 private:
  HMODULE sl_ = nullptr;
  bool fgLoaded_ = false;
  sl::FrameToken* token_ = nullptr;
  uint32_t frame_ = 0;
  uint32_t lastFg_ = 0;
  uint32_t fgPresented_ = 1, fgStatus_ = 0;
};
