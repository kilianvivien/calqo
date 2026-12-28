/** Native window chrome the web page cannot style itself. */
export interface WindowAdapter {
  setDocumentEdited?(edited: boolean): Promise<void>;
  /** Asked before this window closes, or before the app quits. */
  onReviewClose?(listener: (quitting: boolean) => void): Promise<() => void>;
  /** This window agreed: ask the next one, then quit. */
  finishQuit?(): Promise<void>;
  /** Close this window without asking again. */
  finishClose?(): Promise<void>;
  /** Editor windows that are open. The browser does not say. */
  countWindows?(): Promise<number>;
  /** Open an editor window, with a project it should ask for. `id` brings back
   * a window of the last session. Resolves to whether one opened. */
  openWindow(options?: { projectId?: string; id?: string }): Promise<boolean>;
  /** Open the playback window, on another display when there is one. */
  openPlayback(source: string): Promise<boolean>;
  /** Bring this window to the front, where the system lets an app do so. */
  focus(): Promise<boolean>;
  toggleFullscreen(): Promise<void>;
  /** What the Dock, the Window menu and a browser tab call this window. */
  setTitle(title: string): Promise<void>;
  /** This window came to the front, and its menus with it. */
  onFront?(listener: () => void): Promise<() => void>;
  close(): Promise<void>;
  /**
   * Give the native window the app's appearance. The web page is themed by CSS
   * alone, but macOS draws the traffic lights in the window's own appearance:
   * a Light app on a Dark Mac otherwise gets dark-mode buttons, whose pale rims
   * vanish against a light title bar and leave them looking squashed.
   * Null follows the system, which the page then reads from its media query.
   */
  setTheme(theme: 'light' | 'dark' | null): Promise<void>;
  /** Listen for the trackpad's two-finger double tap (macOS smart zoom), which
   * WebKit never reports to the page. Returns an unsubscribe function. */
  onSmartZoom(listener: () => void): () => void;
}
