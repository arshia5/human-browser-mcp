# Stage 1 — Training: generative human interaction models

> Part of the [human-browser-mcp](../README.md) pipeline: **datasets → `training/` (this folder) → trained bundle → [`mcp-server/`](../mcp-server/README.md)**. All commands below run from this `training/` directory with the repository's virtual environment active.

A trained bundle for generating stochastic mouse paths, rendered scrolling profiles and typing delays on an Apple Silicon Mac. The current models replace the initial experimental VAEs/GRU. They generate schedules and CSV files; they do not control the computer.

| Task | Released architecture | Verification |
|---|---|---|
| Mouse | Conditional empirical functional mixture with local interpolation | Nested subject-separated CV over 101 people; population checks passed for three seeds; 4/5 individual folds passed |
| Scroll | Conditional empirical functional mixture with training-fitted duration regression | Fresh EOTT subjects: 461 bouts, three seeds; canonical and 120 Hz checks passed |
| Typing | Persistent latent tempo plus a five-component, character-conditioned stable mixture autoregression | 267 usable unseen people from 300 downloaded; likelihood, interval distribution and long-text checks passed |

Mouse/scroll are nonparametric generative models: they retain recorded trajectory centers and continuously interpolate between similar shapes. They are not neural sequence models. Typing uses a 27,668-parameter MLP with bounded autoregressive timing dynamics. The PDF explains why the tested CVAEs and normalizing flows were not selected.

## Use the trained bundle

```sh
# from the repository root (once)
python3 -m venv .venv && source .venv/bin/activate
python -m pip install -r training/requirements.txt
cd training
```

```python
from human_motion.runtime import InteractionModels

models = InteractionModels("artifacts/usable_models")

# Columns: time_s, x_px, y_px. Screen dimensions enable bounds conditioning.
mouse = models.mouse((200, 300), (900, 650), screen_size=(1920, 1080), seed=42)

# Columns: time_s, position_css_px, velocity_css_px_s, acceleration_css_px_s2.
scroll = models.scroll(800, direction="down", seed=42)

# One delay per character; first delay is zero.
delays = models.typing("Hello, this is a typing example.", seed=42)
schedule = models.typing_schedule("Type this text.", seed=42)
```

Omit `seed` for a new random sample. A fixed seed reproduces a schedule. Output defaults to a 120 Hz PCHIP renderer. Large scroll commands are composed from supported-size bouts and observed short gaps. Mouse distances outside the training range are explicitly marked in metadata when `return_metadata=True`.

```sh
python -m human_motion.generate mouse --start 200 300 --end 900 650 --screen-size 1920 1080 --seed 42 --output output/mouse.csv
python -m human_motion.generate scroll --amount 800 --direction down --seed 42 --output output/scroll.csv
python -m human_motion.generate typing --text 'Hello, world!' --seed 42 --output output/typing.csv
```

## Training notebooks and report

Select the **Human Motion (.venv)** kernel:

```sh
python -m ipykernel install --prefix "$VIRTUAL_ENV" --name human-motion --display-name 'Human Motion (.venv)'
JUPYTER_PATH="$VIRTUAL_ENV/share/jupyter" python -m jupyterlab
```

- [Mouse training](notebooks/01_mouse.ipynb)
- [Scroll training](notebooks/02_scroll.ipynb)
- [Typing training](notebooks/03_typing.ipynb)
- [Detailed current report](../docs/reports/usable_models_report.pdf)

The notebooks refit the selected models, show samples and explain the saved verification. A new refit is labeled a candidate; recorded evaluation is not misrepresented as a new independent test of arbitrary changed weights. Original CVAE/GRU notebooks are retained in [notebooks/baselines](notebooks/baselines). The initial report remains at `output/pdf/training_report.pdf` as historical evidence.

## Interpretation and supported scope

Mouse verification is **internal nested cross-validation of a population generator**, not an untouched external or per-person identity study. Every outer prediction excludes that person's data from fitting and parameter selection. One fold missed the median thresholds; an earlier fixed-split acceleration test also failed. These results are retained, not rewritten as passes. Renderer-aware evaluation gives the current population-level estimate. It does not establish indistinguishability from humans or correctness on every device/task.

Scroll units are **rendered page displacement in CSS pixels**, including browser effects. They are not wheel notches or raw macOS trackpad inputs. Up/down were evaluated. Left/right rotate the vertical profile and are explicitly marked as an unvalidated transfer. Actual application boundaries and browser/OS gain need to be handled by the consumer.

Typing supports **printable ASCII transcription**. Unicode, newline and tab inputs are rejected explicitly. The model does not generate typos, key-up times or composition/thinking latency. Initial caller latency is separate from the first-character delay of zero. Source intervals were limited to 5 ms-10 s; sampling uses the same explicit guards.

Screen bounds can change a mouse path's distribution through conditional rejection or a documented fallback deformation. Distances outside the recorded range, different sampling/rendering settings and native OS playback require their own checks. The report separates these limits from the operating constraints that were tested.

## Reproduce data preparation and training

The full controlled collection is about 1.7 GB compressed. It is streamed from sealed session archives rather than unpacking all evidence. Cached downloads and consumed source records are checked; files are never silently repaired to make a source pass.

```sh
python scripts/download_abcurves_collection.py
python scripts/fetch_eott_logs.py
python scripts/prepare_final_data.py
python scripts/nested_pointing_validation.py
python scripts/train_scroll_v3.py
python scripts/evaluate_scroll_v3.py
python scripts/evaluate_rendered_scroll.py
python scripts/train_tempo.py
python scripts/fetch_fresh_typing.py
python scripts/evaluate_tempo_fresh.py
python scripts/build_model_bundle.py
python tests/verify_bundle.py
```

The source snapshots, subject assignments and historical test results already exist in this workspace. Repeated evaluation of the same people is replication, not new independent evidence. Archive experiment directories before re-running commands that replace results. Source/experiment plans distinguish fitting, validation, fresh tests and later internal CV.

For the optional historical baselines, see `scripts/train_all.py`, the `research_*.py` scripts and `scripts/train_pointing_baselines.py`. These are retained because their failures explain the change in approach. They are not the current inference defaults.

## Data attribution and terms

- **ABCurves static v2.0.0**, Optima Manent: [dataset and code](https://github.com/optima-manent/ABCurves), CC BY 4.0 for data. This project uses its own documented adapter for the recorded native input and target evidence. It checks the published collection SHA, session/artifact hashes, consumed journal and native-block CRCs, device identity and clock order. It does not claim to run the upstream Windows semantic exporter. Successful, uninterrupted acquisitions are retained only when native displacement agrees with the recorded camera within the specified tolerance. Rejection counts are in `artifacts/pointing_v3/preparation_state.json`.
- **The Eye of the Typer (EOTT)**, Brown HCI Group / Papoutsaki and colleagues: [public research dataset](https://webgazer.cs.brown.edu/data/). The site footer states GPLv3; no separate dataset-specific license was identified. The scroll checkpoint contains derived trajectory centers; the maintainer publishes them at their own risk with attribution (see `../MODEL_LICENSES.md`).
- **136M Keystrokes**, Dhakal, Feit, Kristensson and Oulasvirta (CHI 2018): [project](https://userinterfaces.aalto.fi/136Mkeystrokes/). Research and non-commercial use with attribution. Preserve the source readme. The official full archive is about 1.4 GB compressed / 16 GB unpacked; bounded participant subsets were fetched with HTTP ranges and checked against ZIP member CRCs.
- **AdSERP**, Latifzadeh, Gwizdka and Leiva (SIGIR 2025): [Zenodo](https://zenodo.org/records/15236546), CC BY 4.0, used in the initial experiments.
- **Mouse Behavior Data for Continuous Authentication**, Chao Shen: [Figshare](https://figshare.com/articles/dataset/Mouse_Behavior_Data_for_Continuous_Authentication/5619328), CC BY 4.0, used in intermediate mouse experiments.

The bundle also includes `DATA_ATTRIBUTION.txt`. These are research artifacts; dataset terms should be preserved independently of the software environment.

## Verification and artifacts

```sh
python tests/test_aalto_parser.py
python tests/test_abcurves_data.py
python tests/verify_bundle.py
python tests/test_runtime_boundaries.py
python scripts/execute_final_notebooks.py
```

After regenerating the PDF, render it with `pdftoppm -png -scale-to 1100 output/pdf/usable_models_report.pdf tmp/pdfs/usable` (generated PDFs are published in `../docs/reports/`) and inspect every page. Then run `python scripts/audit_release.py` for the final artifact audit.

Operational checks cover exact endpoints/totals, positive timestamps, screen edges/corners, reproducible stochasticity, monotone scrolling, derivative consistency, long scroll composition, every supported ASCII character, long text and malformed inputs. The measured CPU inference/memory results are in `artifacts/usable_models/runtime_checks.json`. MPS was unavailable in this session; GPU performance is not claimed.

Install `requirements-report.txt`, then run `python scripts/make_release_figures.py` and `python scripts/make_usable_report.py` to regenerate the PDF. `environment-lock.txt` records the installed environment. `data/` is never committed (see `data/README.md`); in `artifacts/` only the released bundle `artifacts/usable_models/` is committed. Everything else (checkpoints, logs, experiments, `output/`, `tmp/`) is regenerable and gitignored.


## From the trained bundle to the MCP server

`artifacts/usable_models/` is the hand-off to stage 2. The MCP server does **not** need Python or PyTorch at runtime: a one-time conversion step turns the bundle into ONNX models and checks numerical parity against the original code.

```sh
# from the repository root, with the virtual environment active
python mcp-server/scripts/export_models.py     # or: cd mcp-server && npm run export:models
```

This rewrites `mcp-server/models/*.onnx`, `manifest.json` (sha256 per file) and the parity fixtures. See [`../mcp-server/MODELS.md`](../mcp-server/MODELS.md).

**Licenses:** code is MIT; the trained models inherit their datasets' terms (mouse CC BY 4.0, typing non-commercial, scroll published at the maintainer's own risk): [`../MODEL_LICENSES.md`](../MODEL_LICENSES.md).
