// A thin layer over D3D12: one device, one queue, frames in flight, descriptor heaps,
// resources that remember their state, uploads and ray tracing acceleration structures.
#pragma once
#include "common.h"
#include <functional>

constexpr uint32_t kFrames = 2;

struct Res {
  ComPtr<ID3D12Resource> r;
  D3D12_RESOURCE_STATES state = D3D12_RESOURCE_STATE_COMMON;
  DXGI_FORMAT format = DXGI_FORMAT_UNKNOWN;
  uint32_t w = 0, h = 0, layers = 1, mips = 1;
  uint64_t size = 0;
  int srv = -1, uav = -1, rtv = -1, dsv = -1;  // slots in the CPU heaps
  ID3D12Resource* get() const { return r.Get(); }
  D3D12_GPU_VIRTUAL_ADDRESS va() const { return r ? r->GetGPUVirtualAddress() : 0; }
  explicit operator bool() const { return r != nullptr; }
};

struct Gpu {
  ComPtr<IDXGIFactory6> factory;      // Streamline's proxy when it runs: only for making the swap chain
  ComPtr<ID3D12Device> proxyDevice;   // the same: only for making the command queue
  ComPtr<IDXGIAdapter1> adapter;
  ComPtr<ID3D12Device5> device;
  ComPtr<ID3D12CommandQueue> queue;
  ComPtr<ID3D12CommandAllocator> allocators[kFrames];
  ComPtr<ID3D12GraphicsCommandList4> cl;
  ComPtr<ID3D12Fence> fence;
  HANDLE fenceEvent = nullptr;
  uint64_t fenceValue = 0, frameFence[kFrames] = {};
  uint32_t frame = 0;  // which of the frames in flight
  std::wstring adapterName;
  uint32_t vendor = 0;
  LUID luid{};
  bool tearing = false;

  // descriptor heaps: CPU-only ones hold every view; the shader-visible one is a ring
  ComPtr<ID3D12DescriptorHeap> cpuHeap, gpuHeap, rtvHeap, dsvHeap;
  uint32_t cbvInc = 0, rtvInc = 0, dsvInc = 0;
  uint32_t cpuNext = 0, rtvNext = 0, dsvNext = 0, ringNext = 0;
  std::vector<int> cpuFree, rtvFree, dsvFree;
  int nullSrv = -1, nullUav = -1;

  ComPtr<ID3D12RootSignature> rootSig;

  // deviceMade: told the new device at once (Streamline). upgrade: swaps a D3D/DXGI interface for
  // Streamline's proxy in place, for the calls it hooks (command queue creation, the swap chain)
  void init(const std::function<void(ID3D12Device*)>& deviceMade, const std::function<void(void**)>& upgrade);
  bool rayTracing() const;  // DXR 1.1 (inline ray queries)

  void begin();   // next frame in flight: wait for its last use, reset the command list
  void submit();  // close and run the command list
  void waitIdle();
  uint64_t signal();

  // resources
  Res texture(uint32_t w, uint32_t h, DXGI_FORMAT f, D3D12_RESOURCE_FLAGS flags, const wchar_t* name, uint32_t layers = 1, uint32_t mips = 1, const float* clearColor = nullptr);
  Res buffer(uint64_t size, bool uav, const wchar_t* name, uint32_t stride = 0, D3D12_RESOURCE_STATES initial = D3D12_RESOURCE_STATE_COMMON);
  void upload(Res& dst, const void* data, uint64_t size, uint64_t offset = 0);
  void uploadTexture(Res& dst, const void* data, uint32_t bytesPerPixel, uint32_t layer = 0, uint32_t mip = 0);
  Res readback(uint64_t size);
  void release(Res& r);                       // freed once the GPU is done with it
  void keep(ComPtr<ID3D12Resource> r);        // keep alive until the GPU is done
  void transition(Res& r, D3D12_RESOURCE_STATES s);
  void uavBarrier(Res& r);
  void flushBarriers();

  // views (in the CPU heaps)
  int srvTex(Res& r, DXGI_FORMAT f = DXGI_FORMAT_UNKNOWN, bool array = false);
  int srvBuffer(Res& r, uint32_t stride, uint64_t count);
  int srvRaw(Res& r);
  int srvAccel(Res& r);
  int uavTex(Res& r, DXGI_FORMAT f = DXGI_FORMAT_UNKNOWN, uint32_t mip = 0);
  void freeViews(Res& r);
  D3D12_CPU_DESCRIPTOR_HANDLE cpu(int slot) const;
  D3D12_CPU_DESCRIPTOR_HANDLE rtvHandle(int slot) const;
  D3D12_CPU_DESCRIPTOR_HANDLE dsvHandle(int slot) const;
  int rtvFor(Res& r);
  int dsvFor(Res& r);

  // descriptor tables for a draw or dispatch (copied into the ring)
  D3D12_GPU_DESCRIPTOR_HANDLE table(const int* slots, uint32_t n, bool uav);
  // cb: constants (b0); srvs/uavs: tables (t0.., u0..); buf0/buf1: buffers read straight from memory (t0/t1 space1)
  void bind(bool compute, D3D12_GPU_VIRTUAL_ADDRESS cb, const std::vector<int>& srvs, const std::vector<int>& uavs,
            D3D12_GPU_VIRTUAL_ADDRESS buf0 = 0, D3D12_GPU_VIRTUAL_ADDRESS buf1 = 0);
  void rootConstants(bool compute, const uint32_t* v, uint32_t n);
  void restoreState();  // after NVIDIA's code ran on the command list

  // per-frame data in an upload heap ring: constants, instances, lights, overlay vertices
  D3D12_GPU_VIRTUAL_ADDRESS constants(const void* data, uint32_t size) { return dynamic(data, size); }
  D3D12_GPU_VIRTUAL_ADDRESS dynamic(const void* data, size_t size, uint32_t align = 256);

  // ray tracing
  Res blas(D3D12_GPU_VIRTUAL_ADDRESS vb, uint32_t vertices, D3D12_GPU_VIRTUAL_ADDRESS ib, uint32_t indices, bool opaque);
  void tlas(Res& out, Res& scratch, D3D12_GPU_VIRTUAL_ADDRESS instances, uint32_t count);

  // GPU time of a frame
  ComPtr<ID3D12QueryHeap> queries;
  Res queryReadback;
  double gpuMs = 0;
  void timestamp(uint32_t which);  // 0 start, 1 end of this frame
  void resolveTimestamps();

 private:
  std::vector<D3D12_RESOURCE_BARRIER> barriers_;
  struct Dead { uint64_t fence; ComPtr<ID3D12Resource> r; };
  std::vector<Dead> dead_;
  ComPtr<ID3D12Resource> cbRing_[kFrames];
  uint8_t* cbMapped_[kFrames] = {};
  size_t cbNext_ = 0;
  int allocCpu();
};
