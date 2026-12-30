import { produce, type Draft } from 'immer';
import {
  type CalqoArtboard,
  type CalqoLayer,
  type CalqoProject,
  type ChartLayer,
  type LayerRole,
  type StackEffect,
  type TextLayer,
} from '@/lib/schema';
import { COLLECTION_LIMITS } from '@/lib/schema/budgets';
import { normalizeEdit } from '@/editor/commands/editNormalize';
import { bindSlot, type VariableSlot } from '@/editor/brand/variables';
import {
  collectInstances,
  type ComponentInstanceLayer,
} from '@/editor/components/components';
import { detectTextOverflow } from '@/editor/i18n-content/translationPipeline';
import { measureTextContent } from '@/editor/layout/autoLayout';
import { parseColor, toHex, type Rgba } from '@/editor/preflight/color';
import { colorBehind, inkBox, place } from '@/editor/preflight/preflight';
import type { TextMetricsProvider } from '@/editor/typography/richText';
import {
  typographyDiff,
  typographyPatch,
} from '@/editor/typography/typographyStyles';
import { flattenLayers } from '@/editor/utils/layers';
import { BRAND_THEME_PREFIX } from './brandTheme';
import { detectRoles } from './roles';
import {
  contrast,
  mixColors,
  themeColors,
  THEME_SLOTS,
  typeStyle,
  type DesignTheme,
  type ThemeColors,
  type ThemeSlot,
  type ThemeVariant,
} from './theme';

/** Restyle boards with a design theme (1.3).
 *
 * Colors become project variables and text gets typography styles, so the
 * result stays editable in one place. What the theme leaves alone: photos,
 * logos, locked layers, and anything linked to a variable or a style that no
 * theme made, which is how a brand always wins. */

export const THEME_PREFIX = 'theme-';
const fromTheme = (id: string | undefined) =>
  Boolean(id?.startsWith(THEME_PREFIX));

export interface ThemeOptions {
  theme: DesignTheme;
  variant: ThemeVariant;
  /** Steps through the theme's own color arrangements. */
  shuffle?: number;
  /** Every board when absent. */
  artboardIds?: readonly string[];
  /** Localized names for the variables and styles. */
  label?: (
    key: ThemeSlot | 'spacing' | 'headline' | 'supporting' | 'button',
  ) => string;
  /** The theme's display name. */
  themeName?: string;
  metrics?: TextMetricsProvider;
}

export interface ThemeSummary {
  changed: number;
  /** Photos, logos and locked layers. */
  protected: number;
  /** Layers that keep a brand color, spacing or type style. */
  linked: number;
  /** Components also used on boards outside the selection. */
  shared: number;
}

type Colored = Extract<CalqoLayer, { type: 'shape' | 'text' | 'list' | 'svg' }>;
const ENDS = [
  [0.08, 0.5],
  [0.92, 0.5],
  [0.5, 0.15],
  [0.1, 0.85],
  [0.9, 0.85],
] as const;

type TypeRole = 'headline' | 'supporting' | 'button';

/** Fills a pattern as the flat color text has to stand out from. */
function flatten(layers: CalqoLayer[]): CalqoLayer[] {
  return layers.map((layer) => {
    if (layer.type === 'group')
      return { ...layer, children: flatten(layer.children) };
    if (layer.type !== 'shape' || layer.fill.type !== 'pattern') return layer;
    const { background, color } = layer.fill;
    const base = parseColor(background);
    return {
      ...layer,
      fill: {
        type: 'solid' as const,
        color:
          base && base.a > 0.98
            ? mixColors(background, color, 0.25)
            : background,
      },
    };
  });
}

const chroma = ({ r, g, b }: Rgba) =>
  (Math.max(r, g, b) - Math.min(r, g, b)) / 255;

/** First visible color of a fill, for telling an old design's colors apart. */
function mainColor(layer: CalqoLayer): Rgba | null {
  if (layer.type === 'svg') return parseColor(layer.color);
  if (layer.type === 'text' || layer.type === 'list')
    return parseColor(layer.style.color);
  if (layer.type !== 'shape') return null;
  const { fill } = layer;
  if (fill.type === 'image') return null;
  if (fill.type === 'solid' || fill.type === 'pattern') {
    const color = parseColor(fill.color);
    return color && color.a > 0.02 ? color : parseColor(layer.stroke?.color);
  }
  const stops = fill.stops.map((stop) => parseColor(stop.color));
  return stops.sort((a, b) => (b?.a ?? 0) - (a?.a ?? 0))[0] ?? null;
}

const withAlpha = (color: string, like: string) => {
  const alpha = parseColor(like)?.a ?? 1;
  return alpha > 0.995
    ? color
    : `${color}${Math.round(alpha * 255)
        .toString(16)
        .padStart(2, '0')}`;
};

/** Every word fits the width, and the text is no taller than it was. */
function fits(
  layer: TextLayer,
  limits: Map<string, number>,
  metrics?: TextMetricsProvider,
  shaped = false,
): boolean {
  for (const [locale, limit] of limits) {
    const ctx = { locale, metrics };
    if (measureTextContent(layer, ctx, layer.w).h > limit + 0.5) return false;
    const words = {
      ...layer,
      runs: undefined,
      text: { [locale]: (layer.text[locale] ?? '').split(/\s+/).join('\n') },
    };
    if (measureTextContent(words, ctx, undefined).w > layer.w + 0.5)
      return false;
    if (shaped && detectTextOverflow(layer, locale)?.hasOverflow) return false;
  }
  return true;
}

class Restyler {
  readonly colors: ThemeColors;
  readonly key: string;
  readonly touched = new Set<string>();
  readonly linked = new Set<string>();
  readonly protectedLayers = new Set<string>();

  constructor(
    private readonly project: Draft<CalqoProject>,
    private readonly options: ThemeOptions,
    usedElsewhere: (id: string) => boolean,
  ) {
    const { theme, variant, shuffle = 0 } = options;
    this.colors = themeColors(theme, variant, shuffle);
    // The same theme on two boards shares its variables, unless someone has
    // since changed them on the other one.
    // A brand's own theme is no theme: later ones leave it alone.
    const prefix = theme.id.startsWith(BRAND_THEME_PREFIX) ? '' : THEME_PREFIX;
    const base = `${prefix}${theme.id.slice(0, 60)}-${variant}-${shuffle}`;
    const clash = (key: string) =>
      THEME_SLOTS.some((slot) => {
        const id = `${key}-${slot}`;
        const current = this.project.variables?.colors.find((v) => v.id === id);
        return (
          current &&
          current.value.toLowerCase() !== this.colors[slot].toLowerCase() &&
          usedElsewhere(id)
        );
      });
    let key = base;
    for (let n = 2; clash(key); n++) key = `${base}-${n}`;
    this.key = key;
  }

  private name(
    key: Parameters<NonNullable<ThemeOptions['label']>>[0],
    extra = '',
  ) {
    const {
      theme,
      themeName = theme.name,
      label = (k: string) => k,
    } = this.options;
    const text = label(key);
    return `${themeName.slice(0, 30)} · ${text[0].toUpperCase()}${text.slice(1, 24)}${extra}`;
  }

  private variable(slot: ThemeSlot) {
    const project = this.project;
    project.variables ??= { colors: [], spacing: [] };
    const id = `${this.key}-${slot}`;
    const value = this.colors[slot];
    const existing = project.variables.colors.find((v) => v.id === id);
    if (existing) existing.value = value;
    else if (project.variables.colors.length < COLLECTION_LIMITS.colors)
      project.variables.colors.push({ id, name: this.name(slot), value });
    else return null;
    return { id, name: '', value };
  }

  /** Made by this theme or an earlier one, so not the user's brand. */
  private replaceable(id: string | undefined) {
    return fromTheme(id) || Boolean(id?.startsWith(this.key));
  }

  private brand(layer: CalqoLayer, slot: VariableSlot): boolean {
    const id = layer.variables?.[slot];
    if (!id || this.replaceable(id)) return false;
    this.linked.add(layer.id);
    return true;
  }

  private paint(layer: CalqoLayer, slot: VariableSlot, color: ThemeSlot) {
    if (this.brand(layer, slot)) return;
    this.touched.add(layer.id);
    const variable = this.variable(color);
    if (variable) bindSlot(layer, slot, variable);
  }

  /** Restyle one board, or the content of a component standing on `ground`. */
  board(board: Draft<CalqoArtboard>, skip: (layer: CalqoLayer) => boolean) {
    const { theme } = this.options;
    const before = JSON.parse(JSON.stringify(board)) as CalqoArtboard;
    const roles = detectRoles(before);
    const scale = Math.min(board.width, board.height) / 1080;
    const locales = this.project.contentLocales;
    const old = new Map(flattenLayers(before.layers).map((l) => [l.id, l]));
    const order = place(before.layers);
    const boxes = new Map(order.map((p) => [p.layer.id, p]));
    const photo = (layer: CalqoLayer) =>
      layer.type === 'image' || roles.get(layer.id) === 'logo';

    const editable: Colored[] = [];
    const charts: Draft<ChartLayer>[] = [];
    const groups: Draft<CalqoLayer>[] = [];
    const visit = (layers: CalqoLayer[]) => {
      for (const layer of layers) {
        if (skip(layer)) continue;
        if (layer.locked || photo(layer)) this.protectedLayers.add(layer.id);
        else if (layer.type === 'group') {
          groups.push(layer as Draft<CalqoLayer>);
          visit(layer.children);
        } else if (layer.type === 'chart') charts.push(layer);
        else if (layer.type !== 'image') editable.push(layer);
      }
    };
    visit(board.layers as CalqoLayer[]);
    const isEditable = new Set(editable.map((layer) => layer.id));

    /** On top of a photo, where only a hand-picked color is safe. */
    const overPhoto = (id: string) => {
      const me = boxes.get(id);
      if (!me) return false;
      const x = me.box.x + me.box.w / 2;
      const y = me.box.y + me.box.h / 2;
      const under = order.filter(
        ({ box, order: at }) =>
          at < me.order &&
          box.x <= x &&
          x <= box.x + box.w &&
          box.y <= y &&
          y <= box.y + box.h,
      );
      for (const { layer } of under.reverse()) {
        if (layer.type === 'image') return true;
        if (layer.type !== 'shape') continue;
        if (layer.fill.type === 'image') return true;
        if (
          layer.fill.type === 'solid' &&
          layer.opacity > 0.98 &&
          (parseColor(layer.fill.color)?.a ?? 0) > 0.98
        )
          return false;
      }
      return before.background.type === 'image';
    };

    // Background.
    if (board.backgroundVariable && !this.replaceable(board.backgroundVariable))
      this.linked.add(board.id);
    else if (board.background.type !== 'image') {
      this.touched.add(board.id);
      const variable = this.variable('background');
      delete board.backgroundVariable;
      if (theme.background === 'gradient') {
        const end = this.gradientEnd('background', 0.12);
        board.background = {
          type: 'linear',
          angle: 135,
          stops: [
            { offset: 0, color: this.colors.background },
            { offset: 1, color: end },
          ],
        };
      } else if (variable) {
        board.background = { type: 'solid', color: variable.value };
        board.backgroundVariable = variable.id;
      }
    }

    // Shapes. The old colors, largest first, decide which color each gets.
    const paper = colorOf(before) ?? { r: 255, g: 255, b: 255, a: 1 };
    const area = (layer: CalqoLayer) => layer.w * layer.h;
    const size = board.width * board.height;
    const vivid = new Map<string, number>();
    for (const { layer } of order) {
      const color = layer.type === 'shape' && mainColor(layer);
      if (
        !color ||
        roles.get(layer.id) === 'background' ||
        chroma(color) < 0.25
      )
        continue;
      const id = toHex(color);
      vivid.set(id, (vivid.get(id) ?? 0) + area(layer));
    }
    const ranked = [...vivid].sort((a, b) => b[1] - a[1]).map(([id]) => id);
    const slotFor = (layer: CalqoLayer, color: Rgba): ThemeSlot => {
      const role = roles.get(layer.id);
      if (role === 'background') return 'background';
      if (role === 'button') return 'accent';
      const near = contrast(toHex(color), toHex(paper));
      const large = area(layer) > size * 0.08;
      if (chroma(color) >= 0.25 && !(large && near < 1.35))
        return ranked.indexOf(toHex(color)) % 2 === 1 ? 'accent2' : 'accent';
      if (large) return near > 6 ? 'text' : 'surface';
      return near < 1.25 ? 'surface' : 'muted';
    };
    for (const layer of editable) {
      if (layer.type !== 'shape') continue;
      const was = old.get(layer.id)!;
      const color = mainColor(was);
      if (!color || overPhoto(layer.id)) continue;
      const slot = slotFor(was, color);
      this.fill(layer, slot);
      const boxed = this.frame(
        layer,
        roles.get(layer.id),
        slot,
        boxes.get(layer.id)?.box,
        board,
        scale,
      );
      if (!boxed && layer.stroke && !this.brand(layer, 'stroke')) {
        const line = parseColor(layer.stroke.color);
        if (line)
          this.paint(
            layer,
            'stroke',
            layer.fill.type === 'solid' &&
              (parseColor(layer.fill.color)?.a ?? 0) > 0.5
              ? slot === 'text'
                ? 'surface'
                : 'text'
              : slot,
          );
      }
    }

    // Type first: its size decides which contrast it needs.
    this.type(editable, old, roles, isEditable);

    // Then words and icons against what is now behind them.
    const ground: CalqoArtboard = {
      ...(board as CalqoArtboard),
      layers: flatten(JSON.parse(JSON.stringify(board.layers)) as CalqoLayer[]),
    };
    const now = place(ground.layers);
    const texts = now.filter((p) => p.layer.type === 'text');
    const shortSide = Math.min(board.width, board.height);
    for (const layer of editable) {
      if (layer.type === 'shape') continue;
      if (layer.type === 'svg' && !layer.color) continue;
      const me = now.find((p) => p.layer.id === layer.id);
      if (!me) continue;
      if (overPhoto(layer.id)) continue;
      const grounds: Rgba[] = [];
      const soft: Rgba[] = [];
      for (const locale of locales) {
        const box = inkBox(me, locale, this.options.metrics);
        const color = colorBehind(ground, now, me, box);
        if (color) grounds.push(color);
        // The ends of the text can stand on something else than its middle.
        for (const [u, v] of ENDS) {
          const spot = {
            x: box.x + box.w * u,
            y: box.y + box.h * v,
            w: 0,
            h: 0,
          };
          const under = colorBehind(ground, now, me, spot);
          if (under) soft.push(under);
        }
        const x = box.x + box.w / 2;
        const y = box.y + box.h / 2;
        for (const p of now)
          if (
            p.order < me.order &&
            p.layer.type === 'shape' &&
            (p.layer.shape === 'path' || p.layer.points) &&
            p.box.x < x &&
            p.box.x + p.box.w > x &&
            p.box.y < y &&
            p.box.y + p.box.h > y
          ) {
            const under = mainColor(p.layer);
            if (under && under.a * p.layer.opacity > 0.5) soft.push(under);
          }
      }
      if (!grounds.length) continue;
      const was = old.get(layer.id)!;
      const role = roles.get(layer.id);
      const large =
        layer.type !== 'svg' && layer.style.fontSize >= shortSide * 0.045;
      const need = layer.type === 'svg' ? 3 : large ? 3.1 : 4.6;
      const echo =
        layer.type === 'text' &&
        texts.some(
          (p) =>
            p.order > me.order &&
            p.layer.type === 'text' &&
            JSON.stringify(p.layer.text) === JSON.stringify(layer.text) &&
            Math.hypot(p.box.x - me.box.x, p.box.y - me.box.y) <
              layer.style.fontSize * 0.2,
        );
      const vividText = chroma(mainColor(was) ?? paper) >= 0.35;
      const choices: ThemeSlot[] = echo
        ? ['accent2']
        : [
            ...(vividText && role !== 'button'
              ? (['accent', 'accent2'] as const)
              : []),
            ...(role === 'button' ? (['onAccent'] as const) : []),
            ...(role === 'supporting' ? (['muted'] as const) : []),
            'text',
            'onAccent',
            'background',
            'surface',
          ];
      const score = (slot: ThemeSlot, others: Rgba[]) => {
        const color = parseColor(this.colors[slot])!;
        return Math.min(
          21,
          ...others.map((other) => contrast(toHex(color), toHex(other))),
        );
      };
      const usable = [4.6, need]
        .map((least) => choices.filter((slot) => score(slot, grounds) >= least))
        .find((slots) => slots.length);
      const clear = (slot: ThemeSlot) =>
        soft.filter((spot) => score(slot, [spot]) >= need).length;
      const pick =
        usable?.reduce((best, slot) =>
          clear(slot) > clear(best) ? slot : best,
        ) ??
        [...choices].sort((a, b) => score(b, grounds) - score(a, grounds))[0];
      this.ink(layer, pick, grounds);
      // None of the theme's colors reads here: use black or white.
      if (
        !echo &&
        layer.type !== 'svg' &&
        !(layer.type === 'text' && layer.textEffects?.highlight) &&
        score(pick, grounds) < need &&
        (!layer.variables?.text || this.replaceable(layer.variables.text))
      ) {
        const best = ['#000000', '#FFFFFF'].sort(
          (a, b) =>
            Math.min(...grounds.map((g) => contrast(b, toHex(g)))) -
            Math.min(...grounds.map((g) => contrast(a, toHex(g)))),
        )[0];
        bindSlot(layer, 'text', null);
        layer.style.color = best;
      }
      if (
        !echo &&
        layer.opacity < 1 &&
        layer.type !== 'svg' &&
        layer.opacity > 0.4
      )
        layer.opacity = 1;
    }

    for (const layer of charts) {
      const me = now.find((p) => p.layer.id === layer.id);
      if (!me || overPhoto(layer.id)) continue;
      const behind = colorBehind(ground, now, me, me.box);
      this.chart(layer, behind ? toHex(behind) : this.colors.background);
    }

    // Spacing of auto-layout groups.
    for (const group of groups) {
      if (group.type !== 'group' || !group.layout?.gap || group.component)
        continue;
      const value = Math.round(theme.spacing * scale);
      if (value < group.layout.gap * 0.5 || value > group.layout.gap * 1.5)
        continue;
      if (this.brand(group as CalqoLayer, 'gap')) continue;
      this.project.variables ??= { colors: [], spacing: [] };
      const list = this.project.variables.spacing;
      const id = `${this.key}-gap-${value}`;
      if (!list.some((v) => v.id === id)) {
        if (list.length >= COLLECTION_LIMITS.spacing) continue;
        list.push({ id, name: this.name('spacing', ` ${value}`), value });
      }
      this.touched.add(group.id);
      bindSlot(group as CalqoLayer, 'gap', { id, name: '', value });
    }
  }

  /** Words that read, and bars that stand out from what is behind them. */
  private chart(layer: Draft<ChartLayer>, ground: string) {
    const { type } = this.options.theme;
    const against = (slot: ThemeSlot) => contrast(this.colors[slot], ground);
    this.touched.add(layer.id);
    const words = (['text', 'background', 'onAccent', 'surface'] as const).find(
      (slot) => against(slot) >= 4.5,
    );
    if (!this.brand(layer as ChartLayer, 'text')) {
      if (words) this.paint(layer as ChartLayer, 'text', words);
      else {
        bindSlot(layer as ChartLayer, 'text', null);
        layer.style.color =
          contrast('#000000', ground) > contrast('#FFFFFF', ground)
            ? '#000000'
            : '#FFFFFF';
      }
    }
    const single = layer.chart === 'counter' || layer.chart === 'countdown';
    const { fontSize, lineHeight } = layer.style;
    Object.assign(
      layer.style,
      typeStyle(type[single ? 'headline' : 'supporting'], fontSize),
      { lineHeight },
    );
    const vivid = (['accent', 'accent2', 'muted', 'text'] as const)
      .filter((slot) => against(slot) >= 1.8)
      .map((slot) => this.colors[slot]);
    const known = [...new Set(vivid.length ? vivid : [layer.style.color])];
    // More series than colors: the same ones again, closer to the ground.
    layer.colors = Array.from({ length: Math.max(6, layer.colors.length) }, (_, i) =>
      mixColors(
        known[i % known.length],
        ground,
        Math.max(0.4, 1 - 0.3 * Math.floor(i / known.length)),
      ),
    );
  }

  /** The far color of a gradient, still readable for text on the near one. */
  private gradientEnd(slot: ThemeSlot, share: number): string {
    const inks: ThemeSlot[] =
      slot === 'background' || slot === 'surface'
        ? ['text', 'muted']
        : slot === 'accent'
          ? ['onAccent']
          : [];
    const toward = slot === 'accent' ? this.colors.accent2 : this.colors.accent;
    for (const part of [share, share / 2, share / 4]) {
      const end = mixColors(this.colors[slot], toward, part);
      if (inks.every((ink) => contrast(this.colors[ink], end) >= 4.5))
        return end;
    }
    return this.colors[slot];
  }

  private fill(layer: Extract<CalqoLayer, { type: 'shape' }>, slot: ThemeSlot) {
    const { fill } = layer;
    if (fill.type === 'image' || this.brand(layer, 'fill')) return;
    if (fill.type === 'solid') {
      const alpha = parseColor(fill.color)?.a ?? 1;
      if (alpha <= 0.02) return;
      if (alpha > 0.995) return this.paint(layer, 'fill', slot);
      layer.fill = {
        type: 'solid',
        color: withAlpha(this.colors[slot], fill.color),
      };
    } else if (fill.type === 'pattern')
      layer.fill = {
        ...fill,
        color: withAlpha(
          slot === 'accent'
            ? mixColors(this.colors.accent, this.colors.onAccent, 0.2)
            : this.colors[slot],
          fill.color,
        ),
        background: withAlpha(
          slot === 'accent' ? this.colors.accent : this.colors.background,
          fill.background,
        ),
      };
    else {
      const end = this.gradientEnd(slot, 0.3);
      const last = Math.max(1, fill.stops.length - 1);
      layer.fill = {
        ...fill,
        stops: fill.stops.map((stop, i) => ({
          offset: stop.offset,
          color: withAlpha(
            mixColors(this.colors[slot], end, i / last),
            stop.color,
          ),
        })),
      };
    }
    this.touched.add(layer.id);
    if (layer.variables) bindSlot(layer, 'fill', null);
  }

  /** Corners, outline and effect of a button or a panel. */
  private frame(
    layer: Extract<CalqoLayer, { type: 'shape' }>,
    role: LayerRole | undefined,
    slot: ThemeSlot,
    box: { x: number; y: number; w: number; h: number } | undefined,
    board: Pick<CalqoArtboard, 'width' | 'height'>,
    scale: number,
  ): boolean {
    const { theme } = this.options;
    const thin = Math.min(layer.w, layer.h) < 28 * scale;
    const { width: W, height: H } = board;
    const bleeds =
      !box ||
      (box.x <= 1 && box.x + box.w >= W - 1) ||
      (box.y <= 1 && box.y + box.h >= H - 1);
    if (layer.shape !== 'rect' || role === 'background' || thin || bleeds)
      return false;
    const panel = layer.w * layer.h > W * H * 0.03;
    if (role !== 'button' && !panel) return false;
    // A shape in the brand's color keeps the brand's shape as well.
    if (this.brand(layer, 'fill')) return false;
    const solid =
      layer.fill.type !== 'solid' ||
      (parseColor(layer.fill.color)?.a ?? 0) > 0.5;
    this.touched.add(layer.id);
    const half = Math.min(layer.w, layer.h) / 2;
    layer.cornerRadius = Math.round(
      role === 'button' && theme.pill
        ? half
        : Math.min(half, theme.corners * scale * (role === 'button' ? 0.7 : 1)),
    );
    delete layer.cornerRadii;
    if (!solid) return false;
    if (!this.brand(layer, 'stroke')) {
      if (theme.stroke) {
        layer.stroke = {
          color: this.colors.text,
          width: Math.max(1, Math.round(theme.stroke * scale)),
        };
        this.paint(layer, 'stroke', slot === 'text' ? 'accent' : 'text');
      } else {
        delete layer.stroke;
        if (layer.variables) bindSlot(layer, 'stroke', null);
      }
    }
    const effect = themeEffect(theme, this.colors, scale);
    const { shadow: _shadow, stack, ...rest } = layer.effects ?? {};
    const kept = (stack ?? []).filter(
      (entry) => entry.type !== 'dropShadow' && entry.type !== 'outerGlow',
    );
    const next = [...kept, ...(effect ? [effect] : [])];
    if (next.length || Object.keys(rest).length)
      layer.effects = { ...rest, ...(next.length ? { stack: next } : {}) };
    else delete layer.effects;
    return true;
  }

  private ink(
    layer: Exclude<Colored, { type: 'shape' }>,
    slot: ThemeSlot,
    grounds: Rgba[],
  ) {
    if (layer.type === 'svg') return this.paint(layer, 'fill', slot);
    if (this.brand(layer, 'text')) return;
    const effects = layer.type === 'text' ? layer.textEffects : undefined;
    if (effects?.highlight) {
      effects.highlight.color = this.colors.accent;
      slot = 'onAccent';
    }
    if (effects?.fill?.type !== 'image') delete effects?.fill;
    if (effects?.outlines) {
      // The first outline sets the words off, and the next ones alternate.
      const word = this.colors[slot];
      const edges = (
        ['accent', 'accent2', 'surface', 'text', 'background'] as const
      ).filter((edge) => contrast(word, this.colors[edge]) >= 4.6);
      const inner = this.colors[edges[0] ?? 'background'];
      effects.outlines.forEach((outline, i) => {
        outline.color = i % 2 ? word : inner;
      });
    }
    if (layer.sticker) {
      const word = this.colors[slot];
      layer.sticker.color =
        [this.colors.surface, this.colors.background, this.colors.text].find(
          (color) => contrast(word, color) >= 4.6,
        ) ?? layer.sticker.color;
    }
    this.paint(layer, 'text', slot);
    if (layer.type === 'list') {
      const marker = ['accent', 'accent2'].find((candidate) =>
        grounds.every(
          (ground) =>
            contrast(this.colors[candidate as ThemeSlot], toHex(ground)) >= 3,
        ),
      ) as ThemeSlot | undefined;
      layer.marker.color = this.colors[marker ?? slot];
      return;
    }
    if (layer.type !== 'text') return;
    const accents = (['accent', 'accent2'] as const).filter(
      (candidate) =>
        candidate !== slot &&
        !effects?.highlight &&
        grounds.every(
          (ground) => contrast(this.colors[candidate], toHex(ground)) >= 4.5,
        ),
    );
    for (const runs of Object.values(layer.runs ?? {}))
      for (const run of runs) {
        if (!run.color) continue;
        if (accents[0]) run.color = this.colors[accents[0]];
        else delete run.color;
      }
  }

  private type(
    layers: Colored[],
    old: Map<string, CalqoLayer>,
    roles: Map<string, LayerRole>,
    editable: ReadonlySet<string>,
  ) {
    const { theme, metrics } = this.options;
    const texts = layers.filter(
      (layer): layer is TextLayer | Extract<Colored, { type: 'list' }> =>
        editable.has(layer.id) &&
        (layer.type === 'text' || layer.type === 'list'),
    );
    const plan = new Map<
      string,
      { layers: typeof texts; size: number; role: TypeRole }
    >();
    for (const layer of texts) {
      if (
        layer.type === 'text' &&
        layer.typographyStyleId &&
        !this.replaceable(layer.typographyStyleId)
      ) {
        this.linked.add(layer.id);
        continue;
      }
      const found = roles.get(layer.id);
      const role: TypeRole =
        found === 'headline' || found === 'button' ? found : 'supporting';
      const was = old.get(layer.id) as typeof layer;
      const type = theme.type[role];
      let size = was.style.fontSize;
      if (layer.type === 'text') {
        const limits = new Map(
          Object.entries(layer.text)
            .filter(([, value]) => value.trim())
            .map(([locale]) => {
              const height = measureTextContent(
                was as TextLayer,
                { locale, metrics },
                layer.w,
              ).h;
              return [
                locale,
                Math.max(height, Math.min(layer.h, height * 1.15)),
              ];
            }),
        );
        const shaped = Boolean(layer.textEffects?.shape);
        const floor = size * (shaped ? 0.4 : 0.55);
        const attempt = { ...layer, runs: undefined };
        for (; size > floor; size *= 0.96) {
          attempt.style = { ...layer.style, ...typeStyle(type, size) };
          if (fits(attempt, limits, metrics, shaped)) break;
        }
      } else {
        const wider = this.widthRatio(
          was.style,
          { ...typeStyle(type, size), lineHeight: was.style.lineHeight },
          was,
        );
        if (wider > 1) size = Math.max(size * 0.6, size / wider);
      }
      size =
        size === was.style.fontSize
          ? size
          : Math.max(1, Math.floor(size * 2) / 2);
      // Equal sizes in the old design stay equal.
      const key = `${role}:${was.style.fontSize}`;
      const entry = plan.get(key);
      if (entry) {
        entry.layers.push(layer);
        entry.size = Math.min(entry.size, size);
      } else plan.set(key, { layers: [layer], size, role });
    }
    for (const { layers: group, size, role } of plan.values()) {
      const style = typeStyle(theme.type[role], size);
      for (const layer of group) {
        this.touched.add(layer.id);
        // A list keeps its row spacing, which is part of its layout.
        const rows = layer.style.lineHeight;
        Object.assign(layer.style, style);
        if (layer.type !== 'text') {
          layer.style.lineHeight = rows;
          continue;
        }
        delete layer.overflow;
        for (const runs of Object.values(layer.runs ?? {}))
          for (const run of runs) {
            delete run.fontFamily;
            delete run.letterSpacing;
          }
        const linked = this.textStyle(role, size);
        if (linked && !typographyDiff(layer.style, { ...linked.style }).length)
          layer.typographyStyleId = linked.id;
        else if (linked) {
          // Underlines and paragraph gaps are the design's own: keep them.
          layer.typographyStyleId = linked.id;
          Object.assign(layer.style, typographyPatch(linked.style), {
            textDecoration: layer.style.textDecoration,
          });
        } else delete layer.typographyStyleId;
      }
    }
  }

  /** How much wider a list's longest row gets in another style. */
  private widthRatio(
    from: TextLayer['style'],
    to: Partial<TextLayer['style']>,
    list: CalqoLayer,
  ): number {
    if (list.type !== 'list') return 1;
    let ratio = 1;
    for (const locale of this.project.contentLocales) {
      const row = {
        ...list,
        type: 'text',
        text: {
          [locale]: list.items
            .map((item) => item.text[locale] ?? '')
            .join('\n'),
        },
        style: from,
      } as unknown as TextLayer;
      const ctx = { locale, metrics: this.options.metrics };
      const was = measureTextContent(row, ctx, undefined);
      const now = measureTextContent(
        { ...row, style: { ...from, ...to } },
        ctx,
        undefined,
      );
      if (was.w > 0 && was.h > 0)
        ratio = Math.max(ratio, now.w / was.w, now.h / was.h);
    }
    return ratio;
  }

  private textStyle(role: TypeRole, size: number) {
    const styles = (this.project.typographyStyles ??= []);
    const id = `${this.key}-${role}-${size}`;
    const found = styles.find((style) => style.id === id);
    if (found) return found;
    if (styles.length >= COLLECTION_LIMITS.typographyStyles) return null;
    styles.push({
      id,
      name: this.name(role, ` ${size}`),
      style: typeStyle(this.options.theme.type[role], size),
    });
    return styles[styles.length - 1];
  }
}

function colorOf(board: CalqoArtboard): Rgba | null {
  const { background } = board;
  if (background.type === 'solid') return parseColor(background.color);
  return 'stops' in background ? parseColor(background.stops[0].color) : null;
}

export function themeEffect(
  theme: Pick<DesignTheme, 'effect'>,
  colors: ThemeColors,
  scale: number,
): StackEffect | null {
  const px = (value: number) => Math.round(value * scale);
  switch (theme.effect) {
    case 'soft':
      return {
        type: 'dropShadow',
        color: mixColors(colors.accent, '#000000', 0.5),
        opacity: 0.22,
        blur: Math.min(100, px(32)),
        offsetX: 0,
        offsetY: Math.min(200, px(12)),
      };
    case 'hard':
      return {
        type: 'dropShadow',
        color: colors.text,
        opacity: 1,
        blur: 0,
        offsetX: Math.min(200, px(10)),
        offsetY: Math.min(200, px(10)),
      };
    case 'glow':
      return {
        type: 'outerGlow',
        color: colors.accent,
        opacity: 0.65,
        blur: Math.min(100, px(36)),
      };
    default:
      return null;
  }
}

/** Ids of variables and styles in use on the given boards. */
function usedIds(boards: readonly CalqoArtboard[], extra: CalqoLayer[] = []) {
  const ids = new Set<string>();
  const add = (layers: CalqoLayer[]) => {
    for (const layer of flattenLayers(layers)) {
      for (const id of Object.values(layer.variables ?? {}))
        if (id) ids.add(id);
      if (layer.type === 'text' && layer.typographyStyleId)
        ids.add(layer.typographyStyleId);
    }
  };
  for (const board of boards) {
    if (board.backgroundVariable) ids.add(board.backgroundVariable);
    add(board.layers);
  }
  add(extra);
  return ids;
}

/** Restyle a project draft. Use it as an `editProject` recipe. */
export function applyThemeToDraft(
  draft: Draft<CalqoProject>,
  options: ThemeOptions,
): ThemeSummary {
  const inScope = (id: string) =>
    !options.artboardIds || options.artboardIds.includes(id);
  const boards = draft.artboards.filter((board) => inScope(board.id));
  const others = draft.artboards.filter((board) => !inScope(board.id));
  const elsewhere = usedIds(others as CalqoArtboard[]);
  const restyler = new Restyler(draft, options, (id) => elsewhere.has(id));

  // Instances follow their component, so the component is what changes, once.
  let shared = 0;
  const hosts = new Map<
    string,
    { instance: ComponentInstanceLayer; board: Draft<CalqoArtboard> }
  >();
  const blocked = new Set<string>();
  for (const board of draft.artboards)
    for (const instance of collectInstances(board.layers as CalqoLayer[])) {
      const { id } = instance.component;
      if (!inScope(board.id) || instance.locked) blocked.add(id);
      else if (!hosts.has(id)) hosts.set(id, { instance, board });
    }

  const instanceLayer = (layer: CalqoLayer) =>
    layer.type === 'group' && Boolean(layer.component);
  for (const board of boards) restyler.board(board, instanceLayer);
  for (const def of draft.components ?? []) {
    const host = hosts.get(def.id);
    if (!host) continue;
    if (blocked.has(def.id)) {
      shared++;
      continue;
    }
    const stage = {
      ...host.board,
      layers: [
        {
          id: `${def.id}-stage`,
          name: def.name,
          type: 'group',
          x: host.instance.x,
          y: host.instance.y,
          w: def.w,
          h: def.h,
          rotation: 0,
          opacity: 1,
          visible: true,
          locked: false,
          children: JSON.parse(JSON.stringify(def.children)) as CalqoLayer[],
        },
      ],
    } as Draft<CalqoArtboard>;
    restyler.board(stage, instanceLayer);
    const [group] = stage.layers;
    if (group.type === 'group') def.children = group.children;
  }

  // Drop what earlier themes left behind.
  const used = usedIds(
    draft.artboards as CalqoArtboard[],
    (draft.components ?? []).flatMap((def) => def.children as CalqoLayer[]),
  );
  for (const def of draft.components ?? [])
    for (const id of Object.values(def.variables ?? {})) if (id) used.add(id);
  const keep = ({ id }: { id: string }) => !fromTheme(id) || used.has(id);
  if (draft.variables) {
    draft.variables.colors = draft.variables.colors.filter(keep);
    draft.variables.spacing = draft.variables.spacing.filter(keep);
  }
  if (draft.typographyStyles)
    draft.typographyStyles = draft.typographyStyles.filter(keep);

  return {
    changed: restyler.touched.size,
    protected: restyler.protectedLayers.size,
    linked: restyler.linked.size,
    shared,
  };
}

/** The project as it would look, for the canvas preview. */
export function withTheme(
  project: CalqoProject,
  options: ThemeOptions,
): { project: CalqoProject; summary: ThemeSummary } {
  let summary: ThemeSummary = {
    changed: 0,
    protected: 0,
    linked: 0,
    shared: 0,
  };
  const next = produce(project, (draft) => {
    summary = applyThemeToDraft(draft, options);
  });
  const fixes = normalizeEdit(project, next);
  if (!fixes) return { project: next, summary };
  return {
    summary,
    project: {
      ...next,
      artboards: next.artboards.map(
        (board) => fixes.artboards.get(board.id) ?? board,
      ),
      components: fixes.components ?? next.components,
    },
  };
}
