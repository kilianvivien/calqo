/** Answers whether this browser offers WebGPU inside a worker. */
void (async () => {
  const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
  postMessage(Boolean(adapter) && typeof OffscreenCanvas === 'function');
})();
