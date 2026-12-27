/** Frames per second of a preview while the Mac saves power. */
const SAVING_FPS = 30;

let saving = false;

export function setPreviewSaving(next: boolean): void {
  saving = next;
}

/** Whether a playing preview should draw now. Displays do not tick exactly on
 * time, so a frame that is almost due counts. */
export function previewFrameDue(sinceLastFrameMs: number): boolean {
  return !saving || sinceLastFrameMs >= 1000 / SAVING_FPS - 4;
}
