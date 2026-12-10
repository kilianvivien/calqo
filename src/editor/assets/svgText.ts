import { parseSvgRoot, SVG_NS } from '@/lib/utils/svg';

const TEXT_CONTAINERS = new Set(['a', 'textPath', 'tspan']);

/** Return editable runs in SVG order. Each styled span and text path keeps
 * its attributes. Whitespace between spans stays in the source markup. */
function textRuns(root: Element): (Element | CharacterData)[] {
  const runs: (Element | CharacterData)[] = [];
  const visit = (element: Element) => {
    if (element.childElementCount === 0) {
      runs.push(element);
      return;
    }
    for (const child of element.childNodes) {
      if (child instanceof Element) {
        if (
          child.namespaceURI === SVG_NS &&
          TEXT_CONTAINERS.has(child.localName)
        ) {
          visit(child);
        }
      } else if (
        child instanceof CharacterData &&
        /\S/.test(child.textContent ?? '') &&
        (child.nodeType === Node.TEXT_NODE ||
          child.nodeType === Node.CDATA_SECTION_NODE)
      ) {
        runs.push(child);
      }
    }
  };
  for (const element of root.getElementsByTagNameNS(SVG_NS, 'text')) {
    if (!element.closest('metadata, title, desc')) visit(element);
  }
  return runs;
}

export function readSvgText(markup: string): string[] {
  const root = parseSvgRoot(markup);
  return root ? textRuns(root).map((run) => run.textContent ?? '') : [];
}

/** Insert user input as text nodes so it can never add markup or change links. */
export function replaceSvgText(
  markup: string,
  values: readonly string[],
): string | null {
  const root = parseSvgRoot(markup);
  if (!root) return null;
  const runs = textRuns(root);
  if (!runs.length || runs.length !== values.length) return null;
  let changed = false;
  for (const [index, run] of runs.entries()) {
    const value = values[index];
    if (run.textContent === value) continue;
    if (run instanceof Element) run.textContent = value;
    else run.replaceWith(root.ownerDocument.createTextNode(value));
    changed = true;
  }
  return changed ? new XMLSerializer().serializeToString(root) : markup;
}
