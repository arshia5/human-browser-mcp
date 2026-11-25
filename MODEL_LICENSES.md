# Model and data licenses

**The MIT license in [`LICENSE`](LICENSE) covers the source code only.** The trained model files in this repository are *derived from third-party research datasets* and stay under the terms of those datasets. Read this file before you use them, ship them in a product, or redistribute them.

The raw datasets are **not** included. Download them from the original sources (see [`training/README.md`](training/README.md)) and follow their terms.

| Model | Files | Trained on | Source terms | What you must do |
|---|---|---|---|---|
| **Mouse** | `training/artifacts/usable_models/mouse_model.npz`, `mcp-server/models/mouse_sampler.onnx`, mouse fixtures | **ABCurves static v2.0.0** (Optima Manent) | Dataset: **CC BY 4.0** | Give attribution, link the license, and say the data were transformed into a model (this project does). Commercial use is allowed. |
| **Typing** | `training/artifacts/usable_models/typing_model.pt`, `mcp-server/models/typing_tempo.onnx`, `typing_styles.json`, typing fixtures | **136 Million Keystrokes** (Dhakal, Feit, Kristensson, Oulasvirta, CHI 2018) | "You are free to use this data for **non-commercial** use in your own research or projects with attribution to the authors." | **Non-commercial use only**, with attribution; cite the CHI 2018 paper. The weights are a small statistical summary (no keystroke logs, no participant IDs), but the dataset does not explicitly grant redistribution of derivatives, so treat the typing model as NON-COMMERCIAL. For commercial use, obtain permission from the authors or retrain on data you may use. |
| **Scroll** | `training/artifacts/usable_models/scroll_model.npz`, `mcp-server/models/scroll_sampler.onnx`, scroll fixtures | **The Eye of the Typer (EOTT)** (Papoutsaki, Gokaslan, Tompkin, He, Huang; Brown HCI Group, ETRA 2018) | **No dataset license is stated.** The "GPLv3" notice on the download site is the footer of the WebGazer website/software, not a grant for the dataset. | The scroll model contains trajectory centers derived from participants' recorded scroll logs. **It is published here at the maintainer's own risk**, with attribution, because the data is offered publicly for research. If you need legal certainty (especially commercially), ask the dataset authors, or regenerate the scroll model from data you have rights to. If a rights holder objects, the files will be removed on request. |

Other datasets (AdSERP, CC BY 4.0; Mouse Behavior Data for Continuous Authentication, Chao Shen, CC BY 4.0) were used only in early experiments and are **not** part of the released models.

## Required attribution and citations

* ABCurves static v2.0.0, Optima Manent. <https://github.com/optima-manent/ABCurves> — dataset licensed CC BY 4.0 (<https://creativecommons.org/licenses/by/4.0/>). Modified: converted into a conditional functional-mixture mouse model.
* Dhakal, V., Feit, A. M., Kristensson, P. O., Oulasvirta, A. *Observations on Typing from 136 Million Keystrokes.* CHI 2018. <https://userinterfaces.aalto.fi/136Mkeystrokes/>
* Papoutsaki, A., Gokaslan, A., Tompkin, J., He, Y., Huang, J. *The Eye of the Typer: A Benchmark and Analysis of Gaze Behavior during Typing.* ETRA 2018. <https://webgazer.cs.brown.edu/data/>

The bundle also carries [`training/artifacts/usable_models/DATA_ATTRIBUTION.txt`](training/artifacts/usable_models/DATA_ATTRIBUTION.txt). Dataset terms travel with the data and the derived models, independent of the software license.

## Dependencies

Runtime npm dependencies are permissively licensed (MIT, ISC, BSD, Apache-2.0); the generated table is in [`mcp-server/LICENSING.md`](mcp-server/LICENSING.md).

*This file is a good-faith summary, not legal advice.*
