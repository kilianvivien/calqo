import { afterEach, describe, expect, it, vi } from 'vitest';
import { assetStorage } from '@/lib/adapters';
import { createDefaultProject } from '@/lib/schema';
import { projectStore } from '@/lib/state/projectStore';
import {
  createAssetLayer,
  createListLayer,
  editSvgLayerText,
  importSvgFile,
  redoProject,
  undoProject,
} from '@/editor/commands/projectCommands';
import { prepareSvgImport } from '@/editor/assets/svgImport';
import { readSvgText, replaceSvgText } from '@/editor/assets/svgText';
import { exportArtboardHtmlLayout } from '@/editor/export/htmlLayoutExport';
import { exportArtboardSvg } from '@/editor/export/svgExport';
import * as imageAsset from '@/lib/utils/imageAsset';
import {
  extractSvgSize,
  recolorSvg,
  sanitizeSvg,
  XLINK_NS,
} from '@/lib/utils/svg';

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
       <image id="Title" x="20" y="30" width="50" height="20" display="none" href="data:image/png;base64,${png}"/>`,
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
        visible: false,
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

  it('keeps native image bounds in a mixed SVG and skips layers whose only image is unavailable', async () => {
    vi.spyOn(imageAsset, 'measureImageFile').mockResolvedValue({
      width: 1,
      height: 1,
    });
    const file = svg(
      `<g id="Vectors"><circle cx="20" cy="20" r="10"/></g>
       <image id="Photo" x="10" y="12" width="22" height="24" href="data:image/png;base64,${png}"/>
       <g id="Unavailable"><image href="https://example.com/image.png"/></g>
       <image id="Rotated" width="22" height="24" transform="rotate(10)" href="data:image/png;base64,${png}"/>`,
    );
    const { parts } = await prepareSvgImport(file, file.name);
    expect(parts.map((part) => [part.name, part.blob.type])).toEqual([
      ['Vectors', 'image/svg+xml'],
      ['Photo', 'image/png'],
      ['Rotated', 'image/svg+xml'],
    ]);
    expect(parts[1].frame).toEqual({ x: 10, y: 12, width: 22, height: 24 });
    const rotated = await parts[2].blob.text();
    expect(rotated).toContain('transform="rotate(10)"');
    expect(rotated).toContain(png);
  });

  it('uses the outer viewport for absolute sizes and derives missing dimensions from the viewBox', async () => {
    const file = svg(
      '<rect width="10" height="20"/>',
      "width='2in' viewBox='10,20,80,40'",
    );
    const { frame, parts } = await prepareSvgImport(file, file.name);
    expect(frame).toEqual({ x: 0, y: 0, width: 192, height: 96 });
    expect(extractSvgSize(await file.text())).toEqual({
      width: 192,
      height: 96,
    });
    expect(await parts[0].blob.text()).toContain('height="96"');
    expect(extractSvgSize('<svg><rect width="10" height="20"/></svg>')).toEqual(
      { width: 240, height: 240 },
    );
  });

  it('lets hidden vector layers be shown in Calqo while preserving nested visibility', async () => {
    const file = svg(
      '<g id="Shown"><rect width="15" height="15"/></g>' +
        '<g id="Hidden" display="none" style="display:none; opacity:0.6">' +
        '<rect width="30" height="30"/><circle r="10" display="none"/></g>' +
        '<g id="Override" display="none" style="display:inline"><circle r="5"/></g>',
    );
    const { parts } = await prepareSvgImport(file, file.name);
    expect(parts.map((part) => [part.name, part.hidden])).toEqual([
      ['Shown', false],
      ['Hidden', true],
      ['Override', false],
    ]);
    const markup = await parts[1].blob.text();
    const doc = new DOMParser().parseFromString(markup, 'image/svg+xml');
    const group = doc.querySelector<SVGGElement>('#Hidden');
    expect(group?.hasAttribute('display')).toBe(false);
    expect(group?.style.display).toBe('');
    expect(group?.style.opacity).toBe('0.6');
    expect(group?.querySelector('circle')?.getAttribute('display')).toBe(
      'none',
    );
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

  it('does not drop definitions stored inside a top-level group without visible artwork', async () => {
    const file = svg(
      '<g><defs><rect id="shape" width="10" height="10"/></defs></g><g><use href="#shape"/></g><g><circle r="3"/></g>',
    );
    const { parts } = await prepareSvgImport(file, file.name);
    expect(parts).toHaveLength(1);
    expect(await parts[0].blob.text()).toContain('id="shape"');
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

describe('SVG tint and export', () => {
  it('tints inline paints without rewriting IDs, text, or mask artwork', async () => {
    const file = svg(
      '<title>currentColor</title><defs><mask id="currentColor"><rect fill="white"/></mask></defs><rect fill="currentColor" style="stroke:blue !important" mask="url(#currentColor)"/>',
    );
    const markup = recolorSvg(await file.text(), '#cc2233');
    const root = new DOMParser().parseFromString(markup, 'image/svg+xml');
    expect(root.querySelector('title')?.textContent).toBe('currentColor');
    expect(root.querySelector('mask rect')?.getAttribute('fill')).toBe('white');
    const rect = root.querySelector<SVGRectElement>('rect[mask]');
    expect(rect?.getAttribute('mask')).toBe('url(#currentColor)');
    expect(rect?.getAttribute('fill')).toBe('#cc2233');
    expect(rect?.style.getPropertyValue('stroke')).toBe('rgb(204, 34, 51)');
    expect(rect?.style.getPropertyPriority('stroke')).toBe('important');
  });

  it('exports distinct colors for layers and markers that share a single SVG asset', async () => {
    const project = createDefaultProject();
    const [artboard] = project.artboards;
    const blob = svg('<path fill="#123456" d="M1 1h10v10Z"/>');
    const loadAsset = vi
      .spyOn(assetStorage, 'getAssetBlob')
      .mockResolvedValue(blob);
    const asset = {
      id: 'mark',
      kind: 'svg' as const,
      mimeType: blob.type,
      name: blob.name,
      storageKey: 'mark',
      createdAt: project.createdAt,
    };
    const marker = createListLayer(project, 0, 0);
    marker.marker = { kind: 'asset', assetId: asset.id, color: '#0000ff' };
    artboard.layers = [
      createAssetLayer(asset, 0, 0),
      createAssetLayer(asset, 360, 0, '#ff0000'),
      marker,
    ];
    const embeddedSvgs = (markup: string) =>
      [...markup.matchAll(/href="data:image\/svg\+xml;base64,([^"]+)"/g)].map(
        (match) => atob(match[1]),
      );
    const result = await exportArtboardSvg(artboard, 'en');
    const sources = [...new Set(embeddedSvgs(result.svg))];
    expect(sources).toHaveLength(3);
    expect(sources[0]).toContain('fill="#123456"');
    expect(sources[1]).toContain('fill="#ff0000"');
    expect(sources[2]).toContain('fill="#0000ff"');
    expect(loadAsset).toHaveBeenCalledTimes(1);

    artboard.layers.pop();
    const { html } = await exportArtboardHtmlLayout(artboard, 'en');
    const htmlSources = embeddedSvgs(html);
    expect(htmlSources).toHaveLength(2);
    expect(htmlSources[1]).toContain('fill="#ff0000"');
  });
});

describe('editing text in imported SVG layers', () => {
  const badge = svg(
    '<defs><path id="arc" d="M10 60 A40 40 0 0 1 90 60"/></defs>' +
      '<text id="Heading" fill="#11203F" font-family="Marianne, sans-serif" letter-spacing="3">' +
      '<textPath href="#arc" xlink:href="#arc" startOffset="50%">PAUL TEITGEN</textPath></text>' +
      '<text id="Caption" y="65">Promotion <tspan fill="red">INSP</tspan></text>' +
      '<circle id="Seal" cx="50" cy="50" r="40"/>',
  );

  it('edits text paths and styled spans without changing their geometry or interpreting markup', async () => {
    const markup = sanitizeSvg(await badge.text());
    expect(readSvgText(markup)).toEqual(['PAUL TEITGEN', 'Promotion ', 'INSP']);
    const edited = replaceSvgText(markup, [
      'PAUL <TEITGEN> & CO',
      'Promotion ',
      '2026',
    ]);
    expect(edited).not.toBeNull();
    const doc = new DOMParser().parseFromString(
      sanitizeSvg(edited!),
      'image/svg+xml',
    );
    const arc = doc.getElementById('arc');
    const heading = doc.getElementById('Heading');
    const textPath = heading?.getElementsByTagNameNS(
      doc.documentElement.namespaceURI,
      'textPath',
    )[0];
    expect(arc?.getAttribute('d')).toBe('M10 60 A40 40 0 0 1 90 60');
    expect(heading?.getAttribute('font-family')).toBe('Marianne, sans-serif');
    expect(heading?.getAttribute('letter-spacing')).toBe('3');
    expect(textPath?.getAttribute('href')).toBe('#arc');
    expect(textPath?.getAttribute('startOffset')).toBe('50%');
    expect(textPath?.textContent).toBe('PAUL <TEITGEN> & CO');
    expect(textPath?.children).toHaveLength(0);
    expect(doc.querySelector('tspan')?.getAttribute('fill')).toBe('red');
    expect(doc.querySelector('tspan')?.textContent).toBe('2026');
  });

  it('keeps edits on one layer when two layers share an SVG and supports undo', async () => {
    const project = createDefaultProject();
    const [artboard] = project.artboards;
    const original = {
      id: 'shared-svg',
      kind: 'svg' as const,
      mimeType: badge.type,
      name: badge.name,
      storageKey: 'shared-svg',
      createdAt: project.createdAt,
    };
    const layer = createAssetLayer(original, 25, 30, '#123456');
    const other = createAssetLayer(original, 0, 0);
    artboard.layers = [layer, other];
    project.assets = [original];
    projectStore.getState().upsertProject(project);
    vi.spyOn(assetStorage, 'getAssetBlob').mockResolvedValue(badge);
    const saveAsset = vi.spyOn(assetStorage, 'saveAsset');
    const current = () => projectStore.getState().projects[project.id];

    await editSvgLayerText(project.id, artboard.id, layer.id, original.id, [
      '',
      'Promotion ',
      'INSP',
    ]);
    const edited = await saveAsset.mock.calls[0][1].text();
    expect(readSvgText(edited)).toEqual(['', 'Promotion ', 'INSP']);
    expect(current().assets).toHaveLength(2);
    const replacement = current().assets[1];
    expect(current().artboards[0].layers).toEqual([
      { ...layer, assetId: replacement.id },
      other,
    ]);
    await expect(
      editSvgLayerText(project.id, artboard.id, layer.id, original.id, [
        'Stale',
      ]),
    ).rejects.toThrow('changed while editing');
    expect(saveAsset).toHaveBeenCalledTimes(1);
    undoProject(project.id);
    expect(current().artboards[0].layers).toEqual([layer, other]);
    redoProject(project.id);
    expect(current().artboards[0].layers[0]).toEqual({
      ...layer,
      assetId: replacement.id,
    });
  });
});
