import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type Konva from 'konva';
import type { TextRun, TextStyle } from '@/lib/schema';
import { remapRuns } from '@/editor/typography/textRuns';
import { TextRunToolbar } from './TextRunToolbar';
import {
  applyRunAction,
  shortcutAction,
  type RunAction,
} from '@/editor/typography/runActions';

interface TextEditOverlayProps {
  initialValue: string;
  textStyle: TextStyle;
  rotation: number;
  /** Inset (stage units) of the editable text column from the left of the
   * node's box — used by list layers to clear the marker column. */
  insetLeft?: number;
  node: Konva.Node | null;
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
  node,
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

  const runsRef = useRef<TextRun[] | undefined>(initialRuns);
  const [, setRunsVersion] = useState(0);

  // Keep a ref in sync so onBlur/keydown always commit the latest value even
  // if a stale render closure is active.
  const update = (next: string) => {
    if (runsRef.current) runsRef.current = remapRuns(runsRef.current, valueRef.current, next);
    valueRef.current = next;
    setValue(next);
  };

  const styleSelection = (action: RunAction) => {
    const textarea = ref.current;
    if (!textarea || !runsRef.current) return;
    runsRef.current = applyRunAction(
      textStyle,
      valueRef.current,
      runsRef.current,
      textarea.selectionStart,
      textarea.selectionEnd,
      action,
    );
    setRunsVersion((n) => n + 1);
  };
  const [hasSelection, setHasSelection] = useState(false);

  useEffect(() => {
    const textNode = node;
    const stage = textNode?.getStage();
    const container = stage?.container();
    if (!textNode || !container || !stage) return;
    const box = textNode.getClientRect({ relativeTo: stage });
    const containerBox = container.getBoundingClientRect();
    const leftInsetPx = insetLeft * stageScale;
    setStyle({
      position: 'fixed',
      left: containerBox.left + box.x + leftInsetPx,
      top: containerBox.top + box.y,
      width: Math.max(40, box.width - leftInsetPx),
      minHeight: Math.max(32, box.height),
      transform: `rotate(${rotation}deg)`,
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

  const commit = () =>
    runsRef.current
      ? onCommit(valueRef.current, runsRef.current)
      : onCommit(valueRef.current);

  const textarea = (
    <textarea
      ref={ref}
      value={value}
      onChange={(event) => update(event.target.value)}
      onBlur={commit}
      onSelect={(event) =>
        setHasSelection(event.currentTarget.selectionEnd > event.currentTarget.selectionStart)
      }
      onKeyDown={(event) => {
        event.stopPropagation();
        const shortcut = runsRef.current ? shortcutAction(event) : null;
        if (shortcut) {
          event.preventDefault();
          styleSelection(shortcut);
          return;
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          onCancel();
        }
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          commit();
        }
      }}
      className="z-50 resize-none rounded-[var(--calqo-radius-xs)] border border-[var(--calqo-accent)] bg-white/95 p-1 outline-none ring-4 ring-[var(--calqo-accent-ring)]"
      style={style}
    />
  );
  if (!initialRuns) return textarea;
  return (
    <>
      <TextRunToolbar
        disabled={!hasSelection}
        swatches={swatches}
        onAction={styleSelection}
        className="glass z-50 rounded-[var(--calqo-radius-sm)] p-0.5 shadow-[0_6px_20px_rgba(0,0,0,0.18)]"
        style={{
          position: 'fixed',
          left: style.left,
          top: Math.max(4, Number(style.top) - 40),
        }}
      />
      {textarea}
    </>
  );
}
