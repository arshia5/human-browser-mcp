# Licensing and data-provenance review

**Status:** the source code is MIT-licensed (`LICENSE`). The trained models stay under their source datasets' terms: see `MODEL_LICENSES.md` (mouse CC BY 4.0; typing non-commercial with attribution; scroll published at the maintainer's own risk because the EOTT dataset states no license). Publishing to the public npm registry additionally requires explicit authorization and is blocked by a `prepublishOnly` guard (`HBM_ALLOW_PUBLISH=1`).

## Code dependencies (runtime)

<!-- BEGIN GENERATED LICENSE TABLE (scripts/license_report.mjs) -->
Generated 2026-11-24 from package-lock.json, production dependencies only (107 packages incl. transitive).

Summary: MIT: 93, BSD-3-Clause: 3, ISC: 8, BSD-2-Clause: 1, Apache-2.0: 1, (MIT OR CC0-1.0): 1

| Package | License |
|---|---|
| @hono/node-server@2.1.11 | MIT |
| @modelcontextprotocol/sdk@1.32.2 | MIT |
| accepts@2.0.0 | MIT |
| adm-zip@0.6.1 | MIT |
| ajv-formats@3.0.1 | MIT |
| ajv@8.20.0 | MIT |
| body-parser@2.4.0 | MIT |
| bytes@3.1.2 | MIT |
| call-bind-apply-helpers@1.0.2 | MIT |
| call-bound@1.0.4 | MIT |
| content-disposition@2.0.1 | MIT |
| content-type@1.0.5 | MIT |
| content-type@2.1.0 | MIT |
| cookie-signature@1.2.2 | MIT |
| cookie@0.7.2 | MIT |
| cors@2.8.6 | MIT |
| cross-spawn@7.0.6 | MIT |
| debug@4.4.3 | MIT |
| define-data-property@1.1.4 | MIT |
| define-properties@1.2.1 | MIT |
| depd@2.0.0 | MIT |
| dunder-proto@1.0.1 | MIT |
| ee-first@1.1.1 | MIT |
| encodeurl@2.0.3 | MIT |
| es-define-property@1.0.1 | MIT |
| es-errors@1.3.0 | MIT |
| es-object-atoms@1.1.2 | MIT |
| escape-html@1.0.3 | MIT |
| escape-string-regexp@4.0.0 | MIT |
| etag@1.8.1 | MIT |
| eventsource-parser@3.1.1 | MIT |
| eventsource@3.0.7 | MIT |
| express-rate-limit@8.7.5 | MIT |
| express@5.3.0 | MIT |
| fast-deep-equal@3.1.3 | MIT |
| fast-uri@3.1.9 | BSD-3-Clause |
| finalhandler@2.1.1 | MIT |
| forwarded@0.2.0 | MIT |
| fresh@2.0.0 | MIT |
| function-bind@1.1.2 | MIT |
| get-intrinsic@1.3.0 | MIT |
| get-proto@1.0.1 | MIT |
| global-agent@4.1.8 | BSD-3-Clause |
| globalthis@1.0.4 | MIT |
| gopd@1.2.0 | MIT |
| has-property-descriptors@1.0.2 | MIT |
| has-symbols@1.1.0 | MIT |
| hasown@2.0.4 | MIT |
| hono@4.13.21 | MIT |
| http-errors@2.0.1 | MIT |
| iconv-lite@0.7.3 | MIT |
| inherits@2.0.4 | ISC |
| ip-address@10.7.6 | MIT |
| ipaddr.js@1.9.1 | MIT |
| is-promise@4.0.0 | MIT |
| isexe@2.0.0 | ISC |
| jose@6.2.18 | MIT |
| json-schema-traverse@1.0.0 | MIT |
| json-schema-typed@8.0.2 | BSD-2-Clause |
| matcher@4.0.0 | MIT |
| math-intrinsics@1.1.0 | MIT |
| media-typer@1.1.1 | MIT |
| merge-descriptors@2.0.0 | MIT |
| mime-db@1.54.0 | MIT |
| mime-types@3.0.2 | MIT |
| ms@2.1.3 | MIT |
| negotiator@1.1.0 | MIT |
| object-assign@4.1.1 | MIT |
| object-inspect@1.14.0 | MIT |
| object-keys@1.1.1 | MIT |
| on-finished@2.4.2 | MIT |
| once@1.4.0 | ISC |
| onnxruntime-common@1.31.1 | MIT |
| onnxruntime-node@1.31.1 | MIT |
| parseurl@1.3.3 | MIT |
| path-key@3.1.1 | MIT |
| path-to-regexp@8.4.2 | MIT |
| pkce-challenge@5.0.2 | MIT |
| playwright-core@1.65.1 | Apache-2.0 |
| proxy-addr@2.0.8 | MIT |
| qs@6.17.1 | BSD-3-Clause |
| range-parser@1.3.0 | MIT |
| raw-body@3.0.2 | MIT |
| require-from-string@2.0.2 | MIT |
| router@2.3.0 | MIT |
| safer-buffer@2.1.2 | MIT |
| semver@7.8.6 | ISC |
| send@1.2.1 | MIT |
| serialize-error@8.1.0 | MIT |
| serve-static@2.2.1 | MIT |
| setprototypeof@1.2.0 | ISC |
| shebang-command@2.0.0 | MIT |
| shebang-regex@3.0.0 | MIT |
| side-channel-list@1.0.1 | MIT |
| side-channel-map@1.0.1 | MIT |
| side-channel-weakmap@1.0.2 | MIT |
| side-channel@1.1.1 | MIT |
| statuses@2.0.2 | MIT |
| toidentifier@1.0.1 | MIT |
| type-fest@0.20.2 | (MIT OR CC0-1.0) |
| type-is@2.1.0 | MIT |
| unpipe@1.0.0 | MIT |
| vary@1.1.2 | MIT |
| which@2.0.2 | ISC |
| wrappy@1.0.2 | ISC |
| zod-to-json-schema@3.25.2 | ISC |
| zod@4.6.7 | MIT |
<!-- END GENERATED LICENSE TABLE -->

## Model data provenance (from the training bundle `training/artifacts/usable_models/DATA_ATTRIBUTION.txt` and registry)
| Model | Source data | Terms | Redistribution concern |
|---|---|---|---|
| Mouse sampler (ONNX, contains 40,832 stored trajectory centers) | ABCurves static v2.0.0 (Optima Manent) | CC BY 4.0 | Attribution required; derived trajectories embedded in the model file |
| Scroll sampler (ONNX, 2,048 stored centers) | The Eye of the Typer (Brown HCI) | Website footer GPLv3; **no dataset-specific license identified** | **Unresolved**: clarify terms before publishing |
| Typing model (ONNX MLP + anonymous style bank) | 136M Keystrokes (Aalto) | Research / **non-commercial** with attribution | **Non-commercial restriction** conflicts with unrestricted public/commercial distribution |

Attribution must be preserved with any distribution (see `MODELS.md` and `MODEL_LICENSES.md`). Decision recorded by the project owner: the repository publishes all three models with these notices; the typing model is to be treated as non-commercial, and the scroll model is published at the maintainer's own risk until the EOTT authors clarify the dataset terms.

## Native helper
`native/src/main.swift` is original code compiled with the system Swift toolchain; links Apple system frameworks only.

## This project's own license
MIT for source code (`LICENSE`). Models: see above and `MODEL_LICENSES.md`.
