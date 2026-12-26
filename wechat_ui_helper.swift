import AppKit
import ApplicationServices
import CoreGraphics
import Foundation

func jsonPrint(_ obj: Any) {
    if let data = try? JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys]),
       let str = String(data: data, encoding: .utf8) {
        print(str)
    }
}

func keyCodeForName(_ name: String) -> CGKeyCode? {
    switch name.lowercased() {
    case "a": return 0
    case "s": return 1
    case "d": return 2
    case "f": return 3
    case "h": return 4
    case "g": return 5
    case "z": return 6
    case "x": return 7
    case "c": return 8
    case "v": return 9
    case "return", "enter": return 36
    case "tab": return 48
    case "space": return 49
    case "escape", "esc": return 53
    case "4": return 21
    default: return nil
    }
}

func flagsForModifiers(_ modStr: String) -> CGEventFlags {
    var flags: CGEventFlags = []
    for part in modStr.split(separator: ",").map({ $0.trimmingCharacters(in: .whitespaces).lowercased() }) {
        switch part {
        case "cmd", "command": flags.insert(.maskCommand)
        case "shift": flags.insert(.maskShift)
        case "alt", "option": flags.insert(.maskAlternate)
        case "ctrl", "control": flags.insert(.maskControl)
        default: break
        }
    }
    return flags
}

func axWindowInfo(_ el: AXUIElement) -> (title: String, x: Double, y: Double, width: Double, height: Double)? {
    var titleRef: AnyObject?
    var posRef: AnyObject?
    var sizeRef: AnyObject?
    AXUIElementCopyAttributeValue(el, kAXTitleAttribute as CFString, &titleRef)
    AXUIElementCopyAttributeValue(el, kAXPositionAttribute as CFString, &posRef)
    AXUIElementCopyAttributeValue(el, kAXSizeAttribute as CFString, &sizeRef)

    var pt = CGPoint.zero
    var sz = CGSize.zero
    if let p = posRef, CFGetTypeID(p) == AXValueGetTypeID() {
        AXValueGetValue(p as! AXValue, .cgPoint, &pt)
    }
    if let s = sizeRef, CFGetTypeID(s) == AXValueGetTypeID() {
        AXValueGetValue(s as! AXValue, .cgSize, &sz)
    }
    guard sz.width > 0 && sz.height > 0 else { return nil }
    return (titleRef as? String ?? "", Double(pt.x), Double(pt.y), Double(sz.width), Double(sz.height))
}

func collectAXWeChatWindows() -> [(title: String, x: Double, y: Double, width: Double, height: Double)] {
    var result: [(title: String, x: Double, y: Double, width: Double, height: Double)] = []
    let apps = NSRunningApplication.runningApplications(withBundleIdentifier: "com.tencent.xinWeChat")
    for app in apps {
        let axApp = AXUIElementCreateApplication(app.processIdentifier)
        var winsRef: AnyObject?
        guard AXUIElementCopyAttributeValue(axApp, kAXWindowsAttribute as CFString, &winsRef) == .success,
              let wins = winsRef as? [AXUIElement] else { continue }
        for w in wins {
            if let info = axWindowInfo(w) {
                result.append(info)
            }
            var sheetsRef: AnyObject?
            if AXUIElementCopyAttributeValue(w, "AXSheets" as CFString, &sheetsRef) == .success,
               let sheets = sheetsRef as? [AXUIElement] {
                for s in sheets {
                    if let info = axWindowInfo(s) {
                        result.append(info)
                    }
                }
            }
        }
    }
    return result
}

func boundsMatch(_ a: (Double, Double, Double, Double), _ b: (Double, Double, Double, Double), tol: Double = 6.0) -> Bool {
    return abs(a.0 - b.0) <= tol && abs(a.1 - b.1) <= tol && abs(a.2 - b.2) <= tol && abs(a.3 - b.3) <= tol
}

let args = CommandLine.arguments
guard args.count >= 2 else {
    fputs("Usage: wechat_ui_helper <trust|windows|click|hotkey>\n", stderr)
    exit(2)
}

switch args[1] {
case "trust":
    jsonPrint([
        "accessibilityTrusted": AXIsProcessTrusted(),
        "screenCaptureTrusted": CGPreflightScreenCaptureAccess(),
    ])
case "windows":
    let list = CGWindowListCopyWindowInfo(.optionOnScreenOnly, kCGNullWindowID) as? [[String: Any]] ?? []
    let axWins = collectAXWeChatWindows()
    var out: [[String: Any]] = []
    var matchedAX = Set<Int>()

    for w in list {
        let owner = w["kCGWindowOwnerName"] as? String ?? ""
        if owner.contains("WeChat") || owner.contains("微信") {
            let b = w["kCGWindowBounds"] as? [String: Any] ?? [:]
            let x = b["X"] as? Double ?? 0
            let y = b["Y"] as? Double ?? 0
            let width = b["Width"] as? Double ?? 0
            let height = b["Height"] as? Double ?? 0
            var title = w["kCGWindowName"] as? String ?? ""

            for (idx, ax) in axWins.enumerated() {
                if boundsMatch((x, y, width, height), (ax.x, ax.y, ax.width, ax.height)) {
                    matchedAX.insert(idx)
                    if title.isEmpty && !ax.title.isEmpty {
                        title = ax.title
                    }
                    break
                }
            }

            out.append([
                "windowId": w["kCGWindowNumber"] as? Int ?? 0,
                "owner": owner,
                "title": title,
                "layer": w["kCGWindowLayer"] as? Int ?? 0,
                "sharing": w["kCGWindowSharingState"] as? Int ?? 0,
                "x": x,
                "y": y,
                "width": width,
                "height": height,
            ])
        }
    }

    for (idx, ax) in axWins.enumerated() where !matchedAX.contains(idx) && !ax.title.isEmpty {
        out.append([
            "windowId": 0,
            "owner": "微信",
            "title": ax.title,
            "layer": 0,
            "sharing": 1,
            "x": ax.x,
            "y": ax.y,
            "width": ax.width,
            "height": ax.height,
        ])
    }

    jsonPrint(out)
case "click":
    guard args.count >= 4, let x = Double(args[2]), let y = Double(args[3]) else {
        fputs("Usage: wechat_ui_helper click <x> <y> [ms]\n", stderr)
        exit(2)
    }
    let ms = args.count >= 5 ? (UInt32(args[4]) ?? 15) : 15
    let pt = CGPoint(x: x, y: y)
    CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: pt, mouseButton: .left)?.post(tap: .cghidEventTap)
    usleep(20000)
    CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: pt, mouseButton: .left)?.post(tap: .cghidEventTap)
    usleep(ms * 1000)
    CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: pt, mouseButton: .left)?.post(tap: .cghidEventTap)
    jsonPrint(["ok": true, "x": x, "y": y, "ms": ms])
case "hotkey":
    guard args.count >= 3, let kc = keyCodeForName(args[2]) else {
        fputs("Usage: wechat_ui_helper hotkey <key> [modifiers]\n", stderr)
        exit(2)
    }
    let flags = args.count >= 4 ? flagsForModifiers(args[3]) : CGEventFlags()
    let down = CGEvent(keyboardEventSource: nil, virtualKey: kc, keyDown: true)
    down?.flags = flags
    let up = CGEvent(keyboardEventSource: nil, virtualKey: kc, keyDown: false)
    up?.flags = flags
    down?.post(tap: .cghidEventTap)
    usleep(25000)
    up?.post(tap: .cghidEventTap)
    jsonPrint(["ok": true, "key": args[2]])
case "activate":
    guard let app = NSRunningApplication.runningApplications(withBundleIdentifier: "com.tencent.xinWeChat").first else {
        jsonPrint(["ok": false, "error": "WeChat not running"])
        exit(1)
    }
    app.unhide()
    app.activate(options: [.activateIgnoringOtherApps])
    let axApp = AXUIElementCreateApplication(app.processIdentifier)
    var winsRef: AnyObject?
    if AXUIElementCopyAttributeValue(axApp, kAXWindowsAttribute as CFString, &winsRef) == .success,
       let wins = winsRef as? [AXUIElement] {
        for w in wins {
            AXUIElementSetAttributeValue(w, kAXMinimizedAttribute as CFString, kCFBooleanFalse)
            AXUIElementPerformAction(w, kAXRaiseAction as CFString)
        }
    }
    jsonPrint(["ok": true, "pid": app.processIdentifier])
case "menu":
    guard args.count >= 4 else {
        fputs("Usage: wechat_ui_helper menu <menuBarTitle> <menuItemTitle>\n", stderr)
        exit(2)
    }
    let barTitle = args[2]
    let itemTitle = args[3]
    guard let app = NSRunningApplication.runningApplications(withBundleIdentifier: "com.tencent.xinWeChat").first else {
        jsonPrint(["ok": false, "error": "WeChat not running"])
        exit(1)
    }
    let axApp = AXUIElementCreateApplication(app.processIdentifier)
    var mbRef: AnyObject?
    guard AXUIElementCopyAttributeValue(axApp, kAXMenuBarAttribute as CFString, &mbRef) == .success,
          let mb = mbRef else {
        jsonPrint(["ok": false, "error": "No menu bar"])
        exit(1)
    }
    let mbEl = mb as! AXUIElement
    var mbChildrenRef: AnyObject?
    guard AXUIElementCopyAttributeValue(mbEl, kAXChildrenAttribute as CFString, &mbChildrenRef) == .success,
          let mbChildren = mbChildrenRef as? [AXUIElement] else {
        jsonPrint(["ok": false, "error": "No menu bar items"])
        exit(1)
    }
    var clicked = false
    for mbItem in mbChildren {
        var t: AnyObject?
        AXUIElementCopyAttributeValue(mbItem, kAXTitleAttribute as CFString, &t)
        if (t as? String) == barTitle {
            var subRef: AnyObject?
            if AXUIElementCopyAttributeValue(mbItem, kAXChildrenAttribute as CFString, &subRef) == .success,
               let subs = subRef as? [AXUIElement], let menu = subs.first {
                var itemsRef: AnyObject?
                if AXUIElementCopyAttributeValue(menu, kAXChildrenAttribute as CFString, &itemsRef) == .success,
                   let items = itemsRef as? [AXUIElement] {
                    for it in items {
                        var itTitle: AnyObject?
                        AXUIElementCopyAttributeValue(it, kAXTitleAttribute as CFString, &itTitle)
                        if (itTitle as? String) == itemTitle {
                            let err = AXUIElementPerformAction(it, kAXPressAction as CFString)
                            clicked = (err == .success)
                            break
                        }
                    }
                }
            }
            break
        }
    }
    jsonPrint(["ok": clicked, "menu": barTitle, "item": itemTitle])
default:
    fputs("Unknown command: \(args[1])\n", stderr)
    exit(2)
}
