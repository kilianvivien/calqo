import { desktop, type SystemAppearance } from '@/lib/adapters';
import { useUiStore } from '@/lib/state/uiStore';

const ACCENT_VARIABLES = [
  '--calqo-accent',
  '--calqo-accent-strong',
  '--calqo-accent-soft',
  '--calqo-accent-ring',
  '--calqo-text-on-accent',
];

function channels(hex: string): [number, number, number] {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [
    number,
    number,
    number,
  ];
}

function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((value) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const mix = (hex: string, target: number, amount: number) =>
  `#${channels(hex)
    .map((c) =>
      Math.round(c + (target - c) * amount)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;

/** Accent tokens for a system accent colour. The accent also colours text and
 * icons, so a pale one is darkened on light surfaces (and the reverse) until it
 * reads at 3:1, and text on it is black where white would be hard to read. */
export function accentTokens(accent: string, dark: boolean): string[] {
  let color = accent;
  const surface = dark ? luminance('#1c1e26') : luminance('#f4f5f8');
  for (let i = 0; i < 12; i++) {
    const own = luminance(color);
    const ratio =
      (Math.max(own, surface) + 0.05) / (Math.min(own, surface) + 0.05);
    if (ratio >= 3) break;
    color = mix(color, dark ? 255 : 0, 0.1);
  }
  const [r, g, b] = channels(color);
  const alpha = (a: number) => `rgba(${r}, ${g}, ${b}, ${a})`;
  return [
    color,
    mix(color, 0, 0.1),
    alpha(dark ? 0.22 : 0.16),
    alpha(dark ? 0.45 : 0.35),
    1.05 / (luminance(color) + 0.05) >= 2.6 ? '#ffffff' : '#1d1d1f',
  ];
}

/** Follow the system while Calqo runs: light and dark, accent colour, contrast
 * and transparency. Motion is handled by media queries in the stylesheets. */
export function installAppearance(): () => void {
  const root = document.documentElement;
  const dark = window.matchMedia?.('(prefers-color-scheme: dark)');
  const contrast = window.matchMedia?.('(prefers-contrast: more)');
  let system: SystemAppearance | null = null;
  let disposed = false;
  let stop: (() => void) | undefined;
  let material: boolean | undefined;

  const apply = () => {
    const { theme, transparency } = useUiStore.getState();
    root.toggleAttribute(
      'data-increase-contrast',
      !!contrast?.matches || !!system?.increaseContrast,
    );
    root.toggleAttribute('data-reduce-transparency', !!system?.reduceTransparency);
    root.toggleAttribute('data-reduce-motion', !!system?.reduceMotion);
    const tokens = system?.accent
      ? accentTokens(system.accent, theme === 'dark')
      : [];
    ACCENT_VARIABLES.forEach((name, i) => {
      if (tokens[i]) root.style.setProperty(name, tokens[i]);
      else root.style.removeProperty(name);
    });

    const wanted =
      !!system && transparency !== 'solid' && !system.reduceTransparency;
    if (!desktop.isMac || wanted === material) return;
    material = wanted;
    void desktop
      .setMaterial(wanted)
      .catch(() => false)
      .then((shown) => {
        if (!disposed && material === wanted)
          root.toggleAttribute('data-system-material', shown);
      });
  };
  const followTheme = () =>
    useUiStore.getState().followSystemTheme(!!dark?.matches);

  const focused = () => root.removeAttribute('data-window-inactive');
  const blurred = () => root.setAttribute('data-window-inactive', '');
  if (desktop.isMac) {
    window.addEventListener('focus', focused);
    window.addEventListener('blur', blurred);
  }
  dark?.addEventListener('change', followTheme);
  contrast?.addEventListener('change', apply);
  const unsubscribe = useUiStore.subscribe((state, previous) => {
    if (
      state.theme !== previous.theme ||
      state.transparency !== previous.transparency
    )
      apply();
  });
  const receive = (next: SystemAppearance | null) => {
    if (disposed) return;
    system = next;
    apply();
  };
  apply();
  void desktop
    .onAppearance(receive)
    .then((unlisten) => {
      if (disposed) unlisten();
      else stop = unlisten;
      return desktop.appearance();
    })
    .then(receive)
    .catch((error: unknown) =>
      console.warn('[Calqo] system appearance unavailable', error),
    );
  return () => {
    disposed = true;
    stop?.();
    unsubscribe();
    window.removeEventListener('focus', focused);
    window.removeEventListener('blur', blurred);
    dark?.removeEventListener('change', followTheme);
    contrast?.removeEventListener('change', apply);
  };
}
