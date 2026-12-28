import { isTauri } from '@/lib/platform/runtime';

/** Mac features with no direct web counterpart. Every method is safe to call
 * in the browser, where it reports that the feature is unavailable. */

export interface SystemAppearance {
  accent: string | null;
  reduceTransparency: boolean;
  increaseContrast: boolean;
  reduceMotion: boolean;
}

/** Subjects Vision separated in a photo. `labels` is a small map, row by row:
 * 0 is background and n is subject n. */
export interface PhotoSubjects {
  count: number;
  width: number;
  height: number;
  labels: number[];
}

async function invoke<T>(
  command: string,
  args?: Record<string, unknown> | Uint8Array,
  headers?: Record<string, string>,
): Promise<T> {
  const core = await import('@tauri-apps/api/core');
  return core.invoke<T>(command, args, headers && { headers });
}

async function listen<T>(event: string, run: (payload: T) => void) {
  const { listen } = await import('@tauri-apps/api/event');
  return listen<T>(event, ({ payload }) => run(payload));
}

const isMac =
  isTauri && typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);

export const desktop = {
  isMac,

  async appearance(): Promise<SystemAppearance | null> {
    return isMac ? invoke<SystemAppearance>('system_appearance') : null;
  },
  async onAppearance(
    run: (appearance: SystemAppearance) => void,
  ): Promise<() => void> {
    return isMac ? listen('calqo-appearance', run) : () => {};
  },
  /** Resolves to whether the window now shows the system material. */
  async setMaterial(enabled: boolean): Promise<boolean> {
    return isMac
      ? invoke<boolean>('set_window_material', { enabled })
      : false;
  },

  /** Dock icon progress, 0–1, or null to clear it. */
  async setProgress(fraction: number | null): Promise<void> {
    if (!isTauri) return;
    const { getCurrentWindow, ProgressBarStatus } = await import(
      '@tauri-apps/api/window'
    );
    await getCurrentWindow().setProgressBar(
      fraction === null
        ? { status: ProgressBarStatus.None }
        : {
            status: ProgressBarStatus.Normal,
            progress: Math.round(Math.min(1, Math.max(0, fraction)) * 100),
          },
    );
  },
  /** Stay awake, and at full speed behind other windows, during long work. */
  async setBusy(busy: boolean): Promise<void> {
    if (isMac) await invoke('set_busy', { busy });
  },
  /** Ask macOS once whether Calqo may show notifications. */
  async allowNotifications(): Promise<boolean> {
    return isMac ? invoke<boolean>('allow_notifications') : false;
  },
  /** Say that long work ended, while the person is in another app. */
  async notify(title: string, body: string): Promise<void> {
    if (isMac) await invoke('notify', { title, body });
  },
  /** Whether the Mac asks for less work: Low Power Mode, or running hot. */
  async savingPower(): Promise<boolean> {
    return isMac ? invoke<boolean>('saving_power') : false;
  },
  async onSavingPower(run: (saving: boolean) => void): Promise<() => void> {
    return isMac ? listen('calqo-power', run) : () => {};
  },
  /** Read a color anywhere on screen with the system picker. Null when the
   * user cancels. */
  async pickColor(): Promise<string | null> {
    return invoke<string | null>('pick_screen_color');
  },
  /** A light tap on trackpads that support it, when something snaps. */
  async tick(): Promise<void> {
    if (isMac) await invoke('haptic_tick');
  },
  async reveal(path: string): Promise<void> {
    if (!isTauri) return;
    const { revealItemInDir } = await import('@tauri-apps/plugin-opener');
    await revealItemInDir(path);
  },

  /** Write a file for other apps to read. Returns its temporary path. */
  async stageFile(blob: Blob, name: string): Promise<string> {
    return invoke<string>(
      'stage_shared_file',
      new Uint8Array(await blob.arrayBuffer()),
      { 'x-file-name': encodeURIComponent(name) },
    );
  },
  async shareFile(path: string, x: number, y: number): Promise<void> {
    await invoke('share_file', { path, x, y });
  },

  async needsRelocation(): Promise<boolean> {
    return isMac ? invoke<boolean>('needs_relocation') : false;
  },
  async moveToApplications(replace: boolean): Promise<void> {
    await invoke('move_to_applications', { replace });
  },

  async visionAvailable(): Promise<boolean> {
    return isMac ? invoke<boolean>('vision_available') : false;
  },
  async photoSubjects(png: Blob): Promise<PhotoSubjects> {
    return invoke('vision_subjects', new Uint8Array(await png.arrayBuffer()));
  },
  /** Alpha mask of the chosen subjects; an empty list keeps all of them. */
  async subjectMask(png: Blob, subjects: number[]): Promise<Blob> {
    const bytes = await invoke<ArrayBuffer>(
      'vision_subject_mask',
      new Uint8Array(await png.arrayBuffer()),
      { 'x-instances': subjects.join(',') },
    );
    return new Blob([bytes], { type: 'image/png' });
  },
  async focalPoint(png: Blob): Promise<{ x: number; y: number } | null> {
    return isMac
      ? invoke('vision_focal_point', new Uint8Array(await png.arrayBuffer()))
      : null;
  },
};
