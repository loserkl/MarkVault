import Foundation
import AppKit
import CoreGraphics
import ApplicationServices

struct KeyBinding: Codable {
    let id: String
    let keyCode: Int64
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

        let mask = CGEventMask(1 << CGEventType.keyDown.rawValue)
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

        guard type == .keyDown, !paused, !bindings.isEmpty else {
            return Unmanaged.passUnretained(event)
        }

        let keyCode = event.getIntegerValueField(.keyboardEventKeycode)
        let flags = event.flags.intersection(relevantModifiers)

        for binding in bindings {
            if binding.keyCode == keyCode && binding.modifierMask == flags {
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

    private func performNativePaste(targetPid: Int32, delayMs: Int, reqId: String) {
        if targetPid > 0, let targetApp = NSRunningApplication(processIdentifier: targetPid) {
            if #available(macOS 14.0, *) {
                targetApp.activate()
            } else {
                targetApp.activate(options: [.activateIgnoringOtherApps])
            }
        }

        let dispatchPaste = { [weak self] in
            guard let self = self else { return }
            guard AXIsProcessTrusted() else {
                self.emit(["type": "paste-done", "reqId": reqId, "ok": false])
                return
            }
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

        if delayMs > 0 {
            DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(delayMs), execute: dispatchPaste)
        } else {
            dispatchPaste()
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
        case "paste":
            let reqId = command.reqId ?? ""
            let targetPid = command.pid ?? 0
            let delayMs = max(0, min(500, command.delayMs ?? 35))
            performNativePaste(targetPid: targetPid, delayMs: delayMs, reqId: reqId)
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
