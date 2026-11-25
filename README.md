# human-browser-mcp

**Give an AI agent a real browser and a human-like hand.** `human-browser-mcp` is an [MCP](https://modelcontextprotocol.io) server that lets agents read web pages quickly and then act on them with *real* mouse movement, scrolling and typing — driven by generative models trained on recorded human behaviour. This repository contains both the MCP server and the research pipeline that trains its models.

<p align="center">
  <img src="docs/assets/demo.gif" alt="An agent calls MCP tools; the real mouse scrolls to, moves onto and clicks elements on several websites" width="760">
</p>
<p align="center"><sub>A real MCP client driving the real server with the real mouse and keyboard: a local form, then public sites (quotes.toscrape.com, the-internet.herokuapp.com, Wikipedia, python.org). Idle waits are trimmed; the durations in the captions are the real ones. Re-record with <code>npm run demo:gif</code> in <code>mcp-server/</code>.</sub></p>

* **Say what, not how.** `click {target:{role:"button", name:"Save"}}` — the server finds the element, scrolls it into view (nested scrollers, sticky headers), moves the cursor along a human-like path to a natural point *inside* it, clicks, and verifies what changed.
* **Read fast, act carefully.** Page reading (DOM, accessibility tree, geometry) goes through read-only Playwright. Every action is real native macOS input, verified afterwards, bounded by deadlines, and cancelled instantly if *you* touch the mouse or keyboard.
* **Dropdowns, hover menus, lazy lists, forms** work like a person would use them; navigation is done by clicking links, not by typing URLs.
* **No Python at runtime.** The trained models ship as ONNX and run locally in Node.

## The flow: training → models → MCP

```mermaid
flowchart LR
  D["Public datasets<br/>ABCurves · EOTT · 136M Keystrokes"] --> T["training/<br/>Python · PyTorch · scikit-learn<br/>fit + verify models"]
  T --> B["training/artifacts/usable_models<br/>mouse.npz · scroll.npz · typing.pt"]
  B --> E["mcp-server/scripts/export_models.py<br/>ONNX conversion + parity check"]
  E --> O["mcp-server/models/*.onnx<br/>+ manifest (sha256)"]
  O --> M["mcp-server/<br/>TypeScript MCP server"]
  M --> A["AI agent<br/>Claude Code · OpenCode · any MCP client"]
  M --> P["Playwright<br/>(read-only observation)"]
  M --> N["Swift helper<br/>(native macOS input)"]
```

| Stage | Folder | What it does |
|---|---|---|
| 1. Train | [`training/`](training/README.md) | Download data, fit nonparametric mouse/scroll models and a neural typing-tempo model, verify them (nested cross-validation, fresh-subject checks), write the release bundle. |
| 2. Convert | [`mcp-server/scripts/export_models.py`](mcp-server/scripts/export_models.py) | Convert the bundle to ONNX and validate numerical parity against the original code (max error ≈ 4e-6). |
| 3. Serve | [`mcp-server/`](mcp-server/README.md) | The MCP server: 26 tools, state machine, coordinate calibration, cancellation, verification. |

## Repository layout

```
.
├── training/                 # stage 1 – Python research + training (PyTorch, scikit-learn)
│   ├── human_motion/         #   model code, runtime, renderer
│   ├── scripts/              #   data download, training, evaluation, report generation
│   ├── notebooks/            #   mouse / scroll / typing training notebooks
│   ├── tests/                #   Python checks
│   ├── artifacts/usable_models/  # the released model bundle (everything else is gitignored)
│   └── data/                 #   raw datasets (never committed; see data/README.md)
├── mcp-server/               # stage 2 – TypeScript MCP server (npm package: human-browser-mcp)
│   ├── src/  native/  models/  fixtures/  test/  test-site/  scripts/
│   └── AGENT_GUIDE.md        #   how an agent should use every tool
├── docs/                     # reports (PDF), development plan/progress logs, assets
├── AGENTS.md                 # project spec / agent instructions (CLAUDE.md imports it)
├── LICENSE                   # MIT (code)
└── MODEL_LICENSES.md         # terms of the trained models (they inherit their datasets' terms)
```

## Quick start — use the MCP server

Requirements: **macOS** (real input is Apple-only for now), Node.js ≥ 20, a Chrome-family browser. The Swift helper is prebuilt (universal arm64 + x86_64).

```bash
git clone <this-repo> && cd <this-repo>/mcp-server
npm ci && npm run build

# smoke test without touching your mouse (simulation mode; speaks MCP over stdio):
node dist/cli.js --simulate --version   # prints the version; drop --version to run the server

# or install it as a command:
npm pack && npm install -g ./human-browser-mcp-0.1.0.tgz
```

Register it with your agent (restrict it to the sites you want with `--allow-domain`):

```bash
# Claude Code
claude mcp add human-browser --scope user -- human-browser-mcp --authorize-input --allow-domain example.com

# OpenCode
opencode mcp add --global human-browser -- human-browser-mcp --authorize-input --allow-domain example.com
```

```jsonc
// Claude Desktop / other clients: add to the MCP config
{ "mcpServers": { "human-browser": { "command": "human-browser-mcp", "args": ["--authorize-input", "--allow-domain", "example.com"] } } }
```

macOS asks for **Accessibility** and **Input Monitoring** permission for the app that runs the server (Terminal, Claude, …). Moving the mouse or typing while an action runs cancels it; **Ctrl+Opt+Cmd+.** is the emergency stop. Full details: [`mcp-server/README.md`](mcp-server/README.md) · agent instructions: [`mcp-server/AGENT_GUIDE.md`](mcp-server/AGENT_GUIDE.md) (also served to agents as an MCP resource).

## Quick start — retrain the models

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r training/requirements.txt
cd training
python scripts/download_abcurves_collection.py    # data: ~1.7 GB, see data/README.md and MODEL_LICENSES.md
python scripts/fetch_eott_logs.py
python scripts/prepare_final_data.py
python scripts/train_scroll_v3.py && python scripts/train_tempo.py   # …plus the evaluation steps, in order, in training/README.md
python scripts/build_model_bundle.py && python tests/verify_bundle.py
cd ../mcp-server && npm run export:models        # bundle → ONNX + parity report
```

## Safety, scope and honesty

* Intended for **authorized** browser automation, accessibility testing and HCI research. It does not solve CAPTCHAs, bypass logins or access controls, or evade bot detection, and it is not a tool for getting around a website's security.
* Real input needs `--authorize-input`; an optional domain allowlist limits where it may act; targets that look destructive need explicit confirmation; page text is treated as untrusted data.
* Tested on one Apple Silicon Mac with Chrome: 168 automated tests (Node 26), 26 real-input tests, and a 26-step run over public websites driven through MCP (Node 24) — see [`mcp-server/TEST_REPORT.md`](mcp-server/TEST_REPORT.md). Not tested: Intel Macs, multiple monitors, browsers other than Chrome, Windows/Linux (the input layer is behind an interface for future ports).

## Licenses

* **Code:** MIT — [`LICENSE`](LICENSE).
* **Trained models:** derived from third-party datasets and **not** covered by the MIT license: mouse (ABCurves, CC BY 4.0), typing (136M Keystrokes, **non-commercial** with attribution), scroll (EOTT, no stated dataset license; published at the maintainer's own risk). Read [`MODEL_LICENSES.md`](MODEL_LICENSES.md) before commercial use or redistribution.

## Documentation

[MCP server README](mcp-server/README.md) · [Agent guide](mcp-server/AGENT_GUIDE.md) · [Architecture](mcp-server/ARCHITECTURE.md) · [Models](mcp-server/MODELS.md) · [Test report](mcp-server/TEST_REPORT.md) · [Training README](training/README.md) · [Training report (PDF)](docs/reports/training_report.pdf) · [Release report (PDF)](docs/reports/usable_models_report.pdf) · [Dev log](docs/development/PROGRESS.md)
