# PROGRESS

Legend: [ ] todo, [~] in progress, [x] done (verified by test output noted)

- [x] Phase 0: inspect repo, read spec, write PLAN.md/PROGRESS.md
- [x] Phase 1: models -> ONNX + parity + manifest (mcp-server/scripts/export_models.py; parity max diff 1.2e-7 mouse (untied rows), 2.4e-7 scroll, 3.8e-6 typing over all 9025 ASCII pairs; latency p95 <0.3ms)
- [x] Phase 2: TS core (src/core: result,state,bounds,mutex,coords; test/core.test.ts 20 tests; test/models.test.ts 10; test/pchip.test.ts 3)
- [x] Phase 3: native Swift helper (universal arm64+x86_64, ad-hoc signed) + simulation provider + InputController; real-input verified in Phase 7
- [x] Phase 4: Playwright observation (src/observe/browser.ts, only playwright-core importer; test/observe.test.ts 7 pass)
- [x] Phase 5: action lifecycle (src/actions/engine.ts; click E2E in simulation: test/e2e_sim.test.ts 19/19 pass; typing/scroll/cancel/dialog sim tests next)
- [x] Phase 6: MCP tools (src/mcp/server.ts + cli.ts; test/mcp.test.ts 9 pass, test/isolation.test.ts 5 pass)
- [x] Phase 7: test site + E2E (simulation 40 tests) AND real native input run with user present: test/e2e_real.test.ts 12/12 pass (log: mcp-server/test/real-input-run.log)
- [x] Phase 8: npm pack (21.2 MB, 49 files) + clean-dir install + scripts/verify_install.mjs (simulate and native provider) OK
- [x] Phase 9: docs (README, ARCHITECTURE, MODELS, LICENSING, TEST_REPORT generated from real runs)

## Log
- 2026-11-24: Phase 0 complete. Next: install `onnx` in .venv, write `mcp-server/scripts/export_models.py`.

## Decisions
- See PLAN.md "Model strategy".

## Blockers
- None yet. (Real-input E2E will need user grants.)

- 2026-11-24: Phase 1 done. Rows with exactly tied neighbour distances (25 duplicate condition rows in mouse training data) have arbitrary neighbour order in both sklearn and ORT; parity checked strictly on untied rows, validity-only on tied rows (reported in manifest). User pointed to usable_models_report.pdf: confirms release models = nonparametric mouse/scroll + MLP typing; CVAE/GRU/flow baselines failed validation and are intentionally not converted.

- 2026-11-24: Bugs found+fixed by tests: (1) observer lastActive pointed at closed tab; (2) click verification counted focus-only as effect -> now partial/unverified; (3) overlay-only changes undetected -> added hit-test grid hash to DOM signature; (4) cursor-landing verification (fresh probe event vs intended point) added so a silently shifted window can't cause a wrong click (found because test showed click proceeded after map shift).

- 2026-11-24: Real native-input run (user-approved): 12/12. Calibration recovered window origin exactly on DPR 2; scroll 800 requested/800 achieved; physical-input cancellation verified three ways (cursor warp, untagged mouse event, untagged keypress); first cancel latency ~380ms incl. 1.2s wait window.
- Packaging: npm 12 blocks onnxruntime-node postinstall by default; inference works without it on darwin (verified from clean install).
- NOT published; prepublishOnly guard requires HBM_ALLOW_PUBLISH=1. Licensing blockers documented in LICENSING.md (EOTT terms unclear, Aalto non-commercial).

- 2026-11-24 (review round): advisor review found blocking issues; fixed + tested in simulation (e2e_sim3 8/8; full serial suite 103 pass/0 fail/18 skipped-real):
  1. Idle human input could latch/cancel the server and helper posted blanket modifier key-ups -> now armed only during actions (+250ms grace), idle input ignored, releaseAll releases only helper-pressed keys/buttons, one incident = one cancel.
  2. Swift data race on pressed sets -> recursive lock.  3. \n/\t into single-line fields now rejected before any input.  4. Inverted wheel detected after pass 0.  5. Horizontal scroll tested (sim).
  6. Human confirmation via MCP elicitation (model flag ignored when client supports it; tested).  7. Disconnect mid-action -> BROWSER_DISCONNECTED, no latch.
  Docs: README macOS-only/npx --package/trust model/Node tested only on 26; LICENSING table generated from lockfile; ONNX per-model versions in manifest.
  Denied by auto-mode classifier: `npx -y node@20` (downloading/running another Node binary) - not worked around; Node 20/22 remain UNVERIFIED and documented as such.
- Real-input run #2 (user approved): 13 pass / 5 FAIL (kept: mcp-server/test/real-input-run-2-failures.log). Found a REAL defect (calibration prior ignored Blink zoom-adjusted metrics -> CALIBRATION_FAILED at 125% zoom; fixed using dpr/displayScale) + test-design errors (navigation while Shift held; CGEventSource.buttonState doesn't reflect posted events; hotkey chord lacked modifier presses).
- Real-input run #3 (user approved, after fixes): **18/18 pass** (mcp-server/test/real-input-run.log): idle input ignored, Shift held by 'human' survives mid-action cancel, automation-pressed button released (page sees mouseup), horizontal scroll 300/300, emergency hotkey -> emergency_stop, 125% zoom calibrates (scale 1.250, residual 0.46px) and clicks.
- Final: serial suite 104 pass/0 fail/18 skipped-without-flag; TEST_REPORT.md regenerated from actual runs; npm pack 21.2MB/50 files; clean-dir install OK (simulate+native), `npx --package <tgz> human-browser-mcp --version` OK; publish guard verified.

- Final review round 2 (advisor): fixed (a) cancellation gap between phases of a tool call (call-level refcounted tracking), (b) degraded detection now fails conservatively (PERMISSION_DENIED without event tap unless --allow-degraded-detection; tap auto re-enabled; tap_disabled = interference), (c) docs accuracy (README/ARCHITECTURE blind-window, MODELS Node latency/RSS, held-modifier limitation, project license flagged).
- User feedback: cursor 'jumped to top-left' = my TEST injector warping to fixed corner coords (product always starts from current cursor). Injector now nudges relative to current position.
- Real runs: #4 15/18 (regression: strict divergence watchdog false-positived on own replay; kept as test/real-input-run-4-regression.log); fixed; #5 FINAL 18/18 on helper sha 42b29964… (matches shipped helper).
- Final automated: serial suite 126 tests / 108 pass / 0 fail / 18 skipped (real, run separately). Repacked, clean install + native + `npx --package` verified.
- OPEN (owner decisions): project source license; model-data licensing (EOTT unclear, Aalto non-commercial); public publish not authorized. Untested: Node 20/22, multi-monitor, Intel, non-Chrome, other zoom levels, degraded-detection mode with real OS.

## Round 3 — agent ergonomics (goal: write actions should be like Playwright's, MCP handles scrolling)
- 2026-11-25: `click`/`type_text` now take a Playwright-style `target` ({text|role|label|placeholder|name|selector|tag, exact, nth}) or a `ref`; the server resolves it with read-only `obs.find` (all frames, open shadow DOM). Ambiguity => AMBIGUOUS_TARGET with candidates (never guesses); not found => ELEMENT_NOT_FOUND.
- Auto-scroll rewritten (`bringIntoView`): scrolls clipping nested containers (vertical+horizontal, innermost first), then the document, with real wheel input; second mode repositions targets hidden under sticky headers/overlays (2 bounded attempts, then OCCLUDED as before). `type_text` now also auto-scrolls (previously click only). Result reports `scrolledPx` and `matched`.
- New tools: `scroll_to` (bring target into view, then read) and `find_elements` (read-only locator search). (see Round 4 for the final count: 26).
- Tests: test/e2e_targets.test.ts (12, simulation, test-site/targets.html): far-below-fold, nested vertical container, horizontal container, sticky-header occlusion, ambiguity/not-found/invalid (no input sent), disabled, type by label/placeholder, link by role+name, scroll_to, autoScroll=false. Real-OS run of the new paths NOT done yet (needs user approval; they reuse the already real-verified scrollRaw/click primitives).

## Round 4 — behave like a human (2026-11-25)
- User feedback: cancel must only stop + return an error (never close the browser); never open pages by typing URLs; handle dropdowns; agent should use the browser like a human.
- Product never closed the browser on cancel (only server shutdown kills a browser it launched); added tests proving cancel leaves Chrome running (sim + real).
- `navigate` now finds and CLICKS a link to the URL (ELEMENT_NOT_FOUND + available links otherwise); address-bar typing only with `--allow-address-bar`.
- New tools `select_option` (native <select> via real click + arrows + Return, disabled options skipped, verified; custom dropdowns via click trigger -> click option) and `hover`. 26 tools total (22 original + scroll_to, find_elements, select_option, hover).
- Real-input history: run 6 22/22; run 7 25/26 (native select verified too early, before popup commit; diagnostic run with page event log showed the key sequence works); fix = slower pacing + polled verification; run 8 26/26 on helper 42b29964….
- Automated: 155 tests, 129 pass, 0 fail, 26 real (separately run). TEST_REPORT.md regenerated, tarball repacked (50 files), clean install verified, helper sha matches. Not published.

## Round 5 — real websites through the installed package (2026-11-25)
- Implemented the fixable gaps (stale popup Escape, window auto-activate via helper, virtualized menu search, element auto-wait, randomized click/scroll points, equivalent-field focus check, doc identity for navigation classification, browser switching reset) + AGENT_GUIDE.md (shipped; also MCP resource guide://human-browser-mcp/agent-guide; tests enforce every tool and error code is documented).
- Packed (51 files), installed in ../installed, registered with Claude Code (local scope, node@24 path, domain allowlist = test sites). Real-site runs 1-6 (logs in mcp-server/test/real-sites/): 3/26 -> 25 -> 21 -> 23 -> (user touched mouse: safe stop) -> 26/26.
- Env note: Homebrew node 26.13.0 broke (libsimdjson.34.dylib missing after a brew upgrade); `brew reinstall node` fixes it. node@24 (v24.22.3) works and was used for run 6.
- Automated: 168 tests / 142 pass / 0 fail / 26 real skipped (Node 26); Node 24 suite result recorded in TEST_REPORT.md.
- 2026-11-25 (final): Node environment repaired (brew upgrade node -> 26.13.1_4; removed node@24, old simdjson, old node 26.13.0; librsvg reinstalled; brew missing clean). Full suite on repaired Node 26: 168 tests / 142 pass / 0 fail / 26 real (run separately, last real run 26/26 on helper 42b29964...). TEST_REPORT.md regenerated; tarball repacked (51 files, 21.3 MB); clean-dir install verified (26 tools, helper alive, sha matches); installed copy in ../installed; Claude Code registration uses /opt/homebrew/bin/node. Not published.
- Run 9 (final build, repaired Node 26.13.1): real-input suite 26/26 on helper 42b29964. TEST_REPORT.md regenerated, tarball repacked.

## Round 6 — repository cleanup for GitHub (2026-11-25)
- Restructured into `training/` (stage 1: human_motion, scripts, notebooks, tests, data, artifacts, output; moved together so repo-relative paths still work) and `mcp-server/` (stage 2). Venv stays at the repo root. `export_models.py`, `package.json` (`export:models`), manifest paths, MODELS.md updated. Backup of the pre-move tree: `~/Desktop/codes/ghi-backup-before-restructure.tgz`.
- Licenses: MIT for code (`LICENSE`, "human-browser-mcp contributors"); `MODEL_LICENSES.md` documents the dataset terms of each model (ABCurves CC BY 4.0; 136M Keystrokes non-commercial + attribution; EOTT no stated license, published at the maintainer's own risk by owner decision). `package.json` license = "SEE LICENSE IN LICENSE".
- New: root README (flow diagram, quick starts), training/README, training/data/README, AGENTS.md (CLAUDE.md imports it), docs/ (reports, dev logs, assets/demo.gif), .gitignore/.gitattributes, CI workflow (not yet run on GitHub), demo page + `npm run demo:gif` (real MCP client + real input; captures only the browser page).
- Removed scratch: `installed/`, caches. Scrubbed local paths/username from old logs. Claude Code and OpenCode registrations now point at the global `human-browser-mcp`.
- Verified from a copy containing ONLY `git ls-files`: `npm ci`, build, `npm pack` gate OK (53 files), Python generate/verify/unit tests OK, `npm run export:models` regenerates byte-identical ONNX (parity unchanged), full suite 168 tests / 142 pass / 0 fail / 26 real skipped.
- Repo initialised and staged, NOT committed or pushed.
