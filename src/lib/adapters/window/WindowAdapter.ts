/** Native window chrome the web page cannot style itself. */
export interface WindowAdapter {
  /**
   * Give the native window the app's appearance. The web page is themed by CSS
   * alone, but macOS draws the traffic lights in the window's own appearance:
   * a Light app on a Dark Mac otherwise gets dark-mode buttons, whose pale rims
   * vanish against a light title bar and leave them looking squashed.
   */
  setTheme(theme: 'light' | 'dark'): Promise<void>;
}
