// Runs the benchmark build in Chrome and writes one JSON file with the results.
// Build first with `pnpm bench:build`. See docs/performance/README.md.
//
//   pnpm bench                          quick check, all fixtures
//   pnpm bench --full                   recorded baseline: five cold opens each
//   pnpm bench poster vectors           only these fixtures
//   pnpm bench --core                   Rust core against TypeScript
//   pnpm bench --renderer               WebGPU prototype against Konva
//   pnpm bench --update-references      rewrite the reference renders
//   --chrome <path>  --headed  --out <file>
import { execFile, execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { arch, cpus, release, tmpdir, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify, parseArgs } from 'node:util';
import { chromium } from '@playwright/test';
import { preview } from 'vite';
import { FIXTURE_IDS } from '../../src/bench/fixtures.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const REFERENCES = join(root, 'docs/performance/references');
const REFERENCE_WIDTH = 480;
/** Font smoothing differs between systems; a missing layer is far above this. */
const REFERENCE_TOLERANCE = 3;

const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    full: { type: 'boolean', default: false },
    headed: { type: 'boolean', default: false },
    core: { type: 'boolean', default: false },
    renderer: { type: 'boolean', default: false },
    'update-references': { type: 'boolean', default: false },
    chrome: { type: 'string' },
    out: { type: 'string' },
  },
});
const ids = flags.core || flags.renderer
  ? []
  : positionals.length
    ? positionals
    : [...FIXTURE_IDS];
const unknown = ids.filter((id) => !FIXTURE_IDS.includes(id));
if (unknown.length) {
  console.error(`Unknown fixture: ${unknown.join(', ')}`);
  process.exit(1);
}
if (!existsSync(join(root, 'dist-bench/bench/manifest.json'))) {
  console.error('No benchmark build. Run `pnpm bench:build` first.');
  process.exit(1);
}

const run = promisify(execFile);

/** Resident memory of one browser and its child processes. */
async function residentBytes(profile) {
  const { stdout } = await run('ps', ['-axo', 'pid=,ppid=,rss=,args='], {
    maxBuffer: 32 * 1024 * 1024,
  });
  const rows = stdout
    .trim()
    .split('\n')
    .map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/))
    .filter(Boolean)
    .map(([, pid, ppid, rss, args]) => ({ pid, ppid, rss: +rss * 1024, args }));
  const family = new Set(
    rows.filter((row) => row.args.includes(profile)).map((row) => row.pid),
  );
  let grew = true;
  while (grew) {
    grew = false;
    for (const row of rows)
      if (!family.has(row.pid) && family.has(row.ppid)) {
        family.add(row.pid);
        grew = true;
      }
  }
  return rows.reduce((n, row) => (family.has(row.pid) ? n + row.rss : n), 0);
}

const server = await preview({
  root,
  build: { outDir: 'dist-bench' },
  preview: { port: 4179, strictPort: true },
  logLevel: 'warn',
});
const origin = 'http://localhost:4179';

/** A new profile per page load, so every open is cold for the app's caches. */
async function withPage(task) {
  const profile = mkdtempSync(join(tmpdir(), 'calqo-bench-'));
  const context = await chromium.launchPersistentContext(profile, {
    headless: !flags.headed,
    ...(flags.chrome
      ? { executablePath: flags.chrome }
      : { channel: 'chrome' }),
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    serviceWorkers: 'block',
    // `gc` for the memory check, and precise heap sizes instead of rounded ones.
    args: [
      '--js-flags=--expose-gc',
      '--enable-precise-memory-info',
      // Linux containers have no GPU, so WebGPU runs on the CPU there. That can
      // compare pictures, but says nothing about speed.
      ...(flags.renderer && process.platform === 'linux'
        ? [
            '--enable-unsafe-webgpu',
            '--use-webgpu-adapter=swiftshader',
            '--enable-features=Vulkan',
            '--use-angle=vulkan',
            '--use-vulkan=swiftshader',
          ]
        : []),
    ],
  });
  let peak = 0;
  let sampling = true;
  const sampler = (async () => {
    while (sampling) {
      peak = Math.max(peak, await residentBytes(profile).catch(() => 0));
      await new Promise((done) => setTimeout(done, 250));
    }
  })();
  try {
    await context.addInitScript(() =>
      localStorage.setItem('calqo-welcome-seen', '1'),
    );
    const page = await context.newPage();
    page.setDefaultTimeout(0);
    await page.goto(`${origin}/?bench`);
    await page.waitForFunction(() => window.calqoBench);
    const value = await task(page);
    return { value, version: context.browser()?.version(), peak: () => peak };
  } finally {
    sampling = false;
    await sampler;
    await context.close();
    rmSync(profile, { recursive: true, force: true });
  }
}

const median = (values) =>
  [...values].sort((a, b) => a - b)[Math.ceil(values.length / 2) - 1];
const git = (...args) => {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
};

const report = {
  app: JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version,
  commit: git('rev-parse', '--short', 'HEAD'),
  uncommittedChanges: Boolean(git('status', '--porcelain')),
  date: new Date().toISOString(),
  mode: flags.full ? 'full' : 'quick',
  machine: {
    os: `${process.platform} ${release()}`,
    arch: arch(),
    cpu: cpus()[0]?.model,
    cores: cpus().length,
    memoryGb: Math.round(totalmem() / 1024 ** 3),
    headless: !flags.headed,
  },
  manifest: JSON.parse(
    readFileSync(join(root, 'dist-bench/bench/manifest.json'), 'utf8'),
  ),
  results: {},
};

let failed = false;
try {
  if (flags.core) {
    const { value, version } = await withPage((page) =>
      page.evaluate(() => window.calqoBench.core()),
    );
    report.browser = version;
    report.core = value;
    console.log(JSON.stringify(value, null, 2));
  }
  if (flags.renderer) {
    const { value, version } = await withPage((page) =>
      page.evaluate(() => window.calqoBench.renderer()),
    );
    report.browser = version;
    report.renderer = value;
    console.log(JSON.stringify(value, null, 2));
    failed = !value.passed;
  }
  for (const id of ids) {
    if (flags['update-references']) {
      const { value } = await withPage((page) =>
        page.evaluate(
          ([fixture, width]) => window.calqoBench.reference(fixture, width),
          [id, REFERENCE_WIDTH],
        ),
      );
      mkdirSync(REFERENCES, { recursive: true });
      writeFileSync(
        join(REFERENCES, `${id}.png`),
        Buffer.from(value.split(',')[1], 'base64'),
      );
      console.log(`${id}: reference written`);
      continue;
    }

    const opens = [];
    const launches = [];
    for (let i = 0; i < (flags.full ? 4 : 0); i++) {
      const { value } = await withPage((page) =>
        page.evaluate((fixture) => window.calqoBench.open(fixture), id),
      );
      opens.push(value.open);
      launches.push(value.launchMs);
    }
    const main = await withPage(async (page) => {
      const result = await page.evaluate(
        ([fixture, full]) =>
          window.calqoBench.run(
            fixture,
            full ? window.calqoBench.FULL : window.calqoBench.QUICK,
          ),
        [id, flags.full],
      );
      return result;
    });
    const result = main.value;
    opens.push(result.open);
    launches.push(result.launchMs);
    result.coldOpens = {
      count: opens.length,
      previewMs: median(opens.map((open) => open.previewMs)),
      editableMs: median(opens.map((open) => open.editableMs)),
      launchMs: median(launches),
    };
    result.memory.peakResidentBytes = main.peak();
    report.browser = main.version;

    const file = join(REFERENCES, `${id}.png`);
    if (existsSync(file)) {
      const expected = `data:image/png;base64,${readFileSync(file, 'base64')}`;
      const { value: difference } = await withPage((page) =>
        page.evaluate(
          async ([fixture, width, reference]) =>
            window.calqoBench.pixelDifference(
              await window.calqoBench.reference(fixture, width),
              reference,
            ),
          [id, REFERENCE_WIDTH, expected],
        ),
      );
      result.referenceDifference = difference;
      if (difference > REFERENCE_TOLERANCE) {
        failed = true;
        console.error(
          `${id}: render differs from its reference (${difference})`,
        );
      }
    }
    report.results[id] = result;

    const { timings: t } = result;
    const mb = (bytes) => Math.round(bytes / 1024 ** 2);
    console.log(
      `${id}: launch ${result.coldOpens.launchMs} · preview ${result.coldOpens.previewMs} · editable ${result.coldOpens.editableMs} ms\n` +
        `  p95 ms: drag ${t.dragInputToPaint.p95} · pan ${t.panFrame.p95} · zoom ${t.zoomFrame.p95} · type ${t.typeInputToPaint.p95} · edit ${t.editToPaint.p95} · undo ${t.undoToPaint.p95} · redo ${t.redoToPaint.p95}\n` +
        `  save ${result.saveMs} ms · ${result.exportPng.filesPerMinute} PNG/min` +
        (result.playback
          ? ` · playback ${result.playback.fps} fps, p95 ${result.playback.frames.p95} ms`
          : '') +
        ` · peak ${mb(result.memory.peakResidentBytes)} MB · retained photos ${result.memory.retainedDecodedBytes?.map(mb).join('/')} MB · reference diff ${result.referenceDifference ?? 'none'}`,
    );
  }
} finally {
  await server.close();
}

if (!flags['update-references']) {
  const out = resolve(
    root,
    flags.out ?? `bench-results/${report.date.replace(/[:.]/g, '-')}.json`,
  );
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`Saved ${out}`);
}
process.exit(failed ? 1 : 0);
