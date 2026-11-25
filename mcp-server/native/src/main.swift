// ghi-input: native macOS input helper. JSON-lines over stdin/stdout. All real input is posted through CoreGraphics and tagged
// with eventSourceUserData so that untagged (physical) events can be told apart. stderr = diagnostics only.
import Foundation
import AppKit
import CoreGraphics
import Carbon.HIToolbox
import ApplicationServices

var signalSources: [DispatchSourceSignal] = []
let TAG: Int64 = 0x47484931 // "GHI1"
let source = CGEventSource(stateID: .combinedSessionState)
var pressedButtons = Set<Int>()   // 0 left, 1 right, 2 other
var pressedKeys = Set<Int>()
var lastPostedAt = Date.distantPast
var lastPostedPos = CGPoint.zero
var armed = false
var tapOK = false
var tapRef: CFMachPort?
let stateLock = NSRecursiveLock()   // guards pressed* sets and event posting: releaseAll runs on the reader thread, handle() on main

func emit(_ obj: [String: Any]) {
  guard let d = try? JSONSerialization.data(withJSONObject: obj, options: []), var s = String(data: d, encoding: .utf8) else { return }
  s += "\n"; FileHandle.standardOutput.write(s.data(using: .utf8)!)
}
func cursor() -> CGPoint { CGEvent(source: nil)?.location ?? .zero }
func tag(_ e: CGEvent) { e.setIntegerValueField(.eventSourceUserData, value: TAG); lastPostedAt = Date() }

let keyMap: [String: Int] = ["a":0,"s":1,"d":2,"f":3,"h":4,"g":5,"z":6,"x":7,"c":8,"v":9,"b":11,"q":12,"w":13,"e":14,"r":15,"y":16,"t":17,"1":18,"2":19,"3":20,"4":21,"6":22,"5":23,"=":24,"9":25,"7":26,"-":27,"8":28,"0":29,"]":30,"o":31,"u":32,"[":33,"i":34,"p":35,"return":36,"enter":36,"l":37,"j":38,"'":39,"k":40,";":41,"\\":42,",":43,"/":44,"n":45,"m":46,".":47,"tab":48,"space":49,"`":50,"delete":51,"backspace":51,"escape":53,"esc":53,"left":123,"right":124,"down":125,"up":126,"home":115,"end":119,"pageup":116,"pagedown":121,"forwarddelete":117,"f1":122,"f2":120,"f3":99,"f4":118,"f5":96,"f6":97,"f7":98,"f8":100,"f9":101,"f10":109,"f11":103,"f12":111]
let modKeyCodes: [String: (Int, CGEventFlags)] = ["cmd":(55,.maskCommand),"command":(55,.maskCommand),"shift":(56,.maskShift),"alt":(58,.maskAlternate),"option":(58,.maskAlternate),"ctrl":(59,.maskControl),"control":(59,.maskControl)]

func postKey(_ code: Int, down: Bool, flags: CGEventFlags) {
  guard let e = CGEvent(keyboardEventSource: source, virtualKey: CGKeyCode(code), keyDown: down) else { return }
  e.flags = flags; tag(e); e.post(tap: .cghidEventTap)
  if down { pressedKeys.insert(code) } else { pressedKeys.remove(code) }
}
func postMouse(_ type: CGEventType, _ p: CGPoint, button: CGMouseButton = .left, clicks: Int64 = 1) {
  guard let e = CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: p, mouseButton: button) else { return }
  e.setIntegerValueField(.mouseEventClickState, value: clicks); tag(e); e.post(tap: .cghidEventTap)
  lastPostedPos = p
}
func releaseAll() -> [String: Any] {
  // Release ONLY what this helper pressed. Never post blanket modifier key-ups: that would break keys the human is holding in other apps.
  stateLock.lock(); defer { stateLock.unlock() }
  let pos = cursor(); var released: [String] = []
  for b in pressedButtons { let t: CGEventType = b == 0 ? .leftMouseUp : (b == 1 ? .rightMouseUp : .otherMouseUp); postMouse(t, pos, button: b == 0 ? .left : (b == 1 ? .right : .center)); released.append("button\(b)") }
  pressedButtons.removeAll()
  for k in pressedKeys { postKey(k, down: false, flags: []); released.append("key\(k)") }
  pressedKeys.removeAll()
  return ["released": released]
}

func displays() -> [[String: Any]] {
  NSScreen.screens.enumerated().map { (i, s) in
    // NSScreen is bottom-left origin; CG global is top-left of primary display.
    let primaryH = NSScreen.screens.first?.frame.height ?? s.frame.height
    let f = s.frame
    return ["id": i, "x": f.origin.x, "y": primaryH - f.origin.y - f.height, "width": f.width, "height": f.height, "scale": s.backingScaleFactor, "main": i == 0]
  }
}
func permissions() -> [String: Any] {
  let ax = AXIsProcessTrusted()
  var listen = false; if #available(macOS 10.15, *) { listen = CGPreflightListenEventAccess() }
  var post = false; if #available(macOS 10.15, *) { post = CGPreflightPostEventAccess() }
  return ["accessibility": ax, "inputMonitoring": listen, "postEvent": post, "eventTap": tapOK, "pid": ProcessInfo.processInfo.processIdentifier,
          "note": "Permissions are attributed to the responsible process (usually the terminal/host app launching this helper). Rebuilding the helper changes its signature and may require re-granting."]
}
func windows(owner: String?) -> [[String: Any]] {
  guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return [] }
  return list.compactMap { w in
    guard let name = w[kCGWindowOwnerName as String] as? String, (owner == nil || name.localizedCaseInsensitiveContains(owner!)),
          let b = w[kCGWindowBounds as String] as? [String: Double], (w[kCGWindowLayer as String] as? Int) == 0 else { return nil }
    return ["owner": name, "title": (w[kCGWindowName as String] as? String) ?? "", "pid": w[kCGWindowOwnerPID as String] ?? 0, "x": b["X"] ?? 0, "y": b["Y"] ?? 0, "width": b["Width"] ?? 0, "height": b["Height"] ?? 0]
  }
}
func frontmost() -> [String: Any] {
  let a = NSWorkspace.shared.frontmostApplication
  return ["name": a?.localizedName ?? "", "bundleId": a?.bundleIdentifier ?? "", "pid": a?.processIdentifier ?? 0]
}

func handle(_ req: [String: Any]) -> [String: Any] {
  stateLock.lock(); defer { stateLock.unlock() }
  let cmd = req["cmd"] as? String ?? ""
  func num(_ k: String) -> Double? { (req[k] as? NSNumber)?.doubleValue }
  switch cmd {
  case "ping": return ["pong": true, "version": "0.1.0", "tag": TAG]
  case "permissions": return permissions()
  case "displays": return ["displays": displays()]
  case "cursor": let p = cursor(); return ["x": p.x, "y": p.y]
  case "windows": return ["windows": windows(owner: req["owner"] as? String)]
  case "frontmost": return frontmost()
  case "activate":
    if let pid = num("pid"), let app = NSRunningApplication(processIdentifier: pid_t(pid)) { return ["activated": app.activate(options: [.activateIgnoringOtherApps])] }
    return ["error": "pid required"]
  case "arm": armed = (req["on"] as? Bool) ?? true; if armed { lastPostedPos = .zero; lastPostedAt = Date() }; return ["armed": armed]
  case "move":
    guard let x = num("x"), let y = num("y") else { return ["error": "x,y required"] }
    let p = CGPoint(x: x, y: y); let t: CGEventType = pressedButtons.contains(0) ? .leftMouseDragged : .mouseMoved
    postMouse(t, p); return ["x": x, "y": y]
  case "mouseDown", "mouseUp":
    let b = Int(num("button") ?? 0); let p = cursor(); let down = cmd == "mouseDown"
    let type: CGEventType = b == 0 ? (down ? .leftMouseDown : .leftMouseUp) : (b == 1 ? (down ? .rightMouseDown : .rightMouseUp) : (down ? .otherMouseDown : .otherMouseUp))
    postMouse(type, p, button: b == 0 ? .left : (b == 1 ? .right : .center), clicks: Int64(num("clicks") ?? 1))
    if down { pressedButtons.insert(b) } else { pressedButtons.remove(b) }
    return ["ok": true]
  case "scroll":
    let dy = Int32(num("dy") ?? 0), dx = Int32(num("dx") ?? 0)
    guard let e = CGEvent(scrollWheelEvent2Source: source, units: .pixel, wheelCount: 2, wheel1: dy, wheel2: dx, wheel3: 0) else { return ["error": "scroll event failed"] }
    tag(e); e.post(tap: .cghidEventTap); return ["ok": true]
  case "typeText": // one grapheme/char per call; timing is driven by the caller
    guard let s = req["text"] as? String, !s.isEmpty else { return ["error": "text required"] }
    let u = Array(s.utf16.prefix(20))
    for down in [true, false] { guard let e = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: down) else { continue }
      e.keyboardSetUnicodeString(stringLength: u.count, unicodeString: u); e.flags = []; tag(e); e.post(tap: .cghidEventTap); if down { usleep(UInt32((num("holdMs") ?? 20) * 1000)) } }
    return ["ok": true]
  case "key", "keyDown", "keyUp": // {key:"l", modifiers:["cmd"]}
    guard let k = (req["key"] as? String)?.lowercased(), let code = keyMap[k] else { return ["error": "unknown key"] }
    let mods = (req["modifiers"] as? [String] ?? []).map { $0.lowercased() }
    var flags = CGEventFlags(); for m in mods { guard let mm = modKeyCodes[m] else { return ["error": "unknown modifier \(m)"] }; flags.insert(mm.1) }
    if cmd == "keyUp" { postKey(code, down: false, flags: flags); return ["ok": true] }
    for m in mods { postKey(modKeyCodes[m]!.0, down: true, flags: flags) }
    postKey(code, down: true, flags: flags)
    if cmd == "key" { usleep(UInt32((num("holdMs") ?? 30) * 1000)); postKey(code, down: false, flags: flags); for m in mods.reversed() { postKey(modKeyCodes[m]!.0, down: false, flags: []) } }
    return ["ok": true]
  case "state":
    let src = CGEventSourceStateID.combinedSessionState; let f = CGEventSource.flagsState(src)
    func down(_ k: Int) -> Bool { CGEventSource.keyState(src, key: CGKeyCode(k)) }
    return ["flags": ["shift": f.contains(.maskShift), "control": f.contains(.maskControl), "option": f.contains(.maskAlternate), "command": f.contains(.maskCommand)],
            "keys": ["shiftKey": down(56), "cmdKey": down(55), "optKey": down(58), "ctrlKey": down(59)],
            "buttons": ["left": CGEventSource.buttonState(src, button: .left), "right": CGEventSource.buttonState(src, button: .right)],
            "helperPressedKeys": pressedKeys.count, "helperPressedButtons": pressedButtons.count]
  case "releaseAll": return releaseAll()
  case "quit": _ = releaseAll(); exit(0)
  default: return ["error": "unknown cmd \(cmd)"]
  }
}

// ---- stdin reader (background) -> main queue handler
let reader = Thread {
  while let line = readLine(strippingNewline: true) {
    guard let d = line.data(using: .utf8), let req = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any] else { emit(["ok": false, "error": "bad json"]); continue }
    let id = req["id"]
    // releaseAll must work even if the main queue is busy: run directly
    if (req["cmd"] as? String) == "releaseAll" { var r = releaseAll(); r["ok"] = true; r["id"] = id as Any; emit(r); continue }
    DispatchQueue.main.async {
      var r = handle(req); if let e = r["error"] { r = ["ok": false, "error": e] } else { r = ["ok": true, "result": r] }
      r["id"] = id as Any; emit(r)
    }
  }
  _ = releaseAll(); exit(0) // parent closed stdin: never leave buttons/modifiers pressed
}

// ---- user-input detection: (1) listen-only event tap (untagged events), (2) cursor-divergence fallback
func installTap() {
  let types: [CGEventType] = [.mouseMoved, .leftMouseDown, .leftMouseUp, .rightMouseDown, .rightMouseUp, .leftMouseDragged, .rightMouseDragged, .scrollWheel, .keyDown, .flagsChanged]
  let mask: CGEventMask = types.reduce(CGEventMask(0)) { $0 | (CGEventMask(1) << CGEventMask($1.rawValue)) }
  let cb: CGEventTapCallBack = { _, type, event, _ in
    if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
      // The OS disabled the tap: physical-input detection was blind for an unknown interval. Re-enable, report, and let the host fail conservatively.
      tapOK = false; if let t = tapRef { CGEvent.tapEnable(tap: t, enable: true); tapOK = CGEvent.tapIsEnabled(tap: t) }
      emit(["event": "tap_disabled", "reenabled": tapOK]); return Unmanaged.passUnretained(event)
    }
    if event.getIntegerValueField(.eventSourceUserData) != TAG && armed {
      emit(["event": "user_input", "kind": "\(type.rawValue)", "via": "eventTap"])
    }
    return Unmanaged.passUnretained(event)
  }
  if let tap = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .listenOnly, eventsOfInterest: mask, callback: cb, userInfo: nil) {
    let src = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0); CFRunLoopAddSource(CFRunLoopGetMain(), src, .commonModes); CGEvent.tapEnable(tap: tap, enable: true); tapRef = tap; tapOK = true
  } else { tapOK = false; FileHandle.standardError.write("event tap unavailable (Input Monitoring not granted); using cursor-divergence detection only\n".data(using: .utf8)!) }
}
Timer.scheduledTimer(withTimeInterval: 0.008, repeats: true) { _ in
  // Best-effort backup (primary detection is the event tap). Our own posts overwrite the cursor, so a human nudge is only visible between a
  // physical move and our next post: this can MISS movement during continuous replay. Hence interactive input is refused when the tap is unavailable
  // unless the host opted in to degraded detection.
  // With a working event tap detection is exact, so the watchdog stays conservative (idle-after-post gate) to avoid false positives from our own fast replay.
  guard armed, lastPostedPos != .zero, Date().timeIntervalSince(lastPostedAt) > (tapOK ? 0.05 : 0.002) else { return }
  let p = cursor(); if hypot(p.x - lastPostedPos.x, p.y - lastPostedPos.y) > 6 { emit(["event": "user_input", "via": "cursorDivergence", "dx": p.x - lastPostedPos.x, "dy": p.y - lastPostedPos.y]); lastPostedPos = p }
}
// Emergency stop: Ctrl+Opt+Cmd+. (Carbon hotkey; needs no TCC permission)
var hot: EventHotKeyRef?
var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
InstallEventHandler(GetApplicationEventTarget(), { _, _, _ in emit(["event": "emergency_stop", "via": "hotkey"]); return noErr }, 1, &spec, nil, nil)
RegisterEventHotKey(UInt32(kVK_ANSI_Period), UInt32(controlKey | optionKey | cmdKey), EventHotKeyID(signature: OSType(0x47484931), id: 1), GetApplicationEventTarget(), 0, &hot)
for sig in [SIGINT, SIGTERM, SIGHUP] { signal(sig, SIG_IGN); let s = DispatchSource.makeSignalSource(signal: sig, queue: .main); s.setEventHandler { _ = releaseAll(); exit(0) }; s.resume(); signalSources.append(s) }
installTap()
reader.start()
emit(["event": "ready", "permissions": permissions()])
let app = NSApplication.shared; app.setActivationPolicy(.prohibited); app.run()
