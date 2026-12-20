// Shared bits for spark-rt: Windows/D3D12 headers, error checks and a little math.
// Matrices follow DirectX/Streamline: row-major storage, row vectors (p' = p * M), translation in row 3.
// three.js's Matrix4.elements (column-major, column vectors) has exactly this memory layout.
#pragma once
#include <windows.h>
#include <d3d12.h>
#include <dxgi1_6.h>
#include <wrl/client.h>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <string>
#include <vector>
#include <stdexcept>
#include <algorithm>

using Microsoft::WRL::ComPtr;

std::string narrow(const std::wstring& w);
void logLine(const std::string& s); // to Spark (stderr, shown in its log)

inline void check(HRESULT hr, const char* what) {
  if (FAILED(hr)) {
    char b[160];
    snprintf(b, sizeof b, "%s failed (0x%08lx)", what, (unsigned long)hr);
    throw std::runtime_error(b);
  }
}

struct float2 { float x = 0, y = 0; };
struct float3 {
  float x = 0, y = 0, z = 0;
  float3() = default;
  float3(float a, float b, float c) : x(a), y(b), z(c) {}
  float3 operator+(const float3& o) const { return {x + o.x, y + o.y, z + o.z}; }
  float3 operator-(const float3& o) const { return {x - o.x, y - o.y, z - o.z}; }
  float3 operator*(float s) const { return {x * s, y * s, z * s}; }
};
inline float dot3(const float3& a, const float3& b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
inline float3 cross3(const float3& a, const float3& b) { return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; }
inline float3 norm3(const float3& a) { float l = std::sqrt(dot3(a, a)); return l > 0 ? a * (1.f / l) : a; }

struct mat4 {
  float m[4][4] = {{1, 0, 0, 0}, {0, 1, 0, 0}, {0, 0, 1, 0}, {0, 0, 0, 1}};
  static mat4 from(const float* e) { mat4 r; memcpy(r.m, e, 64); return r; }
  mat4 operator*(const mat4& b) const {
    mat4 r;
    for (int i = 0; i < 4; i++)
      for (int j = 0; j < 4; j++) r.m[i][j] = m[i][0] * b.m[0][j] + m[i][1] * b.m[1][j] + m[i][2] * b.m[2][j] + m[i][3] * b.m[3][j];
    return r;
  }
  float3 row3(int i) const { return {m[i][0], m[i][1], m[i][2]}; }
  bool operator==(const mat4& o) const { return memcmp(m, o.m, 64) == 0; }
};

inline mat4 inverse(const mat4& a) {
  const float* s = &a.m[0][0];
  float inv[16];
  inv[0] = s[5] * s[10] * s[15] - s[5] * s[11] * s[14] - s[9] * s[6] * s[15] + s[9] * s[7] * s[14] + s[13] * s[6] * s[11] - s[13] * s[7] * s[10];
  inv[4] = -s[4] * s[10] * s[15] + s[4] * s[11] * s[14] + s[8] * s[6] * s[15] - s[8] * s[7] * s[14] - s[12] * s[6] * s[11] + s[12] * s[7] * s[10];
  inv[8] = s[4] * s[9] * s[15] - s[4] * s[11] * s[13] - s[8] * s[5] * s[15] + s[8] * s[7] * s[13] + s[12] * s[5] * s[11] - s[12] * s[7] * s[9];
  inv[12] = -s[4] * s[9] * s[14] + s[4] * s[10] * s[13] + s[8] * s[5] * s[14] - s[8] * s[6] * s[13] - s[12] * s[5] * s[10] + s[12] * s[6] * s[9];
  inv[1] = -s[1] * s[10] * s[15] + s[1] * s[11] * s[14] + s[9] * s[2] * s[15] - s[9] * s[3] * s[14] - s[13] * s[2] * s[11] + s[13] * s[3] * s[10];
  inv[5] = s[0] * s[10] * s[15] - s[0] * s[11] * s[14] - s[8] * s[2] * s[15] + s[8] * s[3] * s[14] + s[12] * s[2] * s[11] - s[12] * s[3] * s[10];
  inv[9] = -s[0] * s[9] * s[15] + s[0] * s[11] * s[13] + s[8] * s[1] * s[15] - s[8] * s[3] * s[13] - s[12] * s[1] * s[11] + s[12] * s[3] * s[9];
  inv[13] = s[0] * s[9] * s[14] - s[0] * s[10] * s[13] - s[8] * s[1] * s[14] + s[8] * s[2] * s[13] + s[12] * s[1] * s[10] - s[12] * s[2] * s[9];
  inv[2] = s[1] * s[6] * s[15] - s[1] * s[7] * s[14] - s[5] * s[2] * s[15] + s[5] * s[3] * s[14] + s[13] * s[2] * s[7] - s[13] * s[3] * s[6];
  inv[6] = -s[0] * s[6] * s[15] + s[0] * s[7] * s[14] + s[4] * s[2] * s[15] - s[4] * s[3] * s[14] - s[12] * s[2] * s[7] + s[12] * s[3] * s[6];
  inv[10] = s[0] * s[5] * s[15] - s[0] * s[7] * s[13] - s[4] * s[1] * s[15] + s[4] * s[3] * s[13] + s[12] * s[1] * s[7] - s[12] * s[3] * s[5];
  inv[14] = -s[0] * s[5] * s[14] + s[0] * s[6] * s[13] + s[4] * s[1] * s[14] - s[4] * s[2] * s[13] - s[12] * s[1] * s[6] + s[12] * s[2] * s[5];
  inv[3] = -s[1] * s[6] * s[11] + s[1] * s[7] * s[10] + s[5] * s[2] * s[11] - s[5] * s[3] * s[10] - s[9] * s[2] * s[7] + s[9] * s[3] * s[6];
  inv[7] = s[0] * s[6] * s[11] - s[0] * s[7] * s[10] - s[4] * s[2] * s[11] + s[4] * s[3] * s[10] + s[8] * s[2] * s[7] - s[8] * s[3] * s[6];
  inv[11] = -s[0] * s[5] * s[11] + s[0] * s[7] * s[9] + s[4] * s[1] * s[11] - s[4] * s[3] * s[9] - s[8] * s[1] * s[7] + s[8] * s[3] * s[5];
  inv[15] = s[0] * s[5] * s[10] - s[0] * s[6] * s[9] - s[4] * s[1] * s[10] + s[4] * s[2] * s[9] + s[8] * s[1] * s[6] - s[8] * s[2] * s[5];
  float det = s[0] * inv[0] + s[1] * inv[4] + s[2] * inv[8] + s[3] * inv[12];
  mat4 r;
  if (std::fabs(det) < 1e-30f) return r;
  det = 1.f / det;
  for (int i = 0; i < 16; i++) (&r.m[0][0])[i] = inv[i] * det;
  return r;
}

// right-handed view space (camera looks down -Z, like three.js), D3D depth 0..1
inline mat4 perspectiveRH(float fovY, float aspect, float n, float f) {
  float ys = 1.f / std::tan(fovY * 0.5f), xs = ys / aspect;
  mat4 p;
  p.m[0][0] = xs; p.m[1][1] = ys;
  p.m[2][2] = f / (n - f); p.m[2][3] = -1;
  p.m[3][2] = n * f / (n - f); p.m[3][3] = 0;
  return p;
}

inline uint32_t alignUp(uint32_t v, uint32_t a) { return (v + a - 1) & ~(a - 1); }
inline uint64_t alignUp64(uint64_t v, uint64_t a) { return (v + a - 1) & ~(a - 1); }
