import { BlobSource, CanvasSink, Input, MP4 } from 'mediabunny';

/** Read the encoded samples directly. A video element's seeked event can
 * precede the compositor's update, especially on the last frame. */
export async function decodeFrames(blob: Blob, fps: number, indices: number[]) {
  const input = new Input({ formats: [MP4], source: new BlobSource(blob) });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw Error('MP4 has no video track');
    const sink = new CanvasSink(track);
    const times = indices.map(i => (i + 0.5) / fps);
    const frames: HTMLCanvasElement[] = [];
    for await (const frame of sink.canvasesAtTimestamps(times)) {
      const expected = indices[frames.length];
      if (!frame || Math.round(frame.timestamp * fps) !== expected)
        throw Error(`Missing video frame ${expected}`);
      const canvas = document.createElement('canvas');
      canvas.width = frame.canvas.width;
      canvas.height = frame.canvas.height;
      canvas.getContext('2d')!.drawImage(frame.canvas, 0, 0);
      frames.push(canvas);
    }
    if (frames.length !== indices.length) throw Error('Incomplete MP4');
    return frames;
  } finally {
    input.dispose();
  }
}
