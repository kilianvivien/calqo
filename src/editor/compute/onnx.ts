import * as ort from 'onnxruntime-web/webgpu';
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';
// The JS glue is bundled in the webgpu entry. Both execution providers use
// this same local binary. A single thread also works without cross-origin isolation.
ort.env.wasm.wasmPaths = { wasm: new URL(wasm, self.location.href).href };
ort.env.wasm.numThreads = 1;

export { ort };
