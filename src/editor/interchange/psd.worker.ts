/// <reference lib="webworker" />
import type { Psd } from 'ag-psd';
import { packPsd, PsdError, PsdFile, type PsdPart } from './psdDecode';

/** Unpacks or packs one Photoshop file away from the interface. */

export type PsdRequest = { id: number } & (
  | { op: 'open'; bytes: Uint8Array<ArrayBuffer> }
  | { op: 'composite' }
  | { op: 'pixels'; index: number; part: PsdPart }
  | { op: 'pack'; psd: Psd }
);
export type PsdResponse = { id: number } & (
  { result: unknown } | { code: string }
);

const scope = self as unknown as DedicatedWorkerGlobalScope;
let file: PsdFile | undefined;

scope.onmessage = ({ data: request }: MessageEvent<PsdRequest>) => {
  const { id } = request;
  try {
    if (request.op === 'open') {
      file = new PsdFile(request.bytes);
      scope.postMessage({ id, result: file.document });
      return;
    }
    if (request.op === 'pack') {
      const bytes = packPsd(request.psd);
      scope.postMessage({ id, result: bytes }, [bytes.buffer]);
      return;
    }
    const pixels =
      request.op === 'composite'
        ? file!.composite()
        : file!.pixels(request.index, request.part);
    scope.postMessage(
      { id, result: pixels },
      pixels ? [pixels.data.buffer] : [],
    );
  } catch (error) {
    scope.postMessage({
      id,
      code: error instanceof PsdError ? error.code : 'damaged',
    });
  }
};
