import { describe, expect, it } from 'vitest';
import {
  MAX_STEPS,
  TEMPLATES,
  VOICES,
  applyEuclid,
  doubleTrack,
  defaultProject,
  emptyPattern,
  nextName,
  emptyTrack,
  euclid,
  fromTemplate,
  hitCount,
  normalizeProject,
  parseRow,
  rotate,
  setLength,
} from './pattern';

const row = (t: { steps: number[]; length: number }) => t.steps.slice(0, t.length).join('');

describe('rotate', () => {
  const track = { ...emptyTrack(8), steps: parseRow('X..x..o.') };

  it('moves hits later for positive amounts and wraps', () => {
    expect(row(rotate(track, 1))).toBe('03002001');
    expect(row(rotate(track, 3))).toBe('01030020');
  });

  it('moves hits earlier for negative amounts', () => {
    expect(row(rotate(track, -1))).toBe('00200103');
  });

  it('is undone by the opposite rotation and by a full turn', () => {
    expect(rotate(rotate(track, 5), -5)).toEqual(track);
    expect(rotate(track, 8)).toEqual(track);
  });

  it('leaves steps beyond the track length alone', () => {
    const t = { ...track, length: 4 };
    const r = rotate(t, 1);
    expect(row(r)).toBe('2300');
    expect(r.steps.slice(4)).toEqual(t.steps.slice(4));
  });
});

describe('doubleTrack', () => {
  it('copies the playing part into the next steps and doubles the length', () => {
    const t = doubleTrack({ ...emptyTrack(6), steps: parseRow('X.o.x.xxxx') });
    expect(t.length).toBe(12);
    expect(row(t)).toBe('301020301020');
  });

  it('leaves a track alone when the copy would not fit', () => {
    const t = { ...emptyTrack(33), steps: parseRow('x'.repeat(33)) };
    expect(doubleTrack(t)).toBe(t);
    expect(doubleTrack(setLength(t, 32)).length).toBe(64);
  });
});

describe('euclid', () => {
  const s = (hits: number, len: number) => euclid(hits, len).map((b) => (b ? 'x' : '.')).join('');

  it('spreads hits evenly', () => {
    expect(s(4, 16)).toBe('x...x...x...x...');
    expect(s(3, 8)).toBe('x..x..x.');
    expect(s(0, 4)).toBe('....');
    expect(s(9, 4)).toBe('xxxx');
  });

  it('always produces the requested number of hits', () => {
    for (let len = 1; len <= MAX_STEPS; len++) {
      for (let h = 0; h <= len; h++) expect(euclid(h, len).filter(Boolean).length).toBe(h);
    }
  });

  it('fills only the playing part of a track', () => {
    const t = applyEuclid(setLength(emptyTrack(), 12), 5);
    expect(hitCount(t)).toBe(5);
    expect(t.steps.slice(12).every((v) => v === 0)).toBe(true);
  });
});

describe('templates and loading', () => {
  it('builds a full pattern from every template', () => {
    for (const t of TEMPLATES) {
      const p = fromTemplate(t);
      expect(p.tracks).toHaveLength(VOICES.length);
      expect(p.tracks.every((tr) => tr.steps.length === MAX_STEPS)).toBe(true);
    }
  });

  it('round-trips a project through JSON', () => {
    const p = defaultProject();
    expect(normalizeProject(JSON.parse(JSON.stringify(p)))).toEqual(p);
  });

  it('turns old numbered slots into named patterns, dropping unused ones', () => {
    const blank = { tracks: [] };
    const used = { tracks: [{ steps: [2], length: 16 }] };
    const p = normalizeProject({ current: 5, patterns: [used, blank, blank, used, blank, blank, blank, blank] });
    expect(p.patterns.map((x) => x.name)).toEqual(['Pattern 1', 'Pattern 4', 'Pattern 6']);
    expect(p.current).toBe(2);
  });

  it('keeps named patterns even when empty', () => {
    const p = defaultProject();
    p.patterns.push(emptyPattern('Fill idea'));
    p.current = 1;
    expect(normalizeProject(JSON.parse(JSON.stringify(p)))).toEqual(p);
  });

  it('picks the first free default name', () => {
    expect(nextName([emptyPattern('Pattern 1'), emptyPattern('Pattern 3')])).toBe('Pattern 2');
  });

  it('repairs bad input', () => {
    const p = normalizeProject({ bpm: 9999, swing: -1, patterns: [{ tracks: [{ steps: [7, 'x'], length: 500 }] }] });
    expect(p.bpm).toBe(300);
    expect(p.swing).toBe(0);
    expect(p.patterns[0].tracks[0].length).toBe(MAX_STEPS);
    expect(p.patterns[0].tracks[0].steps.slice(0, 2)).toEqual([3, 0]);
    expect(normalizeProject(null)).toEqual(defaultProject());
  });
});
