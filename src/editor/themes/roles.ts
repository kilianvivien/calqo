import type { CalqoArtboard, CalqoLayer, LayerRole } from '@/lib/schema';

/** What each layer on a board is for (1.3). A role the user set always wins;
 * the rest is worked out from type, size and position. */

export interface PlacedLayer {
  layer: CalqoLayer;
  /** Position on the board, ignoring rotated groups. */
  x: number;
  y: number;
  parents: CalqoLayer[];
}

export function placeAll(layers: readonly CalqoLayer[]): PlacedLayer[] {
  const out: PlacedLayer[] = [];
  const visit = (
    list: readonly CalqoLayer[],
    ox: number,
    oy: number,
    parents: CalqoLayer[],
  ) => {
    for (const layer of list) {
      const placed = { layer, x: ox + layer.x, y: oy + layer.y, parents };
      out.push(placed);
      if (layer.type === 'group')
        visit(layer.children, placed.x, placed.y, [...parents, layer]);
    }
  };
  visit(layers, 0, 0, []);
  return out;
}

const longest = (layer: CalqoLayer) =>
  layer.type === 'text'
    ? Math.max(
        0,
        ...Object.values(layer.text).map(
          (value) => value.trim().split(/\s+/).filter(Boolean).length,
        ),
      )
    : 0;

const LOGO = /\b(logo|logotype|wordmark|brand ?mark)\b/i;

/** `automatic` names a layer whose own role is ignored, to show the user what
 * Calqo would choose. */
export function detectRoles(
  board: Pick<CalqoArtboard, 'layers' | 'width' | 'height'>,
  automatic?: string,
): Map<string, LayerRole> {
  const { width: W, height: H } = board;
  const roles = new Map<string, LayerRole>();
  const placed = placeAll(board.layers);
  const covers = ({ layer, x, y }: PlacedLayer, share = 0.95) =>
    Math.min(W, x + layer.w) - Math.max(0, x) >= W * share &&
    Math.min(H, y + layer.h) - Math.max(0, y) >= H * share;
  const texts = placed.filter(
    (p) => p.layer.visible && p.layer.type === 'text' && longest(p.layer) > 0,
  );

  // A button is a small box around one short, centered label.
  for (const box of placed) {
    const { layer } = box;
    if (
      layer.type !== 'shape' ||
      (layer.shape !== 'rect' && layer.shape !== 'ellipse') ||
      layer.h > H * 0.14 ||
      layer.w > W * 0.75 ||
      layer.w < layer.h * 1.3
    )
      continue;
    const inside = texts.filter(({ layer: text, x, y }) => {
      const cx = x + text.w / 2;
      const cy = y + text.h / 2;
      return (
        cx > box.x && cx < box.x + layer.w && cy > box.y && cy < box.y + layer.h
      );
    });
    const [label] = inside;
    if (inside.length !== 1 || longest(label.layer) > 5) continue;
    if (placed.indexOf(label) < placed.indexOf(box)) continue;
    const centered =
      Math.abs(label.x + label.layer.w / 2 - (box.x + layer.w / 2)) <
        layer.w * 0.12 &&
      label.layer.type === 'text' &&
      (label.layer.style.align === 'center' || label.layer.w < layer.w * 0.95);
    if (!centered) continue;
    roles.set(layer.id, 'button');
    roles.set(label.layer.id, 'button');
    const group = box.parents.at(-1);
    if (group?.type === 'group' && group.children.length <= 3)
      roles.set(group.id, 'button');
  }

  const sizes = texts
    .filter((p) => !roles.has(p.layer.id))
    .map((p) => (p.layer.type === 'text' ? p.layer.style.fontSize : 0));
  const largest = Math.max(0, ...sizes);

  placed.forEach((p, order) => {
    const { layer } = p;
    if (layer.role && layer.id !== automatic) {
      roles.set(layer.id, layer.role);
      return;
    }
    if (roles.has(layer.id)) return;
    if (layer.type === 'text')
      roles.set(
        layer.id,
        layer.style.fontSize >= largest * 0.85 ? 'headline' : 'supporting',
      );
    else if (layer.type === 'list' || layer.type === 'chart')
      roles.set(layer.id, 'supporting');
    else if (layer.type === 'shape') {
      if (
        layer.shape === 'rect' &&
        covers(p) &&
        !placed.slice(0, order).some((q) => covers(q, 0.5))
      )
        roles.set(layer.id, 'background');
    } else if (layer.type === 'image' || layer.type === 'svg') {
      const right = p.x + layer.w;
      const bottom = p.y + layer.h;
      const corner =
        (p.x < W * 0.12 || right > W * 0.88) &&
        (p.y < H * 0.12 || bottom > H * 0.88);
      if (LOGO.test(layer.name)) roles.set(layer.id, 'logo');
      else if (layer.type === 'image' && covers(p) && order === 0)
        roles.set(layer.id, 'background');
      else if (corner && layer.w * layer.h < W * H * 0.04)
        roles.set(layer.id, 'logo');
      else if (layer.type === 'image') roles.set(layer.id, 'photo');
    }
  });
  return roles;
}
