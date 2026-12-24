/** Clipboard content read in one step, so a paste can choose the best form. */
export interface RichClipboard {
  image: Blob | null;
  svg: string | null;
  html: string | null;
  text: string | null;
}

/** Image clipboard boundary. Browser support for writing images is uneven, so
 * callers must handle a `false` result (fall back to download). */
export interface ClipboardAdapter {
  canWriteImages(): boolean;
  writeImage(blob: Blob): Promise<boolean>;
  writeText(text: string): Promise<boolean>;
  readText?(): Promise<string | null>;
  readImage?(): Promise<Blob | null>;
  /** Every supported form, or null when the clipboard cannot be read. */
  readRich(): Promise<RichClipboard | null>;
}
