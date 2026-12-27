/**
 * Turns the markup of a layer at several moments into one that plays them. When
 * only styles differ, each changing element gets `@keyframes`, so the page keeps
 * one copy of the text and shapes. Anything else becomes a flipbook: one copy per
 * look, shown in turn.
 *
 * Everything sits behind `prefers-reduced-motion`, where the resting layer shows.
 */

export interface PaintFrame {
  /** Place in the scene, 0–100. */
  percent: number;
  /** Index into the looks. */
  look: number;
}

export interface PaintMarkup {
  html: string;
  css: string;
}

/** SVG attributes that CSS can also set. */
const SVG_PROPS = new Set([
  'fill',
  'fill-opacity',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stop-color',
  'stop-opacity',
  'opacity',
]);

/** What a property is when an element does not mention it. */
const UNSET: Record<string, string> = {
  opacity: '1',
  filter: 'none',
  'border-radius': '0px',
  'letter-spacing': 'normal',
  'stroke-dasharray': 'none',
  'stroke-dashoffset': '0',
};

/** Split a style attribute at its semicolons, but not inside `url(data:…)`. */
export function styleDeclarations(style: string): Map<string, string> {
  const out = new Map<string, string>();
  let depth = 0;
  let quote = '';
  let start = 0;
  const add = (end: number) => {
    const text = style.slice(start, end);
    const colon = text.indexOf(':');
    if (colon > 0) {
      const name = text.slice(0, colon).trim();
      const value = text.slice(colon + 1).trim();
      // A keyframe with the shorthand would reset `background-clip`.
      out.set(
        name !== 'background'
          ? name
          : /gradient\(|url\(/.test(value)
            ? 'background-image'
            : 'background-color',
        value,
      );
    }
    start = end + 1;
  };
  for (let i = 0; i < style.length; i++) {
    const char = style[i];
    if (quote) {
      if (char === quote) quote = '';
    } else if (char === '"' || char === "'") quote = char;
    else if (char === '(') depth += 1;
    else if (char === ')') depth -= 1;
    else if (char === ';' && depth === 0) add(i);
  }
  add(style.length);
  return out;
}

interface Parsed {
  root: HTMLTemplateElement;
  elements: Element[];
  /** Everything but the styles. */
  shape: string;
  styles: Map<string, string>[];
}

function parse(markup: string): Parsed {
  const root = document.createElement('template');
  root.innerHTML = markup;
  const elements = [...root.content.querySelectorAll('*')];
  const styles = elements.map((element) => {
    const own = new Map<string, string>();
    for (const { name, value } of element.attributes)
      if (SVG_PROPS.has(name)) own.set(name, value);
    for (const [name, value] of styleDeclarations(
      element.getAttribute('style') ?? '',
    ))
      own.set(name, value);
    return own;
  });
  const shape = JSON.stringify([
    root.content.textContent,
    elements.map((element) => [
      element.tagName,
      element.parentElement ? elements.indexOf(element.parentElement) : -1,
      [...element.attributes]
        .filter(({ name }) => name !== 'style' && !SVG_PROPS.has(name))
        .map(({ name, value }) => [name, value]),
    ]),
  ]);
  return { root, elements, shape, styles };
}

function rules(name: string, body: string, durationMs: number, timing: string) {
  return `@media (prefers-reduced-motion: no-preference) {
@keyframes ${name} {
${body}
}
.${name} { animation:${name} ${durationMs}ms ${timing} both; }
}`;
}

function styled(
  rest: Parsed,
  looks: Parsed[],
  frames: PaintFrame[],
  name: string,
  durationMs: number,
): PaintMarkup | null {
  const css: string[] = [];
  const classes: [Element, string][] = [];
  for (const [i, element] of rest.elements.entries()) {
    const all = [rest.styles[i], ...looks.map((look) => look.styles[i])];
    const props = [...new Set(all.flatMap((style) => [...style.keys()]))].filter(
      (prop) => all.some((style) => style.get(prop) !== all[0].get(prop)),
    );
    if (props.length === 0) continue;
    // An element has room for one animation, and some have theirs already.
    if (element.hasAttribute('class')) return null;
    const body = looks.map(({ styles }) => {
      const values = props.map((prop) => [prop, styles[i].get(prop) ?? UNSET[prop]]);
      return values.some(([, value]) => value === undefined)
        ? null
        : values.map(([prop, value]) => `${prop}:${value};`).join('');
    });
    if (body.includes(null)) return null;
    const own = `${name}-${i}`;
    const steps = frames
      // Inside a run of equal looks only its ends matter.
      .filter(
        ({ look }, at) =>
          body[look] !== body[frames[at - 1]?.look] ||
          body[look] !== body[frames[at + 1]?.look],
      )
      .map(({ percent, look }) => `  ${percent}% { ${body[look]} }`);
    css.push(rules(own, steps.join('\n'), durationMs, 'linear'));
    classes.push([element, own]);
  }
  for (const [element, own] of classes) element.setAttribute('class', own);
  return { html: rest.root.innerHTML, css: css.join('\n') };
}

/** Gradients are found by id, so every copy needs its own. */
function withOwnIds(markup: string, suffix: string): string {
  return markup
    .replace(/(\sid=")([^"]+)"/g, `$1$2-${suffix}"`)
    .replace(/url\(#([^)]+)\)/g, `url(#$1-${suffix})`)
    .replace(/(href="#)([^"]+)"/g, `$1$2-${suffix}"`);
}

function flipbook(
  rest: string,
  looks: string[],
  frames: PaintFrame[],
  name: string,
  durationMs: number,
): PaintMarkup {
  const cover = 'position:absolute;inset:0;pointer-events:none';
  const css = [
    rules(`${name}-rest`, '  0%, 100% { visibility:hidden; }', durationMs, 'step-end'),
  ];
  const last = frames[frames.length - 1].look;
  const copies = looks.map((look, i) => {
    const steps: string[] = [];
    frames.forEach((frame, at) => {
      const shown = frame.look === i;
      if (at === 0 || shown !== (frames[at - 1].look === i))
        steps.push(
          `  ${frame.percent}% { visibility:${shown ? 'visible' : 'hidden'}; }`,
        );
    });
    if (frames[frames.length - 1].percent !== 100 || !/^ {2}100%/m.test(steps.join('\n')))
      steps.push(`  100% { visibility:${i === last ? 'visible' : 'hidden'}; }`);
    css.push(rules(`${name}-${i}`, steps.join('\n'), durationMs, 'step-end'));
    // Screen readers and search read the copy that stays.
    return `<div class="${name}-${i}"${i === last ? '' : ' aria-hidden="true"'} style="${cover};visibility:hidden">${withOwnIds(look, `${name}-${i}`)}</div>`;
  });
  return {
    html: `<div class="${name}-rest" style="${cover}">${rest}</div>${copies.join('')}`,
    css: css.join('\n'),
  };
}

export function paintMarkup(
  rest: string,
  looks: string[],
  frames: PaintFrame[],
  name: string,
  durationMs: number,
): PaintMarkup {
  const still = parse(rest);
  const parsed = looks.map(parse);
  return (
    (parsed.every((look) => look.shape === still.shape)
      ? styled(still, parsed, frames, name, durationMs)
      : null) ?? flipbook(rest, looks, frames, name, durationMs)
  );
}

/** Keeps pictures out of the markup while it is compared and repeated. */
export function createDataUrlPool() {
  const urls: string[] = [];
  const known = new Map<string, number>();
  return {
    take: (markup: string): string =>
      markup.replace(/data:[a-z]+\/[^"')\s]+/g, (url) => {
        let at = known.get(url);
        if (at === undefined) {
          at = urls.push(url) - 1;
          known.set(url, at);
        }
        return `calqo-data-${at}-`;
      }),
    put: (markup: string): string =>
      markup.replace(/calqo-data-(\d+)-/g, (_, at) => urls[Number(at)]),
    count: () => urls.length,
  };
}
