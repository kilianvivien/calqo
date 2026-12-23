/** Native window chrome the web page cannot style itself. */
export interface WindowAdapter {
  setDocumentEdited?(edited: boolean): Promise<void>;
  onReviewClose?(listener: () => void): Promise<() => void>;
  finishQuit?(): Promise<void>;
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
