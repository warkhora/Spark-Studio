# Ghosthand host: Windows UI Automation and native input for Spark Studio.
#
# Started by electron/ghosthand.cjs while Ghosthand is switched on. Reads one JSON command
# per line on stdin and answers with one JSON line on stdout ({"id":…,"ok":…}). Events
# ({"event":"panic"}) are written on their own lines.
#
# A thread watches the Esc key: pressed twice within 500 ms, anywhere in Windows, it sets
# the abort flag (the running batch stops before its next action or character) and reports
# a panic stop. Only the Esc key's up/down state is read; nothing else that is typed is seen.

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)

$source = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Automation;

namespace GH {
  public static class Out {
    static readonly object Gate = new object();
    public static void Line(string s) { lock (Gate) { Console.Out.WriteLine(s); Console.Out.Flush(); } }
    public static string Str(string s) {
      if (s == null) return "null";
      var b = new StringBuilder("\"");
      foreach (char c in s) {
        if (c == '"') b.Append("\\\"");
        else if (c == '\\') b.Append("\\\\");
        else if (c < 32 || c > 126) b.Append("\\u").Append(((int)c).ToString("x4"));
        else b.Append(c);
      }
      return b.Append('"').ToString();
    }
  }

  public static class Native {
    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
    [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Explicit)] public struct UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
    [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public UNION u; }
    public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint n, INPUT[] inputs, int size);
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
    [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vk);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc fn, IntPtr l);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] public static extern short VkKeyScan(char c);
    [DllImport("user32.dll")] public static extern IntPtr SetProcessDpiAwarenessContext(IntPtr v);

    public static void Init() {
      // physical pixels everywhere: UI Automation rectangles and the cursor agree on any scaling
      try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch (Exception) { }
    }
    public static string Title(IntPtr h) { var s = new StringBuilder(512); GetWindowText(h, s, 512); return s.ToString(); }
    public static string ProcessOf(IntPtr h) {
      uint pid; GetWindowThreadProcessId(h, out pid);
      try { return Process.GetProcessById((int)pid).ProcessName; } catch (Exception) { return ""; }
    }
  }

  public static class Clock {
    static readonly Stopwatch W = Stopwatch.StartNew();
    public static long Ms { get { return W.ElapsedMilliseconds; } }
  }

  /* 2x Esc within 500 ms: the panic stop */
  public static class Watch {
    public static volatile bool Abort;
    static long injected = -10000;
    public static void Injected() { Interlocked.Exchange(ref injected, Clock.Ms); }
    public static void Start() { var t = new Thread(Run); t.IsBackground = true; t.Start(); }
    static void Run() {
      bool down = false;
      long last = -10000;
      while (true) {
        bool now = (Native.GetAsyncKeyState(0x1B) & 0x8000) != 0;
        if (now && !down) {
          long ms = Clock.Ms;
          if (ms - Interlocked.Read(ref injected) > 300) {
            if (ms - last <= 500) { Abort = true; last = -10000; Out.Line("{\"event\":\"panic\"}"); }
            else last = ms;
          }
        }
        down = now;
        Thread.Sleep(8);
      }
    }
  }

  public static class Input {
    static readonly int Size = Marshal.SizeOf(typeof(Native.INPUT));
    static Native.INPUT Mouse(uint flags, uint data) {
      var i = new Native.INPUT(); i.type = 0; i.u.mi.dwFlags = flags; i.u.mi.mouseData = data; return i;
    }
    static Native.INPUT Key(ushort vk, ushort scan, uint flags) {
      var i = new Native.INPUT(); i.type = 1; i.u.ki.wVk = vk; i.u.ki.wScan = scan; i.u.ki.dwFlags = flags; return i;
    }
    static string Send(params Native.INPUT[] a) {
      uint n = Native.SendInput((uint)a.Length, a, Size);
      return n == a.Length ? null : "Windows blocked the input (the window may belong to an app running as administrator).";
    }

    public static string Move(int x, int y) { return Native.SetCursorPos(x, y) ? null : "Couldn't move the mouse there."; }

    public static string Click(int x, int y, string button, int count) {
      if (!Native.SetCursorPos(x, y)) return "Couldn't move the mouse there.";
      Thread.Sleep(15);
      uint down = button == "right" ? 0x0008u : button == "middle" ? 0x0020u : 0x0002u;
      uint up = down << 1;
      for (int i = 0; i < Math.Max(1, Math.Min(3, count)); i++) {
        if (Watch.Abort) return "aborted";
        string e = Send(Mouse(down, 0), Mouse(up, 0));
        if (e != null) return e;
        Thread.Sleep(35);
      }
      return null;
    }

    public static string Drag(int x1, int y1, int x2, int y2) {
      Native.SetCursorPos(x1, y1); Thread.Sleep(20);
      string e = Send(Mouse(0x0002, 0)); if (e != null) return e;
      for (int s = 1; s <= 12; s++) {
        if (Watch.Abort) break;
        Native.SetCursorPos(x1 + (x2 - x1) * s / 12, y1 + (y2 - y1) * s / 12); Thread.Sleep(12);
      }
      return Send(Mouse(0x0004, 0));
    }

    public static string Scroll(int x, int y, int clicks) {
      if (x >= 0 && y >= 0) Native.SetCursorPos(x, y);
      Thread.Sleep(10);
      return Send(Mouse(0x0800, unchecked((uint)(clicks * 120))));
    }

    public static string Type(string text, int delay) {
      foreach (char c in text) {
        if (Watch.Abort) return "aborted";
        string e;
        if (c == '\n') e = Tap(0x0D);
        else if (c == '\r') continue;
        else if (c == '\t') e = Tap(0x09);
        else e = Send(Key(0, c, 0x0004), Key(0, c, 0x0004 | 0x0002));
        if (e != null) return e;
        if (delay > 0) Thread.Sleep(delay);
      }
      return null;
    }

    static readonly HashSet<ushort> Extended = new HashSet<ushort>(new ushort[] { 0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x2D, 0x2E, 0x5B, 0x5C, 0x6F, 0x90 });

    static string Tap(ushort vk) { return Keys(new List<ushort> { vk }); }

    public static string Keys(List<ushort> vks) {
      var list = new List<Native.INPUT>();
      foreach (var vk in vks) { if (vk == 0x1B) Watch.Injected(); list.Add(Key(vk, 0, Extended.Contains(vk) ? 1u : 0u)); }
      for (int i = vks.Count - 1; i >= 0; i--) list.Add(Key(vks[i], 0, (Extended.Contains(vks[i]) ? 1u : 0u) | 0x0002));
      return Send(list.ToArray());
    }

    public static int Vk(string name) {
      string n = name.Trim().ToLowerInvariant();
      switch (n) {
        case "ctrl": case "control": return 0x11;
        case "shift": return 0x10;
        case "alt": case "menu": return 0x12;
        case "win": case "windows": case "meta": case "cmd": case "super": return 0x5B;
        case "enter": case "return": return 0x0D;
        case "tab": return 0x09;
        case "esc": case "escape": return 0x1B;
        case "backspace": return 0x08;
        case "delete": case "del": return 0x2E;
        case "insert": case "ins": return 0x2D;
        case "home": return 0x24;
        case "end": return 0x23;
        case "pageup": case "pgup": return 0x21;
        case "pagedown": case "pgdn": return 0x22;
        case "up": case "arrowup": return 0x26;
        case "down": case "arrowdown": return 0x28;
        case "left": case "arrowleft": return 0x25;
        case "right": case "arrowright": return 0x27;
        case "space": return 0x20;
        case "printscreen": return 0x2C;
        case "capslock": return 0x14;
        case "apps": case "contextmenu": return 0x5D;
        case "volumeup": return 0xAF;
        case "volumedown": return 0xAE;
        case "mute": return 0xAD;
        case "playpause": return 0xB3;
      }
      if (n.Length >= 2 && n[0] == 'f') { int f; if (int.TryParse(n.Substring(1), out f) && f >= 1 && f <= 24) return 0x6F + f; }
      if (n.Length == 1) {
        char c = n[0];
        if (c >= 'a' && c <= 'z') return 0x41 + (c - 'a');
        if (c >= '0' && c <= '9') return 0x30 + (c - '0');
        short s = Native.VkKeyScan(c);
        if (s != -1) return s & 0xff;
      }
      return -1;
    }
  }

  public static class Win {
    public static string List(int max) {
      var b = new StringBuilder("[");
      int n = 0;
      IntPtr fg = Native.GetForegroundWindow();
      Native.EnumWindows(delegate (IntPtr h, IntPtr l) {
        if (n >= max || !Native.IsWindowVisible(h)) return true;
        string t = Native.Title(h);
        if (t.Length == 0 || t == "Ghosthand HUD" || t == "Program Manager") return true;
        Native.RECT r; Native.GetWindowRect(h, out r);
        bool min = Native.IsIconic(h);
        if (!min && (r.Right - r.Left < 40 || r.Bottom - r.Top < 30)) return true;
        if (n > 0) b.Append(',');
        b.Append("{\"title\":").Append(Out.Str(t)).Append(",\"app\":").Append(Out.Str(Native.ProcessOf(h)))
         .Append(",\"x\":").Append(r.Left).Append(",\"y\":").Append(r.Top).Append(",\"w\":").Append(r.Right - r.Left).Append(",\"h\":").Append(r.Bottom - r.Top)
         .Append(",\"minimized\":").Append(min ? "true" : "false").Append(",\"active\":").Append(h == fg ? "true" : "false").Append('}');
        n++;
        return true;
      }, IntPtr.Zero);
      return b.Append(']').ToString();
    }

    static IntPtr Find(string query) {
      string q = query.ToLowerInvariant();
      IntPtr hit = IntPtr.Zero;
      Native.EnumWindows(delegate (IntPtr h, IntPtr l) {
        if (!Native.IsWindowVisible(h)) return true;
        string t = Native.Title(h);
        if (t.Length == 0 || t == "Ghosthand HUD") return true;
        if (t.ToLowerInvariant().Contains(q) || Native.ProcessOf(h).ToLowerInvariant() == q) { hit = h; return false; }
        return true;
      }, IntPtr.Zero);
      return hit;
    }

    public static string Focus(string query) {
      IntPtr h = Find(query);
      if (h == IntPtr.Zero) return "No open window matches \"" + query + "\".";
      if (Native.IsIconic(h)) Native.ShowWindow(h, 9);
      // a tap of Alt lets this process hand the foreground over
      Input.Keys(new List<ushort> { 0x12 });
      Native.BringWindowToTop(h);
      Native.SetForegroundWindow(h);
      Thread.Sleep(120);
      return Native.GetForegroundWindow() == h ? null : "Windows didn't let the window come to the front; click it instead.";
    }

    public static string Foreground() {
      IntPtr h = Native.GetForegroundWindow();
      Native.RECT r; Native.GetWindowRect(h, out r);
      return "{\"title\":" + Out.Str(Native.Title(h)) + ",\"app\":" + Out.Str(Native.ProcessOf(h)) + ",\"x\":" + r.Left + ",\"y\":" + r.Top + ",\"w\":" + (r.Right - r.Left) + ",\"h\":" + (r.Bottom - r.Top) + "}";
    }
  }

  public static class UI {
    static readonly string[] Interesting = { "Button", "Edit", "Document", "ComboBox", "CheckBox", "RadioButton", "Hyperlink", "MenuItem", "TabItem", "ListItem", "TreeItem", "Slider", "SplitButton", "DataItem", "Spinner" };

    static CacheRequest Request() {
      var c = new CacheRequest();
      c.Add(AutomationElement.NameProperty);
      c.Add(AutomationElement.ControlTypeProperty);
      c.Add(AutomationElement.BoundingRectangleProperty);
      c.Add(AutomationElement.AutomationIdProperty);
      c.Add(AutomationElement.IsEnabledProperty);
      c.Add(AutomationElement.HasKeyboardFocusProperty);
      c.Add(AutomationElement.IsOffscreenProperty);
      c.Add(ValuePattern.ValueProperty);
      c.TreeScope = TreeScope.Element;
      return c;
    }

    static string Cut(string s, int n) { s = (s ?? "").Replace('\n', ' ').Replace('\r', ' ').Trim(); return s.Length > n ? s.Substring(0, n) + "..." : s; }

    static void Describe(AutomationElement e, StringBuilder b) {
      var r = (System.Windows.Rect)e.GetCachedPropertyValue(AutomationElement.BoundingRectangleProperty);
      string type = ((ControlType)e.GetCachedPropertyValue(AutomationElement.ControlTypeProperty)).ProgrammaticName.Replace("ControlType.", "");
      object v = e.GetCachedPropertyValue(ValuePattern.ValueProperty, true);
      string value = v is string ? (string)v : "";
      b.Append("{\"type\":").Append(Out.Str(type))
       .Append(",\"name\":").Append(Out.Str(Cut((string)e.GetCachedPropertyValue(AutomationElement.NameProperty), 90)))
       .Append(",\"value\":").Append(Out.Str(Cut(value, 60)))
       .Append(",\"x\":").Append((int)(r.Left + r.Width / 2)).Append(",\"y\":").Append((int)(r.Top + r.Height / 2))
       .Append(",\"w\":").Append((int)r.Width).Append(",\"h\":").Append((int)r.Height)
       .Append(",\"enabled\":").Append((bool)e.GetCachedPropertyValue(AutomationElement.IsEnabledProperty) ? "true" : "false")
       .Append(",\"focused\":").Append((bool)e.GetCachedPropertyValue(AutomationElement.HasKeyboardFocusProperty) ? "true" : "false")
       .Append('}');
    }

    /* the foreground window's controls, in reading order, with the point to click */
    public static string Tree(int max, string query) {
      IntPtr h = Native.GetForegroundWindow();
      var root = AutomationElement.FromHandle(h);
      var c = Request();
      AutomationElementCollection all;
      using (c.Activate()) {
        all = root.FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.IsOffscreenProperty, false));
      }
      string q = string.IsNullOrEmpty(query) ? null : query.ToLowerInvariant();
      var b = new StringBuilder("{\"window\":" + Win.Foreground() + ",\"elements\":[");
      int n = 0, seen = 0;
      foreach (AutomationElement e in all) {
        seen++;
        if (n >= max) break;
        try {
          var r = (System.Windows.Rect)e.GetCachedPropertyValue(AutomationElement.BoundingRectangleProperty);
          if (r.IsEmpty || r.Width < 2 || r.Height < 2) continue;
          string name = (string)e.GetCachedPropertyValue(AutomationElement.NameProperty) ?? "";
          string type = ((ControlType)e.GetCachedPropertyValue(AutomationElement.ControlTypeProperty)).ProgrammaticName.Replace("ControlType.", "");
          bool useful = Array.IndexOf(Interesting, type) >= 0 || (name.Length > 0 && (type == "Text" || type == "Image" || type == "Group" || type == "ListItem" || type == "Pane"));
          if (!useful) continue;
          if (type == "Pane" && name.Length == 0) continue;
          if (q != null && !name.ToLowerInvariant().Contains(q) && !type.ToLowerInvariant().Contains(q)) continue;
          if (n > 0) b.Append(',');
          Describe(e, b);
          n++;
        } catch (Exception) { }
      }
      return b.Append("],\"more\":").Append(all.Count > seen ? "true" : "false").Append('}').ToString();
    }

    /* what is under these points: for checking a click before it happens */
    public static string At(int x, int y) {
      try {
        var c = Request();
        AutomationElement e;
        using (c.Activate()) { e = AutomationElement.FromPoint(new System.Windows.Point(x, y)); }
        var b = new StringBuilder();
        Describe(e, b);
        var top = TreeWalker.ControlViewWalker;
        AutomationElement w = e;
        try {
          AutomationElement p = top.GetParent(w);
          while (p != null && p != AutomationElement.RootElement) { w = p; p = top.GetParent(w); }
        } catch (Exception) { }
        string title = "";
        try { title = w.Current.Name; } catch (Exception) { }
        string app = "";
        try { app = Process.GetProcessById(w.Current.ProcessId).ProcessName; } catch (Exception) { }
        return "{\"element\":" + b.ToString() + ",\"window\":" + Out.Str(title) + ",\"app\":" + Out.Str(app) + "}";
      } catch (Exception ex) {
        return "{\"error\":" + Out.Str(ex.Message) + "}";
      }
    }

    public static string Focused() {
      try {
        var e = AutomationElement.FocusedElement;
        return "{\"name\":" + Out.Str(Cut(e.Current.Name, 90)) + ",\"type\":" + Out.Str(e.Current.ControlType.ProgrammaticName.Replace("ControlType.", "")) + "}";
      } catch (Exception) { return "null"; }
    }
  }
}
'@

Add-Type -ReferencedAssemblies UIAutomationClient, UIAutomationTypes, WindowsBase -TypeDefinition $source -Language CSharp

[GH.Native]::Init()
[GH.Watch]::Start()
[GH.Out]::Line('{"event":"ready"}')

function Reply($id, $ok, $data, $raw) {
  if ($raw) { [GH.Out]::Line('{"id":' + $id + ',"ok":true,"raw":' + $raw + '}'); return }
  $o = @{ id = $id; ok = $ok }
  if ($ok) { $o.data = $data } else { $o.error = [string]$data }
  [GH.Out]::Line(($o | ConvertTo-Json -Compress -Depth 6))
}

function Do-Action($a) {
  $x = if ($null -ne $a.x) { [int]$a.x } else { -1 }
  $y = if ($null -ne $a.y) { [int]$a.y } else { -1 }
  switch ([string]$a.do) {
    'click' {
      $button = if ($a.button) { [string]$a.button } else { 'left' }
      $count = if ($a.double) { 2 } elseif ($a.count) { [int]$a.count } else { 1 }
      return [GH.Input]::Click($x, $y, $button, $count)
    }
    'double_click' { return [GH.Input]::Click($x, $y, 'left', 2) }
    'right_click' { return [GH.Input]::Click($x, $y, 'right', 1) }
    'move' { return [GH.Input]::Move($x, $y) }
    'drag' { return [GH.Input]::Drag($x, $y, [int]$a.to_x, [int]$a.to_y) }
    'type' {
      $delay = if ($a.delay) { [int]$a.delay } else { 0 }
      return [GH.Input]::Type([string]$a.text, $delay)
    }
    { $_ -eq 'hotkey' -or $_ -eq 'key' -or $_ -eq 'press' } {
      $names = @()
      if ($a.keys) { $names = @($a.keys) } elseif ($a.key) { $names = ([string]$a.key) -split '\+' } elseif ($a.text) { $names = ([string]$a.text) -split '\+' }
      $vks = New-Object 'System.Collections.Generic.List[uint16]'
      foreach ($n in $names) {
        $vk = [GH.Input]::Vk([string]$n)
        if ($vk -lt 0) { return "Unknown key: $n" }
        $vks.Add([uint16]$vk)
      }
      if ($vks.Count -eq 0) { return 'No keys given.' }
      $times = if ($a.repeat) { [Math]::Min(50, [int]$a.repeat) } else { 1 }
      for ($i = 0; $i -lt $times; $i++) {
        if ([GH.Watch]::Abort) { return 'aborted' }
        $e = [GH.Input]::Keys($vks)
        if ($e) { return $e }
        if ($times -gt 1) { Start-Sleep -Milliseconds 25 }
      }
      return $null
    }
    'scroll' {
      $amount = if ($a.amount) { [int]$a.amount } else { 3 }
      if ([string]$a.direction -eq 'up') { $amount = [Math]::Abs($amount) } elseif ([string]$a.direction -eq 'down') { $amount = -[Math]::Abs($amount) }
      return [GH.Input]::Scroll($x, $y, $amount)
    }
    'wait' {
      $ms = if ($a.ms) { [int]$a.ms } else { 500 }
      $ms = [Math]::Max(0, [Math]::Min(10000, $ms))
      $end = [DateTime]::UtcNow.AddMilliseconds($ms)
      while ([DateTime]::UtcNow -lt $end) { if ([GH.Watch]::Abort) { return 'aborted' }; Start-Sleep -Milliseconds 20 }
      return $null
    }
    'focus' { return [GH.Win]::Focus([string]$a.window) }
    'open' {
      $target = [string]$a.target
      if (-not $target) { return 'open needs a target (an app name, file or address).' }
      Start-Process -FilePath $target
      Start-Sleep -Milliseconds 400
      return $null
    }
    default { return "Unknown action: $($a.do)" }
  }
}

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  if (-not $line.Trim()) { continue }
  $id = 0
  try {
    $c = $line | ConvertFrom-Json
    $id = [int]$c.id
    switch ([string]$c.op) {
      'ping' { Reply $id $true 'pong' $null }
      'reset' { [GH.Watch]::Abort = $false; Reply $id $true 'ok' $null }
      'tree' {
        $max = if ($c.max) { [int]$c.max } else { 220 }
        Reply $id $true $null ([GH.UI]::Tree($max, [string]$c.query))
      }
      'windows' { Reply $id $true $null ([GH.Win]::List(40)) }
      'foreground' { Reply $id $true $null ([GH.Win]::Foreground()) }
      'focused' { Reply $id $true $null ([GH.UI]::Focused()) }
      'at' {
        $parts = @()
        foreach ($p in @($c.points)) { $parts += [GH.UI]::At([int]$p.x, [int]$p.y) }
        Reply $id $true $null ('[' + ($parts -join ',') + ']')
      }
      'batch' {
        $results = @()
        $stopped = $null
        foreach ($a in @($c.actions)) {
          if ([GH.Watch]::Abort) { $stopped = 'aborted'; break }
          $e = $null
          try { $e = Do-Action $a } catch { $e = $_.Exception.Message }
          if ($e) { $stopped = $e; break }
          $results += [string]$a.do
          $pause = if ($c.pause) { [int]$c.pause } else { 30 }
          if ($pause -gt 0) { Start-Sleep -Milliseconds $pause }
        }
        Reply $id $true @{ done = $results; stopped = $stopped; aborted = [bool][GH.Watch]::Abort } $null
      }
      default { Reply $id $false "unknown op $($c.op)" $null }
    }
  } catch {
    Reply $id $false $_.Exception.Message $null
  }
}
