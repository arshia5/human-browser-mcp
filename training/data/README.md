# Raw data (not committed)

Datasets are large (several GB) and carry their own licenses, so they are **never committed**. The fetch scripts in `../scripts/` download them from the original sources into this folder:

| Folder | Source | Terms | Script |
|---|---|---|---|
| `raw/abcurves/` | ABCurves static v2.0.0 (Optima Manent) | CC BY 4.0 | `scripts/download_abcurves_collection.py` |
| `raw/eott/` | The Eye of the Typer (Brown HCI Group) | no dataset license stated | `scripts/fetch_eott_logs.py` |
| `raw/aalto/`, `raw/aalto_fresh/` | 136M Keystrokes (Aalto) | non-commercial research, attribution | streamed by `human_motion/data.py` when `scripts/train_tempo.py` / `scripts/fetch_fresh_typing.py` run |

See [`../../MODEL_LICENSES.md`](../../MODEL_LICENSES.md) for what you may do with each dataset and with models trained on it.
