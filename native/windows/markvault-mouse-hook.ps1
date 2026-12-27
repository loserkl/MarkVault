# Lightweight Windows WH_MOUSE_LL listener for global mouse shortcuts (middle / X1 / X2).
# Speaks the exact same JSON-lines stdin/stdout protocol as markvault-hotkey-tap.swift.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Web.Script.Serialization;

public static class MarkVaultMouseHook {
    const int WH_MOUSE_LL = 14;
    const int WM_MBUTTONDOWN = 0x0207;
    const int WM_MBUTTONUP = 0x0208;
    const int WM_XBUTTONDOWN = 0x020B;
    const int WM_XBUTTONUP = 0x020C;
    const int WM_QUIT = 0x0012;
    const int VK_SHIFT = 0x10;
    const int VK_CONTROL = 0x11;
    const int VK_MENU = 0x12;
    const int VK_LWIN = 0x5B;
    const int VK_RWIN = 0x5C;

    [StructLayout(LayoutKind.Sequential)]
    struct POINT { public int x, y; }

    [StructLayout(LayoutKind.Sequential)]
    struct MSLLHOOKSTRUCT {
        public POINT pt;
        public uint mouseData;
        public uint flags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    delegate IntPtr LowLevelMouseProc(int nCode, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll", SetLastError = true)]
    static extern IntPtr SetWindowsHookEx(int idHook, LowLevelMouseProc lpfn, IntPtr hMod, uint dwThreadId);
    [DllImport("user32.dll", SetLastError = true)]
    static extern bool UnhookWindowsHookEx(IntPtr hhk);
    [DllImport("user32.dll")]
    static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);
    [DllImport("kernel32.dll", CharSet = CharSet.Auto)]
    static extern IntPtr GetModuleHandle(string lpModuleName);
    [DllImport("user32.dll")]
    static extern short GetAsyncKeyState(int vKey);
    [DllImport("user32.dll")]
    static extern int GetMessage(out MSG lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax);
    [DllImport("user32.dll")]
    static extern bool PeekMessage(out MSG lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax, uint wRemoveMsg);
    [DllImport("user32.dll")]
    static extern bool PostThreadMessage(uint idThread, uint Msg, IntPtr wParam, IntPtr lParam);
    [DllImport("kernel32.dll")]
    static extern uint GetCurrentThreadId();
    static volatile bool ShouldExit = false;

    [StructLayout(LayoutKind.Sequential)]
    struct MSG {
        public IntPtr hwnd;
        public uint message;
        public IntPtr wParam;
        public IntPtr lParam;
        public uint time;
        public POINT pt;
    }

    public class Binding {
        public string id;
        public string kind;
        public int mouseButton;
        public bool cmd, ctrl, alt, shift;
    }

    public class Command {
        public string cmd;
        public List<Binding> bindings;
    }

    static readonly object WriteLock = new object();
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
    static volatile List<Binding> Bindings = new List<Binding>();
    static volatile bool Paused = false;
    static volatile int SuppressedButton = 0;
    static IntPtr HookId = IntPtr.Zero;
    static LowLevelMouseProc ProcDelegate;
    static uint MainThreadId = 0;

    static void Emit(Dictionary<string, object> payload) {
        string line = Json.Serialize(payload);
        lock (WriteLock) {
            Console.Out.WriteLine(line);
            Console.Out.Flush();
        }
    }

    static void EmitStatus(string type = "status") {
        bool active = HookId != IntPtr.Zero && !Paused;
        var list = Bindings;
        Emit(new Dictionary<string, object> {
            { "type", type },
            { "trusted", true },
            { "active", active },
            { "paused", Paused },
            { "count", active ? list.Count : 0 }
        });
    }

    static bool IsDown(int vk) { return (GetAsyncKeyState(vk) & 0x8000) != 0; }

    static IntPtr HookCallback(int nCode, IntPtr wParam, IntPtr lParam) {
        if (nCode >= 0) {
            int msg = wParam.ToInt32();
            if (msg == WM_MBUTTONUP || msg == WM_XBUTTONUP) {
                int upButton = 0;
                if (msg == WM_MBUTTONUP) {
                    upButton = 2;
                } else {
                    MSLLHOOKSTRUCT info = Marshal.PtrToStructure<MSLLHOOKSTRUCT>(lParam);
                    uint xbtn = (info.mouseData >> 16) & 0xFFFF;
                    if (xbtn == 1) upButton = 3;
                    else if (xbtn == 2) upButton = 4;
                }
                if (upButton >= 2 && SuppressedButton == upButton) {
                    SuppressedButton = 0;
                    return (IntPtr)1;
                }
                return CallNextHookEx(HookId, nCode, wParam, lParam);
            }
            if (!Paused) {
                int button = 0;
                if (msg == WM_MBUTTONDOWN) {
                    button = 2;
                } else if (msg == WM_XBUTTONDOWN) {
                    MSLLHOOKSTRUCT info = Marshal.PtrToStructure<MSLLHOOKSTRUCT>(lParam);
                    uint xbtn = (info.mouseData >> 16) & 0xFFFF;
                    if (xbtn == 1) button = 3;
                    else if (xbtn == 2) button = 4;
                }
                if (button >= 2) {
                    var list = Bindings;
                    if (list.Count > 0) {
                        bool ctrl = IsDown(VK_CONTROL);
                        bool alt = IsDown(VK_MENU);
                        bool shift = IsDown(VK_SHIFT);
                        bool cmd = IsDown(VK_LWIN) || IsDown(VK_RWIN);
                        for (int i = 0; i < list.Count; i++) {
                            var b = list[i];
                            if (b.kind == "mouse" && b.mouseButton == button &&
                                b.ctrl == ctrl && b.alt == alt && b.shift == shift && b.cmd == cmd) {
                                SuppressedButton = button;
                                string matchedId = b.id;
                                ThreadPool.QueueUserWorkItem(_ => Emit(new Dictionary<string, object> {
                                    { "type", "triggered" },
                                    { "id", matchedId },
                                    { "frontPid", 0 }
                                }));
                                return (IntPtr)1;
                            }
                        }
                    }
                }
            }
        }
        return CallNextHookEx(HookId, nCode, wParam, lParam);
    }

    public static void Run() {
        MainThreadId = GetCurrentThreadId();
        ProcDelegate = HookCallback;
        using (var curProc = Process.GetCurrentProcess())
        using (var curMod = curProc.MainModule) {
            HookId = SetWindowsHookEx(WH_MOUSE_LL, ProcDelegate, GetModuleHandle(curMod.ModuleName), 0);
        }
        EmitStatus("ready");
        if (HookId == IntPtr.Zero) return;

        // Force creation of this thread's Win32 message queue BEFORE starting the stdin reader thread
        // so PostThreadMessage(MainThreadId, WM_QUIT) can never fail with ERROR_INVALID_THREAD_ID.
        MSG initMsg;
        PeekMessage(out initMsg, IntPtr.Zero, 0, 0, 0);

        var reader = new Thread(() => {
            try {
                string line;
                while ((line = Console.In.ReadLine()) != null) {
                    line = line.Trim();
                    if (line.Length == 0) continue;
                    Command cmd = null;
                    try { cmd = Json.Deserialize<Command>(line); } catch { continue; }
                    if (cmd == null) continue;
                    if (cmd.cmd == "configure") {
                        var next = new List<Binding>();
                        if (cmd.bindings != null) {
                            foreach (var b in cmd.bindings) {
                                if (b != null && b.kind == "mouse" && b.mouseButton >= 2) next.Add(b);
                            }
                        }
                        Bindings = next;
                        SuppressedButton = 0;
                        EmitStatus();
                    } else if (cmd.cmd == "pause") {
                        Paused = true;
                        SuppressedButton = 0;
                        EmitStatus();
                    } else if (cmd.cmd == "resume") {
                        Paused = false;
                        EmitStatus();
                    } else if (cmd.cmd == "status") {
                        EmitStatus();
                    } else if (cmd.cmd == "quit") {
                        break;
                    }
                }
            } catch {
                // ignore stdin close
            } finally {
                ShouldExit = true;
                PostThreadMessage(MainThreadId, WM_QUIT, IntPtr.Zero, IntPtr.Zero);
            }
        });
        reader.IsBackground = true;
        reader.Start();

        MSG msg;
        while (!ShouldExit && GetMessage(out msg, IntPtr.Zero, 0, 0) > 0) {
            // message pump required for WH_MOUSE_LL
        }
        if (HookId != IntPtr.Zero) {
            UnhookWindowsHookEx(HookId);
            HookId = IntPtr.Zero;
        }
    }
}
'@ -ReferencedAssemblies System.Web.Extensions

[MarkVaultMouseHook]::Run()
