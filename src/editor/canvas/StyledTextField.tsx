import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type KeyboardEvent,
  type Ref,
} from 'react';
import type { TextRun, TextStyle } from '@/lib/schema';
import { resolveRunStyle } from '@/editor/typography/richText';
import { applyRunAction, type RunAction } from '@/editor/typography/runActions';
import { remapRuns } from '@/editor/typography/textRuns';

interface Snapshot {
  value: string;
  runs: TextRun[];
  start: number;
  end: number;
}

export interface StyledTextHandle {
  apply(action: RunAction): void;
  read(): { value: string; runs: TextRun[] };
}

/** The selection as offsets in the text. */
function readSelection(root: HTMLElement): [number, number] | null {
  const selection = getSelection();
  if (!selection?.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (
    !root.contains(range.startContainer) ||
    !root.contains(range.endContainer)
  )
    return null;
  const before = document.createRange();
  before.selectNodeContents(root);
  before.setEnd(range.startContainer, range.startOffset);
  const start = before.toString().length;
  return [start, start + range.toString().length];
}

function writeSelection(root: HTMLElement, start: number, end: number) {
  const point = (offset: number): [Node, number] => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let left = offset;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const { length } = node as Text;
      if (left <= length) return [node, left];
      left -= length;
    }
    return [root, 0];
  };
  getSelection()?.setBaseAndExtent(...point(start), ...point(end));
}

/** Write the text as one span per style. */
function render(
  root: HTMLElement,
  style: TextStyle,
  scale: number,
  value: string,
  runs: TextRun[],
) {
  const cuts = new Set([0, value.length]);
  for (const { start, end } of runs)
    for (const cut of [start, end]) if (cut < value.length) cuts.add(cut);
  const at = [...cuts].sort((a, b) => a - b);
  const nodes: Node[] = at.slice(0, -1).map((from, i) => {
    const span = document.createElement('span');
    const s = resolveRunStyle(style, runs, from);
    span.textContent = value.slice(from, at[i + 1]);
    Object.assign(span.style, {
      fontFamily: s.fontFamily,
      fontWeight: String(s.fontWeight),
      fontStyle: s.fontStyle,
      textDecoration: s.textDecoration,
      letterSpacing: `${s.letterSpacing * scale}px`,
      color: s.color ?? '',
    });
    return span;
  });
  // Gives a last empty line its height, and does not count as text.
  root.replaceChildren(...nodes, document.createElement('br'));
}

/** The clock starts with the page, so 0 would count as recent just after launch. */
const NEVER = -Infinity;

/** A text field that shows styled ranges while they are edited. The browser
 * handles the caret, selection and typing; the text, its styles and the undo
 * steps live here, because restyling rewrites the elements. */
export function StyledTextField({
  ref,
  initialValue,
  initialRuns,
  textStyle,
  scale,
  label,
  className,
  style,
  onCommit,
  onSelection,
  onKeyDown,
}: {
  ref: Ref<StyledTextHandle>;
  initialValue: string;
  initialRuns: TextRun[];
  textStyle: TextStyle;
  scale: number;
  label: string;
  className?: string;
  style?: CSSProperties;
  onCommit(): void;
  onSelection(start: number, end: number): void;
  onKeyDown(event: KeyboardEvent<HTMLElement>): void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const now = useRef<Snapshot>({
    value: initialValue,
    runs: initialRuns,
    start: 0,
    end: initialValue.length,
  });
  const past = useRef<Snapshot[]>([]);
  const future = useRef<Snapshot[]>([]);
  const typedAt = useRef(NEVER);
  const draw = useRef(() => {});
  const report = useRef(onSelection);

  useLayoutEffect(() => {
    report.current = onSelection;
    draw.current = () => {
      const field = root.current;
      if (!field) return;
      const { value, runs, start, end } = now.current;
      render(field, textStyle, scale, value, runs);
      if (document.activeElement === field) writeSelection(field, start, end);
      report.current(start, end);
    };
  });

  const change = (next: Snapshot, typing = false) => {
    // One undo step per burst of typing.
    const time = performance.now();
    if (!typing || time - typedAt.current > 600) past.current.push(now.current);
    typedAt.current = typing ? time : NEVER;
    future.current = [];
    now.current = next;
    draw.current();
  };
  const step = (from: Snapshot[], to: Snapshot[]) => {
    const next = from.pop();
    if (!next) return;
    to.push(now.current);
    typedAt.current = NEVER;
    now.current = next;
    draw.current();
  };
  const insert = (text: string) => {
    const { value, runs } = now.current;
    const [start, end] = readSelection(root.current!) ?? [
      value.length,
      value.length,
    ];
    const next = value.slice(0, start) + text + value.slice(end);
    const caret = start + text.length;
    change({
      value: next,
      runs: remapRuns(runs, value, next),
      start: caret,
      end: caret,
    });
  };
  /** Take over what the browser typed. */
  const typed = () => {
    const field = root.current!;
    const { value, runs } = now.current;
    const next = (field.textContent ?? '').replace(/\r\n?/g, '\n');
    if (next === value) return;
    const [start, end] = readSelection(field) ?? [next.length, next.length];
    change(
      { value: next, runs: remapRuns(runs, value, next), start, end },
      true,
    );
  };

  useImperativeHandle(ref, () => ({
    read: () => now.current,
    apply(action) {
      const { value, runs } = now.current;
      // `selectionchange` arrives late, so ask for the selection itself.
      const [start, end] = readSelection(root.current!) ?? [
        now.current.start,
        now.current.end,
      ];
      const next = applyRunAction(textStyle, value, runs, start, end, action);
      if (next !== runs) change({ value, runs: next, start, end });
    },
  }));

  // A new zoom or layer style redraws the same text.
  useLayoutEffect(() => draw.current(), [textStyle, scale]);

  const handlers = useRef({ insert, step });
  useLayoutEffect(() => {
    handlers.current = { insert, step };
  });
  useEffect(() => {
    const field = root.current!;
    field.focus();
    writeSelection(field, 0, now.current.value.length);
    report.current(0, now.current.value.length);
    const moved = () => {
      const range = readSelection(field);
      if (!range) return;
      [now.current.start, now.current.end] = range;
      report.current(...range);
    };
    const before = (event: InputEvent) => {
      const { insert, step } = handlers.current;
      const { inputType } = event;
      if (inputType === 'historyUndo') step(past.current, future.current);
      else if (inputType === 'historyRedo') step(future.current, past.current);
      else if (
        inputType === 'insertLineBreak' ||
        inputType === 'insertParagraph'
      )
        insert('\n');
      else if (inputType === 'insertFromPaste')
        insert(
          (
            event.dataTransfer?.getData('text/plain') ??
            event.data ??
            ''
          ).replace(/\r\n?/g, '\n'),
        );
      else if (!inputType.startsWith('format')) return;
      event.preventDefault();
    };
    document.addEventListener('selectionchange', moved);
    field.addEventListener('beforeinput', before);
    return () => {
      document.removeEventListener('selectionchange', moved);
      field.removeEventListener('beforeinput', before);
    };
  }, []);

  return (
    <div
      ref={root}
      role="textbox"
      aria-multiline
      aria-label={label}
      contentEditable
      suppressContentEditableWarning
      spellCheck={false}
      className={className}
      style={style}
      onInput={(event) => {
        // An accent or a character in the making must not be redrawn.
        if (!(event.nativeEvent as InputEvent).isComposing) typed();
      }}
      onCompositionEnd={typed}
      onBlur={onCommit}
      onKeyDown={(event) => {
        // With nothing native to undo, the browser sends no undo event.
        if (
          (event.metaKey || event.ctrlKey) &&
          !event.altKey &&
          /^[zy]$/i.test(event.key)
        ) {
          event.preventDefault();
          event.stopPropagation();
          if (event.shiftKey || event.key.toLowerCase() === 'y')
            step(future.current, past.current);
          else step(past.current, future.current);
          return;
        }
        onKeyDown(event);
      }}
    />
  );
}
