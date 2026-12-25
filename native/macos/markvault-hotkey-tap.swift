import Foundation
import AppKit
import CoreGraphics
import ApplicationServices

struct KeyBinding: Codable {
    let id: String
    let kind: String?
    let keyCode: Int64
    let mouseButton: Int64?
    let cmd: Bool
    let ctrl: Bool
    let alt: Bool
    let shift: Bool

    var modifierMask: CGEventFlags {
        var flags: CGEventFlags = []
        if cmd { flags.insert(.maskCommand) }
        if ctrl { flags.insert(.maskControl) }
        if alt { flags.insert(.maskAlternate) }
        if shift { flags.insert(.maskShift) }
        return flags
    }
}

struct InputCommand: Codable {
    let cmd: String
    let bindings: [KeyBinding]?
    let pid: Int32?
    let delayMs: Int?
    let reqId: String?
}

final class HotkeyTapController {
    private let relevantModifiers: CGEventFlags = [
        .maskCommand,
        .maskControl,
        .maskAlternate,
        .maskShift
    ]

    private var bindings: [KeyBinding] = []
    private var paused: Bool = false
    private var suppressTapUntil: CFAbsoluteTime = 0
    private var suppressedMouseButtons = Set<Int64>()
    private var eventTap: CFMachPort?
    private var runLoopSource: CFRunLoopSource?
    private let writeLock = NSLock()

    func emit(_ payload: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: payload, options: []),
              let line = String(data: data, encoding: .utf8) else {
            return
        }
        writeLock.lock()
        defer { writeLock.unlock() }
        if let outData = (line + "\n").data(using: .utf8) {
            FileHandle.standardOutput.write(outData)
        }
    }

    func emitStatus(type: String = "status") {
        let trusted = AXIsProcessTrusted()
        let active = (eventTap != nil) && !paused && trusted
        emit([
            "type": type,
            "trusted": trusted,
            "active": active,
            "paused": paused,
            "count": active ? bindings.count : 0
        ])
    }

    func teardownTap() {
        suppressedMouseButtons.removeAll()
        if let tap = eventTap {
            CGEvent.tapEnable(tap: tap, enable: false)
            CFMachPortInvalidate(tap)
            eventTap = nil
        }
        if let source = runLoopSource {
            CFRunLoopRemoveSource(CFRunLoopGetMain(), source, .commonModes)
            runLoopSource = nil
        }
    }

    func ensureTap(recreate: Bool = false) {
        if recreate {
            teardownTap()
        }
        guard AXIsProcessTrusted() else {
            teardownTap()
            return
        }
        if let existing = eventTap {
            CGEvent.tapEnable(tap: existing, enable: !paused)
            return
        }

        let mask =
            CGEventMask(1 << CGEventType.keyDown.rawValue) |
            CGEventMask(1 << CGEventType.otherMouseDown.rawValue) |
            CGEventMask(1 << CGEventType.otherMouseUp.rawValue)
        let selfPtr = Unmanaged.passUnretained(self).toOpaque()

        let callback: CGEventTapCallBack = { _, type, event, userInfo in
            guard let userInfo = userInfo else {
                return Unmanaged.passUnretained(event)
            }
            let controller = Unmanaged<HotkeyTapController>.fromOpaque(userInfo).takeUnretainedValue()
            return controller.handleEvent(type: type, event: event)
        }

        // Insert at HEAD of the macOS session event stream so MarkVault runs ABOVE foreground IDEs,
        // browsers, and Carbon RegisterEventHotKey apps.
        guard let tap = CGEvent.tapCreate(
            tap: .cgSessionEventTap,
            place: .headInsertEventTap,
            options: .defaultTap,
            eventsOfInterest: mask,
            callback: callback,
            userInfo: selfPtr
        ) else {
            eventTap = nil
            return
        }

        let source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0)
        CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes)
        CGEvent.tapEnable(tap: tap, enable: !paused)
        eventTap = tap
        runLoopSource = source
    }

    private func handleEvent(type: CGEventType, event: CGEvent) -> Unmanaged<CGEvent>? {
        if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
            if let tap = eventTap, !paused {
                CGEvent.tapEnable(tap: tap, enable: true)
            }
            return Unmanaged.passUnretained(event)
        }

        if type == .otherMouseUp {
            let button = event.getIntegerValueField(.mouseEventButtonNumber)
            if suppressedMouseButtons.remove(button) != nil {
                return nil
            }
            return Unmanaged.passUnretained(event)
        }

        guard !paused, !bindings.isEmpty else {
            return Unmanaged.passUnretained(event)
        }
        if CFAbsoluteTimeGetCurrent() < suppressTapUntil {
            return Unmanaged.passUnretained(event)
        }

        let flags = event.flags.intersection(relevantModifiers)

        if type == .otherMouseDown {
            let button = event.getIntegerValueField(.mouseEventButtonNumber)
            // Never interfere with primary (0) or secondary (1) mouse clicks.
            guard button >= 2 else {
                return Unmanaged.passUnretained(event)
            }
            for binding in bindings {
                if binding.kind == "mouse" && binding.mouseButton == button && binding.modifierMask == flags {
                    suppressedMouseButtons.insert(button)
                    let frontPid = NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0
                    emit([
                        "type": "triggered",
                        "id": binding.id,
                        "frontPid": Int(frontPid)
                    ])
                    return nil
                }
            }
            return Unmanaged.passUnretained(event)
        }

        guard type == .keyDown else {
            return Unmanaged.passUnretained(event)
        }

        let keyCode = event.getIntegerValueField(.keyboardEventKeycode)

        for binding in bindings {
            if (binding.kind == nil || binding.kind == "key") &&
                binding.keyCode == keyCode &&
                binding.modifierMask == flags {
                let isRepeat = event.getIntegerValueField(.keyboardEventAutorepeat) != 0
                if !isRepeat {
                    let frontPid = NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0
                    emit([
                        "type": "triggered",
                        "id": binding.id,
                        "frontPid": Int(frontPid)
                    ])
                }
                // Consume the matched keystroke so the foreground app does not also react.
                return nil
            }
        }

        return Unmanaged.passUnretained(event)
    }

    private func activateApplication(pid: Int32) -> Bool {
        guard pid > 0, let targetApp = NSRunningApplication(processIdentifier: pid) else {
            return false
        }
        if NSWorkspace.shared.frontmostApplication?.processIdentifier == pid {
            return true
        }
        var ok = false
        if #available(macOS 14.0, *) {
            ok = targetApp.activate()
        } else {
            ok = targetApp.activate(options: [.activateIgnoringOtherApps])
        }
        // On macOS 14+ cooperative activation, a background helper's activate() alone can be ignored
        // when floating MarkVault overlays stay visible; setting kAXFrontmostAttribute via Accessibility
        // reliably promotes the target app immediately with zero subprocess overhead.
        if AXIsProcessTrusted() {
            let axApp = AXUIElementCreateApplication(pid)
            if AXUIElementSetAttributeValue(axApp, kAXFrontmostAttribute as CFString, kCFBooleanTrue) == .success {
                ok = true
            }
        }
        return ok
    }

    private func postCmdV(reqId: String) {
        guard AXIsProcessTrusted() else {
            self.emit(["type": "paste-done", "reqId": reqId, "ok": false])
            return
        }
        // Ignore our own synthetic Cmd+V in handleEvent without tearing down or pausing the CGEventTap
        self.suppressTapUntil = CFAbsoluteTimeGetCurrent() + 0.08
        // Virtual key 9 is ANSI 'V' on macOS
        let src = CGEventSource(stateID: .combinedSessionState)
        guard let keyDown = CGEvent(keyboardEventSource: src, virtualKey: 9, keyDown: true),
              let keyUp = CGEvent(keyboardEventSource: src, virtualKey: 9, keyDown: false) else {
            self.emit(["type": "paste-done", "reqId": reqId, "ok": false])
            return
        }
        keyDown.flags = .maskCommand
        keyUp.flags = .maskCommand
        keyDown.post(tap: .cgAnnotatedSessionEventTap)
        keyUp.post(tap: .cgAnnotatedSessionEventTap)
        self.emit(["type": "paste-done", "reqId": reqId, "ok": true])
    }

    private func performNativePaste(targetPid: Int32, maxWaitMs: Int, reqId: String) {
        let alreadyFront = targetPid > 0 &&
            NSWorkspace.shared.frontmostApplication?.processIdentifier == targetPid
        if targetPid > 0 && !alreadyFront {
            _ = activateApplication(pid: targetPid)
        }

        // If target app is already frontmost (e.g. app.hide() already switched focus), post almost immediately.
        if targetPid <= 0 || alreadyFront {
            DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(4)) { [weak self] in
                self?.postCmdV(reqId: reqId)
            }
            return
        }

        // Poll frontmostApplication every 4ms and fire the instant macOS hands focus to targetPid.
        let deadline = CFAbsoluteTimeGetCurrent() + Double(max(12, min(250, maxWaitMs))) / 1000.0
        func pollFrontmost() {
            if NSWorkspace.shared.frontmostApplication?.processIdentifier == targetPid {
                DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(4)) { [weak self] in
                    self?.postCmdV(reqId: reqId)
                }
                return
            }
            if CFAbsoluteTimeGetCurrent() >= deadline {
                self.postCmdV(reqId: reqId)
                return
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(4)) {
                pollFrontmost()
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(4)) {
            pollFrontmost()
        }
    }

    func applyCommand(_ command: InputCommand) {
        switch command.cmd {
        case "configure":
            bindings = command.bindings ?? []
            ensureTap(recreate: false)
            emitStatus()
        case "pause":
            paused = true
            suppressedMouseButtons.removeAll()
            if let tap = eventTap {
                CGEvent.tapEnable(tap: tap, enable: false)
            }
            emitStatus()
        case "resume":
            paused = false
            ensureTap(recreate: false)
            emitStatus()
        case "reclaim":
            ensureTap(recreate: true)
            emitStatus()
        case "status":
            ensureTap(recreate: false)
            emitStatus()
        case "activate":
            let targetPid = command.pid ?? 0
            _ = activateApplication(pid: targetPid)
        case "paste":
            let reqId = command.reqId ?? ""
            let targetPid = command.pid ?? 0
            let maxWaitMs = max(12, min(250, command.delayMs ?? 80))
            performNativePaste(targetPid: targetPid, maxWaitMs: maxWaitMs, reqId: reqId)
        case "quit":
            teardownTap()
            CFRunLoopStop(CFRunLoopGetMain())
        default:
            break
        }
    }
}

// Prevent macOS App Nap from throttling or suspending the global event tap when MarkVault is minimized.
let _noAppNapActivity = ProcessInfo.processInfo.beginActivity(
    options: [.userInitiatedAllowingIdleSystemSleep, .latencyCritical],
    reason: "MarkVault high-priority global hotkey listener"
)

let controller = HotkeyTapController()
controller.ensureTap(recreate: false)
controller.emitStatus(type: "ready")

DispatchQueue.global(qos: .userInteractive).async {
    let decoder = JSONDecoder()
    while let line = readLine(strippingNewline: true) {
        let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { continue }
        guard let data = trimmed.data(using: .utf8),
              let cmd = try? decoder.decode(InputCommand.self, from: data) else {
            continue
        }
        DispatchQueue.main.async {
            controller.applyCommand(cmd)
        }
    }
    // Parent closed stdin (normal exit or crash) -> exit cleanly with zero orphan processes.
    DispatchQueue.main.async {
        controller.teardownTap()
        CFRunLoopStop(CFRunLoopGetMain())
    }
}

CFRunLoopRun()
exit(0)
