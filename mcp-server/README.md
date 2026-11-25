# human-browser-mcp

A local [MCP](https://modelcontextprotocol.io) server for **authorized** browser automation, accessibility testing and HCI research on macOS.

* **Observation is read-only.** Playwright (`playwright-core`) attaches over CDP and only *reads*: tabs, DOM, accessibility tree, geometry, focus, scroll state, iframes, open shadow DOM. It never clicks, types, scrolls, focuses or navigates (enforced by `test/isolation.test.ts`).
* **All real input is native.** Clicks, typing, scrolling and shortcuts are posted through a Swift/CoreGraphics helper (`native/bin/ghi-input`) after every action has gone **Observe → Resolve → Validate → Execute → Verify → Return**.
* **Human-like timing from local ONNX models** (mouse paths, scroll kinetics, keystroke intervals) trained on public HCI datasets. No Python, PyTorch or Docker at runtime.
* **Physical user input always wins.** Moving the mouse (or pressing **Ctrl+Opt+Cmd+.**) cancels the running and queued actions, releases buttons/modifiers and blocks further input until you explicitly `resume`.

> Intended use: controlled HCI research, simulation and accessibility testing on sites you are authorized to test. It must not be used to evade a website's security or bot-detection, defeat CAPTCHAs, or bypass authentication/access controls — it does not try to, and sensitive/irreversible targets require explicit confirmation.

> **Using this from an agent? Read [AGENT_GUIDE.md](AGENT_GUIDE.md)** — targeting, every tool, recipes, error codes and recovery. The server also serves it as the MCP resource `guide://human-browser-mcp/agent-guide` and ships a short version in its `instructions`.

## Using the write tools (Playwright-style)

The agent behaves like a person: it **never types a URL into the address bar** (`navigate` finds and clicks a link; typing URLs is available only with `--allow-address-bar`), scrolls like a person (real wheel input), opens dropdowns with a real click, and if you move the mouse it just stops and returns `CANCELLED` — the browser is never closed or touched by a cancel (a browser started by `browser_launch` is only closed when the server process exits).

`click` and `type_text` take a **locator**, not coordinates and not a scroll plan:

```jsonc
click      { "target": { "role": "button", "name": "Add to cart" } }
click      { "target": { "text": "Save", "nth": 1 } }          // 0-based, when several match
type_text  { "target": { "label": "Email" }, "text": "me@example.com" }
scroll_to  { "target": { "selector": "#reviews" } }            // e.g. before reading
select_option { "target": { "label": "Country" }, "option": "Canada" }   // native <select> or custom dropdown
hover      { "target": { "text": "Products" } }                // open hover menus
navigate   { "url": "https://site/pricing" }                  // clicks a link to that URL
```

The server finds the element (read-only), **scrolls it into view itself** (nested scroll containers, horizontal scrollers, and away from sticky headers), calibrates, moves the real cursor, clicks, and verifies the outcome. If several elements match it returns `AMBIGUOUS_TARGET` with candidate refs instead of guessing; `ref` values from `page_snapshot`/`find_elements` still work. Scrolling is done with real wheel input, bounded by the same deadline/action limits, and reported as `scrolledPx`.

## Requirements
* **macOS 12+ only** (Apple Silicon or Intel; the package declares `"os": ["darwin"]`). The `InputProvider` interface is platform-independent so Windows/Linux providers can be added later, but none exists yet.
* Node.js ≥ 20 (`engines` follows `playwright-core`'s requirement). The test suite ran on Node 26; the 26-step real-websites run used Node 24. Node 20/22 are unverified.
* A Chromium-family browser (Chrome, Chromium, Edge, Brave). The package does **not** download a browser.
* macOS permissions for the app that launches the server (your terminal / MCP host): **Accessibility** (posting input) and **Input Monitoring** (detecting physical keyboard input). **Without the event tap (Input Monitoring) the server refuses interactive input (`PERMISSION_DENIED`)** unless the human starts it with `--allow-degraded-detection`, which leaves only a best-effort cursor-divergence check that can miss a manual mouse nudge during continuous cursor replay (our own events overwrite the cursor) and cannot see the keyboard. Use the `permission_diagnostics` tool.

## Install
```sh
# From a clone of the repository (the ONNX models and the native helper are committed; no Python or Swift needed):
cd mcp-server && npm ci && npm run build
node dist/cli.js --help

# This package has NOT been published. Build and install the local tarball:
npm pack                                   # produces human-browser-mcp-0.1.0.tgz (~21 MB)
npm install -g ./human-browser-mcp-0.1.0.tgz
human-browser-mcp --help
# or run it without a global install (explicit tarball so npm can never resolve an unrelated public package of the same name):
npx --package ./human-browser-mcp-0.1.0.tgz human-browser-mcp --help
```
npm 12 blocks dependency install scripts by default; `onnxruntime-node`'s postinstall is not needed on macOS (its binaries are bundled) and the package was verified from a clean install with it blocked.
Public publishing is intentionally blocked (`prepublishOnly` requires `HBM_ALLOW_PUBLISH=1`) until you explicitly authorize it. Code is MIT (`LICENSE`); the bundled models keep their datasets' terms (`MODEL_LICENSES.md`, `LICENSING.md`).

## Use with an MCP client
```json
{ "mcpServers": { "human-browser": {
  "command": "human-browser-mcp", "args": ["--authorize-input", "--allow-domain", "localhost"] } } }
```
Use the globally installed binary (or `node /absolute/path/to/dist/cli.js`) in client configs — do not use bare `npx human-browser-mcp` while the package is unpublished.
Observation tools work without flags. **Interaction requires `--authorize-input`** (or `HBM_AUTHORIZE_INPUT=1`), set by the human who starts the server — not by the model.

Start a browser the server can attach to, either with the `browser_launch` tool (needs `--authorize-input`) or yourself:
```sh
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --remote-debugging-port=9222 --user-data-dir=/tmp/hbm-profile https://localhost:3000
# then tool: browser_connect { "endpoint": "http://127.0.0.1:9222" }   (loopback only)
```

### CLI options
`--authorize-input`, `--allow-degraded-detection`, `--allow-domain <host>` (repeatable; also `HBM_ALLOW_DOMAINS`), `--simulate`, `--cdp <endpoint>`, `--deadline-ms`, `--max-actions`, `--time-scale` (testing only), `--seed`, `--version`, `--help`.

## Tools
| Group | Tools |
|---|---|
| Browser/tabs | `browser_connect`, `browser_launch`, `tabs_list` |
| Inspection (read-only) | `page_snapshot`, `accessibility_tree`, `element_geometry`, `document_geometry`, `scroll_state` |
| Find | `find_elements` (read-only locator search by text/role/label/placeholder/CSS) |
| Actions (native input) | `calibrate`, `click`, `type_text`, `scroll_to`, `select_option`, `hover`, `scroll`, `inspect_scroll`, `press_key`, `navigate` |
| Control | `stop`, `resume`, `status` |
| Diagnostics | `permission_diagnostics`, `health_check`, `model_status`, `model_benchmark` |

Every result: `{ status: ok|partial|failed|cancelled, actionId, durationMs, state, verification:{verified,checks}, data, warnings[], error:{code,message,details}, untrustedContent }`.
`partial` means input was delivered but the expected effect could not be verified (never retried automatically). Page-derived text is **untrusted data**.

Error codes include `NOT_AUTHORIZED`, `DOMAIN_NOT_ALLOWED`, `CONFIRMATION_REQUIRED`, `STALE_ELEMENT`, `NOT_VISIBLE`, `NOT_ACTIONABLE`, `OCCLUDED`, `LAYOUT_SHIFT`, `COORDINATES_UNRELIABLE`, `CALIBRATION_FAILED`, `FOCUS_LOST`, `FOCUS_MISMATCH`, `DIALOG_BLOCKING`, `BROWSER_DISCONNECTED`, `DEADLINE_EXCEEDED`, `MAX_ACTIONS_EXCEEDED`, `MAX_RETRIES_EXCEEDED`, `CANCELLED`, `RESUME_REQUIRED`, `PERMISSION_DENIED`, `INVALID_ARGUMENT`.

## Who approves what (honest trust model)
The **human** gates are the server flags `--authorize-input` and `--allow-domain`. Per-action `confirm=true` (sensitive targets, quit/close shortcuts) and `resume(confirm=true)` are arguments the *model* supplies, so on their own they are only a speed bump. If the MCP client supports **elicitation**, the server asks the human directly instead and ignores the model-supplied flag (tested with the SDK client). Clients without elicitation fall back to the argument.

## Safety model
* **Manual-intervention policy:** physical-input detection is armed only while an action is running or queued (plus a 250 ms grace). Human input while the server is idle is ignored, so using your computer normally never cancels or latches anything. During an action, any untagged (physical) mouse/keyboard event, cursor divergence, or the emergency hotkey cancels the action and everything queued, releases only the buttons/keys *the helper itself* pressed (it never injects blanket modifier releases), and blocks input until `resume`. Browser disconnects abort actions (`BROWSER_DISCONNECTED`) without latching.
* Local only: CDP endpoints must be loopback. Optional domain allowlist. Confirmation (`confirm=true`) for sensitive/irreversible targets (delete/pay/transfer…) and quit/close shortcuts.
* Password/OTP/card-like fields are redacted in observations and results; typed text is never logged or echoed.
* Bounded execution: deadline, max actions, max retries, max iterations on every operation; destructive/non-idempotent actions are never auto-retried; a click is never repeated because the URL did not change.
* JS dialogs are never auto-dismissed; observation reports `DIALOG_BLOCKING` until the user/native input handles them.

## Known limitations (honest list)
* Real-input behaviour on your machine depends on OS permissions; see `TEST_REPORT.md` for what was and was not verified with real native input.
* Scroll units are rendered CSS pixels; horizontal scrolling reuses the vertical profile (unvalidated). Typing model covers printable ASCII only — other characters use an explicitly warned fallback timing.
* Seeds are reproducible within this runtime only (not bit-compatible with the numpy-trained pipeline).
* Single local browser window focus assumed; the browser must be frontmost (`FOCUS_LOST` otherwise). Newlines/tabs are rejected for single-line fields (they would submit/move focus); use `press_key`.
* Native event-tap detection needs Input Monitoring. The emergency hotkey is registered through Carbon `RegisterEventHotKey`, which does not normally require a permission; the hotkey firing was verified with an injected chord, but only on a machine where the grants were already present, so "no permission needed" is unverified.

See `ARCHITECTURE.md`, `MODELS.md`, `LICENSING.md`, `TEST_REPORT.md`.
