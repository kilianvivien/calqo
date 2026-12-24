import type { ClipboardAdapter } from './ClipboardAdapter';

export const browserClipboardAdapter: ClipboardAdapter = {
  canWriteImages(): boolean {
    return (
      typeof navigator !== 'undefined' &&
      'clipboard' in navigator &&
      typeof window !== 'undefined' &&
      'ClipboardItem' in window
    );
  },

  async writeImage(blob): Promise<boolean> {
    if (!this.canWriteImages()) return false;
    try {
      await navigator.clipboard.write([
        new ClipboardItem({ [blob.type || 'image/png']: blob }),
      ]);
      return true;
    } catch {
      return false;
    }
  },

  async writeText(text): Promise<boolean> {
    if (
      typeof navigator === 'undefined' ||
      !('clipboard' in navigator) ||
      typeof navigator.clipboard.writeText !== 'function'
    ) {
      return false;
    }
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  },

  async readText(): Promise<string | null> {
    if (
      typeof navigator === 'undefined' ||
      !('clipboard' in navigator) ||
      typeof navigator.clipboard.readText !== 'function'
    ) {
      return null;
    }
    try {
      return await navigator.clipboard.readText();
    } catch {
      return null;
    }
  },

  async readRich() {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.read)
      return null;
    try {
      const content = { image: null, svg: null, html: null, text: null } as {
        image: Blob | null;
        svg: string | null;
        html: string | null;
        text: string | null;
      };
      for (const item of await navigator.clipboard.read())
        for (const type of item.types) {
          const blob = await item.getType(type);
          if (type === 'image/svg+xml') content.svg ??= await blob.text();
          else if (type.startsWith('image/')) content.image ??= blob;
          else if (type === 'text/html') content.html ??= await blob.text();
          else if (type === 'text/plain') content.text ??= await blob.text();
        }
      return content;
    } catch {
      return null;
    }
  },
};
