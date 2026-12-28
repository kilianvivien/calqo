import { addChart } from '@/editor/commands/chartCommands';
import type { ChartKind } from '@/lib/schema';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  MousePointer2,
  BoxSelect,
  Hand,
  Type,
  List,
  Square,
  Circle,
  Diamond,
  Minus,
  MoveUpRight,
  PenTool,
  QrCode,
  Brush,
  Star,
  Triangle,
  Badge,
  Image as ImageIcon,
  ImageUp,
  Sparkles,
  Shapes,
  Smile,
  type LucideIcon,
  ChartBarDecreasing,
  ChartColumn,
  Hash,
  Timer,
} from 'lucide-react';
import { GlassIconButton } from '@/components/glass';
import { useUiStore, type EditorTool } from '@/lib/state/uiStore';
import { useWorkspaceStore } from '@/lib/state/workspaceStore';
import { isTauri } from '@/lib/platform/runtime';
import {
  invokeAppCommandSync,
  openAppSettings,
} from '@/app/commands/appCommands';
import { canGenerateImages, useAiSettingsStore } from '@/editor/ai/aiSettings';

interface ToolDef {
  id: EditorTool;
  icon: LucideIcon;
  group: 'navigation' | 'type' | 'draw';
  shortcut?: string;
}

const TOOLS: ToolDef[] = [
  { id: 'select', icon: MousePointer2, group: 'navigation', shortcut: 'V' },
  { id: 'marquee', icon: BoxSelect, group: 'navigation', shortcut: 'M' },
  { id: 'pan', icon: Hand, group: 'navigation', shortcut: 'H' },
  { id: 'text', icon: Type, group: 'type', shortcut: 'T' },
  { id: 'list', icon: List, group: 'type', shortcut: 'Shift+L' },
  { id: 'pen', icon: PenTool, group: 'draw', shortcut: 'P' },
  { id: 'brush', icon: Brush, group: 'draw', shortcut: 'B' },
];

/** One slot for every shape: they are all placed the same way. */
const SHAPES: { id: EditorTool; icon: LucideIcon; shortcut?: string }[] = [
  { id: 'rect', icon: Square, shortcut: 'R' },
  { id: 'ellipse', icon: Circle, shortcut: 'E' },
  { id: 'line', icon: Minus, shortcut: 'L' },
  { id: 'arrow', icon: MoveUpRight, shortcut: 'A' },
  { id: 'triangle', icon: Triangle },
  { id: 'diamond', icon: Diamond },
  { id: 'star', icon: Star },
  { id: 'badge', icon: Badge },
];
const SHAPE_IDS = new Set<EditorTool>(SHAPES.map((tool) => tool.id));

const ACTIVE =
  'bg-[var(--calqo-accent)] text-[var(--calqo-text-on-accent)] shadow-[0_2px_8px_var(--calqo-accent-ring)]';

/** Vertical tool rail; tool selection drives the canvas and inspector. */
export function ToolRail() {
  const { t } = useTranslation('editor');
  const active = useUiStore((s) => s.activeTool);
  const setActive = useUiStore((s) => s.setActiveTool);
  const animate = useWorkspaceStore(
    (s) =>
      (s.activeProjectId
        ? (s.modeByProject[s.activeProjectId] ?? 'design')
        : 'design') === 'animate',
  );
  // Animate mode collapses the rail to select/pan — drawing tools would author
  // static geometry, not animation (§6.1). Geometry editing stays available via
  // the canvas transform handles and inspector.
  const animateTools = new Set<EditorTool>(['select', 'pan']);

  // Leaving a drawing tool armed when Animate mode opens would keep the canvas
  // in a placement state with no visible tool; fall back to Select.
  useEffect(() => {
    if (animate && !animateTools.has(active)) setActive('select');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animate, active]);

  const navigation = TOOLS.filter(
    (tool) =>
      tool.group === 'navigation' && (!animate || animateTools.has(tool.id)),
  );
  const type = TOOLS.filter((tool) => tool.group === 'type');
  const draw = TOOLS.filter((tool) => tool.group === 'draw');

  const renderTool = (tool: ToolDef) => {
    const Icon = tool.icon;
    return (
      <GlassIconButton
        key={tool.id}
        label={t(`tools.${tool.id}`)}
        shortcut={tool.shortcut}
        tooltipPlacement="right"
        size={36}
        active={active === tool.id}
        data-tool={tool.id}
        className={active === tool.id ? ACTIVE : undefined}
        onClick={() => setActive(tool.id)}
      >
        <Icon size={18} />
      </GlassIconButton>
    );
  };

  const divider = <span className="my-1 h-px w-6 bg-[var(--calqo-divider)]" />;

  return (
    <nav
      aria-label={t('tools.select')}
      className="glass panel-anim relative z-40 m-1.5 flex flex-col items-center gap-1 overflow-visible p-2"
    >
      {navigation.map(renderTool)}
      {!animate && (
        <>
          {divider}
          {type.map(renderTool)}
          <ShapesButton active={active} setActive={setActive} />
          {divider}
          {draw.map(renderTool)}
          <ImageButton active={active} setActive={setActive} />
          <ElementsButton />
        </>
      )}
    </nav>
  );
}

interface FlyoutItem {
  id: string;
  icon: LucideIcon;
  label: string;
  shortcut?: string;
  active?: boolean;
  /** Not available yet: what choosing it leads to instead. */
  hint?: string;
  choose: () => void;
}

/** A rail slot that opens a named list beside it. */
function RailFlyout({
  label,
  tool,
  icon: Icon,
  active = false,
  items,
  onOpen,
}: {
  label: string;
  tool: string;
  icon: LucideIcon;
  active?: boolean;
  items: FlyoutItem[];
  onOpen?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => window.removeEventListener('pointerdown', onPointerDown, true);
  }, [open]);

  return (
    <div
      ref={wrapperRef}
      className="relative"
      onKeyDown={(event) => {
        if (!open) return;
        if (event.key === 'Escape') {
          event.stopPropagation();
          setOpen(false);
          wrapperRef.current?.querySelector('button')?.focus();
          return;
        }
        const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
        if (!step) return;
        event.preventDefault();
        event.stopPropagation();
        const rows = Array.from(
          wrapperRef.current!.querySelectorAll<HTMLElement>('[role^=menuitem]'),
        );
        const at = rows.indexOf(document.activeElement as HTMLElement);
        rows[
          at < 0 && step < 0
            ? rows.length - 1
            : (at + step + rows.length) % rows.length
        ]?.focus();
      }}
    >
      <GlassIconButton
        label={label}
        showTitle={!open}
        tooltipPlacement="right"
        size={36}
        active={active}
        aria-haspopup="menu"
        aria-expanded={open}
        data-tool={tool}
        className={active ? ACTIVE : undefined}
        onClick={() => {
          onOpen?.();
          setOpen((value) => !value);
        }}
      >
        <Icon size={18} />
      </GlassIconButton>
      {/* The corner hints that this slot holds more than one thing. */}
      <span
        aria-hidden
        className={`pointer-events-none absolute bottom-1 right-1 h-0 w-0 border-b-[4px] border-l-[4px] border-b-current border-l-transparent opacity-60 ${active ? 'text-[var(--calqo-text-on-accent)]' : ''}`}
      />
      {open && (
        <div
          role="menu"
          aria-label={label}
          className="pop-in glass glass-strong absolute origin-top-left left-[calc(100%+12px)] top-0 z-50 flex min-w-[180px] flex-col border border-[var(--calqo-divider)] p-1"
        >
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              role={item.active === undefined ? 'menuitem' : 'menuitemradio'}
              aria-checked={item.active}
              data-tool={item.id}
              onClick={() => {
                // A window gives focus back to what had it, and this item goes.
                wrapperRef.current?.querySelector('button')?.focus();
                setOpen(false);
                item.choose();
              }}
              className={`flex min-h-8 items-center py-1 gap-2.5 rounded-[var(--calqo-radius-sm)] px-2.5 text-left text-[12.5px] ${
                item.active
                  ? 'bg-[var(--calqo-accent-soft)] text-[var(--calqo-accent)]'
                  : 'text-[var(--calqo-text)] hover:bg-[var(--calqo-hover)]'
              }`}
            >
              <item.icon
                size={15}
                aria-hidden="true"
                className={`shrink-0 ${item.hint ? 'opacity-40' : ''}`}
              />
              <span className="flex-1 whitespace-nowrap">
                <span className={item.hint && 'opacity-40'}>{item.label}</span>
                {item.hint && (
                  <span className="block text-[11px] text-[var(--calqo-accent)]">
                    {item.hint}
                  </span>
                )}
              </span>
              {item.shortcut && (
                <kbd
                  aria-hidden="true"
                  className="text-[11px] text-[var(--calqo-text-3)]"
                >
                  {item.shortcut}
                </kbd>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Arms the shape used last, and lists the others. */
function ShapesButton({
  active,
  setActive,
}: {
  active: EditorTool;
  setActive: (tool: EditorTool) => void;
}) {
  const { t } = useTranslation('editor');
  const [shape, setShape] = useState<EditorTool>('rect');
  const isShape = SHAPE_IDS.has(active);
  // A shortcut or the menu can pick a shape too.
  useEffect(() => {
    if (isShape) setShape(active);
  }, [active, isShape]);

  return (
    <RailFlyout
      label={t('tools.shapes')}
      tool="shapes"
      icon={SHAPES.find((tool) => tool.id === shape)?.icon ?? Square}
      active={isShape}
      onOpen={() => setActive(shape)}
      items={SHAPES.map((tool) => ({
        id: tool.id,
        icon: tool.icon,
        label: t(`tools.${tool.id}`),
        shortcut: tool.shortcut,
        active: active === tool.id,
        choose: () => setActive(tool.id),
      }))}
    />
  );
}

/** Arms the image tool, and offers a file or a generated image. */
function ImageButton({
  active,
  setActive,
}: {
  active: EditorTool;
  setActive: (tool: EditorTool) => void;
}) {
  const { t } = useTranslation('editor');
  const canGenerate = useAiSettingsStore((s) => canGenerateImages(s.settings));
  return (
    <RailFlyout
      label={t('tools.image')}
      tool="image"
      icon={ImageIcon}
      active={active === 'image'}
      onOpen={() => setActive('image')}
      items={[
        {
          id: 'image-file',
          icon: ImageUp,
          label: t('tools.imageFile'),
          shortcut: 'I',
          choose: () => {
            if (isTauri) {
              setActive('select');
              invokeAppCommandSync('insert.image');
            } else window.dispatchEvent(new CustomEvent('calqo:choose-image'));
          },
        },
        {
          id: 'image-generate',
          icon: Sparkles,
          label: t('generate.menu'),
          hint: canGenerate ? undefined : t('generate.setup'),
          choose: () => {
            setActive('select');
            if (canGenerate) invokeAppCommandSync('insert.generateImage');
            else openAppSettings('ai');
          },
        },
      ]}
    />
  );
}

/** Ready-made things to insert. Each opens its own window. */
function ElementsButton() {
  const { t } = useTranslation('editor');
  const ui = useUiStore.getState;
  const add = (kind: ChartKind) => () => {
    const projectId = useWorkspaceStore.getState().activeProjectId;
    if (projectId) addChart(projectId, kind);
  };
  return (
    <RailFlyout
      label={t('tools.elements')}
      tool="elements"
      icon={Shapes}
      items={[
        {
          id: 'svg',
          icon: Shapes,
          label: t('tools.svg'),
          choose: () => {
            ui().setMarkerPickerLayerId(null);
            ui().setSvgDialog(true);
          },
        },
        {
          id: 'emoji',
          icon: Smile,
          label: t('tools.emoji'),
          choose: () => ui().setEmojiDialog(true),
        },
        {
          id: 'qr',
          icon: QrCode,
          label: t('qr.title'),
          choose: () => ui().setToolDialog({ kind: 'qr' }),
        },
        {
          id: 'chart',
          icon: ChartColumn,
          label: t('chart.title'),
          choose: add('column'),
        },
        {
          id: 'progress',
          icon: ChartBarDecreasing,
          label: t('chart.kinds.progress'),
          choose: add('progress'),
        },
        {
          id: 'counter',
          icon: Hash,
          label: t('chart.kinds.counter'),
          choose: add('counter'),
        },
        {
          id: 'countdown',
          icon: Timer,
          label: t('chart.kinds.countdown'),
          choose: add('countdown'),
        },
      ]}
    />
  );
}
