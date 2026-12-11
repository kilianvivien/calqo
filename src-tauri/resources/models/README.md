# Model pack manifests

Pinned manifests for the optional, downloadable open-source model packs
(`docs/roadmap-1.0.md` §4.3). Each pack is one `<pack-id>-manifest.json` file,
read by both the web build (Vite glob in
`src/editor/ai/imaging/bundledManifests.ts`) and the desktop installer
(`src-tauri/src/models.rs`), which re-validates it before writing anything.

The optional packs are U²-Netp for cutout and MI-GAN for object erase.
Weights are installed separately. Reserve local packs for small downloads
and fast inference. Generation and generative fill are API-only.
See `docs/spikes/model-candidates.md` for the decision. Never commit a manifest whose revision, sizes or
sha256 values were not read from the upstream repository at that revision.

```json
{
  "formatVersion": 1,
  "id": "example-cutout",
  "name": "Example cutout",
  "capability": "cutout",
  "upstream": {
    "model": "org/model",
    "repository": "https://huggingface.co/org/model",
    "revision": "<40-character commit>"
  },
  "license": { "spdx": "Apache-2.0", "url": "https://…/LICENSE" },
  "runtime": { "name": "<runtime>", "version": "<version validated with>" },
  "minimumFreeBytes": 0,
  "artifacts": [
    {
      "path": "onnx/model.onnx",
      "url": "https://huggingface.co/org/model/resolve/<revision>/onnx/model.onnx",
      "size": 0,
      "sha256": "<64 lowercase hex>"
    }
  ]
}
```

Rules enforced by both validators:

- `license.spdx` is one of Apache-2.0, MIT, BSD-2-Clause, BSD-3-Clause.
- Every artifact URL is https and contains the full upstream revision.
- Artifact paths are plain relative paths; executables, libraries, scripts and
  WebAssembly are refused (packs are data only, §4.5).
- Each artifact has an exact `size` and `sha256`; any mismatch discards the
  download.
- Tauri bundles the manifests via `bundle.resources`. Keep the native
  reader restricted to known artifacts and their pinned digests.
