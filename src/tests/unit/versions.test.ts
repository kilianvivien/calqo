import { describe, expect, it } from 'vitest';
import { PlaybackClock } from '@/app/playback/playbackClock';
import { compareBoards } from '@/editor/versions/versionService';
import { createDefaultProject, type CalqoProject } from '@/lib/schema';

describe('comparing a version', () => {
  it('tells same, changed, added and removed artboards apart', () => {
    const then: CalqoProject = createDefaultProject({ name: 'Poster' });
    const [first] = then.artboards;
    then.artboards = ['a', 'b', 'gone'].map((id) => ({ ...first, id }));
    const now = structuredClone(then);
    now.artboards[1].name = 'Other';
    now.artboards[2].id = 'new';
    expect(
      compareBoards(then, now).map(({ id, change }) => [id, change]),
    ).toEqual([
      ['a', 'same'],
      ['b', 'changed'],
      ['new', 'added'],
      ['gone', 'removed'],
    ]);
  });
});

describe('the clock of the playback window', () => {
  it('follows the editor, and loops alone when the editor rests', () => {
    let now = 0;
    const clock = new PlaybackClock(() => now);
    now = 1200;
    expect(clock.board(1000)).toBe(200);
    clock.follow({ status: 'paused', timeMs: 640, loop: null });
    now = 5000;
    expect(clock.board(1000)).toBe(640);
    clock.follow({ status: 'playing', timeMs: 640, loop: null });
    now = 5100;
    expect(clock.board(1000)).toBe(740);
    clock.follow({ status: 'idle', timeMs: 0, loop: null });
    expect(clock.board(1000)).toBe(0);
    now = 5300;
    clock.toggle(1000);
    now = 9000;
    expect(clock.board(1000)).toBe(200);
  });
});
