#include "scene.h"

bool Scene::apply(const Message& m) {
  Reader r(m.data);
  switch (m.type) {
    case msg::Settings: {
      if (r.has(sizeof(SettingsData))) settings = r.get<SettingsData>();
      settingsChanged = true;
      moved = true;
      return true;
    }
    case msg::Mesh: {
      uint32_t id = r.get<uint32_t>(), nv = r.get<uint32_t>(), ni = r.get<uint32_t>();
      if (nv > (16u << 20) || ni > (64u << 20)) return true;
      auto pos = reinterpret_cast<const float*>(r.take(size_t(nv) * 12));
      auto nrm = reinterpret_cast<const float*>(r.take(size_t(nv) * 12));
      auto uv = reinterpret_cast<const float*>(r.take(size_t(nv) * 8));
      auto idx = reinterpret_cast<const uint32_t*>(r.take(size_t(ni) * 4));
      if (!pos || !nrm || !uv || (ni && !idx)) return true;
      MeshData d;
      d.vertices.resize(nv);
      for (uint32_t i = 0; i < nv; i++) {
        memcpy(d.vertices[i].p, pos + i * 3, 12);
        memcpy(d.vertices[i].n, nrm + i * 3, 12);
        memcpy(d.vertices[i].uv, uv + i * 2, 8);
      }
      if (ni) d.indices.assign(idx, idx + ni);
      else for (uint32_t i = 0; i < nv; i++) d.indices.push_back(i);
      for (auto i : d.indices)
        if (i >= nv) return true;  // broken: ignore it
      meshes[id] = std::move(d);
      meshesChanged = moved = true;
      return true;
    }
    case msg::MeshFree: {
      uint32_t id = r.get<uint32_t>();
      if (meshes.erase(id)) {
        freedMeshes.push_back(id);
        meshesChanged = moved = true;
      }
      return true;
    }
    case msg::Materials: {
      uint32_t n = r.get<uint32_t>();
      auto p = reinterpret_cast<const float*>(r.take(size_t(n) * 64));
      if (!p) return true;
      materials.assign(p, p + size_t(n) * 16);
      materialsChanged = moved = true;
      return true;
    }
    case msg::Textures: {
      uint32_t n = r.get<uint32_t>(), size = r.get<uint32_t>();
      auto p = r.take(size_t(n) * size * size * 4);
      if (!p || size > 4096) return true;
      textureCount = n;
      textureSize = size;
      textures.assign(p, p + size_t(n) * size * size * 4);
      texturesChanged = moved = true;
      return true;
    }
    case msg::Env: {
      uint32_t w = r.get<uint32_t>(), h = r.get<uint32_t>();
      auto p = reinterpret_cast<const float*>(r.take(size_t(w) * h * 16));
      if (!p || w > 8192 || h > 8192) return true;
      envW = w;
      envH = h;
      env.assign(p, p + size_t(w) * h * 4);
      envChanged = moved = true;
      return true;
    }
    case msg::Instances: {
      uint32_t n = r.get<uint32_t>();
      std::vector<Instance> next(n);
      uint32_t kept = 0;
      for (uint32_t i = 0; i < n; i++) {
        next[i].mesh = r.get<uint32_t>();
        next[i].material = r.get<uint32_t>();
        next[i].object = r.get<uint32_t>();
        next[i].flags = r.get<uint32_t>();
        auto e = reinterpret_cast<const float*>(r.take(64));
        if (!e) return true;
        next[i].world = mat4::from(e);
        // keep last frame's place for objects that were there, so motion vectors stay right
        bool same = i < instances.size() && instances[i].object == next[i].object;
        next[i].prevWorld = same ? instances[i].world : next[i].world;
        kept += same ? 1 : 0;
      }
      if (kept * 2 < n) cut = true;
      instances = std::move(next);
      instancesChanged = moved = true;
      return true;
    }
    case msg::Frame: {
      if (!r.has(sizeof(FrameData))) return true;
      FrameData f = r.get<FrameData>();
      if (hasFrame && memcmp(f.camera, frame.camera, 64)) moved = true;
      if (hasFrame && (f.fovY != frame.fovY || f.exposure != frame.exposure || memcmp(f.sunDir, frame.sunDir, 24) || memcmp(f.background, frame.background, 12))) moved = true;
      frame = f;
      hasFrame = true;
      uint32_t nl = r.get<uint32_t>();
      std::vector<LightData> l(std::min(nl, 64u));
      for (auto& x : l) x = r.get<LightData>();
      for (uint32_t i = (uint32_t)l.size(); i < nl; i++) r.get<LightData>();
      if (l.size() != lights.size() || (l.size() && memcmp(l.data(), lights.data(), l.size() * sizeof(LightData)))) moved = true;
      lights = std::move(l);
      uint32_t moves = r.get<uint32_t>();
      for (uint32_t i = 0; i < moves; i++) {
        uint32_t at = r.get<uint32_t>();
        auto e = reinterpret_cast<const float*>(r.take(64));
        if (!e) break;
        if (at < instances.size()) {
          instances[at].world = mat4::from(e);
          moved = true;
        }
      }
      if (!f.still) moved = true;
      return true;
    }
    case msg::Overlay: {
      uint32_t nt = r.get<uint32_t>(), nl = r.get<uint32_t>();
      auto t = reinterpret_cast<const OverlayVertex*>(r.take(size_t(nt) * sizeof(OverlayVertex)));
      auto l = reinterpret_cast<const OverlayVertex*>(r.take(size_t(nl) * sizeof(OverlayVertex)));
      overlayTris.assign(t, t ? t + nt : t);
      overlayLines.assign(l, l ? l + nl : l);
      overlayChanged = true;
      return true;
    }
    default:
      return false;
  }
}
