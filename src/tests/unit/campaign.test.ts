import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDefaultProject,
  safeImportProject,
  type CalqoAssetRef,
  type CalqoProject,
  type Campaign,
  type ImageLayer,
  type TextLayer,
} from '@/lib/schema';
import { projectStore } from '@/lib/state/projectStore';
import {
  applyCampaign,
  recordCampaignFiles,
  setCampaignLock,
} from '@/editor/commands/campaignCommands';
import { relinkAssets } from '@/editor/commands/mediaCommands';
import {
  addContentLocale,
  createTextLayer,
  editProject,
  undoProject,
} from '@/editor/commands/projectCommands';
import { remapProjectAssetIds } from '@/editor/assets/assetRemap';
import { importRows, matchImages } from '@/editor/campaign/draft';
import { gapsOf } from '@/editor/campaign/build';
import {
  exportCampaign,
  trackFiles,
  type FileResults,
} from '@/editor/campaign/exportCampaign';
import {
  campaignFiles,
  outputOf,
  safeSegment,
  type Output,
} from '@/editor/campaign/files';
import { choiceKey, editedParts } from '@/editor/campaign/merge';
import { campaignBoards, planCampaign } from '@/editor/campaign/plan';
import {
  csvRow,
  decodeTable,
  hasHeader,
  parseTable,
} from '@/editor/campaign/table';

const names = {
  campaign: 'Spring',
  column: (n: number) => `Column ${n}`,
  format: 'Square',
};

function asset(id: string): CalqoAssetRef {
  return {
    id,
    kind: 'raster',
    name: `${id}.png`,
    mimeType: 'image/png',
    width: 800,
    height: 600,
    storageKey: id,
    createdAt: '2026-01-01T00:00:00.000Z',
  };
}

/** A square template with a headline, a price and a photo. */
function start(): CalqoProject {
  const project = createDefaultProject({ preset: 'ig-square' });
  const [board] = project.artboards;
  const text = (name: string, y: number): TextLayer => {
    const layer = createTextLayer(project, 80, y);
    return { ...layer, id: name, name, w: 900, h: 160, text: { en: name } };
  };
  const photo: ImageLayer = {
    id: 'Photo',
    name: 'Photo',
    type: 'image',
    assetId: 'sample',
    fit: 'cover',
    x: 80,
    y: 480,
    w: 900,
    h: 500,
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
  };
  board.layers = [text('Title', 80), text('Price', 280), photo];
  project.assets = [asset('sample'), asset('mug'), asset('cup')];
  projectStore.getState().upsertProject(project);
  return project;
}
const now = (project: CalqoProject) =>
  projectStore.getState().projects[project.id];
const only = (project: CalqoProject) => now(project).campaigns![0];

const STORY = { id: 'story', name: 'Story', width: 1080, height: 1920 };

async function make(
  project: CalqoProject,
  rows: string[][],
  change: (campaign: Campaign) => Campaign = (campaign) => campaign,
): Promise<Campaign> {
  const campaign = change(
    importRows(null, rows, true, project.artboards[0], ['en'], names),
  );
  const plans = await planCampaign(project, campaign, new Map());
  await applyCampaign(project.id, campaign, plans);
  return only(project);
}
async function refresh(
  project: CalqoProject,
  campaign: Campaign,
  replace = new Set<string>(),
) {
  const plans = await planCampaign(now(project), campaign, new Map(), {
    replace,
  });
  await applyCampaign(
    project.id,
    campaign,
    plans.filter(({ status }) => status === 'new' || status === 'update'),
  );
  return plans;
}
const layerFrom = <T>(board: CalqoProject['artboards'][number], from: string) =>
  board.layers.find(({ id }) => board.campaign!.layers[id]?.from === from) as T;

describe('campaign tables', () => {
  it('reads pasted rows, quotes, other separators and encodings', () => {
    expect(parseTable('a\tb\n"x\ny"\t"say ""hi"""\n\n')).toEqual([
      ['a', 'b'],
      ['x\ny', 'say "hi"'],
    ]);
    expect(parseTable('nom;prix\r\nCafé;4,50\r\nThé;3,20')).toEqual([
      ['nom', 'prix'],
      ['Café', '4,50'],
      ['Thé', '3,20'],
    ]);
    expect(parseTable('a,b\n5" pipe,2')).toEqual([
      ['a', 'b'],
      ['5" pipe', '2'],
    ]);
    expect(decodeTable(new Uint8Array([0x43, 0x61, 0x66, 0xe9]))).toBe('Café');
    expect(decodeTable(new Uint8Array([0xff, 0xfe, 0x41, 0]))).toBe('A');
    expect(
      hasHeader([
        ['Name', 'Price'],
        ['Mug', '4'],
      ]),
    ).toBe(true);
    expect(
      hasHeader([
        ['Mug', '4'],
        ['Cup', '5'],
      ]),
    ).toBe(false);
  });

  it('treats formulas as text on the way in and out', () => {
    const cell = '=HYPERLINK("http://x.test","a")';
    expect(parseTable(`a\tb\n${cell}\t=1+1`)[1]).toEqual([cell, '=1+1']);
    expect(csvRow(['=1+1', '-3', 'a,b'])).toBe('\'=1+1,\'-3,"a,b"');
  });

  it('pairs columns with layers and languages by name', () => {
    const project = start();
    const campaign = importRows(
      null,
      parseTable(
        'Title EN\tTitle (fr)\tPrice\tPhoto\tNote\nMug\tTasse\t4 €\tmug.png\t',
      ),
      true,
      project.artboards[0],
      ['en'],
      names,
    );
    const ids = Object.fromEntries(
      campaign.columns.map(({ id, name }) => [id, name]),
    );
    expect(
      campaign.fields.map((f) => [ids[f.column], f.layer, f.locale]),
    ).toEqual([
      ['Title EN', 'Title', 'en'],
      ['Title (fr)', 'Title', 'fr'],
      ['Price', 'Price', undefined],
      ['Photo', 'Photo', undefined],
    ]);
    expect(ids[campaign.title]).toBe('Title EN');
  });

  it('finds chosen images by file name', () => {
    const project = start();
    const campaign = importRows(
      null,
      [
        ['Title', 'Photo'],
        ['A', 'img/Mug.PNG'],
        ['B', 'cup'],
        ['C', 'no.png'],
      ],
      true,
      project.artboards[0],
      ['en'],
      names,
    );
    const files = ['mug.png', 'cup.jpg', 'x.png'].map(
      (name) => new File(['x'], name),
    );
    expect(
      matchImages(campaign, [campaign.columns[1].id], files).map(
        ({ file }) => file.name,
      ),
    ).toEqual(['mug.png', 'cup.jpg']);
  });
});

describe('campaign posts', () => {
  let project: CalqoProject;
  beforeEach(() => {
    project = start();
  });

  it('makes five posts from five rows as one undo step', async () => {
    const rows = [
      ['Title', 'Price'],
      ...'ABCDE'.split('').map((n) => [n, `${n}1`]),
    ];
    const campaign = await make(project, rows);
    const boards = campaignBoards(now(project), campaign.id);
    expect(boards).toHaveLength(5);
    expect(layerFrom<TextLayer>(boards[1], 'Title').text).toEqual({ en: 'B' });
    expect(layerFrom<TextLayer>(boards[1], 'Price').text).toEqual({ en: 'B1' });
    expect(boards.flatMap(editedParts)).toEqual([]);
    expect(safeImportProject(structuredClone(now(project))).ok).toBe(true);
    undoProject(project.id);
    expect(now(project).artboards).toHaveLength(1);
    expect(now(project).campaigns).toBeUndefined();
  });

  it('hides layers without content instead of showing sample text', async () => {
    const campaign = await make(project, [
      ['Title', 'Price', 'Photo'],
      ['A', '', 'gone.png'],
    ]);
    const [board] = campaignBoards(now(project), campaign.id);
    expect(layerFrom<TextLayer>(board, 'Price').visible).toBe(false);
    expect(layerFrom<ImageLayer>(board, 'Photo').visible).toBe(false);
    expect(
      gapsOf(campaign, campaign.records[0], project.artboards[0]).map(
        ({ reason }) => reason,
      ),
    ).toEqual(['empty', 'file']);
  });

  it('updates the table and template, and keeps changes made by hand', async () => {
    let campaign = await make(
      project,
      [
        ['Title EN', 'Title FR', 'Price'],
        ['Mug', 'Tasse', '4'],
        ['Cup', 'Bol', '5'],
      ],
      (c) => ({ ...c, formats: [...c.formats, STORY] }),
    );
    expect(now(project).contentLocales).toEqual(['en', 'fr']);
    const [first, story] = campaignBoards(now(project), campaign.id);
    expect([story.width, story.height]).toEqual([1080, 1920]);
    const title = layerFrom<TextLayer>(first, 'Title').id;
    editProject(project.id, (draft) => {
      const board = draft.artboards.find(({ id }) => id === first.id)!;
      const layer = board.layers.find(({ id }) => id === title) as TextLayer;
      layer.text.fr = 'Belle tasse';
      layer.x += 40;
      // The template changes too.
      const source = draft.artboards[0].layers[0] as TextLayer;
      source.style.color = '#ff0000';
    });
    expect(
      editedParts(campaignBoards(now(project), campaign.id)[0]).map(
        ({ aspect }) => aspect,
      ),
    ).toEqual(['content', 'layout']);

    campaign = importRows(
      campaign,
      [
        ['Title EN', 'Title FR', 'Price'],
        ['Mug', 'Mug bleu', '6'],
        ['Cup', 'Bol', '5'],
        ['Jug', 'Pichet', '9'],
      ],
      true,
      now(project).artboards[0],
      ['en', 'fr'],
      names,
    );
    const plans = await refresh(project, campaign);
    expect(plans.map(({ status }) => status)).toEqual([
      'update',
      'update',
      'update',
      'update',
      'new',
      'new',
    ]);
    expect(plans[0].kept.map((k) => [k.aspect, k.conflict])).toEqual([
      ['content', true],
      ['layout', false],
    ]);
    const board = now(project).artboards.find(({ id }) => id === first.id)!;
    const layer = layerFrom<TextLayer>(board, 'Title');
    expect(layer.id).toBe(title);
    expect(layer.text).toEqual({ en: 'Mug', fr: 'Belle tasse' });
    expect(layer.style.color).toBe('#ff0000');
    expect(layer.x).toBe(120);
    expect(layerFrom<TextLayer>(board, 'Price').text.en).toBe('6');

    // Nothing left to do, and the choice to drop the change by hand works.
    const again = await planCampaign(now(project), only(project), new Map());
    expect(again.every(({ status }) => status === 'same')).toBe(true);
    await refresh(
      project,
      only(project),
      new Set([choiceKey(first.id, title, 'content')]),
    );
    expect(
      layerFrom<TextLayer>(
        now(project).artboards.find(({ id }) => id === first.id)!,
        'Title',
      ).text.fr,
    ).toBe('Mug bleu');
  });

  it('keeps deleted layers and posts away, and added layers in place', async () => {
    const campaign = await make(project, [
      ['Title', 'Price'],
      ['A', '1'],
      ['B', '2'],
    ]);
    const [a, b] = campaignBoards(now(project), campaign.id);
    const own = { ...structuredClone(a.layers[0]), id: 'own', name: 'Own' };
    const added = {
      ...structuredClone(now(project).artboards[0].layers[0]),
      id: 'New',
      name: 'New',
    };
    editProject(project.id, (draft) => {
      const board = draft.artboards.find(({ id }) => id === a.id)!;
      board.layers = [board.layers[0], own, board.layers[1]];
      draft.artboards = draft.artboards.filter(({ id }) => id !== b.id);
      const source = draft.artboards[0];
      source.layers.unshift(added);
    });
    const plans = await refresh(project, only(project));
    expect(plans.map(({ status }) => status)).toEqual(['update', 'deleted']);
    const after = now(project).artboards.find(({ id }) => id === a.id)!;
    expect(after.layers.map(({ name }) => name)).toEqual([
      'New',
      'Title',
      'Own',
      'Price',
    ]);
    expect(campaignBoards(now(project), campaign.id)).toHaveLength(1);
  });

  it('relinks one image across twelve posts and keeps a story crop', async () => {
    const formats = [
      STORY,
      { id: 'x-post', name: 'X', width: 1600, height: 900 },
    ];
    const rows = [
      ['Title', 'Photo'],
      ...'ABCD'.split('').map((n) => [n, 'mug.png']),
    ];
    const campaign = await make(project, rows, (c) => ({
      ...c,
      formats: [...c.formats, ...formats],
      records: c.records.map((record) => ({
        ...record,
        images: { [c.columns[1].id]: { assetId: 'mug' } },
      })),
    }));
    const boards = campaignBoards(now(project), campaign.id);
    expect(boards).toHaveLength(12);
    const story = boards.find((board) => board.campaign!.format === 'story')!;
    const crop = { x: 10, y: 20, w: 300, h: 400 };
    editProject(project.id, (draft) => {
      const board = draft.artboards.find(({ id }) => id === story.id)!;
      layerFrom<ImageLayer>(board as never, 'Photo').crop = crop;
    });
    const [fresh] = await relinkAssets(project.id, [
      {
        assetId: 'mug',
        blob: new Blob(['new'], { type: 'image/png' }),
        meta: { kind: 'raster', name: 'new.png', mimeType: 'image/png' },
      },
    ]);
    const after = campaignBoards(now(project), campaign.id);
    expect(
      after.map((board) => layerFrom<ImageLayer>(board, 'Photo').assetId),
    ).toEqual(Array(12).fill(fresh.id));
    // Relinking is not a change by hand; the crop is.
    expect(after.flatMap(editedParts).map(({ aspect }) => aspect)).toEqual([
      'crop',
    ]);
    const plans = await refresh(project, only(project));
    expect(plans.every(({ status }) => status === 'same')).toBe(true);
    // Another picture from the table still leaves the crop alone.
    await refresh(project, {
      ...only(project),
      records: only(project).records.map((record) => ({
        ...record,
        images: { [campaign.columns[1].id]: { assetId: 'cup' } },
      })),
    });
    const board = now(project).artboards.find(({ id }) => id === story.id)!;
    expect(layerFrom<ImageLayer>(board, 'Photo')).toMatchObject({
      assetId: 'cup',
      crop,
    });
  });

  it('never replaces a locked part', async () => {
    const campaign = await make(project, [
      ['Title', 'Price'],
      ['A', '1'],
    ]);
    const [board] = campaignBoards(now(project), campaign.id);
    const { id } = layerFrom<TextLayer>(board, 'Price');
    setCampaignLock(project.id, board.id, id, 'content', true);
    const column = campaign.columns[1].id;
    const next = {
      ...only(project),
      records: [
        {
          ...campaign.records[0],
          values: { ...campaign.records[0].values, [column]: '2' },
        },
      ],
    };
    await refresh(project, next, new Set([choiceKey(board.id, id, 'content')]));
    expect(
      layerFrom<TextLayer>(
        campaignBoards(now(project), campaign.id)[0],
        'Price',
      ).text.en,
    ).toBe('1');
  });

  it('does not take a copied language for a change by hand', async () => {
    const campaign = await make(project, [
      ['Title', 'Price'],
      ['A', '1'],
    ]);
    addContentLocale(project.id, 'de', { copyFrom: 'en' });
    expect(
      campaignBoards(now(project), campaign.id).flatMap(editedParts),
    ).toEqual([]);
  });
});

describe('campaigns in copies and backups', () => {
  it('still knows its posts after every file got a fresh id', async () => {
    const project = start();
    await make(
      project,
      [
        ['Title', 'Photo'],
        ['A', 'mug.png'],
      ],
      (c) => ({
        ...c,
        records: c.records.map((record) => ({
          ...record,
          images: { [c.columns[1].id]: { assetId: 'mug' } },
        })),
      }),
    );
    const copy = remapProjectAssetIds(now(project), new Map([['mug', 'new']]));
    const restored = safeImportProject(JSON.parse(JSON.stringify(copy)));
    if (!restored.ok) throw new Error(restored.error);
    const [campaign] = restored.project.campaigns!;
    expect(Object.values(campaign.records[0].images!)).toEqual([
      { assetId: 'new' },
    ]);
    const [board] = campaignBoards(restored.project, campaign.id);
    expect(editedParts(board)).toEqual([]);
    const plans = await planCampaign(restored.project, campaign, new Map());
    expect(plans.map(({ status }) => status)).toEqual(['same']);
  });
});

describe('campaign files', () => {
  const output: Output = {
    pattern: '{locale}/{product}-{format}',
    type: 'png',
    scale: 1,
    locales: ['en'],
  };

  it('makes names that are safe and unique on every system', async () => {
    const project = start();
    const rows = [
      ['Title'],
      ['Café'],
      ['CAFE\u0301'],
      ['a/b: c?'],
      ['CON'],
      ['..'],
      ['日本'],
    ];
    const campaign = await make(project, rows);
    const list = campaignFiles(now(project), campaign, {
      ...output,
      pattern: '{product}',
    });
    expect(list.map(({ name }) => name)).toEqual([
      'Café.png',
      'CAFÉ-2.png',
      'a-b- c.png',
      'CON_.png',
      'post.png',
      '日本.png',
    ]);
    expect(
      new TextEncoder().encode(safeSegment('é'.repeat(400))).length,
    ).toBeLessThanOrEqual(180);
  });

  it('stops 10 × 3 × 4 part way, resumes, and saves 120 different files', async () => {
    const project = start();
    const head = ['Title EN', 'Title FR', 'Title DE', 'Title ES'];
    const rows = [
      head,
      ...Array.from({ length: 10 }, (_, i) => head.map((h) => `${h} ${i % 5}`)),
    ];
    await make(project, rows, (c) => ({
      ...c,
      formats: [
        ...c.formats,
        STORY,
        { id: 'x-post', name: 'X', width: 1600, height: 900 },
      ],
    }));
    const settings = outputOf(now(project), only(project));
    const archives: Blob[] = [];
    let fail = true;
    const run = async (stopAt?: number) => {
      const campaign = only(project);
      const files = campaignFiles(now(project), campaign, settings);
      expect(files).toHaveLength(120);
      const tracked = await trackFiles(now(project), campaign, files, settings);
      const open = tracked.filter(({ state }) => state !== 'saved');
      const abort = new AbortController();
      let rendered = 0;
      const result = await exportCampaign({
        project: now(project),
        campaign,
        output: settings,
        files: tracked,
        only: new Set(open.map(({ file }) => file.key)),
        signal: abort.signal,
        partBytes: 4000,
        onResults: (results: FileResults) =>
          recordCampaignFiles(project.id, campaign.id, results),
        savePart: async (blob) => void archives.push(blob),
        renderFile: async (_project, { name }) => {
          if (rendered++ === stopAt) abort.abort();
          if (fail && rendered === 3) throw new Error('Out of memory');
          return { name, blob: new Blob([name.padEnd(100)]) };
        },
      });
      return { result, count: open.length };
    };
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const first = await run(50);
    expect(first.result).toMatchObject({ stopped: true });
    expect(first.result.failed).toHaveLength(1);
    fail = false;
    // An undo must not forget what was exported.
    editProject(project.id, (draft) => void (draft.name = 'x'), {
      undoable: true,
    });
    undoProject(project.id);
    const second = await run();
    expect(second.count).toBe(120 - 49);
    expect((await run().catch(() => null))?.count).toBe(0);
    spy.mockRestore();

    const saved = Object.values(only(project).files!);
    expect(saved).toHaveLength(120);
    expect(saved.every(({ status }) => status === 'saved')).toBe(true);
    expect(new Set(saved.map(({ name }) => name.toLowerCase())).size).toBe(120);
    // Every name is in exactly one archive's directory.
    const directory = await Promise.all(archives.map(listZip));
    const inside = directory.flat().filter((name) => name !== 'manifest.csv');
    expect(inside).toHaveLength(120);
    expect(new Set(inside).size).toBe(120);
    expect(directory.every((list) => list.at(-1) === 'manifest.csv')).toBe(
      true,
    );
  });

  it('flags files that an edit made out of date, in its language only', async () => {
    const project = start();
    await make(project, [
      ['Title EN', 'Title FR'],
      ['Mug', 'Tasse'],
    ]);
    const settings = outputOf(now(project), only(project));
    const track = async () =>
      trackFiles(
        now(project),
        only(project),
        campaignFiles(now(project), only(project), settings),
        settings,
      );
    recordCampaignFiles(
      project.id,
      only(project).id,
      Object.fromEntries(
        (await track()).map(({ file, revision }) => [
          file.key,
          { name: file.name, status: 'saved' as const, revision, at: '' },
        ]),
      ),
    );
    expect((await track()).map(({ state }) => state)).toEqual([
      'saved',
      'saved',
    ]);
    editProject(project.id, (draft) => {
      const board = draft.artboards.at(-1)!;
      layerFrom<TextLayer>(board as never, 'Title').text.fr = 'Bol';
      board.layers[0].name = 'Renamed';
    });
    expect((await track()).map(({ state }) => state)).toEqual([
      'saved',
      'stale',
    ]);
    // A refresh keeps what is known about the files.
    const { files } = only(project);
    await refresh(project, { ...only(project), name: 'Renamed' });
    expect(only(project)).toMatchObject({ name: 'Renamed', files });
  });
});

/** File names from the central directory of a ZIP. */
async function listZip(blob: Blob): Promise<string[]> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(bytes.buffer);
  const names: string[] = [];
  let at = view.getUint32(bytes.length - 6, true);
  while (view.getUint32(at, true) === 0x02014b50) {
    const length = view.getUint16(at + 28, true);
    names.push(
      new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + length)),
    );
    at +=
      46 +
      length +
      view.getUint16(at + 30, true) +
      view.getUint16(at + 32, true);
  }
  return names;
}
