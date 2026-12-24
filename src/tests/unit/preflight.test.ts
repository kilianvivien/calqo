import { afterEach, describe, expect, it } from 'vitest';
import {
  createDefaultProject,
  imageLayerSchema,
  shapeLayerSchema,
  textLayerSchema,
  type CalqoArtboard,
  type CalqoLayer,
  type CalqoProject,
  type ArtboardPresetId,
  type ImageLayer,
  type TextLayer,
} from '@/lib/schema';
import { createArtboard } from '@/lib/schema/defaults';
import { projectStore } from '@/lib/state/projectStore';
import { historyStore } from '@/lib/state/historyStore';
import { selectionStore } from '@/lib/state/selectionStore';
import { editProject, undoProject, updateTextForLocale } from '@/editor/commands/projectCommands';
import {
  applyCritiqueSuggestion,
  dismissIssue,
  focusIssue,
  restoreIssues,
} from '@/editor/commands/preflightCommands';
import { contrastRatio, parseColor } from '@/editor/preflight/color';
import { platformForArtboard, platformGeometry, platformProfile } from '@/editor/preflight/platforms';
import { openIssues, runPreflight, type PreflightIssue } from '@/editor/preflight/preflight';
import { compareStillExports, estimateMotionExports } from '@/editor/preflight/exportCompare';
import { buildCritiqueRequest, parseCritique } from '@/editor/preflight/aiCritique';

const base = { rotation: 0, opacity: 1, visible: true, locked: false };

function text(id: string, value: Record<string, string>, extra: Partial<TextLayer> = {}): TextLayer {
  return textLayerSchema.parse({
    id,
    name: id,
    type: 'text',
    x: 40,
    y: 40,
    w: 400,
    h: 60,
    text: value,
    style: { fontSize: 32, lineHeight: 1.2, color: '#111111' },
    ...extra,
  });
}

function photo(id: string, extra: Partial<ImageLayer> = {}): ImageLayer {
  return imageLayerSchema.parse({
    ...base,
    id,
    name: id,
    type: 'image',
    assetId: 'asset-photo',
    x: 0,
    y: 400,
    w: 1000,
    h: 500,
    ...extra,
  });
}

function board(preset: ArtboardPresetId, layers: CalqoLayer[]): CalqoArtboard {
  const artboard = createArtboard(preset);
  artboard.id = `ab-${preset}`;
  artboard.name = preset;
  artboard.background = { type: 'solid', color: '#FFFFFF' };
  artboard.layers = layers;
  return artboard;
}

/** The acceptance project: a French headline too long for its box, a
 * subtitle never translated and a small photo, across three formats. */
function acceptanceProject(): CalqoProject {
  const project = createDefaultProject();
  project.contentLocales = ['en', 'fr'];
  project.activeContentLocale = 'en';
  project.assets = [
    {
      id: 'asset-photo',
      kind: 'raster',
      name: 'photo.jpg',
      mimeType: 'image/jpeg',
      width: 400,
      height: 200,
      storageKey: 'asset-photo',
      createdAt: '2026-12-21T00:00:00.000Z',
    },
  ];
  const layers = () => [
    photo('photo'),
    text('headline', { en: 'Summer sale', fr: 'Les grandes soldes d’été commencent aujourd’hui en magasin' }),
    text('subtitle', { en: 'This weekend only', fr: '' }, { y: 140, style: { fontSize: 32, lineHeight: 1.2, color: '#111111' } }),
  ];
  project.artboards = [board('ig-square', layers()), board('story', layers()), board('linkedin-post', layers())];
  return project;
}

function open(project: CalqoProject): CalqoProject {
  projectStore.getState().upsertProject(project);
  selectionStore.getState().setActiveArtboard(project.artboards[0]!.id);
  return project;
}

const current = (id: string) => projectStore.getState().projects[id]!;
const kinds = (issues: PreflightIssue[]) => issues.map((issue) => issue.kind);

afterEach(() => {
  projectStore.setState({ projects: {}, saveState: {} });
  historyStore.setState({ histories: {} });
  selectionStore.setState({ activeArtboardId: null, selectedLayerIds: [], hoveredLayerId: null });
});

describe('colour and contrast', () => {
  it('parses colours and computes WCAG ratios', () => {
    expect(parseColor('#fff')).toMatchObject({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseColor('rgba(0, 0, 0, 0.5)')).toMatchObject({ r: 0, a: 0.5 });
    expect(parseColor("nonsense")).toBeNull();
    expect(contrastRatio(parseColor('#000')!, parseColor('#fff')!)).toBeCloseTo(21, 0);
    expect(contrastRatio(parseColor('#777')!, parseColor('#fff')!)).toBeLessThan(4.5);
  });
});

describe('platform previews', () => {
  it('finds a profile from the preset and lays out crop and zones', () => {
    const story = createArtboard('story');
    const profile = platformForArtboard(story)!;
    expect(profile.id).toBe('instagram-story');
    const geo = platformGeometry(story, profile);
    expect(geo.crop).toBeUndefined();
    expect(geo.zones[0]).toMatchObject({ key: 'profileBar', y: 0, w: 1080 });
    expect(geo.safe.x).toBeGreaterThan(0);

    const square = createArtboard('ig-square');
    const grid = platformGeometry(square, platformProfile('instagram-feed')!);
    expect(grid.crop).toMatchObject({ y: 0, h: 1080 });
    expect(grid.crop!.w).toBeCloseTo(810);
  });
});

describe('runPreflight', () => {
  it('finds the clipped French headline, the missing translation and the soft photo in every format, then clears after fixes', () => {
    const project = open(acceptanceProject());
    const issues = runPreflight(project);
    for (const artboard of project.artboards) {
      const mine = issues.filter((issue) => issue.artboardId === artboard.id);
      expect(mine).toContainEqual(
        expect.objectContaining({ kind: 'textOverflow', layerId: 'headline', locale: 'fr', severity: 'error' }),
      );
      expect(mine).toContainEqual(
        expect.objectContaining({ kind: 'missingTranslation', layerId: 'subtitle', locale: 'fr' }),
      );
      expect(mine).toContainEqual(expect.objectContaining({ kind: 'resolution', layerId: 'photo' }));
    }
    // English fits.
    expect(issues.some((i) => i.kind === 'textOverflow' && i.locale === 'en')).toBe(false);

    // Fix the sources: shorter French, a translation and a sharper photo.
    updateTextForLocale(project.id, 'headline', 'fr', 'Soldes d’été');
    updateTextForLocale(project.id, 'subtitle', 'fr', 'Ce week-end');
    editProject(project.id, (draft) => {
      draft.assets[0]!.width = 2400;
      draft.assets[0]!.height = 1200;
    });
    const after = runPreflight(current(project.id));
    expect(kinds(after)).not.toContain('textOverflow');
    expect(kinds(after)).not.toContain('missingTranslation');
    expect(kinds(after)).not.toContain('resolution');
  });

  it('flags low contrast against a shape behind the text', () => {
    const project = createDefaultProject();
    project.artboards = [
      board('ig-square', [
        shapeLayerSchema.parse({
          ...base,
          id: 'panel',
          name: 'panel',
          type: 'shape',
          shape: 'rect',
          x: 0,
          y: 0,
          w: 1080,
          h: 300,
          fill: { type: 'solid', color: '#222222' },
        }),
        text('dark', { en: 'Dark on dark' }, { style: { fontSize: 24, lineHeight: 1.2, color: '#333333' } }),
        text('light', { en: 'Light on dark' }, { y: 140, style: { fontSize: 24, lineHeight: 1.2, color: '#FFFFFF' } }),
      ]),
    ];
    const issues = runPreflight(project).filter((i) => i.kind === 'contrast');
    expect(issues.map((i) => i.layerId)).toEqual(['dark']);
  });

  it('ignores offset lettering, touching line boxes and empty vector frames', () => {
    const project = createDefaultProject();
    project.artboards = [board('ig-square', [
      text('shadow', { en: 'Title' }, { y: 44, style: { fontSize: 32, lineHeight: 1.2, color: '#eeeeee' } }),
      text('title', { en: 'Title' }),
      text('subtitle', { en: 'Subtitle' }, { y: 77 }),
      shapeLayerSchema.parse({
        ...base, id: 'tail', name: 'Tail', type: 'shape', shape: 'path',
        pathSegments: [{ x: 0, y: 1 }, { x: 1, y: 1 }],
        x: 0, y: 0, w: 800, h: 800,
      }),
    ])];
    expect(runPreflight(project).filter(i => i.kind === 'collision' || i.kind === 'contrast')).toEqual([]);
  });

  it('reports collisions per language and keeps dismissals across runs', () => {
    const project = open(createDefaultProject());
    editProject(project.id, (draft) => {
      draft.contentLocales = ['en', 'fr'];
      draft.artboards = [
        board('ig-square', [
          text('title', { en: 'Hi', fr: 'Bonjour à tous les amis du quartier ce soir' }, { w: 600, h: 80 }),
          text('tag', { en: 'New', fr: 'Nouveau' }, { x: 300, y: 40, w: 200, h: 60 }),
        ]),
      ];
    });
    const issues = runPreflight(current(project.id));
    const collision = issues.find((i) => i.kind === 'collision')!;
    // "Hi" stays left of the tag; the longer French title runs into it.
    expect(collision.locale).toBe('fr');
    expect([collision.layerId, collision.otherLayerId].sort()).toEqual(['tag', 'title']);

    dismissIssue(project.id, collision.id);
    expect(current(project.id).preflight?.dismissed).toEqual([collision.id]);
    expect(openIssues(current(project.id), runPreflight(current(project.id))).map((i) => i.id)).not.toContain(
      collision.id,
    );
    undoProject(project.id);
    expect(current(project.id).preflight?.dismissed ?? []).toEqual([]);
    dismissIssue(project.id, collision.id);
    restoreIssues(project.id);
    expect(current(project.id).preflight).toBeUndefined();
  });

  it('never lets errors be dismissed', () => {
    const project = open(acceptanceProject());
    const issues = runPreflight(project);
    const overflow = issues.find((i) => i.kind === 'textOverflow')!;
    expect(overflow.dismissible).toBe(false);
    dismissIssue(project.id, overflow.id);
    expect(openIssues(current(project.id), issues)).toContainEqual(overflow);
  });

  it('flags text under platform interface and outside the feed crop', () => {
    const project = createDefaultProject();
    project.artboards = [
      board('story', [text('cta', { en: 'Swipe up' }, { y: 1700 })]),
      board('ig-square', [text('corner', { en: 'Corner' }, { x: 20, y: 500, w: 200 })]),
    ];
    const issues = runPreflight(project);
    expect(issues).toContainEqual(
      expect.objectContaining({ kind: 'platformZone', layerId: 'cta', params: expect.objectContaining({ zone: 'replyBar' }) }),
    );
    expect(issues).toContainEqual(expect.objectContaining({ kind: 'platformCrop', layerId: 'corner' }));
  });

  it('checks reading time and loop boundaries on animated artboards', () => {
    const project = createDefaultProject();
    const long = 'Words '.repeat(30).trim();
    const artboard = board('ig-square', [
      text('quick', { en: long }, {
        animation: {
          mode: 'preset',
          enter: { kind: 'fade', duration: 400, delay: 0 },
          exit: { kind: 'fade', duration: 400, delay: 0 },
        },
      } as Partial<TextLayer>),
      text('pop', { en: 'Hi' }, {
        y: 300,
        animation: { mode: 'preset', enter: { kind: 'fade', duration: 400, delay: 0 } },
      } as Partial<TextLayer>),
    ]);
    artboard.timing = { duration: 3000 } as CalqoArtboard['timing'];
    project.artboards = [artboard];
    const issues = runPreflight(project);
    expect(issues).toContainEqual(expect.objectContaining({ kind: 'readingTime', layerId: 'quick' }));
    expect(issues).toContainEqual(expect.objectContaining({ kind: 'sceneReadingTime' }));
    // Fades in and never out: the loop restarts from invisible.
    expect(issues).toContainEqual(expect.objectContaining({ kind: 'loopJump', layerId: 'pop' }));
    expect(issues).not.toContainEqual(expect.objectContaining({ kind: 'loopJump', layerId: 'quick' }));
  });
});

describe('review commands', () => {
  it('jumps to the artboard, language and layer of an issue', () => {
    const project = open(acceptanceProject());
    const issue = runPreflight(project).find(
      (i) => i.kind === 'textOverflow' && i.artboardId === 'ab-story',
    )!;
    focusIssue(project.id, issue);
    expect(selectionStore.getState().activeArtboardId).toBe('ab-story');
    expect(selectionStore.getState().selectedLayerIds).toEqual(['headline']);
    expect(current(project.id).activeContentLocale).toBe('fr');
  });

  it('applies one approved suggestion as a single undo step', () => {
    const project = open(acceptanceProject());
    applyCritiqueSuggestion(project.id, 'ab-ig-square', 'fr', {
      id: 's0',
      title: 'Shorter headline',
      detail: '',
      layerId: 'headline',
      change: { text: 'Soldes', fontSize: 40, color: '#000000' },
    });
    const layer = current(project.id).artboards[0]!.layers[1] as TextLayer;
    expect(layer.text.fr).toBe('Soldes');
    expect(layer.style.fontSize).toBe(40);
    // Other formats are untouched.
    expect((current(project.id).artboards[1]!.layers[1] as TextLayer).style.fontSize).toBe(32);
    undoProject(project.id);
    expect((current(project.id).artboards[0]!.layers[1] as TextLayer).style.fontSize).toBe(32);
  });
});

describe('export comparison', () => {
  it('encodes each still setting and estimates motion formats', async () => {
    const artboard = createArtboard('ig-square');
    const calls: string[] = [];
    const results = await compareStillExports(artboard, 'en', async (options) => {
      calls.push(`${options.format}@${options.pixelRatio}`);
      return new Blob([new Uint8Array(options.format === 'png' ? 300 * options.pixelRatio : 100)]);
    });
    expect(calls).toContain('png@2');
    expect(results.find((r) => r.setting.id === 'png-2x')).toMatchObject({ width: 2160, bytes: 600 });

    artboard.timing = { duration: 10000 } as CalqoArtboard['timing'];
    const motion = estimateMotionExports(artboard);
    const gif = motion.find((m) => m.id === 'gif')!;
    expect(gif.width).toBe(720);
    expect(motion.find((m) => m.id === 'mp4-h265')!.bytes).toBeLessThan(
      motion.find((m) => m.id === 'mp4-h264')!.bytes,
    );
    expect(gif.bytes).toBeGreaterThan(0);
  });
});

describe('AI critique', () => {
  it('shares only a description of the artboard, never assets or keys', () => {
    const project = acceptanceProject();
    const artboard = project.artboards[0]!;
    const request = buildCritiqueRequest(project, artboard, 'fr', runPreflight(project));
    expect(request.user).toContain('headline');
    expect(request.user).toContain('textOverflow');
    expect(request.user).not.toContain('photo.jpg');
    expect(request.user).not.toContain('ab-story');
    expect(request.image).toBeUndefined();
  });

  it('keeps only valid suggestions for layers on the artboard', () => {
    const artboard = acceptanceProject().artboards[0]!;
    const raw = JSON.stringify({
      suggestions: [
        { title: 'Bigger headline', detail: 'More hierarchy', layerId: 'headline', change: { fontSize: 9999, color: 'red' } },
        { title: 'Ghost', layerId: 'nope', change: { x: 10 } },
        { detail: 'No title' },
      ],
    });
    const out = parseCritique(raw, artboard);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ layerId: 'headline', change: { fontSize: 1000 } });
    expect(out[0]!.change).not.toHaveProperty('color');
    expect(out[1]).not.toHaveProperty('layerId');
    expect(out[1]).not.toHaveProperty('change');
  });
});

describe('what is behind a text', () => {
  const project = (extra: object, under: object[] = []) => {
    const next = createDefaultProject({ name: 'Ground' });
    next.artboards[0].background = { type: 'solid', color: '#ffffff' };
    const base = { rotation: 0, opacity: 1, visible: true, locked: false };
    next.artboards[0].layers = [
      ...under.map((layer) => ({ ...base, ...layer })),
      {
        ...base,
        id: 'words',
        name: 'Words',
        type: 'text',
        x: 300,
        y: 500,
        w: 400,
        h: 60,
        text: { en: 'White words' },
        style: {
          fontFamily: 'Inter',
          fontSize: 40,
          fontWeight: 700,
          fontStyle: 'normal',
          textDecoration: 'none',
          color: '#ffffff',
          align: 'left',
          lineHeight: 1.2,
          letterSpacing: 0,
        },
        ...extra,
      },
    ] as never;
    return next;
  };
  const low = (p: ReturnType<typeof project>) =>
    runPreflight(p).some((i) => i.kind === 'contrast' && i.layerId === 'words');
  const path = (pathSegments: object[]) => ({
    id: 'badge',
    name: 'Badge',
    type: 'shape',
    shape: 'path',
    x: 0,
    y: 0,
    w: 1080,
    h: 1080,
    fill: { type: 'solid', color: '#111111' },
    pathSegments,
  });

  it('counts its own highlight', () => {
    expect(low(project({}))).toBe(true);
    expect(
      low(
        project({
          textEffects: {
            highlight: { color: '#111111', paddingX: 10, paddingY: 10, radius: 0 },
          },
        }),
      ),
    ).toBe(false);
  });

  it('counts a closed path only where it is filled', () => {
    const over = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1, close: true },
    ];
    const corner = [
      { x: 0, y: 0 },
      { x: 0.1, y: 0 },
      { x: 0, y: 0.1, close: true },
    ];
    expect(low(project({}, [path(over)]))).toBe(false);
    expect(low(project({}, [path(corner)]))).toBe(true);
  });
});
