#include "ipc.h"

std::string narrow(const std::wstring& w) {
  if (w.empty()) return {};
  int n = WideCharToMultiByte(CP_UTF8, 0, w.c_str(), (int)w.size(), nullptr, 0, nullptr, nullptr);
  std::string s(n, '\0');
  WideCharToMultiByte(CP_UTF8, 0, w.c_str(), (int)w.size(), s.data(), n, nullptr, nullptr);
  return s;
}

void logLine(const std::string& s) {
  static std::mutex m;
  std::lock_guard<std::mutex> g(m);
  HANDLE h = GetStdHandle(STD_ERROR_HANDLE);
  if (!h || h == INVALID_HANDLE_VALUE) return;
  std::string line = "[spark-rt] " + s + "\n";
  DWORD w;
  WriteFile(h, line.data(), (DWORD)line.size(), &w, nullptr);
}

static bool readAll(HANDLE h, void* dst, size_t n) {
  auto p = static_cast<uint8_t*>(dst);
  while (n) {
    DWORD got = 0;
    if (!ReadFile(h, p, (DWORD)std::min<size_t>(n, 1 << 20), &got, nullptr) || !got) return false;
    p += got;
    n -= got;
  }
  return true;
}

void Ipc::start() {
  wake = CreateEventW(nullptr, FALSE, FALSE, nullptr);
  reader_ = std::thread([this] { readLoop(); });
  reader_.detach();
}

void Ipc::readLoop() {
  HANDLE h = GetStdHandle(STD_INPUT_HANDLE);
  for (;;) {
    uint32_t head[2];
    if (!readAll(h, head, 8) || head[0] < 4 || head[0] > (512u << 20)) break;
    Message m;
    m.type = head[1];
    m.data.resize(head[0] - 4);
    if (!m.data.empty() && !readAll(h, m.data.data(), m.data.size())) break;
    {
      std::lock_guard<std::mutex> g(inLock_);
      in_.push_back(std::move(m));
    }
    SetEvent(wake);
  }
  closed_ = true;  // Spark went away: so do we
  SetEvent(wake);
}

std::deque<Message> Ipc::take() {
  std::lock_guard<std::mutex> g(inLock_);
  std::deque<Message> out;
  out.swap(in_);
  return out;
}

void Ipc::send(uint32_t type, const void* data, size_t size, const void* data2, size_t size2) {
  std::lock_guard<std::mutex> g(outLock_);
  HANDLE h = GetStdHandle(STD_OUTPUT_HANDLE);
  if (!h || h == INVALID_HANDLE_VALUE) return;
  uint32_t head[2] = {uint32_t(4 + size + size2), type};
  DWORD w;
  WriteFile(h, head, 8, &w, nullptr);
  if (size) WriteFile(h, data, (DWORD)size, &w, nullptr);
  if (size2) WriteFile(h, data2, (DWORD)size2, &w, nullptr);
}

void Ipc::sendJson(const std::string& json) { send(msg::Json, json.data(), json.size()); }
