// TEST-ONLY: simulates a *physical* user from a separate process. Events here carry NO ghi tag (userData 0).
//   inject nudge DX DY / nudgemove DX DY   relative to the CURRENT cursor (never jumps to a corner)
//   inject warp X Y     CGWarpMouseCursorPosition (no event; exercises cursor-divergence detection)
//   inject move X Y     untagged mouseMoved event (exercises the event tap)
//   inject key          untagged tap of Shift
//   inject keydown K    / inject keyup K   hold/release a key by virtual keycode (56 = Shift): the human "holding a modifier"
//   inject hotkey       Ctrl+Opt+Cmd+. (emergency stop chord)
import Foundation; import CoreGraphics
let a = CommandLine.arguments; guard a.count >= 2 else { exit(2) }
let src = CGEventSource(stateID: .hidSystemState)
func flagFor(_ k: Int) -> CGEventFlags { switch k { case 56: return .maskShift; case 55: return .maskCommand; case 58: return .maskAlternate; case 59: return .maskControl; default: return [] } }
switch a[1] {
case "nudge": let c = CGEvent(source: nil)!.location; CGWarpMouseCursorPosition(CGPoint(x: c.x + Double(a[2])!, y: c.y + Double(a[3])!))
case "nudgemove": let c = CGEvent(source: nil)!.location; CGEvent(mouseEventSource: src, mouseType: .mouseMoved, mouseCursorPosition: CGPoint(x: c.x + Double(a[2])!, y: c.y + Double(a[3])!), mouseButton: .left)?.post(tap: .cghidEventTap)
case "warp": CGWarpMouseCursorPosition(CGPoint(x: Double(a[2])!, y: Double(a[3])!))
case "move": CGEvent(mouseEventSource: src, mouseType: .mouseMoved, mouseCursorPosition: CGPoint(x: Double(a[2])!, y: Double(a[3])!), mouseButton: .left)?.post(tap: .cghidEventTap)
case "key": for d in [true, false] { CGEvent(keyboardEventSource: src, virtualKey: 56, keyDown: d)?.post(tap: .cghidEventTap) }
case "keydown": let k = Int(a[2])!; let e = CGEvent(keyboardEventSource: src, virtualKey: CGKeyCode(k), keyDown: true); e?.flags = flagFor(k); e?.type = .flagsChanged; e?.post(tap: .cghidEventTap)
case "keyup": let k = Int(a[2])!; let e = CGEvent(keyboardEventSource: src, virtualKey: CGKeyCode(k), keyDown: false); e?.flags = []; e?.type = .flagsChanged; e?.post(tap: .cghidEventTap)
case "hotkey": // press modifiers one by one (as a human would), then the key, then release in reverse
  let steps: [(Int, CGEventFlags)] = [(59, .maskControl), (58, [.maskControl, .maskAlternate]), (55, [.maskControl, .maskAlternate, .maskCommand])]
  for (k, f) in steps { let e = CGEvent(keyboardEventSource: src, virtualKey: CGKeyCode(k), keyDown: true); e?.type = .flagsChanged; e?.flags = f; e?.post(tap: .cghidEventTap); usleep(20000) }
  for d in [true, false] { let e = CGEvent(keyboardEventSource: src, virtualKey: 47, keyDown: d); e?.flags = [.maskControl, .maskAlternate, .maskCommand]; e?.post(tap: .cghidEventTap); usleep(30000) }
  for (k, f) in steps.reversed().enumerated() { let rem: CGEventFlags = k == 0 ? [.maskControl, .maskAlternate] : (k == 1 ? [.maskControl] : []); _ = f; let kc = [55, 58, 59][k]; let e = CGEvent(keyboardEventSource: src, virtualKey: CGKeyCode(kc), keyDown: false); e?.type = .flagsChanged; e?.flags = rem; e?.post(tap: .cghidEventTap); usleep(20000) }
default: exit(2)
}
