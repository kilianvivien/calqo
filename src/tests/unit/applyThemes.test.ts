import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { CalqoFile } from '@/lib/adapters';
import { library } from '@/lib/adapters';
import { undoProject } from '@/editor/commands/projectCommands';
import {
  applyDesignTheme,
  applyMotionTheme,
  setLayerRole,
} from '@/editor/commands/themeCommands';
import { executeApplyOperations } from '@/editor/mcp/executor';
import { runPreflight } from '@/editor/preflight/preflight';
import { withTheme } from '@/editor/themes/applyTheme';
import { brandColors, brandTheme } from '@/editor/themes/brandTheme';
import { DESIGN_THEMES } from '@/editor/themes/catalog';
import {
  currentMotion,
  entranceEnd,
  handMadeMotion,
  MOTION_THEMES,
  motionTheme,
  motionUnits,
  readingTime,
  themeFromDesign,
  withMotion,
} from '@/editor/themes/motionThemes';
import { detectRoles } from '@/editor/themes/roles';
import { contrast, THEME_CONTRAST } from '@/editor/themes/theme';
import {
  importTheme,
  listSavedMotionThemes,
  listSavedThemes,
  saveTheme,
} from '@/editor/themes/themeLibrary';
import { flattenLayers, scaleLayerTree } from '@/editor/utils/layers';
import {
  createDefaultProject,
  safeImportProject,
  type CalqoLayer,
  type CalqoProject,
  type TextLayer,
} from '@/lib/schema';
import { historyStore } from '@/lib/state/historyStore';
import { projectStore } from '@/lib/state/projectStore';
import { selectionStore } from '@/lib/state/selectionStore';
import { workspaceStore } from '@/lib/state/workspaceStore';

const starter = (id: string): CalqoProject => {
  const envelope = JSON.parse(
    readFileSync(
      join(__dirname, `../../../public/starters/${id}.calqo`),
      'utf8',
    ),
  ) as CalqoFile;
  const result = safeImportProject(envelope.project);
  if (!result.ok) throw new Error(result.issues.join());
  return result.project;
};
const theme = (id: string) => DESIGN_THEMES.find((item) => item.id === id)!;
const layersOf = (project: CalqoProject) =>
  project.artboards.flatMap((board) => flattenLayers(board.layers));
const steps = (id: string) =>
  historyStore.getState().histories[id]?.past.length ?? 0;
const live = (id: string) => projectStore.getState().projects[id];

function open(project: CalqoProject) {
  projectStore.getState().upsertProject(project);
  workspaceStore.getState().openTab(project.id, true);
  selectionStore.getState().setActiveArtboard(project.artboards[0].id);
  return project;
}

const base = {
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
} as const;
const text = (id: string, y: number, fontSize: number, more = {}): CalqoLayer =>
  ({
    ...base,
    id,
    name: id,
    type: 'text',
    x: 80,
    y,
    w: 900,
    h: fontSize * 1.4,
    text: { en: id, fr: id },
    style: {
      fontFamily: 'Inter',
      fontSize,
      fontWeight: 600,
      fontStyle: 'normal',
      textDecoration: 'none',
      color: '#111111',
      align: 'left',
      lineHeight: 1.2,
      letterSpacing: 0,
    },
    ...more,
  }) as CalqoLayer;
const rect = (
  id: string,
  x: number,
  y: number,
  w: number,
  h: number,
  more = {},
) =>
  ({
    ...base,
    id,
    name: id,
    type: 'shape',
    shape: 'rect',
    x,
    y,
    w,
    h,
    fill: { type: 'solid', color: '#3355ff' },
    ...more,
  }) as CalqoLayer;

function card(): CalqoProject {
  const project = createDefaultProject({ name: 'Card' });
  project.artboards[0].layers = [
    rect('ground', 0, 0, 1080, 1080, {
      fill: { type: 'solid', color: '#eeeeee' },
    }),
    text('Title', 200, 120),
    text('Details', 420, 40),
    rect('cta', 80, 800, 320, 100),
    text('Go', 820, 36, {
      x: 80,
      w: 320,
      style: {
        ...(text('x', 0, 36) as TextLayer).style,
        color: '#ffffff',
        align: 'center',
      },
    }),
  ];
  return project;
}

beforeEach(() => {
  projectStore.setState({ projects: {}, saveState: {} });
  workspaceStore.setState({ openTabIds: [], activeProjectId: null });
  historyStore.setState({ histories: {} });
});

describe('layer roles', () => {
  it('are detected, and the user has the last word', () => {
    const board = card().artboards[0];
    const roles = detectRoles(board);
    expect(Object.fromEntries(roles)).toMatchObject({
      ground: 'background',
      Title: 'headline',
      Details: 'supporting',
      cta: 'button',
    });
    board.layers[2] = { ...board.layers[2], role: 'headline' };
    expect(detectRoles(board).get('Details')).toBe('headline');
    // What the inspector shows as the automatic choice.
    expect(detectRoles(board, 'Details').get('Details')).toBe('supporting');
  });

  it('are set and cleared in one undo step each', () => {
    const { id } = open(card());
    setLayerRole(id, 'Details', 'headline');
    expect(layersOf(live(id)).find((l) => l.id === 'Details')?.role).toBe(
      'headline',
    );
    setLayerRole(id, 'Details', null);
    expect(
      layersOf(live(id)).find((l) => l.id === 'Details'),
    ).not.toHaveProperty('role');
    expect(steps(id)).toBe(2);
  });
});

describe('design themes', () => {
  it('restyle a project with linked colors and type, in one undo', async () => {
    const before = open(starter('campaign-kit'));
    const summary = await applyDesignTheme(before.id, {
      theme: theme('editorial'),
      variant: 'light',
    });
    const after = live(before.id);
    expect(summary?.changed).toBeGreaterThan(0);
    expect(steps(before.id)).toBe(1);
    const headline = layersOf(after).find(
      (l): l is TextLayer => l.type === 'text' && l.role === 'headline',
    )!;
    expect(headline.style.fontFamily).toBe(
      theme('editorial').type.headline.fontFamily,
    );
    expect(headline.variables?.text).toMatch(/^theme-editorial-/);
    expect(headline.typographyStyleId).toMatch(/^theme-editorial-/);
    // The words are the user's.
    expect(
      layersOf(after).map((l) => (l.type === 'text' ? l.text : null)),
    ).toEqual(layersOf(before).map((l) => (l.type === 'text' ? l.text : null)));
    expect(safeImportProject(JSON.parse(JSON.stringify(after))).ok).toBe(true);
    undoProject(before.id);
    expect(live(before.id).artboards).toEqual(before.artboards);
  });

  it('leave no trace of the theme before', () => {
    const first = withTheme(starter('campaign-kit'), {
      theme: theme('neon'),
      variant: 'dark',
    });
    const second = withTheme(first.project, {
      theme: theme('luxe'),
      variant: 'light',
    });
    expect(JSON.stringify(second.project)).not.toContain('theme-neon');
  });

  it('keep locked layers, photos and logos, and let the brand win', () => {
    const project = card();
    project.variables = {
      colors: [{ id: 'brand-blue', name: 'Blue', value: '#123456' }],
      spacing: [],
    };
    const [, title, details, cta] = project.artboards[0].layers;
    title.locked = true;
    Object.assign(cta, {
      variables: { fill: 'brand-blue' },
      fill: { type: 'solid', color: '#123456' },
    });
    details.role = 'logo';
    const { project: next, summary } = withTheme(project, {
      theme: theme('bold'),
      variant: 'dark',
    });
    const find = (id: string) => layersOf(next).find((l) => l.id === id)!;
    expect(find('Title')).toEqual(title);
    expect(find('Details')).toEqual(details);
    expect(find('cta')).toMatchObject({
      variables: { fill: 'brand-blue' },
      fill: { color: '#123456' },
    });
    expect(summary).toMatchObject({ linked: 1, protected: 2 });
  });

  it('can stay on one artboard', () => {
    const project = starter('campaign-kit');
    const only = project.artboards[1].id;
    const { project: next } = withTheme(project, {
      theme: theme('tech'),
      variant: 'light',
      artboardIds: [only],
    });
    expect(next.artboards[0]).toEqual(project.artboards[0]);
    expect(next.artboards[1]).not.toEqual(project.artboards[1]);
  });
});

describe('brand themes', () => {
  const profile = {
    id: 'p1',
    name: 'Acme',
    palette: ['#FFE066', '#7048E8', '#F8F0FC'],
    headingFont: 'Poppins',
    bodyFont: 'Lora',
  };

  it.each([
    ['three colors', profile.palette],
    ['one light color', ['#FFFF99']],
    ['only grays', ['#888888', '#777777']],
    ['nothing usable', ['rgb(1,2,3)']],
  ])('are readable with %s', (_name, palette) => {
    for (const dark of [false, true]) {
      const colors = brandColors(palette, dark);
      expect(
        THEME_CONTRAST.filter(
          ([a, b, least]) => contrast(colors[a], colors[b]) < least,
        ),
      ).toEqual([]);
    }
  });

  it('survive a later design theme, but can be applied again', () => {
    const brand = brandTheme(profile);
    const { project } = withTheme(card(), { theme: brand, variant: 'light' });
    const { project: later } = withTheme(project, {
      theme: theme('neon'),
      variant: 'dark',
    });
    expect(layersOf(later)).toEqual(layersOf(project));
    const other = brandTheme({ ...profile, palette: ['#00664F', '#FFFFFF'] });
    const { project: again } = withTheme(project, {
      theme: other,
      variant: 'light',
    });
    expect(layersOf(again)).not.toEqual(layersOf(project));
  });
});

describe('animation themes', () => {
  it.each(MOTION_THEMES.map((item) => [item.id]))(
    '%s leaves time to read, in one undo',
    (id) => {
      const project = open(starter('howto-carousel'));
      applyMotionTheme(project.id, { theme: motionTheme(id)! });
      const after = live(project.id);
      expect(steps(project.id)).toBe(1);
      for (const board of after.artboards) {
        expect(board.layers.some((l) => l.animation)).toBe(true);
        expect(board.timing!.duration).toBeGreaterThanOrEqual(
          readingTime(board, after.contentLocales),
        );
      }
      expect(
        runPreflight(after).filter((i) => /readingTime/i.test(i.kind)),
      ).toEqual([]);
      undoProject(project.id);
      expect(live(project.id).artboards).toEqual(project.artboards);
    },
  );

  it.each(MOTION_THEMES.map((item) => [item.id]))(
    '%s can be sped up and slowed down, and is still known as its own',
    (id) => {
      const project = starter('howto-carousel');
      const theme = motionTheme(id)!;
      const longest = (p: CalqoProject) =>
        Math.max(...p.artboards.map(entranceEnd));
      const at = (pace: number, from = project) =>
        withMotion(from, { theme, pace });
      const [fast, usual, slow] = [at(50), at(100), at(200)];
      expect(longest(fast)).toBeLessThan(longest(usual) * 0.6);
      expect(longest(slow)).toBeGreaterThan(longest(usual) * 1.6);
      for (const made of [fast, usual, slow]) {
        const read = safeImportProject(made);
        if (!read.ok) throw new Error(read.issues.join());
        expect(handMadeMotion(made)).toEqual([]);
      }
      expect(currentMotion(slow)).toMatchObject({ id, pace: 200 });
      // Another pace replaces it whole, and an edit makes it the user's.
      expect(layersOf(at(100, slow)).map((l) => l.animation)).toEqual(
        layersOf(usual).map((l) => l.animation),
      );
      const edited = structuredClone(slow);
      const moved = layersOf(edited).find((l) => l.animation)!;
      if (moved.animation?.mode === 'preset') moved.animation.enter!.duration++;
      expect(handMadeMotion(edited)).toEqual([moved.id]);
    },
  );

  it('keep motion set by hand unless told to replace it', () => {
    const project = starter('neon-open-mic');
    const byHand = handMadeMotion(project);
    expect(byHand.length).toBeGreaterThan(0);
    const pick = (p: CalqoProject) =>
      layersOf(p)
        .filter((l) => byHand.includes(l.id))
        .map((l) => l.animation);
    const kept = withMotion(project, { theme: motionTheme('snap')! });
    expect(pick(kept)).toEqual(pick(project));
    const replaced = withMotion(project, {
      theme: motionTheme('snap')!,
      replaceCustom: true,
    });
    expect(pick(replaced)).not.toEqual(pick(project));
    expect(handMadeMotion(replaced)).toEqual([]);
  });
});

describe('tuning an animation theme', () => {
  const project = starter('howto-carousel');
  const enters = (p: CalqoProject) =>
    layersOf(p).flatMap(({ animation }) =>
      animation?.mode === 'preset' && animation.enter ? [animation.enter] : [],
    );

  it.each(MOTION_THEMES.map((item) => [item.id]))(
    '%s moves less or more, at the same speed',
    (id) => {
      const at = (intensity: number) =>
        withMotion(project, { theme: motionTheme(id)!, intensity });
      const [soft, usual, loud] = [at(50), at(100), at(200)];
      const travel = (p: CalqoProject) =>
        enters(p).reduce(
          (sum, e) => sum + (e.distance ?? 0) + (e.strength ?? 100),
          // A flip is always half a turn, but the camera can go further.
          p.artboards.reduce(
            (sum, { camera }) => sum + Math.abs(camera?.to.tiltY ?? 0),
            0,
          ),
        );
      expect(travel(soft)).toBeLessThan(travel(usual));
      expect(travel(loud)).toBeGreaterThan(travel(usual));
      expect(enters(soft).map((e) => e.duration)).toEqual(
        enters(usual).map((e) => e.duration),
      );
      for (const made of [soft, usual, loud]) {
        const read = safeImportProject(JSON.parse(JSON.stringify(made)));
        if (!read.ok) throw new Error(read.issues.join());
        expect(handMadeMotion(read.project)).toEqual([]);
        // Switching replaces all of it.
        expect(
          withMotion(read.project, {
            theme: motionTheme('calm')!,
          }).artboards.map((b) => b.layers.map((l) => l.animation)),
        ).toEqual(
          withMotion(project, { theme: motionTheme('calm')! }).artboards.map(
            (b) => b.layers.map((l) => l.animation),
          ),
        );
      }
      expect(currentMotion(loud)).toMatchObject({ id, intensity: 200 });
    },
  );

  it('takes a new delay, an exit or a color track for an edit by hand', () => {
    const made = withMotion(project, { theme: motionTheme('launch')! });
    const [a, b, c] = layersOf(made).filter((l) => l.animation);
    const edited = structuredClone(made);
    for (const layer of layersOf(edited)) {
      const own = layer.animation;
      if (own?.mode !== 'preset') continue;
      if (layer.id === a.id) own.enter!.delay += 40;
      if (layer.id === b.id)
        own.exit = { kind: 'fade', duration: 300, delay: 0 };
      if (layer.id === c.id)
        own.paint = [
          {
            prop: 'blur',
            keyframes: [
              { t: 0, value: 0 },
              { t: 1, value: 4 },
            ],
          },
        ];
    }
    expect(handMadeMotion(edited).sort()).toEqual([a.id, b.id, c.id].sort());
  });

  it('still knows what a theme of Calqo 1.3 made', () => {
    const made = structuredClone(
      withMotion(project, { theme: motionTheme('bounce')!, pace: 150 }),
    );
    for (const { animation } of layersOf(made))
      if (animation?.mode === 'preset') {
        delete animation.theme;
        animation.pace = 150;
      }
    expect(handMadeMotion(made)).toEqual([]);
    expect(currentMotion(made)).toEqual({ pace: 150, intensity: 100 });
  });

  it('knows its own motion after a resize', () => {
    const layer = structuredClone(
      withMotion(project, { theme: motionTheme('paper')! }).artboards[0].layers,
    ).filter((l) => l.animation);
    const group = {
      ...base,
      id: 'g',
      name: 'g',
      type: 'group',
      x: 0,
      y: 0,
      w: 100,
      h: 100,
      children: layer,
    } as unknown as CalqoLayer;
    scaleLayerTree(group, 0.5, 0.5);
    const made = structuredClone(project);
    made.artboards[0].layers = [group];
    expect(handMadeMotion(made)).toEqual([]);
  });

  it('corrects roles and keeps layers still, in the same undo', () => {
    const opened = open(starter('campaign-kit'));
    const [board] = opened.artboards;
    const units = motionUnits(board);
    const wrong = units.find((u) => u.role === 'supporting')!.layer;
    const rest = units.find((u) => u.role === 'headline')!.layer;
    applyMotionTheme(opened.id, {
      theme: motionTheme('retro')!,
      layers: { [wrong.id]: { role: 'button' }, [rest.id]: { still: true } },
    });
    const by = (id: string) =>
      layersOf(live(opened.id)).find((l) => l.id === id)!;
    expect(by(rest.id).animation).toBeUndefined();
    expect(by(rest.id).still).toBe(true);
    expect(by(wrong.id).animation).toMatchObject({
      enter: { kind: 'zoom' },
      emphasis: { kind: 'pulse' },
    });
    expect(steps(opened.id)).toBe(1);
    undoProject(opened.id);
    expect(live(opened.id).artboards).toEqual(opened.artboards);
  });

  it('types a longer text for longer, in the longest language', () => {
    const typed = (texts: Record<string, string>) => {
      const own = structuredClone(project);
      own.contentLocales = Object.keys(texts);
      own.activeContentLocale = own.contentLocales[0];
      own.artboards = [own.artboards[0]];
      const text = layersOf(own).find((l) => l.type === 'text') as TextLayer;
      text.text = texts;
      text.role = 'supporting';
      own.artboards[0].layers = [text];
      const made = withMotion(own, { theme: motionTheme('retro')! });
      return enters(made)[0].duration;
    };
    const short = typed({ en: 'Hello there' });
    expect(
      typed({ en: 'Hello there, dear friends of the garden' }),
    ).toBeGreaterThan(short);
    expect(
      typed({ en: 'Hello there', fr: 'Bonjour à vous, amis du jardin' }),
    ).toBeGreaterThan(short);
  });
});

describe('a theme made from a design', () => {
  it('moves the same design the same way', () => {
    const project = withMotion(starter('campaign-kit'), {
      theme: motionTheme('paper')!,
    });
    const made = themeFromDesign(project, project.artboards[0], {
      id: 'mine',
      name: 'Mine',
    })!;
    expect(made.skipped).toBe(0);
    for (const { role, layer } of motionUnits(project.artboards[0]))
      if (layer.animation?.mode === 'preset')
        expect(made.theme.enter[role].kind).toBe(layer.animation.enter!.kind);
    const again = withMotion(project, { theme: made.theme });
    expect(handMadeMotion(again)).toEqual([]);
    expect(currentMotion(again).id).toBe('mine');
    const board = (p: CalqoProject) =>
      p.artboards[0].layers.map((l) =>
        l.animation?.mode === 'preset' ? l.animation.enter?.kind : null,
      );
    expect(board(again)).toEqual(board(project));
  });

  it('needs an entrance, and says when keyframes are left out', () => {
    const plain = starter('campaign-kit');
    for (const layer of layersOf(plain)) delete layer.animation;
    const names = { id: 'x', name: 'x' };
    expect(themeFromDesign(plain, plain.artboards[0], names)).toBeNull();
    const [first, second] = motionUnits(plain.artboards[0]).map((u) => u.layer);
    first.animation = {
      mode: 'preset',
      enter: { kind: 'pop', duration: 9000, delay: 0 },
    };
    second.animation = {
      mode: 'custom',
      windows: [
        {
          start: 0,
          duration: 500,
          tracks: [
            {
              prop: 'dx',
              keyframes: [
                { t: 0, value: 9 },
                { t: 1, value: 0 },
              ],
            },
          ],
        },
      ],
    };
    const made = themeFromDesign(plain, plain.artboards[0], names)!;
    expect(made.skipped).toBe(1);
    expect(Object.values(made.theme.enter).some((m) => m.kind === 'pop')).toBe(
      true,
    );
  });

  it('is saved, shared, and refused when it was tampered with', async () => {
    const { id: _id, ...own } = motionTheme('launch')!;
    const saved = await saveTheme({ ...own, id: 'new', name: 'Reveal' });
    expect(await listSavedMotionThemes()).toMatchObject([
      { id: saved.id, name: 'Reveal' },
    ]);
    const file = (theme: unknown) =>
      new Blob([JSON.stringify({ kind: 'calqo.motion-theme', theme })]);
    expect((await importTheme(file(saved))).id).not.toBe(saved.id);
    for (const bad of [
      { ...saved, enter: {} },
      { ...saved, stagger: 1e9 },
      {
        ...saved,
        enter: { ...saved.enter, photo: { kind: 'pulse', duration: 100 } },
      },
      {
        ...saved,
        enter: { ...saved.enter, photo: { kind: 'fade', duration: 60_000 } },
      },
    ])
      await expect(importTheme(file(bad))).rejects.toThrow();
  });
});

describe('the theme library', () => {
  beforeEach(async () => {
    for (const { id } of await library.listItems()) await library.deleteItem(id);
  });

  it('saves over its own item and reads a shared file back', async () => {
    const saved = await saveTheme({ ...theme('retro'), name: 'Mine' });
    expect(saved.id).not.toBe('retro');
    await saveTheme({ ...saved, name: 'Mine again', corners: 3 });
    expect(await listSavedThemes()).toMatchObject([
      { name: 'Mine again', corners: 3 },
    ]);
    const file = new Blob([
      JSON.stringify({ kind: 'calqo.theme', version: 1, theme: saved }),
    ]);
    const copy = await importTheme(file);
    expect(copy.id).not.toBe(saved.id);
    expect(await library.listItems()).toHaveLength(2);
  });

  it.each([
    ['not JSON', 'hello'],
    ['another file', '{"kind":"calqo.project"}'],
    [
      'a bad color',
      JSON.stringify({
        kind: 'calqo.theme',
        theme: {
          ...theme('retro'),
          light: { ...theme('retro').light, text: 'url(x)' },
        },
      }),
    ],
  ])('refuses %s', async (_name, content) => {
    await expect(importTheme(new Blob([content]))).rejects.toThrow();
  });
});

describe('agent theme operations', () => {
  const batch = (project: CalqoProject, operations: unknown[]) =>
    executeApplyOperations({ projectId: project.id, operations } as never);

  it('apply both kinds in one undo step', async () => {
    const project = open(starter('campaign-kit'));
    await batch(project, [
      { type: 'applyTheme', theme: 'organic', variant: 'dark' },
      { type: 'applyMotionTheme', theme: 'calm' },
    ]);
    expect(steps(project.id)).toBe(1);
    expect(JSON.stringify(live(project.id))).toContain('theme-organic-dark');
    expect(layersOf(live(project.id)).some((l) => l.animation)).toBe(true);
  });

  it('tune a theme and keep a layer still', async () => {
    const project = open(starter('campaign-kit'));
    const { layer } = motionUnits(project.artboards[0])[0];
    await batch(project, [
      { type: 'updateLayer', layerId: layer.id, patch: { still: true } },
      { type: 'applyMotionTheme', theme: 'neon', pace: 150, intensity: 60 },
    ]);
    const after = live(project.id);
    expect(currentMotion(after)).toMatchObject({
      id: 'neon',
      pace: 150,
      intensity: 60,
    });
    expect(
      layersOf(after).find((l) => l.id === layer.id)!.animation,
    ).toBeUndefined();
  });

  it('say when hand-made motion was kept, and refuse unknown names', async () => {
    const project = open(starter('neon-open-mic'));
    const result = await batch(project, [
      { type: 'applyMotionTheme', theme: 'snap' },
    ]);
    expect(JSON.stringify(result)).toContain('kept the motion');
    const before = live(project.id);
    await expect(
      (async () => batch(project, [{ type: 'applyTheme', theme: 'nope' }]))(),
    ).rejects.toThrow();
    await expect(
      (async () =>
        batch(project, [
          { type: 'applyTheme', theme: 'bold', artboardIds: ['x'] },
        ]))(),
    ).rejects.toThrow();
    expect(live(project.id)).toBe(before);
  });
});
