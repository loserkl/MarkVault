# One command per process. Accept CLI flags as raw arguments to avoid binding the
# reserved PowerShell variable $PID, and emit exactly one UTF-8 JSON object.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
try {
    $fields = @{}
    if ($args.Count -eq 0) {
        $raw = [Console]::ReadLine()
        if (!$raw -or $raw.Length -gt 4096) { throw '参数无效' }
        $obj = ConvertFrom-Json -InputObject $raw
        foreach ($field in $obj.PSObject.Properties) { $fields[$field.Name] = [string]$field.Value }
    } else {
        if ($args.Count % 2 -ne 1) { throw '缺少参数值' }
        $fields.command = $args[0]
        for ($i = 1; $i -lt $args.Count; $i += 2) {
            if ($args[$i] -notmatch '^--?(pid|x|y|w|h|windowId)$') { throw '参数名无效' }
            $key = $Matches[1]
            if ($fields.ContainsKey($key)) { throw '重复的参数名' }
            $fields[$key] = [string]$args[$i + 1]
        }
    }
    $set = $fields.command -eq 'set-bounds'
    if ($set) {
        foreach ($key in @('pid', 'x', 'y', 'w', 'h')) {
            if ($fields[$key] -notmatch '^-?[0-9]+$') { throw '缺少窗口参数' }
            $fields[$key] = [int]$fields[$key]
        }
        if ($fields.pid -lt 1 -or $fields.w -lt 1 -or $fields.w -gt 100000 -or
            $fields.h -lt 1 -or $fields.h -gt 100000 -or
            [Math]::Abs($fields.x) -gt 1000000 -or [Math]::Abs($fields.y) -gt 1000000) {
            throw '窗口坐标或进程号无效'
        }
        if ($fields.ContainsKey('windowId') -and
            ($fields.windowId -notmatch '^[0-9]+$' -or [long]$fields.windowId -lt 1)) {
            throw '窗口标识无效'
        }
    } elseif ($fields.command -ne 'get-frontmost' -or $fields.Count -ne 1) {
        throw '窗口操作无效'
    }

    Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public static class MarkVaultWindow {
    [StructLayout(LayoutKind.Sequential)]
    struct Rect {
        public int Left, Top, Right, Bottom;
        public int Width { get { return Right - Left; } }
        public int Height { get { return Bottom - Top; } }
    }
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint processId);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder name, int size);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder title, int size);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hwnd, int command);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int w, int h, uint flags);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out Rect rect, int size);

    public sealed class WindowResult {
        public uint pid;
        public string appName, title, windowId;
        public int x, y, width, height;
        public bool trusted = true;
    }

    static Rect VisibleBounds(IntPtr hwnd, out Rect outer) {
        Rect visible;
        const int DWMWA_EXTENDED_FRAME_BOUNDS = 9;
        if (!GetWindowRect(hwnd, out outer)) throw new Exception("无法读取窗口位置");
        if (DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, out visible, Marshal.SizeOf(typeof(Rect))) != 0 ||
            visible.Width <= 0 || visible.Height <= 0) return outer;
        return visible;
    }

    static void Place(IntPtr hwnd, int x, int y, int width, int height) {
        Rect outer;
        Rect visible = VisibleBounds(hwnd, out outer);
        const uint SWP_NOZORDER = 4, SWP_NOACTIVATE = 16, SWP_NOOWNERZORDER = 512;
        if (!SetWindowPos(hwnd, IntPtr.Zero,
            x + outer.Left - visible.Left, y + outer.Top - visible.Top,
            width + outer.Width - visible.Width, height + outer.Height - visible.Height,
            SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER)) {
            throw new Exception("应用拒绝调整窗口");
        }
    }

    public static WindowResult Run(bool set, int targetPid, long windowId, int x, int y, int width, int height) {
        // DWM returns physical pixels. Keep GetWindowRect and SetWindowPos in the same units.
        IntPtr old = IntPtr.Zero;
        try {
            try {
                old = SetThreadDpiAwarenessContext(new IntPtr(-4)); // PER_MONITOR_AWARE_V2
                if (old == IntPtr.Zero) old = SetThreadDpiAwarenessContext(new IntPtr(-3));
            } catch (EntryPointNotFoundException) { SetProcessDPIAware(); }
            IntPtr hwnd = !set ? GetForegroundWindow() :
                (windowId > 0 ? new IntPtr(windowId) : Process.GetProcessById(targetPid).MainWindowHandle);
            uint owner;
            if (hwnd == IntPtr.Zero || !IsWindowVisible(hwnd) || GetWindowThreadProcessId(hwnd, out owner) == 0 ||
                owner == 0 || (set && owner != targetPid)) throw new Exception("目标窗口已切换，请重新选择");
            var cls = new StringBuilder(256);
            if (GetClassName(hwnd, cls, cls.Capacity) == 0) throw new Exception("无法读取目标窗口");
            switch (cls.ToString()) {
                case "Progman": case "WorkerW": case "Shell_TrayWnd": case "Shell_SecondaryTrayWnd":
                    throw new Exception("请先选中一个应用窗口");
            }
            var process = Process.GetProcessById((int)owner);
            var title = new StringBuilder(513);
            GetWindowText(hwnd, title, title.Capacity);
            Rect outer;
            if (set) {
                const int SW_RESTORE = 9;
                if (IsIconic(hwnd) || IsZoomed(hwnd)) ShowWindow(hwnd, SW_RESTORE);
                Place(hwnd, x, y, width, height);
                // Recalculate the invisible resize border after a transition between DPI scales.
                Rect moved = VisibleBounds(hwnd, out outer);
                if (moved.Left != x || moved.Top != y || moved.Width != width || moved.Height != height)
                    Place(hwnd, x, y, width, height);
            }
            Rect actual = VisibleBounds(hwnd, out outer);
            return new WindowResult {
                pid = owner, windowId = hwnd.ToInt64().ToString(), title = title.ToString(), appName = process.ProcessName,
                x = actual.Left, y = actual.Top, width = actual.Width, height = actual.Height
            };
        } finally {
            if (old != IntPtr.Zero) SetThreadDpiAwarenessContext(old);
        }
    }
}
'@
    $result = [MarkVaultWindow]::Run($set, [int]$fields.pid, [long]$fields.windowId,
        [int]$fields.x, [int]$fields.y, [int]$fields.w, [int]$fields.h)
    ConvertTo-Json -InputObject $result -Compress
} catch {
    $message = $_.Exception.GetBaseException().Message
    ConvertTo-Json -InputObject @{error = $message; trusted = $true} -Compress
    exit 1
}
