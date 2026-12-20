// Talking to Spark Studio (electron/native.cjs) over stdin/stdout.
// Every message is [u32 byteLength of what follows][u32 type][payload], little-endian.
// The same numbers are in src/sandbox3d/native/protocol.ts.
#pragma once
#include "common.h"
#include <deque>
#include <mutex>
#include <thread>

namespace msg {
// Spark -> spark-rt
enum In : uint32_t {
  Settings = 1,  // SettingsData
  Bounds = 2,    // i32 x, y, w, h (screen pixels), u32 visible, u32 holes, then holes: i32 x, y, w, h, r (window pixels)
  Mesh = 3,      // u32 id, vertices, indices; f32 pos[3v], nrm[3v], uv[2v]; u32 idx[i]
  MeshFree = 4,  // u32 id
  Materials = 5, // u32 n; f32[16 n]
  Textures = 6,  // u32 n, size; rgba8[size * size * n]
  Env = 7,       // u32 w, h; f32 rgba[w * h]
  Instances = 8, // u32 n; per instance: u32 mesh, material, object, flags; f32 matrix[16]
  Frame = 9,     // FrameData, then u32 lights + LightData[], then u32 moves + (u32 index, f32 matrix[16])[]
  Overlay = 10,  // u32 triangleVertices, lineVertices; OverlayVertex[]
  Snapshot = 11, // u32 id
  Quit = 12,
};
// spark-rt -> Spark
enum Out : uint32_t { Json = 1, SnapshotData = 2 };
}  // namespace msg

#pragma pack(push, 4)
struct SettingsData {
  uint32_t lighting;   // 0 real time, 1 ray tracing, 2 path tracing
  uint32_t rtPreset;   // 0 low, 1 medium, 2 high
  uint32_t bounces;    // path tracing bounces
  uint32_t srMode;     // 0 off, 1 quality, 2 balanced, 3 performance, 4 ultra performance, 5 DLAA
  uint32_t rr;         // ray reconstruction on/off
  uint32_t fg;         // 0 off, 2..6 = frames multiplier, 7 dynamic
  uint32_t dlss5;      // not available yet: kept for the protocol
  float dynamicTarget; // 0 = the display's refresh rate
  uint32_t vsync;
};
struct FrameData {
  float camera[16];  // three.js camera.matrixWorld
  float fovY, nearZ, farZ, exposure;
  float background[3]; uint32_t plainBackground;
  float envIntensity;
  float sunDir[3]; float sunColor[3];
  uint32_t fogOn; float fogNear, fogFar; float fogColor[3];
  uint32_t still;    // the engine says nothing moved since the last frame
};
struct LightData { float pos[3]; float radius; float color[3]; float spot; float dir[3]; float cosAngle; };
struct OverlayVertex { float p[3]; uint32_t rgba; };
#pragma pack(pop)

struct Message {
  uint32_t type = 0;
  std::vector<uint8_t> data;
};

class Ipc {
 public:
  void start();
  // everything that came in since the last call
  std::deque<Message> take();
  bool closed() const { return closed_; }
  void sendJson(const std::string& json);
  void send(uint32_t type, const void* data, size_t size, const void* data2 = nullptr, size_t size2 = 0);
  HANDLE wake = nullptr;  // signaled when a message arrives

 private:
  void readLoop();
  std::thread reader_;
  std::mutex inLock_, outLock_;
  std::deque<Message> in_;
  volatile bool closed_ = false;
};

// reads a payload front to back
struct Reader {
  const uint8_t* p;
  const uint8_t* end;
  explicit Reader(const std::vector<uint8_t>& v) : p(v.data()), end(v.data() + v.size()) {}
  bool has(size_t n) const { return size_t(end - p) >= n; }
  template <class T> T get() { T v{}; if (has(sizeof(T))) { memcpy(&v, p, sizeof(T)); p += sizeof(T); } else p = end; return v; }
  const uint8_t* take(size_t n) { if (!has(n)) { p = end; return nullptr; } auto r = p; p += n; return r; }
};
