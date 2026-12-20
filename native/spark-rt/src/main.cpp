// spark-rt: Spark Studio's native 3D renderer for Windows.
// Spark (electron/native.cjs) starts it with --parent <window handle> and talks to it over
// stdin/stdout. It shows a borderless window kept over the 3D viewport that never takes the
// keyboard: mouse input goes back to Spark's 3D engine, which stays in charge of the scene.
#include "renderer.h"
#include <shellapi.h>

namespace {
Ipc ipc;
HWND wnd = nullptr, owner = nullptr;
bool child = false;
uint32_t clientW = 0, clientH = 0;
bool tracking = false;

std::string mods() {
  auto down = [](int k) { return (GetKeyState(k) & 0x8000) != 0; };
  std::string s;
  s += ",\"shift\":";
  s += down(VK_SHIFT) ? "true" : "false";
  s += ",\"ctrl\":";
  s += down(VK_CONTROL) ? "true" : "false";
  s += ",\"alt\":";
  s += down(VK_MENU) ? "true" : "false";
  return s;
}

int buttonsDown(WPARAM w) { return ((w & MK_LBUTTON) ? 1 : 0) | ((w & MK_RBUTTON) ? 2 : 0) | ((w & MK_MBUTTON) ? 4 : 0); }

// pointer events for the engine: x, y from 0 to 1 over the viewport; b and bs like the browser's button/buttons
void pointer(const char* e, int b, int bs, int x, int y) {
  char buf[160];
  snprintf(buf, sizeof buf, "{\"t\":\"input\",\"e\":\"%s\",\"b\":%d,\"bs\":%d,\"x\":%.5f,\"y\":%.5f", e, b, bs, clientW ? double(x) / clientW : 0.0,
           clientH ? double(y) / clientH : 0.0);
  ipc.sendJson(std::string(buf) + mods() + "}");
}

LRESULT CALLBACK wndProc(HWND h, UINT m, WPARAM w, LPARAM l) {
  int x = (short)LOWORD(l), y = (short)HIWORD(l);
  switch (m) {
    case WM_MOUSEACTIVATE:
      if (child) break;      // a child window: Spark's window comes to the front and keeps the keyboard
      return MA_NOACTIVATE;  // the keyboard stays with Spark
    case WM_SETCURSOR:
      if (LOWORD(l) == HTCLIENT) {
        SetCursor(LoadCursorW(nullptr, IDC_ARROW));
        return TRUE;
      }
      break;
    case WM_LBUTTONDOWN:
    case WM_RBUTTONDOWN:
    case WM_MBUTTONDOWN: {
      SetCapture(h);
      // the click was ours, so Spark may come to the front and take the keys (WASD)
      if (owner && GetForegroundWindow() != owner) SetForegroundWindow(owner);
      ipc.sendJson("{\"t\":\"focus\"}");
      pointer("down", m == WM_LBUTTONDOWN ? 0 : m == WM_MBUTTONDOWN ? 1 : 2, buttonsDown(w), x, y);
      return 0;
    }
    case WM_LBUTTONUP:
    case WM_RBUTTONUP:
    case WM_MBUTTONUP:
      pointer("up", m == WM_LBUTTONUP ? 0 : m == WM_MBUTTONUP ? 1 : 2, buttonsDown(w), x, y);
      if (!buttonsDown(w)) ReleaseCapture();
      return 0;
    case WM_LBUTTONDBLCLK:
      SetCapture(h);
      pointer("down", 0, buttonsDown(w), x, y);
      pointer("dblclick", 0, buttonsDown(w), x, y);
      return 0;
    case WM_MOUSEMOVE:
      if (!tracking) {
        TRACKMOUSEEVENT t{sizeof t, TME_LEAVE, h, 0};
        TrackMouseEvent(&t);
        tracking = true;
        pointer("enter", -1, buttonsDown(w), x, y);
      }
      pointer("move", -1, buttonsDown(w), x, y);
      return 0;
    case WM_MOUSELEAVE:
      tracking = false;
      ipc.sendJson("{\"t\":\"input\",\"e\":\"leave\",\"b\":-1,\"bs\":0,\"x\":0,\"y\":0}");
      return 0;
    case WM_MOUSEWHEEL:
    case WM_MOUSEHWHEEL: {
      POINT p{x, y};
      ScreenToClient(h, &p);
      int delta = GET_WHEEL_DELTA_WPARAM(w);
      char buf[200];
      // like the browser's WheelEvent: 100 pixels a notch, positive is down/right
      double dy = m == WM_MOUSEWHEEL ? -delta * 100.0 / WHEEL_DELTA : 0, dx = m == WM_MOUSEHWHEEL ? delta * 100.0 / WHEEL_DELTA : 0;
      snprintf(buf, sizeof buf, "{\"t\":\"input\",\"e\":\"wheel\",\"b\":-1,\"bs\":%d,\"x\":%.5f,\"y\":%.5f,\"dx\":%.2f,\"dy\":%.2f", buttonsDown(GET_KEYSTATE_WPARAM(w)),
               clientW ? double(p.x) / clientW : 0.0, clientH ? double(p.y) / clientH : 0.0, dx, dy);
      ipc.sendJson(std::string(buf) + mods() + "}");
      return 0;
    }
    case WM_CAPTURECHANGED:
      if ((HWND)l != h) ipc.sendJson("{\"t\":\"input\",\"e\":\"cancel\",\"b\":-1,\"bs\":0,\"x\":0,\"y\":0}");
      return 0;
    case WM_ERASEBKGND:
      return 1;
    case WM_CLOSE:
      return 0;  // only Spark closes it
  }
  return DefWindowProcW(h, m, w, l);
}

// where the viewport is, and the holes where Spark's own controls lie over it
void applyBounds(const Message& m, Renderer& r, bool& visible) {
  Reader rd(m.data);
  int32_t x = rd.get<int32_t>(), y = rd.get<int32_t>(), w = rd.get<int32_t>(), h = rd.get<int32_t>();
  uint32_t show = rd.get<uint32_t>(), holes = rd.get<uint32_t>();
  w = std::max(1, w);
  h = std::max(1, h);
  HRGN rgn = nullptr;
  if (holes) {
    rgn = CreateRectRgn(0, 0, w, h);
    for (uint32_t i = 0; i < holes && i < 64; i++) {
      int32_t hx = rd.get<int32_t>(), hy = rd.get<int32_t>(), hw = rd.get<int32_t>(), hh = rd.get<int32_t>(), radius = rd.get<int32_t>();
      HRGN hole = radius > 0 ? CreateRoundRectRgn(hx, hy, hx + hw + 1, hy + hh + 1, radius * 2, radius * 2) : CreateRectRgn(hx, hy, hx + hw, hy + hh);
      CombineRgn(rgn, rgn, hole, RGN_DIFF);
      DeleteObject(hole);
    }
  }
  SetWindowRgn(wnd, rgn, TRUE);  // the window owns the region now
  if (child) {
    // Spark sends screen pixels; a child window is placed in its parent's client area
    POINT p{x, y};
    ScreenToClient(owner, &p);
    x = p.x;
    y = p.y;
  }
  // a child goes above Chromium's own child windows, which draw the page
  SetWindowPos(wnd, child ? HWND_TOP : nullptr, x, y, w, h, SWP_NOACTIVATE | SWP_NOOWNERZORDER | (child ? 0 : SWP_NOZORDER) | (show ? SWP_SHOWWINDOW : SWP_HIDEWINDOW));
  clientW = (uint32_t)w;
  clientH = (uint32_t)h;
  visible = show != 0;
  r.setOutput(clientW, clientH);
}

std::wstring exeDir() {
  wchar_t path[MAX_PATH * 2];
  DWORD n = GetModuleFileNameW(nullptr, path, (DWORD)std::size(path));
  std::wstring s(path, n);
  return s.substr(0, s.find_last_of(L"\\/"));
}
}  // namespace

int WINAPI wWinMain(HINSTANCE inst, HINSTANCE, PWSTR, int) {
  SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
  int argc = 0;
  wchar_t** argv = CommandLineToArgvW(GetCommandLineW(), &argc);
  bool testHost = false;
  for (int i = 1; i < argc; i++) {
    if (!wcscmp(argv[i], L"--parent") && i + 1 < argc) owner = (HWND)(uintptr_t)_wcstoui64(argv[i + 1], nullptr, 10);
    if (!wcscmp(argv[i], L"--child")) child = true;
    if (!wcscmp(argv[i], L"--test-host")) testHost = true;  // for testing without Spark: a stand-in for its window
  }
  LocalFree(argv);
  ipc.start();

  // Streamline has to come before any Direct3D call
  Dlss dlss;
  dlss.load(exeDir());

  WNDCLASSEXW wc{sizeof wc};
  wc.style = CS_DBLCLKS;
  wc.lpfnWndProc = wndProc;
  wc.hInstance = inst;
  wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
  wc.lpszClassName = L"SparkStudioNativeViewport";
  RegisterClassExW(&wc);
  if (testHost) {
    WNDCLASSEXW hc{sizeof hc};
    hc.lpfnWndProc = DefWindowProcW;
    hc.hInstance = inst;
    hc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    hc.hbrBackground = (HBRUSH)(COLOR_WINDOW + 1);
    hc.lpszClassName = L"SparkRtTestHost";
    RegisterClassExW(&hc);
    owner = CreateWindowExW(0, hc.lpszClassName, L"spark-rt test host", WS_OVERLAPPEDWINDOW | WS_VISIBLE | WS_CLIPCHILDREN, 80, 80, 1440, 860, nullptr, nullptr, inst, nullptr);
    SetForegroundWindow(owner);
  }
  if (child && !owner) child = false;
  wnd = child ? CreateWindowExW(0, wc.lpszClassName, L"Spark Studio 3D", WS_CHILD | WS_CLIPSIBLINGS, 0, 0, 16, 16, owner, nullptr, inst, nullptr)
              : CreateWindowExW(WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW, wc.lpszClassName, L"Spark Studio 3D", WS_POPUP, 0, 0, 16, 16, owner, nullptr, inst, nullptr);
  if (!wnd) {
    ipc.sendJson("{\"t\":\"caps\",\"ok\":false,\"why\":\"Couldn't make the viewport window\"}");
    return 1;
  }

  Renderer r;
  try {
    r.init(wnd, &dlss);
  } catch (const std::exception& e) {
    std::string why = e.what();
    for (auto& c : why) if (c == '"' || c == '\\') c = '\'';
    ipc.sendJson("{\"t\":\"caps\",\"ok\":false,\"why\":\"" + why + "\"}");
    logLine("can't start: " + why);
    return 1;
  }
  ipc.sendJson(r.capsJson());
  logLine("ready on " + narrow(r.gpu.adapterName));

  Scene scene;
  bool visible = false, running = true, resized = false;
  uint32_t pendingShots = 0;
  auto lastStatus = std::chrono::steady_clock::now();
  int exitCode = 0;
  try {
    while (running) {
      MSG msg;
      while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE)) {
        if (msg.message == WM_QUIT) running = false;
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
      }
      if (ipc.closed()) break;
      for (auto& m : ipc.take()) {
        if (m.type == msg::Bounds) {
          applyBounds(m, r, visible);
          resized = true;
        } else if (m.type == msg::Snapshot) {
          Reader rd(m.data);
          r.snapshot(rd.get<uint32_t>());
          pendingShots++;
        } else if (m.type == msg::Quit) {
          running = false;
        } else {
          scene.apply(m);
        }
      }
      if (!running) break;
      bool changed = scene.moved || scene.overlayChanged || scene.settingsChanged || resized || pendingShots;
      bool drew = false;
      if ((visible || pendingShots) && (changed || r.wantsFrames(scene))) {
        drew = r.render(scene);
        resized = false;
      }
      for (auto& [id, px] : r.takeSnapshots()) {
        ipc.send(msg::SnapshotData, &id, 4, px.data(), px.size());
        pendingShots = pendingShots ? pendingShots - 1 : 0;
      }
      // nothing to draw it with yet: answer anyway so Spark isn't left waiting
      if (pendingShots && !scene.hasFrame) {
        uint32_t zero[3] = {0, 0, 0};
        ipc.send(msg::SnapshotData, zero, 12);
        pendingShots = 0;
      }
      auto now = std::chrono::steady_clock::now();
      if (now - lastStatus > std::chrono::milliseconds(250)) {
        lastStatus = now;
        if (visible) ipc.sendJson(r.statusJson());
      }
      if (!drew) MsgWaitForMultipleObjects(1, &ipc.wake, FALSE, 100, QS_ALLINPUT);
    }
  } catch (const std::exception& e) {
    std::string why = e.what();
    for (auto& c : why) if (c == '"' || c == '\\') c = '\'';
    ipc.sendJson("{\"t\":\"error\",\"message\":\"" + why + "\"}");
    logLine("stopped: " + why);
    exitCode = 2;
  }
  try {
    r.shutdown();
  } catch (...) {
  }
  dlss.shutdown();
  DestroyWindow(wnd);
  return exitCode;
}
