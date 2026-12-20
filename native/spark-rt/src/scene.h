// What Spark's 3D engine (three.js, in the page) tells spark-rt to draw. The engine stays in charge
// of physics, scripts, the camera and selection; spark-rt only renders what it is sent.
#pragma once
#include "ipc.h"
#include <unordered_map>

struct Vertex { float p[3]; float n[3]; float uv[2]; };

struct MeshData {
  std::vector<Vertex> vertices;
  std::vector<uint32_t> indices;
};

struct Instance {
  uint32_t mesh = 0, material = 0, object = 0, flags = 0;  // flags: 1 = see-through (glass, transparent), 2 = casts no shadow (light bulbs)
  mat4 world, prevWorld;
};

struct Scene {
  std::unordered_map<uint32_t, MeshData> meshes;
  std::vector<uint32_t> freedMeshes;
  std::vector<float> materials;  // 16 floats each, the same table as the WebGL path tracer
  uint32_t textureCount = 0, textureSize = 0;
  std::vector<uint8_t> textures;
  uint32_t envW = 0, envH = 0;
  std::vector<float> env;
  std::vector<Instance> instances;
  FrameData frame{};
  bool hasFrame = false;
  std::vector<LightData> lights;
  std::vector<OverlayVertex> overlayTris, overlayLines;
  SettingsData settings{0, 1, 5, 0, 1, 0, 0, 0.f, 0};

  // what changed since the renderer last looked
  bool meshesChanged = false, materialsChanged = false, texturesChanged = false, envChanged = false;
  bool instancesChanged = false, settingsChanged = true, overlayChanged = false;
  bool moved = false;  // something moved: the picture can't keep adding up
  bool cut = false;    // most of the objects were replaced (another scene): no history carries over

  // returns false for a message the scene doesn't handle
  bool apply(const Message& m);
  // after a frame was drawn: what is now becomes "last frame" for the motion vectors
  void endFrame() {
    for (auto& x : instances) x.prevWorld = x.world;
    moved = false;
  }
};
