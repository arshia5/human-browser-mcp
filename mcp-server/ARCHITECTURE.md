# Architecture

```
MCP client ──stdio JSON-RPC──▶ src/mcp/server.ts  (zod-typed tools, structured results, stderr-only logs)
                                   │
                              src/actions/engine.ts   orchestration + state machine
        ┌───────────────┬──────────┴───────────┬───────────────────────┐
 observe (read-only)   coordinates          models/inference        input execution
 src/observe/          src/core/coords.ts   src/models/*            src/native/*
 browser.ts+pageScripts  calibration,        ONNX Runtime (CPU):     InputController (mutex, replay,
 playwright-core/CDP     transforms,          mouse/scroll samplers,   cancellation) ─ InputProvider
                         validation           typing tempo net         ├ NativeProvider ─▶ Swift ghi-input (CoreGraphics)
                                                                       └ SimulationProvider (tests/--simulate)
```

## Separation of concerns
| Layer | Responsibility | Must not |
|---|---|---|
| Observation | Read tabs/DOM/geometry/focus/scroll; hit-testing; signatures for verification | Click, type, scroll, focus, navigate, mutate DOM (static test enforces) |
| Inference | Produce timing/path schedules from ONNX models | Touch the OS |
| Coordinates | Convert normalized/document/viewport/screen/physical coordinates; empirical calibration; reject unreliable mappings | Hard-code offsets |
| Input | Serialized native events, replay in real time, cancel, release | Decide *what* to click |
| Orchestration | Lifecycle, bounds, verification, structured errors | Bypass the provider |

## Action lifecycle (every interactive tool)
1. **Observe** – focus/dialog check; pre-action signature (URL, tab count, DOM/text hash, hit-test grid hash, focus, target state, navigation counters).
2. **Resolve** – fresh geometry for the element ref (frame offsets, shadow DOM, scroll-clipped visible centre); identity fingerprint compared (`STALE_ELEMENT`); stability re-check for layout shift.
3. **Validate** – visible, enabled, editable (for typing), not `pointer-events:none`, hit-test not occluded, sensitive-target confirmation, domain allowlist, authorization, calibration valid for current window/DPR (else recalibrate), point on a display.
4. **Execute** – mouse path from the mouse model → native moves → **landing verification** (the page must report a *fresh* pointer event within 3 px of the intended point) → geometry refresh and hit-test at the actual point → click. Typing: focus verified, per-character focus guard, model delays.
5. **Verify** – bounded window comparing signatures: navigation / reload / SPA / hash / new tab / native dialog / modal / DOM / element-state / layout / focus-only. "No observable change" ⇒ `partial`, never a retry.
6. **Return** – `ToolResult` (status, actionId, duration, verification, warnings, error code).

State machine: `IDLE → OBSERVING → RESOLVING → VALIDATING → EXECUTING → VERIFYING → COMPLETED | FAILED | CANCELLED | DISCONNECTED`. `CANCELLED` is latched until `resume(confirm=true)`.

## Coordinate calibration
Playwright cannot move the pointer, so calibration is empirical and uses only a passive `mousemove` listener (`window.__ghiProbe`, the single documented page-side write). The server moves the **native** cursor to ≥3 known screen points and reads `clientX/clientY` back; a per-axis least-squares affine fit gives scale+offset. Rejected when: <3 points, degenerate spread, non-positive/anisotropic scale, scale ≠ the page's own `event.screenX/clientX` ratio (zoom prior) by >10 %, residual >1.5 px. Invalidated on window move/resize, DPR change, age >120 s. Physical pixels: `screen2physical` uses each display's backing scale; multi-monitor frames may have negative origins (CG top-left global space).

## Manual intervention
The Swift helper tags every posted event with `eventSourceUserData = 0x47484931`. A listen-only event tap flags **untagged** events (physical input) while armed; a cursor-divergence watchdog is only a best-effort backup (our own posts overwrite the cursor, so it can miss nudges during continuous replay) — therefore interactive input is **refused** without the tap unless `--allow-degraded-detection`; if the OS disables the tap mid-call the helper re-enables it and the host treats it as interference; the landing check independently prevents clicking at a displaced cursor; the Carbon hotkey **Ctrl+Opt+Cmd+.** needs no permission. Detection is armed for the whole tool call (refcounted `track/untrack`), including observation gaps between input phases, and ignored while idle. On trigger: abort every active budget, reject queued waiters, `releaseAll` (buttons, keys, modifiers), return `CANCELLED`, latch. The helper also releases everything when stdin closes or on SIGINT/SIGTERM.

## Bounded execution
`Budget` = deadline (AbortController), maxActions, maxRetries, maxIterations, cooperative `sleep`/`guard`. `withRetry` only retries idempotent operations. Input queue depth ≤16 (`BUSY`).

## Decisions
* Navigate via native Cmd+L + typing (Playwright must not navigate).
* Mouse/scroll "models" are nonparametric kNN functional samplers (not neural nets); re-expressed as ONNX tensor graphs with the random draws as inputs. Typing is an MLP exported to ONNX with the autoregressive loop in TypeScript. See `MODELS.md`.
* `playwright-core` (no browser download); browser launched as a plain process with the URL as a launch argument.


## Targeting and auto-scroll (agent ergonomics)

`click`, `type_text` and `scroll_to` accept a Playwright-style locator (`target`) or a `ref`. `BrowserObserver.find` (read-only, all frames/open shadow roots) resolves the locator; ambiguity is an error with candidates (`AMBIGUOUS_TARGET`), never a guess. `Engine.ensureReachable` then makes the element reachable: `bringIntoView('visible')` scrolls clipping nested containers (innermost first, both axes) and finally the document using the same calibrated native wheel path as `scroll`; `bringIntoView('unoccluded')` repositions an in-view target covered by a sticky header/overlay (2 bounded attempts). All of it runs inside the action's deadline/action budget and InputMutex; the normal Resolve→Validate→Execute→Verify pipeline then proceeds with fresh geometry.
