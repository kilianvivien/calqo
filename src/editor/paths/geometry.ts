import type { PathSegment as Node, ShapeLayer } from '@/lib/schema';

export type Point = { x: number; y: number };
export function contours(nodes: Node[]) {
  const paths: Node[][] = [];
  for (const node of nodes) {
    if (node.move || !paths.length) paths.push([]);
    paths[paths.length - 1].push(node);
  }
  return paths;
}
export function flatten(paths: Node[][]): Node[] {
  return paths.flatMap((path) =>
    path.map((node, i) => ({ ...node, move: i === 0 })),
  );
}
export function handle(n: Node, side: 'in' | 'out') {
  return {
    x: n.x + ((side === 'in' ? n.inX : n.outX) ?? 0),
    y: n.y + ((side === 'in' ? n.inY : n.outY) ?? 0),
  };
}
function pair(p: Point) {
  return [p.x, p.y].map((n) => Number(n.toFixed(7))).join(' ');
}
export function edge(a: Node, b: Node) {
  return a.outX || a.outY || b.inX || b.inY
    ? 'C' + pair(handle(a, 'out')) + ' ' + pair(handle(b, 'in')) + ' ' + pair(b)
    : 'L' + pair(b);
}
export function pathData(nodes: Node[]) {
  return contours(nodes)
    .map((path) => {
      let d = 'M' + pair(path[0]);
      for (let i = 1; i < path.length; i++) d += edge(path[i - 1], path[i]);
      const end = path[path.length - 1];
      if (end.close) {
        if (end.outX || end.outY || path[0].inX || path[0].inY)
          d += edge(end, path[0]);
        d += 'Z';
      }
      return d;
    })
    .join('');
}
export function transformNodes(
  nodes: Node[],
  sx: number,
  sy: number,
  x = 0,
  y = 0,
  rotation = 0,
) {
  const r = (rotation * Math.PI) / 180,
    c = Math.cos(r),
    s = Math.sin(r);
  const rotate = (a = 0, b = 0) => [
    a * sx * c - b * sy * s,
    a * sx * s + b * sy * c,
  ];
  return nodes.map((n) => {
    const [px, py] = rotate(n.x, n.y),
      [inX, inY] = rotate(n.inX, n.inY),
      [outX, outY] = rotate(n.outX, n.outY);
    return { ...n, x: x + px, y: y + py, inX, inY, outX, outY };
  });
}
export function layerPath(layer: ShapeLayer) {
  return pathData(transformNodes(layer.pathSegments ?? [], layer.w, layer.h));
}
export function worldNodes(layer: ShapeLayer) {
  return transformNodes(
    layer.pathSegments ?? [],
    layer.w,
    layer.h,
    layer.x,
    layer.y,
    layer.rotation,
  );
}
export function mix(a: Point, b: Point, t: number) {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}
export function splitEdge(a: Node, b: Node, t = 0.5): [Node, Node, Node] {
  const p = mix(a, handle(a, 'out'), t),
    q = mix(handle(a, 'out'), handle(b, 'in'), t),
    r = mix(handle(b, 'in'), b, t);
  const u = mix(p, q, t),
    v = mix(q, r, t),
    m = mix(u, v, t);
  return [
    { ...a, outX: p.x - a.x, outY: p.y - a.y },
    {
      ...m,
      inX: u.x - m.x,
      inY: u.y - m.y,
      outX: v.x - m.x,
      outY: v.y - m.y,
      smooth: true,
    },
    { ...b, inX: r.x - b.x, inY: r.y - b.y },
  ];
}
// Include cubic extrema, not the control polygon, in the transform box.
export function pathBox(nodes: Node[]) {
  let x = Infinity,
    y = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  function include(p: Point) {
    x = Math.min(x, p.x);
    y = Math.min(y, p.y);
    right = Math.max(right, p.x);
    bottom = Math.max(bottom, p.y);
  }
  for (const path of contours(nodes))
    path.forEach((a, i) => {
      include(a);
      const b = path[i + 1] ?? (a.close ? path[0] : null);
      if (!b) return;
      const p = handle(a, 'out'),
        q = handle(b, 'in');
      for (const k of ['x', 'y'] as const) {
        const A = -a[k] + 3 * p[k] - 3 * q[k] + b[k],
          B = 2 * (a[k] - 2 * p[k] + q[k]),
          C = p[k] - a[k],
          root = Math.sqrt(B * B - 4 * A * C);
        for (const t of Math.abs(A) < 1e-10
          ? [-C / B]
          : [(-B + root) / (2 * A), (-B - root) / (2 * A)])
          if (t > 0 && t < 1) include(splitEdge(a, b, t)[1]);
      }
    });
  const w = Math.max(1, right - x),
    h = Math.max(1, bottom - y);
  return {
    x,
    y,
    w,
    h,
    rotation: 0,
    pathSegments: transformNodes(nodes, 1 / w, 1 / h, -x / w, -y / h),
  };
}
export function reverse(path: Node[]) {
  return [...path]
    .reverse()
    .map((n) => ({ ...n, inX: n.outX, inY: n.outY, outX: n.inX, outY: n.inY }));
}
export function joinPaths(a: Node[], b: Node[]) {
  const dist = (u: Node, v: Node) => Math.hypot(u.x - v.x, u.y - v.y);
  const [first, second] = [
    [a, b],
    [reverse(a), b],
    [a, reverse(b)],
    [reverse(a), reverse(b)],
  ].sort(([u, v], [p, q]) => dist(u.at(-1)!, v[0]) - dist(p.at(-1)!, q[0]))[0];
  const end = first.at(-1)!;
  if (dist(end, second[0]) < 1e-7) {
    const merged = { ...end, outX: second[0].outX, outY: second[0].outY };
    return flatten([[...first.slice(0, -1), merged, ...second.slice(1)]]);
  }
  return flatten([[...first, ...second]]);
}

export type NodeAction =
  'insert' | 'delete' | 'corner' | 'smooth' | 'break' | 'join' | 'close';
export function editNode(nodes: Node[], index: number, action: NodeAction) {
  const copy = nodes.map((n) => ({ ...n }));
  const paths = contours(copy),
    n = copy[index];
  const path = paths.find((p) => p.includes(n))!;
  const i = path.indexOf(n),
    last = path.length - 1,
    closed = !!path[last].close;
  const before = path[i - 1] ?? (closed ? path[last] : n),
    after = path[i + 1] ?? (closed ? path[0] : n);
  switch (action) {
    case 'insert': {
      const j = i === last && !closed ? i - 1 : i,
        k = (j + 1) % path.length;
      const [a, m, b] = splitEdge(path[j], path[k]);
      if (k === 0) {
        a.close = false;
        m.close = true;
      }
      path[j] = a;
      path[k] = b;
      path.splice(j + 1, 0, m);
      break;
    }
    case 'delete':
      if (path.length === 2) {
        if (paths.length > 1) paths.splice(paths.indexOf(path), 1);
      } else {
        path.splice(i, 1);
        path.at(-1)!.close = closed;
      }
      break;
    case 'corner':
      Object.assign(n, { smooth: false, inX: 0, inY: 0, outX: 0, outY: 0 });
      break;
    case 'smooth': {
      const dx =
        after === before ? (after.y - n.y) / 3 : (after.x - before.x) / 4;
      const dy =
        after === before ? (n.x - after.x) / 3 : (after.y - before.y) / 4;
      Object.assign(n, {
        smooth: true,
        inX: -dx,
        inY: -dy,
        outX: dx,
        outY: dy,
      });
      break;
    }
    case 'close':
      path[last].close = true;
      break;
    case 'break': {
      if (closed) {
        path[last].close = false;
        paths[paths.indexOf(path)] = [
          ...path.slice(i),
          ...path.slice(0, i),
          { ...n },
        ];
      } else if (i > 0 && i < last)
        paths.splice(
          paths.indexOf(path),
          1,
          path.slice(0, i + 1),
          path.slice(i),
        );
      break;
    }
    case 'join': {
      const other = paths.find((p) => p !== path && !p.at(-1)?.close);
      if (other && !closed) {
        paths[paths.indexOf(path)] = joinPaths(path, other);
        paths.splice(paths.indexOf(other), 1);
      }
    }
  }
  return flatten(paths);
}

/** Indexes of the start and end anchors of every open contour: the anchors
 * the pen can resume drawing from. */
export function openEndpoints(nodes: Node[]): number[] {
  const ends: number[] = [];
  let offset = 0;
  for (const path of contours(nodes)) {
    if (path.length > 1 && !path.at(-1)!.close) {
      ends.push(offset, offset + path.length - 1);
    }
    offset += path.length;
  }
  return ends;
}

/**
 * Reorder `nodes` so the open contour containing `index` comes last and ends
 * at that anchor, ready for the pen to append to it. Resuming from a start
 * anchor reverses the contour (swapping handles) so its curves are unchanged.
 * Returns null when `index` is not an open endpoint.
 */
export function resumeFrom(nodes: Node[], index: number): Node[] | null {
  if (!openEndpoints(nodes).includes(index)) return null;
  const paths = contours(nodes.map((n) => ({ ...n })));
  let offset = 0;
  const at = paths.findIndex((path) => {
    const hit = index >= offset && index < offset + path.length;
    if (!hit) offset += path.length;
    return hit;
  });
  const path = paths[at];
  const resumed = index === offset ? reverse(path) : path;
  return flatten([...paths.filter((_, i) => i !== at), resumed]);
}

/** Move every anchor in `indexes` (with its handles) by dx/dy. */
export function moveAnchors(
  nodes: Node[],
  indexes: Iterable<number>,
  dx: number,
  dy: number,
): Node[] {
  const set = new Set(indexes);
  return nodes.map((n, i) =>
    set.has(i) ? { ...n, x: n.x + dx, y: n.y + dy } : n,
  );
}

/** Anchors inside an axis-aligned rectangle (any corner order). */
export function anchorsInRect(nodes: Node[], a: Point, b: Point): number[] {
  const [x0, x1] = [Math.min(a.x, b.x), Math.max(a.x, b.x)];
  const [y0, y1] = [Math.min(a.y, b.y), Math.max(a.y, b.y)];
  return nodes.flatMap((n, i) =>
    n.x >= x0 && n.x <= x1 && n.y >= y0 && n.y <= y1 ? [i] : [],
  );
}
