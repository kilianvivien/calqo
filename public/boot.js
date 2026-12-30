// Runs before the app loads: sets the theme and shows a picture of the project
// being reopened, so the window is never blank. A separate file because the
// desktop app does not allow inline scripts. Keep in step with
// src/lib/state/uiStore.ts, workspaceStore.ts and src/app/launchPreview.ts.
(function () {
  var fonts = document.getElementById('web-fonts');
  if (fonts) {
    var sheet = document.createElement('link');
    sheet.rel = 'stylesheet';
    sheet.href = fonts.href;
    sheet.onload = sheet.onerror = function () {
      fonts.setAttribute('data-settled', '');
      fonts.dispatchEvent(new Event('settled'));
    };
    document.head.appendChild(sheet);
  }

  try {
    var theme = localStorage.getItem('calqo-theme');
    if (theme !== 'light' && theme !== 'dark')
      theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', theme);

    var workspace = JSON.parse(localStorage.getItem('calqo-workspace') || 'null');
    var preview = JSON.parse(localStorage.getItem('calqo-launch-preview') || 'null');
    var image = document.getElementById('boot-preview');
    if (
      image &&
      // Another window has its own project, or none.
      !/[?&](window|playback)=/.test(location.search) &&
      (sessionStorage.getItem('calqo-window-id') || 'main') === 'main' &&
      workspace &&
      preview &&
      preview.projectId === workspace.activeProjectId &&
      preview.image.indexOf('data:image/jpeg') === 0 &&
      innerWidth > 640 &&
      innerHeight > 480
    ) {
      image.src = preview.image;
      image.hidden = false;
    }
  } catch (error) {
    // The app starts without a preview.
  }
})();
