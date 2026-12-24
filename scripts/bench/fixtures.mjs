// Writes the seeded benchmark documents as `.calqo` files plus a manifest of
// their dimensions, decoded pixels, checksums and font version.
//
//   node scripts/bench/fixtures.mjs <output folder>
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import {
  buildFixture,
  FIXTURE_IDS,
  FIXTURE_VERSION,
  seededRandom,
} from '../../src/bench/fixtures.ts';

const sha256 = (data) => createHash('sha256').update(data).digest('hex');

function pngChunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

/** RGB pixels: two-way gradient with seeded grain. */
export function photoPixels({ width, height, seed, grain: share }) {
  const random = seededRandom(seed);
  const tint = [random(), random(), random()].map((v) => 40 + v * 120);
  // A 64 KiB tile of grain read at a random offset per row looks like noise
  // and is far cheaper than one random call per sample.
  const grain = new Uint8Array(65536);
  for (let i = 0; i < grain.length; i++) grain[i] = random() < share ? 1 : 0;
  const pixels = Buffer.alloc(width * height * 3);
  let at = 0;
  for (let y = 0; y < height; y++) {
    let g = Math.floor(random() * grain.length);
    const down = (y / height) * 60;
    for (let x = 0; x < width; x++) {
      const light = down + (x / width) * 30;
      for (let c = 0; c < 3; c++)
        pixels[at++] = tint[c] + light + grain[g++ & 65535];
    }
  }
  return pixels;
}

export function photoPng({ width, height }, pixels) {
  const stride = width * 3;
  const rows = Buffer.alloc((stride + 1) * height); // filter byte 0 per row
  for (let y = 0; y < height; y++)
    pixels.copy(rows, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(rows, { level: 1 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

export function writeFixtures(outDir) {
  mkdirSync(outDir, { recursive: true });
  const inter = JSON.parse(
    readFileSync(
      new URL(
        '../../node_modules/@fontsource/inter/package.json',
        import.meta.url,
      ),
      'utf8',
    ),
  );
  const manifest = {
    version: FIXTURE_VERSION,
    fonts: { Inter: `@fontsource/inter ${inter.version}` },
    fixtures: {},
  };
  for (const id of FIXTURE_IDS) {
    const { project, photos } = buildFixture(id);
    const pictures = photos.map((photo) => {
      const pixels = photoPixels(photo);
      return {
        photo,
        png: photoPng(photo, pixels),
        pixelSha256: sha256(pixels).slice(0, 16),
      };
    });
    const text = JSON.stringify({
      kind: 'calqo.project',
      formatVersion: 1,
      project,
      assets: pictures.map(({ photo, png }) => ({
        id: photo.id,
        name: `${photo.id}.png`,
        mimeType: 'image/png',
        dataUrl: `data:image/png;base64,${png.toString('base64')}`,
      })),
    });
    writeFileSync(join(outDir, `${id}.calqo`), text);
    manifest.fixtures[id] = {
      fileBytes: Buffer.byteLength(text),
      documentSha256: sha256(JSON.stringify(project)),
      artboards: project.artboards.length,
      artboardSize: [project.artboards[0].width, project.artboards[0].height],
      layers: project.artboards.reduce((n, a) => n + a.layers.length, 0),
      locales: project.contentLocales.length,
      photos: photos.map(({ id, width, height }) => ({ id, width, height })),
      decodedPixels: photos.reduce((n, p) => n + p.width * p.height, 0),
      pixelSha256: pictures.map((picture) => picture.pixelSha256),
    };
  }
  writeFileSync(
    join(outDir, 'manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  return manifest;
}

if (process.argv[1]?.endsWith('fixtures.mjs')) {
  const outDir = process.argv[2];
  if (!outDir) {
    console.error('Usage: node scripts/bench/fixtures.mjs <output folder>');
    process.exit(1);
  }
  console.log(JSON.stringify(writeFixtures(outDir), null, 2));
}
