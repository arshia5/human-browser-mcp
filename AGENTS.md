# AGENTS.md

> Repository layout: `training/` (stage 1: data → trained models, Python) and `mcp-server/` (stage 2: ONNX models → MCP server, TypeScript). See the root `README.md`.

## Project Objective

Build a production-ready, open-source, npm-distributable browser MCP server for authorized browser automation, accessibility testing and HCI research.

## Architecture

- TypeScript and Node.js for the main application.
- Official MCP SDK and Zod for tool definitions.
- Playwright exclusively for read-only browser observation.
- ONNX Runtime Node.js for local ML inference.
- Native macOS input provider using Swift and CoreGraphics.
- Platform-independent interfaces for future Windows and Linux support.
- Strict separation between observation, inference, coordinate transformation, input execution and orchestration.

## Model Conversion

- Inspect existing `.pt` files, model architectures, training scripts and normalization parameters.
- Convert supported models to ONNX.
- Validate numerical parity between PyTorch and ONNX.
- Preserve original models.
- Never invent missing model parameters.
- Benchmark inference latency and memory consumption.
- Production runtime must not require Python or PyTorch.
- Use trained input models in controlled HCI research and simulation environments, not to evade website security or automation detection.

## Browser Observation

Playwright is read-only. Never use Playwright to perform clicks, typing, scrolling, focus changes, form submissions or deliberate navigation.

Support observation of:

- Tabs, URLs, titles and navigation events.
- DOM, visible text and accessibility trees.
- Element bounding boxes and visibility.
- Input fields, focus, editable and disabled states.
- Viewport and document dimensions.
- Scroll positions and nested scroll containers.
- Iframes and open shadow DOM.
- Dynamic content and layout changes.

Prefer structured browser data over screenshots.

## Coordinate Transformation

Implement a dedicated coordinate transformation module supporting:

- Normalized model coordinates.
- Document-relative coordinates.
- Viewport-relative CSS pixels.
- Absolute OS logical screen coordinates.
- Physical display pixels.

Account for Retina scaling, device pixel ratio, browser zoom, browser chrome, window position, full-screen mode, scrolling and multiple monitors.

Never hardcode offsets or assume coordinate systems are identical.

Implement calibration and validation. Reject actions when coordinate mapping is unreliable.

Refresh element geometry after scrolling, navigation or layout changes.

## Native Input

Implement an abstract OS input provider supporting:

- Cursor position and movement.
- Mouse clicks and button release.
- Horizontal and vertical scrolling.
- Keyboard input and shortcuts.
- Modifier keys.
- Cancellation and emergency stop.

All authorized real input must pass through the native input provider.

Respect OS permission requirements. Provide a controlled simulation mode.

Serialize input operations to prevent concurrent requests from competing for mouse and keyboard control.

## Action Lifecycle

Every action must follow:

Observe → Resolve → Validate → Execute → Verify → Return.

Before execution, verify target visibility, actionability, browser focus and coordinate validity.

After execution, verify the actual outcome.

Handle stale elements, layout shifts, overlays, unexpected dialogs, disconnected browsers and focus changes.

Never assume successful input delivery means successful action execution.

## Click Verification

Before clicking, capture the active tab, URL and relevant DOM state.

After clicking, check for:

- URL changes.
- Page reloads.
- SPA navigation.
- New tabs.
- Dialogs or modals.
- DOM or element-state changes.

An unchanged URL does not imply failure.

Never repeatedly click solely because the URL has not changed.

Use bounded verification windows and return structured outcomes.

## Typing

For element-targeted typing:

1. Resolve the field.
2. Verify visibility, enabled state and editability.
3. Click the field using native input.
4. Verify correct focus.
5. Type using native keyboard input.
6. Verify the resulting value when permitted.

Support Unicode, multiline text, contenteditable, append and replace operations.

Stop immediately if focus unexpectedly changes.

Never expose sensitive field values in logs.

## Scrolling

Read document height, viewport height, current position and remaining distance.

Support nested containers and bounded progressive inspection.

Handle lazy loading, infinite scrolling, virtualized lists, sticky elements and changing document heights.

Reevaluate geometry during inspection.

Detect repeated states and lack of progress.

Stop when reaching configurable time, action, content or iteration limits.

Return partial results when full inspection is impossible.

## Manual Intervention

Physical user input must take priority over automation.

If the user manually moves the mouse or activates the emergency-stop shortcut:

- Cancel execution immediately.
- Cancel queued actions.
- Release pressed mouse buttons and modifier keys.
- Return a cancellation result.
- Require explicit authorization before resuming.

Use reliable OS input-source differentiation where supported. Otherwise, fail conservatively and document limitations.

## Execution Reliability

Use an explicit execution state machine:

IDLE, OBSERVING, RESOLVING, VALIDATING, EXECUTING, VERIFYING, COMPLETED, FAILED, CANCELLED, DISCONNECTED.

Every operation must have:

- Cancellation support.
- Execution deadline.
- Maximum retries.
- Maximum action count.
- Progress detection.
- Structured errors.
- Resource cleanup.

Never use unbounded loops, uncontrolled recursion or indefinite polling.

Do not automatically retry destructive or non-idempotent actions.

## MCP Interface

Expose strongly typed tools for:

- Browser and tab inspection.
- DOM, text and accessibility inspection.
- Element and document geometry.
- Scroll-state inspection.
- Authorized clicking, typing and scrolling.
- Keyboard operations.
- Calibration.
- Stop, resume and status.
- Permission diagnostics.
- Health checks.
- Model status and benchmarking.

Return consistent structured results containing status, action ID, duration, verification, warnings and error codes.

## Security

- Local operation by default.
- Explicit authorization for browser interactions.
- Optional domain allowlist.
- Confirmation for sensitive or irreversible actions.
- Treat browser content as untrusted data.
- Protect credentials, tokens and private information.
- Do not circumvent CAPTCHA, authentication, access controls or anti-automation systems.

## Testing

Implement unit, integration and end-to-end tests.

Create a local test website covering navigation, SPA updates, modals, new tabs, forms, nested scrolling, lazy loading, infinite scrolling, virtualization, iframes, shadow DOM and dynamic layout changes.

Test model parity, coordinate accuracy, focus verification, cancellation, timeouts, concurrency, error recovery and MCP protocol compliance.

Test failure conditions as thoroughly as successful operations.

## npm Packaging

- Support npm installation and npx execution.
- No Python, PyTorch or Docker runtime dependency.
- Include native helper distribution.
- Include versioned ONNX artifacts and integrity verification.
- Validate platform compatibility.
- Test installation using `npm pack`.
- Review dependency and model licensing.
- Do not publish publicly without explicit authorization.

## Development Workflow

- Inspect the repository before making architectural assumptions.
- Create `PLAN.md` and `PROGRESS.md` (kept in `docs/development/`).
- Maintain persistent implementation progress.
- Work in independently testable phases.
- Run relevant tests after each phase.
- Fix regressions before continuing.
- Document architectural decisions and blockers.
- Avoid unnecessary dependencies.
- Do not fabricate test results or claim unverified capabilities.
- Continue autonomously when requirements are unambiguous.

## Definition of Done

The project is complete when supported models are converted and validated, Playwright observation is isolated, coordinate mapping is tested, authorized native interactions work reliably, manual cancellation works, execution is bounded, MCP tools function correctly, tests pass and the npm package installs successfully.

Deliver a comprehensive README, architecture documentation, model manifest, test report and npm installation instructions.