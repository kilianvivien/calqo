import { afterEach, describe, expect, it, vi } from 'vitest';
import { assetStorage } from '@/lib/adapters';
import { createDefaultProject } from '@/lib/schema';
import { projectStore } from '@/lib/state/projectStore';
import {
  importSvgFile,
  redoProject,
  undoProject,
} from '@/editor/commands/projectCommands';
import { prepareSvgImport } from '@/editor/assets/svgImport';
import * as imageAsset from '@/lib/utils/imageAsset';
import { sanitizeSvg, XLINK_NS } from '@/lib/utils/svg';

const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgAAAiwBik+4nCEAAAAASUVORK5CYII=';

function svg(content: string, attributes = 'viewBox="0 0 100 80"'): File {
  return new File(
    [
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="${XLINK_NS}" ${attributes}>${content}</svg>`,
    ],
    'Layers.svg',
    { type: 'image/svg+xml' },
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  projectStore.setState({ projects: {}, saveState: {} });
});

describe('layered SVG import', () => {
  it('imports Pixelmator-style images at their own bounds and undoes them together', async () => {
    const saveAsset = vi.spyOn(assetStorage, 'saveAsset');
    vi.spyOn(imageAsset, 'measureImageFile').mockResolvedValue({
      width: 1,
      height: 1,
    });
    const project = createDefaultProject();
    project.artboards[0].width = 100;
    project.artboards[0].height = 100;
    projectStore.getState().upsertProject(project);
    const artboardId = project.artboards[0].id;
    const file = svg(
      `<image id="Background" x="10" y="20" width="100" height="80" xlink:href="data:image/png;base64, ${png}"/>
       <image id="Title" x="20" y="30" width="50" height="20" href="data:image/png;base64,${png}"/>`,
      'width="100" height="80" viewBox="10,20,100,80"',
    );
    const current = () => projectStore.getState().projects[project.id];

    await importSvgFile(project.id, artboardId, file);
    expect(current().artboards[0].layers).toMatchObject([
      {
        type: 'image',
        name: 'Background',
        x: 0,
        y: 10,
        w: 100,
        h: 80,
        fit: 'contain',
      },
      {
        type: 'image',
        name: 'Title',
        x: 10,
        y: 20,
        w: 50,
        h: 20,
        fit: 'contain',
      },
    ]);
    expect(current().assets).toHaveLength(2);
    expect(saveAsset.mock.calls.map(([, blob]) => blob.type)).toEqual([
      'image/png',
      'image/png',
    ]);
    undoProject(project.id);
    expect(current().artboards[0].layers).toEqual([]);
    expect(current().assets).toEqual([]);
    redoProject(project.id);
    expect(current().artboards[0].layers).toHaveLength(2);
  });

  it('preserves shared defs, the viewport and author labels in split vector groups', async () => {
    const file = svg(
      `<defs><linearGradient id="gradient"><stop stop-color="red"/></linearGradient></defs>
       <g id="first" inkscape:label="Foreground" transform="translate(6 7)">
         <rect id="square" width="15" height="15" fill="url(#gradient)"/>
         <use href="#square" x="30"/>
       </g>
       <g id="second"><path d="M1 1h10v10Z"/></g>`,
      'xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" viewBox="0 0 100 80"',
    );
    const { parts } = await prepareSvgImport(file, file.name);
    expect(parts.map((part) => part.name)).toEqual(['Foreground', 'second']);
    const markup = await parts[0].blob.text();
    expect(markup).toContain('viewBox="0 0 100 80"');
    expect(markup).toContain('id="gradient"');
    expect(markup).toContain('transform="translate(6 7)"');
    expect(markup).toContain('fill="url(#gradient)"');
    expect(markup).toContain('href="#square"');
    expect(markup).not.toContain('id="second"');
  });

  it('cleans up saved assets if a layered import fails before committing', async () => {
    const project = createDefaultProject();
    projectStore.getState().upsertProject(project);
    const saveOriginal = assetStorage.saveAsset;
    const saveAsset = vi
      .spyOn(assetStorage, 'saveAsset')
      .mockImplementationOnce(saveOriginal)
      .mockRejectedValueOnce(new Error('Storage unavailable'));
    const file = svg(
      '<g><rect width="10" height="10"/></g><g><circle r="3"/></g>',
    );

    await expect(
      importSvgFile(project.id, project.artboards[0].id, file),
    ).rejects.toThrow('Storage unavailable');
    const saved = await saveAsset.mock.results[0].value;
    expect(await assetStorage.getAssetMeta(saved.id)).toBeNull();
    expect(projectStore.getState().projects[project.id]).toEqual(project);
  });

  it('retains the composition when layers depend on each other', async () => {
    const file = svg(
      '<g id="shape"><rect width="10" height="10"/></g><g><use href="#shape"/></g>',
    );
    const { parts } = await prepareSvgImport(file, file.name);
    expect(parts).toHaveLength(1);
    expect(await parts[0].blob.text()).toContain('href="#shape"');
  });

  it('keeps only safe raster image data in sanitized SVG assets', async () => {
    const file = svg(
      `<image id="local" xlink:href="data:image/png;base64, ${png}"/>
       <image id="remote" href="https://example.com/image.png"/>
       <image id="vector" href="data:image/svg+xml;base64,${png}"/>
       <image id="wrong-type" href="data:image/jpeg;base64,${png}"/>
       <use id="wrong-element" href="data:image/png;base64,${png}"/>`,
    );
    const clean = new DOMParser().parseFromString(
      sanitizeSvg(await file.text()),
      'image/svg+xml',
    );
    expect(
      clean.getElementById('local')?.getAttributeNS(XLINK_NS, 'href'),
    ).toBe(`data:image/png;base64,${png}`);
    for (const id of ['remote', 'vector', 'wrong-type', 'wrong-element']) {
      expect(clean.getElementById(id)?.hasAttribute('href')).toBe(false);
    }

    const externalOnly = svg('<image href="https://example.com/image.png"/>');
    await expect(
      prepareSvgImport(externalOnly, externalOnly.name),
    ).rejects.toThrow('no importable artwork');
  });
});
