import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type Konva from 'konva';
import type { TextRun, TextStyle } from '@/lib/schema';
import { rangeHas, isBold } from '@/editor/typography/textRuns';
import { contrast } from '@/editor/themes/theme';
import { StyledTextField, type StyledTextHandle } from './StyledTextField';
import { TextRunToolbar } from './TextRunToolbar';
import { shortcutAction } from '@/editor/typography/runActions';

interface TextEditOverlayProps {
  initialValue: string;
  textStyle: TextStyle;
  rotation: number;
  /** Inset (stage units) of the editable text column from the left of the
   * node's box — used by list layers to clear the marker column. */
  insetLeft?: number;
  /** The edited layer on the canvas, or null while it is not drawn yet. */
  findNode: () => Konva.Node | null;
  stageScale: number;
  /** Canvas position of the artboard; moves the editor along when panning. */
  stageX: number;
  stageY: number;
  /** Styled ranges of the edited locale (1.2). When set, a toolbar styles
   * the selection and the runs commit with the text. */
  runs?: TextRun[];
  swatches?: string[];
  onCommit: (value: string, runs?: TextRun[]) => void;
  onCancel: () => void;
}

export function TextEditOverlay({
  initialValue,
  textStyle,
  rotation,
  insetLeft = 0,
  findNode,
  stageScale,
  stageX,
  stageY,
  runs: initialRuns,
  swatches,
  onCommit,
  onCancel,
}: TextEditOverlayProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [value, setValue] = useState(initialValue);
  const valueRef = useRef(initialValue);
  const [style, setStyle] = useState<React.CSSProperties | null>(null);
  const [boxTop, setTop] = useState(0);
  const [node, setNode] = useState<Konva.Node | null>(null);

  // A layer added a moment ago may not be on the canvas yet. Keep looking, or
  // the editor would stay closed until something else renders the stage.
  useEffect(() => {
    let frame = 0;
    const look = () => {
      const found = findNode();
      if (found) setNode(found);
      else frame = requestAnimationFrame(look);
    };
    look();
    return () => cancelAnimationFrame(frame);
  });

  const { t } = useTranslation('editor');
  const field = useRef<StyledTextHandle>(null);
  const [selection, setSelection] = useState<[number, number]>([0, 0]);

  // Keep a ref in sync so onBlur/keydown always commit the latest value even
  // if a stale render closure is active.
  const update = (next: string) => {
    valueRef.current = next;
    setValue(next);
  };

  // The styled field stands in for the text on the canvas.
  const styled = Boolean(initialRuns);
  useEffect(() => {
    if (!node || !styled) return;
    const opacity = node.opacity();
    node.opacity(0);
    return () => {
      node.opacity(opacity);
    };
  }, [node, styled]);

  useEffect(() => {
    const textNode = node;
    const stage = textNode?.getStage();
    const container = stage?.container();
    if (!textNode || !container || !stage) return;
    const box = textNode.getClientRect({ relativeTo: stage });
    const containerBox = container.getBoundingClientRect();
    // The text's own box, turned with it. `box` is what it covers on screen.
    const own = textNode.getClientRect({ skipTransform: true });
    const transform = textNode.getAbsoluteTransform(stage);
    const turned = transform.decompose();
    const corner = transform.point({ x: own.x + insetLeft, y: own.y });
    setTop(containerBox.top + box.y);
    setStyle({
      position: 'fixed',
      left: containerBox.left + corner.x,
      top: containerBox.top + corner.y,
      width: Math.max(40, (own.width - insetLeft) * turned.scaleX),
      minHeight: Math.max(32, own.height * turned.scaleY),
      transform: `rotate(${turned.rotation}deg)`,
      transformOrigin: 'top left',
      fontFamily: textStyle.fontFamily,
      fontSize: textStyle.fontSize * stageScale,
      fontWeight: textStyle.fontWeight,
      fontStyle: textStyle.fontStyle,
      textDecoration: textStyle.textDecoration,
      lineHeight: textStyle.lineHeight,
      letterSpacing: textStyle.letterSpacing * stageScale,
      color: textStyle.color,
      textAlign: textStyle.align === 'justify' ? 'left' : textStyle.align,
      overflow: 'hidden',
    });
  }, [node, stageScale, stageX, stageY, insetLeft, textStyle, rotation]);

  // Auto-grow the textarea so every line is visible while editing. Without this
  // pressing Enter (which adds a row for lists) scrolls the new line out of view
  // and the edit feels unreliable.
  useLayoutEffect(() => {
    const textarea = ref.current;
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${textarea.scrollHeight}px`;
  }, [value, style]);

  // Focus once, on the render that first mounts the textarea. The first render
  // returns null (the box geometry is measured in an effect), so a mount-only
  // effect would run against a ref that is still empty and never fire again —
  // leaving an unfocusable overlay that can never blur, and therefore never
  // commit or close.
  const focused = useRef(false);
  useEffect(() => {
    const textarea = ref.current;
    if (!textarea || focused.current) return;
    focused.current = true;
    textarea.focus();
    textarea.select();
  }, [style]);

  if (!style) return null;

  if (initialRuns) {
    const { value: text, runs } = field.current?.read() ?? {
      value: initialValue,
      runs: initialRuns,
    };
    const has = (test: Parameters<typeof rangeHas>[5]) =>
      rangeHas(textStyle, text, runs, ...selection, test);
    const { minHeight, left, top, width, transform, transformOrigin, ...type } =
      style;
    const align = textStyle.verticalAlign ?? 'top';
    return (
      <>
        <TextRunToolbar
          disabled={selection[1] <= selection[0]}
          active={{
            bold: has((s) => isBold(s.fontWeight)),
            italic: has((s) => s.fontStyle === 'italic'),
            underline: has((s) => s.textDecoration === 'underline'),
          }}
          swatches={swatches}
          onAction={(action) => field.current?.apply(action)}
          className="glass z-50 rounded-[var(--calqo-radius-sm)] p-0.5 shadow-[0_6px_20px_rgba(0,0,0,0.18)]"
          style={{
            position: 'fixed',
            left,
            top: Math.max(4, boxTop - 44),
          }}
        />
        <div
          className="z-50 flex flex-col rounded-[2px] outline outline-2 outline-offset-2 outline-[var(--calqo-accent)]"
          style={{
            position: 'fixed',
            left,
            top,
            width,
            minHeight,
            transform,
            transformOrigin,
            justifyContent:
              align === 'middle'
                ? 'center'
                : align === 'bottom'
                  ? 'end'
                  : 'start',
          }}
        >
          <StyledTextField
            ref={field}
            initialValue={initialValue}
            initialRuns={initialRuns}
            textStyle={textStyle}
            scale={stageScale}
            label={t('textRuns.field')}
            className="calqo-styled-text w-full whitespace-pre-wrap break-words outline-none"
            style={{
              ...type,
              // Spans carry these, so a range can also switch them off.
              textDecoration: 'none',
              letterSpacing: 0,
              overflow: 'visible',
              caretColor: textStyle.color,
            }}
            onSelection={(start, end) => setSelection([start, end])}
            onCommit={() => {
              const now = field.current?.read();
              if (now) onCommit(now.value, now.runs);
            }}
            onKeyDown={(event) => {
              event.stopPropagation();
              const shortcut = shortcutAction(event);
              if (shortcut) {
                event.preventDefault();
                field.current?.apply(shortcut);
              } else if (event.key === 'Escape') {
                event.preventDefault();
                onCancel();
              } else if (
                event.key === 'Enter' &&
                (event.metaKey || event.ctrlKey)
              ) {
                event.preventDefault();
                event.currentTarget.blur();
              }
            }}
          />
        </div>
      </>
    );
  }

  const commit = () => onCommit(valueRef.current);

  return (
    <textarea
      ref={ref}
      value={value}
      onChange={(event) => update(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape') {
          event.preventDefault();
          onCancel();
        }
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          commit();
        }
      }}
      className="z-50 resize-none rounded-[var(--calqo-radius-xs)] border border-[var(--calqo-accent)] p-1 outline-none ring-4 ring-[var(--calqo-accent-ring)]"
      style={{
        ...style,
        // Light text needs a dark field to be readable.
        background:
          contrast(textStyle.color, '#ffffff') < 2.5
            ? '#1c1c1ef2'
            : '#fffffff2',
      }}
    />
  );
}
