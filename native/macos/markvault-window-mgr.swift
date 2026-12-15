import AppKit
import ApplicationServices
import Foundation

// One request per process. No observers, event loop, activation or permission prompt.
struct Request: Decodable {
    let command: String
    let pid: Int32?
    let x: Int?
    let y: Int?
    let w: Int?
    let h: Int?
    let windowId: String?

    enum Field: String, CodingKey { case command, pid, x, y, w, h, windowId }

    static func parse() throws -> Request {
        let args = Array(CommandLine.arguments.dropFirst())
        let data: Data
        if args.isEmpty {
            data = FileHandle.standardInput.readData(ofLength: 4097)
            guard data.count <= 4096 else { throw Failure("参数过长") }
        } else {
            guard args.count.isMultiple(of: 2) == false else { throw Failure("缺少参数值") }
            var object: [String: Any] = ["command": args[0]]
            for i in stride(from: 1, to: args.count, by: 2) {
                let name = String(args[i].dropFirst(2))
                guard args[i].hasPrefix("--"), let key = Field(rawValue: name), object[name] == nil else {
                    throw Failure("参数名无效")
                }
                if key == .windowId {
                    object[name] = args[i + 1]
                } else if let number = Int(args[i + 1]) {
                    object[name] = number
                } else { throw Failure("坐标或进程号无效") }
            }
            data = try JSONSerialization.data(withJSONObject: object)
        }
        let req = try JSONDecoder().decode(Request.self, from: data)
        if req.command == "get-frontmost" {
            guard req.pid == nil, req.x == nil, req.y == nil, req.w == nil, req.h == nil, req.windowId == nil else {
                throw Failure("读取前台窗口不接受其他参数")
            }
        } else {
            guard req.command == "set-bounds", let pid = req.pid, pid > 0,
                  let x = req.x, let y = req.y, let w = req.w, let h = req.h,
                  (-1000000...1000000).contains(x), (-1000000...1000000).contains(y),
                  (1...100000).contains(w), (1...100000).contains(h),
                  req.windowId.map({ (UInt32($0) ?? 0) > 0 }) ?? true else {
                throw Failure("窗口参数无效")
            }
        }
        return req
    }
}

struct Failure: Error {
    let message: String
    init(_ message: String) { self.message = message }
}

func emit(_ result: [String: Any]) {
    if var data = try? JSONSerialization.data(withJSONObject: result) {
        data.append(10)
        FileHandle.standardOutput.write(data)
    }
}

func attribute(_ element: AXUIElement, _ key: String) -> CFTypeRef? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, key as CFString, &value) == .success else { return nil }
    return value
}

func bounds(_ window: AXUIElement) throws -> CGRect {
    var origin = CGPoint.zero
    var size = CGSize.zero
    guard let p = attribute(window, kAXPositionAttribute), CFGetTypeID(p) == AXValueGetTypeID(),
          let s = attribute(window, kAXSizeAttribute), CFGetTypeID(s) == AXValueGetTypeID(),
          AXValueGetValue(p as! AXValue, .cgPoint, &origin), AXValueGetValue(s as! AXValue, .cgSize, &size),
          origin.x.isFinite, origin.y.isFinite, size.width.isFinite, size.height.isFinite,
          size.width > 0, size.height > 0 else { throw Failure("无法读取窗口位置") }
    return CGRect(origin: origin, size: size)
}

// Public AX has no stable window number. Match the topmost visible CG window
// of this process at these bounds, without reading other apps' window titles.
func windowNumber(_ pid: pid_t, _ rect: CGRect) -> String? {
    let options: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
    guard let rows = CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]] else { return nil }
    for item in rows {
        guard item[kCGWindowOwnerPID as String] as? Int32 == pid,
              item[kCGWindowLayer as String] as? Int == 0,
              let frame = item[kCGWindowBounds as String] as? [String: Any],
              let area = CGRect(dictionaryRepresentation: frame as CFDictionary),
              abs(area.minX - rect.minX) < 1, abs(area.minY - rect.minY) < 1,
              abs(area.width - rect.width) < 1, abs(area.height - rect.height) < 1,
              let id = item[kCGWindowNumber as String] as? UInt32 else { continue }
        return String(id)
    }
    return nil
}

func place(_ window: AXUIElement, _ target: CGRect) throws {
    var origin = target.origin
    var size = target.size
    let positionKey = kAXPositionAttribute as CFString
    let sizeKey = kAXSizeAttribute as CFString
    var allowed = DarwinBoolean(false)
    guard AXUIElementIsAttributeSettable(window, positionKey, &allowed) == .success, allowed.boolValue,
          AXUIElementIsAttributeSettable(window, sizeKey, &allowed) == .success, allowed.boolValue,
          let p = AXValueCreate(.cgPoint, &origin), let s = AXValueCreate(.cgSize, &size) else {
        throw Failure("此窗口不支持调整位置或大小")
    }
    guard AXUIElementSetAttributeValue(window, positionKey, p) == .success,
          AXUIElementSetAttributeValue(window, sizeKey, s) == .success,
          AXUIElementSetAttributeValue(window, positionKey, p) == .success else {
        throw Failure("应用拒绝调整窗口")
    }
}

func perform(_ request: Request) throws -> [String: Any] {
    let app: NSRunningApplication?
    if let pid = request.pid {
        app = NSRunningApplication(processIdentifier: pid)
    } else {
        app = NSWorkspace.shared.frontmostApplication
    }
    guard let app, !app.isTerminated else { throw Failure("目标应用已关闭") }
    let pid = app.processIdentifier
    let application = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(application, 0.25)
    guard let value = attribute(application, kAXFocusedWindowAttribute),
          CFGetTypeID(value) == AXUIElementGetTypeID() else { throw Failure("应用没有可调整的焦点窗口") }
    let window = value as! AXUIElement
    AXUIElementSetMessagingTimeout(window, 0.25)
    var rect = try bounds(window)
    let id = windowNumber(pid, rect)
    if let expected = request.windowId, id != expected { throw Failure("目标窗口已切换，请重新选择") }
    if request.command == "set-bounds", let x = request.x, let y = request.y, let w = request.w, let h = request.h {
        if attribute(window, "AXFullScreen") as? Bool == true { throw Failure("请先退出全屏模式") }
        let target = CGRect(x: x, y: y, width: w, height: h)
        do {
            try place(window, target)
            rect = try bounds(window)
        } catch {
            if let actual = try? bounds(window), actual != rect { try? place(window, rect) }
            throw error
        }
    }
    var result: [String: Any] = [
        "pid": pid, "appName": app.localizedName ?? "", "trusted": true,
        "title": String((attribute(window, kAXTitleAttribute) as? String ?? "").prefix(512)),
        "x": rect.minX.rounded(), "y": rect.minY.rounded(),
        "width": rect.width.rounded(), "height": rect.height.rounded()
    ]
    result["windowId"] = id
    return result
}

do {
    let request = try Request.parse()
    guard AXIsProcessTrusted() else {
        emit(["trusted": false, "error": "请先允许 MarkVault 使用辅助功能"])
        exit(request.command == "get-frontmost" ? 0 : 1)
    }
    emit(try perform(request))
} catch {
    emit(["error": (error as? Failure)?.message ?? "参数格式无效", "trusted": AXIsProcessTrusted()])
    exit(1)
}
