#include "dlss.h"
#include <sl_helpers.h>
#include <sl_security.h>  // defines functions: this is the only file that includes it

namespace {
// Spark Studio's Streamline project id (a fixed GUID that names this app to NVIDIA's runtime)
constexpr const char* kProjectId = "7d3c51a2-94e8-4b6f-a0c3-2e9f6d184b57";

std::string reason(sl::Result r) {
  switch (r) {
    case sl::Result::eErrorDriverOutOfDate: return "Update the NVIDIA graphics driver to use this";
    case sl::Result::eErrorOSOutOfDate: return "Needs a newer version of Windows";
    case sl::Result::eErrorOSDisabledHWS: return "Turn on Hardware-accelerated GPU scheduling in Windows graphics settings";
    case sl::Result::eErrorNoSupportedAdapterFound:
    case sl::Result::eErrorAdapterNotSupported: return "This graphics card doesn't support it";
    case sl::Result::eErrorFeatureMissing:
    case sl::Result::eErrorFeatureFailedToLoad: return "The NVIDIA runtime file for it is missing";
    case sl::Result::eErrorFeatureNotSupported: return "Not supported on this graphics card";
    default: return std::string("Not available (") + sl::getResultAsStr(r) + ")";
  }
}

void slLog(sl::LogType type, const char* text) {
  static const bool debug = getenv("SPARK_RT_DEBUG") != nullptr;
  // Streamline warns a lot in normal use (an idle scene with frame generation: every frame); errors only, unless debugging
  if (type != sl::LogType::eError && !debug) return;
  std::string s = text ? text : "";
  while (!s.empty() && (s.back() == '\n' || s.back() == '\r')) s.pop_back();
  logLine(std::string("streamline: ") + s);
}

std::string seriesOf(const std::wstring& name) {
  std::string n = narrow(name);
  auto has = [&](const char* s) { return n.find(s) != std::string::npos; };
  if (!has("NVIDIA")) return "";
  for (const char* s : {"RTX 50", "RTX 40", "RTX 30", "RTX 20"}) {
    if (has(s)) return s;
  }
  // laptop and workstation names: "RTX 5070 Laptop", "RTX PRO 6000 Blackwell", "RTX 4000 Ada"
  if (has("Blackwell")) return "RTX 50";
  if (has("Ada")) return "RTX 40";
  return "";
}
}  // namespace

bool Dlss::load(const std::wstring& dir) {
  std::wstring path = dir + L"\\sl.interposer.dll";
  if (GetFileAttributesW(path.c_str()) == INVALID_FILE_ATTRIBUTES) {
    caps.why = "NVIDIA Streamline files aren't installed next to spark-rt";
    return false;
  }
  // only ever run NVIDIA's own, signed interposer
  if (!sl::security::verifyEmbeddedSignature(path.c_str())) {
    caps.why = "sl.interposer.dll isn't signed by NVIDIA";
    return false;
  }
  sl_ = LoadLibraryW(path.c_str());
  if (!sl_) {
    caps.why = "sl.interposer.dll didn't load";
    return false;
  }

  static const sl::Feature features[] = {sl::kFeatureDLSS, sl::kFeatureDLSS_RR, sl::kFeatureDLSS_G, sl::kFeatureReflex, sl::kFeaturePCL};
  static std::wstring pluginDir;
  pluginDir = dir;
  static const wchar_t* paths[1];
  paths[0] = pluginDir.c_str();
  sl::Preferences pref{};
  pref.showConsole = false;
  pref.logLevel = getenv("SPARK_RT_DEBUG") ? sl::LogLevel::eVerbose : sl::LogLevel::eDefault;
  pref.pathsToPlugins = paths;
  pref.numPathsToPlugins = 1;
  pref.logMessageCallback = &slLog;
  // no over-the-air updates: Spark runs exactly the NVIDIA files it ships. Manual hooking: Streamline
  // proxies only what it needs (see Gpu::init), as NVIDIA recommends
  pref.flags = sl::PreferenceFlags::eDisableCLStateTracking | sl::PreferenceFlags::eUseFrameBasedResourceTagging | sl::PreferenceFlags::eUseManualHooking;
  pref.featuresToLoad = features;
  pref.numFeaturesToLoad = (uint32_t)std::size(features);
  pref.engine = sl::EngineType::eCustom;
  pref.engineVersion = "8.0.0";
  pref.projectId = kProjectId;
  pref.renderAPI = sl::RenderAPI::eD3D12;
  sl::Result r = slInit(pref, sl::kSDKVersion);
  if (r != sl::Result::eOk) {
    caps.why = std::string("NVIDIA Streamline didn't start (") + sl::getResultAsStr(r) + ")";
    return false;
  }
  caps.streamline = true;
  return true;
}

void Dlss::setDevice(ID3D12Device* device) {
  if (!caps.streamline) return;
  sl::Result r = slSetD3DDevice(device);
  if (r != sl::Result::eOk) {
    caps.streamline = false;
    caps.why = std::string("NVIDIA Streamline didn't accept the device (") + sl::getResultAsStr(r) + ")";
  }
}

void Dlss::upgrade(void** iface) {
  if (caps.streamline) slUpgradeInterface(iface);
}

void Dlss::attach(LUID luid, const std::wstring& adapterName) {
  caps.series = seriesOf(adapterName);
  if (!caps.streamline) {
    caps.srWhy = caps.rrWhy = caps.fgWhy = caps.why;
    return;
  }
  sl::AdapterInfo info{};
  info.deviceLUID = reinterpret_cast<uint8_t*>(&luid);
  info.deviceLUIDSizeInBytes = sizeof(LUID);
  auto test = [&](sl::Feature f, bool& on, std::string& why) {
    sl::Result r = slIsFeatureSupported(f, info);
    on = r == sl::Result::eOk;
    if (!on) why = reason(r);
  };
  test(sl::kFeatureDLSS, caps.sr, caps.srWhy);
  test(sl::kFeatureDLSS_RR, caps.rr, caps.rrWhy);
  test(sl::kFeatureDLSS_G, caps.fg, caps.fgWhy);
  if (caps.fg) {
    sl::DLSSGState st{};
    sl::DLSSGOptions o{};
    if (slDLSSGGetState(viewport, st, &o) == sl::Result::eOk) {
      caps.fgMax = std::max(1u, st.numFramesToGenerateMax);
      caps.dynamic = st.bIsDynamicMFGSupported == sl::Boolean::eTrue;
    } else {
      caps.fgMax = 1;
    }
  }
  // Reflex is required for frame generation and keeps latency low either way
  sl::ReflexOptions ro{};
  ro.mode = sl::ReflexMode::eLowLatency;
  slReflexSetOptions(ro);
  // frame generation stays unloaded until it's turned on, so the swap chain isn't proxied for nothing
  slSetFeatureLoaded(sl::kFeatureDLSS_G, false);
  fgLoaded_ = false;
}

void Dlss::setFrameGenerationLoaded(bool on) {
  if (!caps.fg || on == fgLoaded_) return;
  slSetFeatureLoaded(sl::kFeatureDLSS_G, on);
  fgLoaded_ = on;
}

void Dlss::frameGenerationOptions(uint32_t fg, float dynamicTarget) {
  if (!caps.fg || !fgLoaded_) return;
  sl::DLSSGOptions o{};
  if (fg == 0) {
    o.mode = sl::DLSSGMode::eOff;
  } else if (fg == 7 && caps.dynamic) {
    o.mode = sl::DLSSGMode::eDynamic;
    o.numFramesToGenerate = caps.fgMax;  // the most it may use
    o.dynamicTargetFrameRate = dynamicTarget;  // 0: the display's refresh rate
  } else {
    o.mode = sl::DLSSGMode::eOn;
    o.numFramesToGenerate = std::clamp(fg == 7 ? caps.fgMax : fg - 1, 1u, caps.fgMax);
  }
  slDLSSGSetOptions(viewport, o);
  lastFg_ = fg;
}

uint32_t Dlss::framesPresented() {
  fgPresented_ = 1;
  if (!caps.fg || !fgLoaded_ || !lastFg_) return 1;
  sl::DLSSGState st{};
  if (slDLSSGGetState(viewport, st, nullptr) != sl::Result::eOk) return 1;
  fgStatus_ = (uint32_t)st.status;
  fgPresented_ = st.numFramesActuallyPresented;
  static int dbg = 0;
  if (getenv("SPARK_RT_DEBUG") && ++dbg % 300 == 0)
    logLine("fg state: presented " + std::to_string(st.numFramesActuallyPresented) + " status " + std::to_string((uint32_t)st.status) + " max " +
            std::to_string(st.numFramesToGenerateMax) + " vram " + std::to_string(st.estimatedVRAMUsageInBytes) + " lastFg " + std::to_string(lastFg_));
  return st.numFramesActuallyPresented;
}

void Dlss::frameGenerationState(uint32_t& presented, std::string& status) {
  presented = 1;
  status.clear();
  if (!caps.fg || !fgLoaded_ || !lastFg_) return;
  presented = std::max(1u, fgPresented_);
  sl::DLSSGState st{};
  st.status = (sl::DLSSGStatus)fgStatus_;
  if (st.status != sl::DLSSGStatus::eOk) {
    uint32_t s = (uint32_t)st.status;
    if (s & (uint32_t)sl::DLSSGStatus::eFailResolutionTooLow) status = "the viewport is too small for frame generation";
    else if (s & (uint32_t)sl::DLSSGStatus::eFailReflexNotDetectedAtRuntime) status = "Reflex wasn't detected";
    else status = "frame generation paused (" + std::to_string(s) + ")";
  }
}

void Dlss::beginFrame() {
  if (!caps.streamline) return;
  frame_++;
  if (slGetNewFrameToken(token_, &frame_) != sl::Result::eOk) {
    token_ = nullptr;
    return;
  }
  slReflexSleep(*token_);
}

void Dlss::marker(sl::PCLMarker m) {
  if (caps.streamline && token_) slPCLSetMarker(m, *token_);
}

void Dlss::shutdown() {
  if (caps.streamline) slShutdown();
  caps.streamline = false;
}
