# Model manifest

Machine-readable manifest: `models/manifest.json` (sha256 of each file, source checkpoint hash, parity results, licensing notes). Integrity is verified at startup (`ModelIntegrityError`) and in `prepack`.

| Model | ONNX file | Source | Kind | Parity vs original (this machine) |
|---|---|---|---|---|
| Mouse | `mouse_sampler.onnx` | `training/artifacts/usable_models/mouse_model.npz` | Nonparametric conditional functional kernel (40,832 stored trajectories, 300 neighbours) re-expressed as tensor ops; random draws are graph inputs | max abs diff 1.2e-7 on untied rows (123 rows compared; ties checked for validity only) |
| Scroll | `scroll_sampler.onnx` | `scroll_model.npz` | Same family (2,048 centers, 10 neighbours) | max abs diff 2.4e-7 |
| Typing | `typing_tempo.onnx` | `typing_model.pt` | MLP (27,668 params): char-pair embeddings → 5-component mixture AR parameters; AR sampling loop in TypeScript | max abs diff 3.8e-6 over all 95×95 ASCII pairs + variable lengths |

Not converted (superseded, failed validation per `output/pdf/usable_models_report.pdf`): CVAE, GRU/MDN, Real-NVP flow and smoke checkpoints — listed in the manifest with reason.

## Honest notes
* Original PyTorch/sklearn files are untouched. Conversion script: `scripts/export_models.py` (dev-only; needs the repo-root `.venv` with `torch`, `onnx`, `onnxruntime`; run `npm run export:models`). Runtime has no Python.
* **Ties**: the mouse/scroll training conditions contain duplicate rows (25 in mouse). For exactly tied neighbour distances the neighbour order is arbitrary in sklearn *and* ONNX Runtime, so parity is asserted on untied rows and only validity (finite output) on tied rows; both counts are recorded in the manifest.
* **Seeds**: numpy's PCG64 is not reimplemented. TypeScript parity tests feed the *recorded* draws from the Python reference; production sampling uses a seeded mulberry32 stream (reproducible within this runtime only).
* PCHIP rendering is ported from SciPy and tested against SciPy fixtures (1e-9).
* Typing covers printable ASCII only. Other characters use a clearly warned fallback timing, not the validated model. Horizontal scrolling is an unvalidated transfer of the vertical profile.
* Benchmarks, CPU, Apple M2 Max. Python onnxruntime per-sample (export script): p95 < 0.3 ms. **Node end-to-end (what `model_benchmark` reports, includes tensor marshalling; measured across clean-install runs):** mouse p95 ≈ 3.8–4.0 ms, scroll p95 ≈ 0.44–0.47 ms, typing p95 ≈ 0.8–5.6 ms (noisy); whole-process RSS ≈ 199–200 MiB (not model-only memory). Mouse model file ≈ 25 MB.
* Validation evidence of the *statistical* quality (population KS/median gates, nested CV, one failing fold, fresh-participant tests) is in the original report and is not re-established here.
* Data attribution: ABCurves (CC BY 4.0), EOTT (terms unclear), 136M Keystrokes (non-commercial). See `LICENSING.md`.
