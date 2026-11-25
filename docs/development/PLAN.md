# PLAN — npm browser MCP server (spec: CLAUDE.md, headed "AGENTS.md")

Package dir: `mcp-server/` (TypeScript). Python/PyTorch is dev-time only (model conversion + parity fixtures).
Originals under `artifacts/` and `human_motion/` are never modified.

## Findings from inspection (2026-11-24)
- Spec lives in `CLAUDE.md` (no separate AGENTS.md exists).
- Release bundle `artifacts/usable_models/`: `typing_model.pt` (TempoMixtureAR MLP, 27,668 params, true PyTorch),
  `mouse_model.npz` / `scroll_model.npz` (ConditionalFunctionalKernel: kNN over stored trajectories + weighted choice + blend; NOT neural).
- Other `.pt` (CVAE, flows, smoke) are superseded baselines -> manifest: "not converted: not a release default".
- Typing model is printable-ASCII only; spec wants Unicode -> non-model fallback timing + warning.
- Toolchain: node 26, npm 12, swift 6.4, torch 2.15, onnxruntime 1.32 in .venv; `onnx` must be added (dev only).
- Directory is not a git repo; do not init/commit unless asked.

## Model strategy
- Typing: export `TempoMixtureAR.forward(pairs)` (dynamic seq len); AR sampling loop in TS. Parity over all 95x95 pairs.
- Mouse/scroll: wrap npz arrays as buffers in an nn.Module; kNN (distance + TopK), weights, cumulative choice, blend implemented as tensor ops with
  random draws (uniforms) as graph inputs -> ONNX. Parity vs original `sample()` given identical draws.
- PCHIP + renderer ported to TS, tested vs scipy fixtures.
- Seeds are not reproducible across runtimes (numpy PCG64 not ported); documented. Fixtures feed recorded draws instead.

## Phases (each has pass/fail exit criteria)
1. **Models**: export ONNX, parity tests, benchmark, `models/manifest.json` with sha256. PASS: max abs diff < 1e-4 on all fixtures.
2. **TS core (pure)**: coordinates, state machine, input mutex, deadlines/bounds, result types. PASS: unit tests.
3. **Native**: Swift helper (JSON-lines), simulation provider, same interface. PASS: protocol tests + sim tests.
4. **Observation**: playwright-core read-only (CDP attach), isolation enforced by lint/test. PASS: tests vs test site.
5. **Action lifecycle**: observe/resolve/validate/execute/verify. PASS: success + failure tests.
6. **MCP tools**: stdio server. PASS: protocol compliance tests.
7. **Test website + E2E** (simulation first; real input requires user permission grants + user present).
8. **Packaging**: `npm pack`, install in clean dir, initialize + tools/list over stdio.
9. **Docs**: README, ARCHITECTURE, MODELS manifest doc, TEST_REPORT, LICENSING review.

## Constraints/decisions
- Playwright never navigates/clicks/types/scrolls/focuses. Navigation via native Cmd+L + typing.
- Coordinates calibrated empirically via passive mousemove listener; window math is only a prior.
- Tag injected CGEvents via eventSourceUserData; untagged HID events seen by event tap => cancel.
- Real-input tests move the user's mouse; schedule with user. Do everything possible in simulation first.
- No publish to npm without explicit authorization.

## Blockers / open
- Real native input needs Accessibility + Input Monitoring grants (user action).
- Licensing: EOTT-derived scroll centers (redistribution unclear), Aalto data non-commercial -> blocks public publish only.

## Status (2026-11-24): all phases complete — see PROGRESS.md and mcp-server/TEST_REPORT.md.
Remaining non-blocking caveats (documented): Node 20/22 untested; multi-monitor, Intel, other browsers, other zoom levels untested; public publish blocked by licensing (EOTT unclear, 136M Keystrokes non-commercial) and not authorized.
