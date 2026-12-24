import { afterEach, describe, expect, it } from 'vitest';
import { buildFixture, FIXTURE_IDS, seededRandom } from '@/bench/fixtures';
import { compileClip } from '@/editor/animation/compiler';
import {
  resetStageTimings,
  stageTimings,
  timeStage,
  timeStageSync,
} from '@/lib/diagnostics/stageTimings';
import { safeImportProject } from '@/lib/schema';

describe('benchmark fixtures', () => {
  it('are identical on every run and open without changes', () => {
    for (const id of FIXTURE_IDS) {
      const { project } = buildFixture(id);
      expect(buildFixture(id).project).toEqual(project);
      const imported = safeImportProject(JSON.parse(JSON.stringify(project)));
      expect(imported.ok, id).toBe(true);
    }
  });

  it('match the sizes the 1.3.0 plan asks for', () => {
    const [poster, vectors, photos, animation, campaign] = FIXTURE_IDS.map(
      (id) => buildFixture(id),
    );
    expect(poster.project.artboards[0]).toMatchObject({ width: 1080, height: 1350 });
    expect(poster.project.artboards[0].layers).toHaveLength(150);
    expect(vectors.project.artboards[0].layers).toHaveLength(1000);
    expect(photos.photos.every((p) => p.width * p.height === 24_000_000)).toBe(true);
    expect(animation.project.artboards[0].timing?.duration).toBe(10_000);
    expect(
      campaign.project.artboards.length * campaign.project.contentLocales.length,
    ).toBe(120);
  });

  it('compiles the animation fixture without issues', () => {
    const { project } = buildFixture('animation');
    const { issues } = compileClip({
      projectId: project.id,
      artboard: project.artboards[0],
      locale: 'en',
      fps: 30,
    });
    expect(issues).toEqual([]);
  });

  it('uses a generator with a fixed sequence', () => {
    const random = seededRandom(1);
    expect([random(), random()].map((n) => n.toFixed(6))).toEqual([
      '0.627074',
      '0.002736',
    ]);
  });
});

describe('stage timings', () => {
  afterEach(resetStageTimings);

  it('keeps durations only, including for failed steps', async () => {
    expect(timeStageSync('validate', () => 'secret headline')).toBe(
      'secret headline',
    );
    await expect(
      timeStage('decode', () => Promise.reject(new Error('/private/path'))),
    ).rejects.toThrow();
    const timings = stageTimings();
    expect(timings.validate?.count).toBe(1);
    expect(timings.decode?.count).toBe(1);
    expect(JSON.stringify(timings)).not.toMatch(/secret|private/);
  });
});
