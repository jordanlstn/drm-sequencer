import { describe, expect, it } from 'vitest';
import {
  MAX_STEPS,
  TEMPLATES,
  VOICES,
  applyEuclid,
  doubleTrack,
  defaultProject,
  diceTrack,
  ducked,
  playPattern,
  playTrack,
  randomFollows,
  makeVersion,
  makeVersions,
  switchVersion,
  dropVersions,
  sourceTracks,
  varyEndings,
  emptyPattern,
  nextName,
  emptyTrack,
  euclid,
  fromTemplate,
  hitCount,
  isFollower,
  leadsTo,
  resolveTracks,
  shiftTrack,
  writeIn,
  normalizeProject,
  parseRow,
  played,
  rotate,
  setLength,
  type Track,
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

describe('played (density)', () => {
  const track = { ...emptyTrack(16), steps: parseRow('X.o.x.o.x.o.x.oo') };
  const at = (d: number) => played(track, d).join('');

  it('plays the track as written at 1 and nothing at 0', () => {
    expect(at(1)).toBe(row(track));
    expect(at(0)).toBe('0'.repeat(16));
  });

  it('drops ghosts first and the accent last when thinning', () => {
    expect(at(0.45)).toBe('3000200020002000');
    expect(at(0.1)).toBe('3000000000000000');
  });

  it('only ever removes hits below 1 and only ever adds ghosts above 1', () => {
    let prev = at(0);
    for (let d = 0.05; d <= 2.001; d += 0.05) {
      const now = at(d);
      [...now].forEach((c, i) => {
        if (prev[i] !== '0') expect(c).toBe(prev[i]);
        if (c !== '0' && row(track)[i] === '0') expect(c).toBe('1');
      });
      prev = now;
    }
    expect([...at(2)].filter((c) => c !== '0').length).toBe(9 + 4);
  });

  it('adds kick ghosts on off-beats, away from the written hits', () => {
    const kick = { ...emptyTrack(16), steps: parseRow('x...x...x...x...') };
    expect(played(kick, 2, 0).join('')).toBe('2000201020102010');
    expect(played(kick, 1.4, 0).join('')).toBe('2000200020102000');
  });

  it('fills closed hats towards 16ths but keeps open hats sparse', () => {
    const hat = { ...emptyTrack(16), steps: parseRow('..x...x...x...x.') };
    const count = (voice: number) => played(hat, 2, voice).filter(Boolean).length;
    expect(count(5)).toBe(4 + 7);
    expect(count(6)).toBe(4 + 3);
  });

  it('never adds to an empty track', () => {
    for (let v = -1; v < VOICES.length; v++) expect(played(emptyTrack(), 2, v).every((x) => x === 0)).toBe(true);
  });

  it('leaves the written steps untouched', () => {
    const before = track.steps.slice();
    played(track, 0.3);
    played(track, 1.8);
    expect(track.steps).toEqual(before);
  });
});

describe('density modes, reshuffle and ducking', () => {
  const kick = { ...emptyTrack(16), steps: parseRow('x...x...x...x...') };

  it('echo repeats hits 3 steps later, then 6', () => {
    expect(played({ ...kick, mode: 'echo' }, 1.5, 0).join('')).toBe('2001200120012001');
    expect(played({ ...kick, mode: 'echo' }, 2, 0).join('')).toBe('2011201120112011');
  });

  it('echo distance is adjustable', () => {
    const one = { ...emptyTrack(16), steps: parseRow('x'), mode: 'echo' as const };
    expect(played({ ...one, echo: 2 }, 2).join('')).toBe('2010100000000000');
    expect(played({ ...one, echo: 5 }, 2).join('')).toBe('2000010000100000');
    expect(played({ ...one, echo: 5 }, 1.5).join('')).toBe('2000010000000000');
  });

  it('rolls repeat existing hits without adding steps', () => {
    const p = playTrack({ ...kick, mode: 'rolls' }, 2, 0);
    expect(p.levels.join('')).toBe(row(kick));
    expect(p.rolls.filter((r) => r > 1).sort()).toEqual([2, 3]);
    expect(p.rolls[0]).toBe(1); // the downbeat is the last to roll
  });

  it('accents raise hits a level and add nothing', () => {
    const t = { ...emptyTrack(8), steps: parseRow('X.o.x...'), mode: 'accents' as const };
    expect(played(t, 2).join('')).toBe('30203000');
  });

  it('"nothing" leaves the right half of the slider inert', () => {
    expect(played({ ...kick, mode: 'off' }, 2, 0).join('')).toBe(row(kick));
  });

  it('reshuffling is repeatable and still only adds or only removes', () => {
    const hat = { ...emptyTrack(16), steps: parseRow('x.xox.x.x.xox.x.'), seed: 4242 };
    expect(played(hat, 1.6, 5)).toEqual(played(hat, 1.6, 5));
    const thin = played(hat, 0.5, 5);
    thin.forEach((v, i) => expect(v === 0 || v === hat.steps[i]).toBe(true));
    played(hat, 1.6, 5).forEach((v, i) => expect(hat.steps[i] ? v : v <= 1).toBeTruthy());
  });

  it('a track steps aside when the track it ducks for plays', () => {
    const p = emptyPattern();
    p.tracks[0] = kick;
    p.tracks[1] = { ...emptyTrack(16), steps: parseRow('xxxxxxxxxxxxxxxx'), duck: [0] };
    const plays = playPattern(p);
    expect([0, 1, 4, 5].map((s) => ducked(resolveTracks(p), plays, 1, s))).toEqual([true, false, true, false]);
    expect(ducked(resolveTracks(p), plays, 0, 0)).toBe(false);
    p.tracks[0] = { ...kick, mute: true };
    expect(ducked(resolveTracks(p), playPattern(p), 1, 0)).toBe(false);
  });

  it('a track can step aside for several others', () => {
    const p = emptyPattern();
    p.tracks[0] = { ...p.tracks[0], steps: parseRow('x...') };
    p.tracks[4] = { ...p.tracks[4], steps: parseRow('..x.') };
    p.tracks[5] = { ...p.tracks[5], steps: parseRow('xxxx'), duck: [0, 4] };
    const tracks = resolveTracks(p);
    expect([0, 1, 2, 3].map((s) => ducked(tracks, playPattern(p), 5, s))).toEqual([true, false, true, false]);
  });

  it('reads the single step-aside track that older projects saved', () => {
    const p = JSON.parse(JSON.stringify(defaultProject()));
    p.patterns[0].tracks[1].duck = 0;
    p.patterns[0].tracks[2].duck = -1;
    p.patterns[0].tracks[3].duck = [4, 3, 4, 99, 0];
    const tracks = normalizeProject(p).patterns[0].tracks;
    expect(tracks[1].duck).toEqual([0]);
    expect(tracks[2].duck).toEqual([]);
    expect(tracks[3].duck).toEqual([0, 4]);
  });

  it('ducking follows what density makes the other track play', () => {
    const p = emptyPattern();
    p.tracks[0] = { ...kick, density: 0 };
    p.tracks[1] = { ...emptyTrack(16), steps: parseRow('x'), duck: [0] };
    expect(ducked(resolveTracks(p), playPattern(p), 1, 0)).toBe(false);
  });
});

describe('mother patterns', () => {
  const make = () => {
    const p = emptyPattern();
    p.tracks[0] = { ...p.tracks[0], steps: parseRow('X..x..x.'), length: 8 };
    p.tracks[1] = { ...p.tracks[1], steps: parseRow('xxxxxxxxxxxxxxxx'), follow: 0, offset: 2, density: 1 };
    return p;
  };

  it('a follower plays its mother, later by its offset, and keeps its own settings', () => {
    const p = make();
    p.tracks[1].mute = true;
    const [kick, drum] = resolveTracks(p);
    expect(row(kick)).toBe('30020020');
    expect(row(drum)).toBe('20300200');
    expect(drum.length).toBe(8);
    expect(drum.mute).toBe(true);
    expect(p.tracks[1].steps.slice(0, 4)).toEqual([2, 2, 2, 2]); // its own steps are untouched
  });

  it('changes with the mother and with density on top', () => {
    const p = make();
    p.tracks[0] = shiftTrack(p, 0, 1);
    expect(row(resolveTracks(p)[1])).toBe('02030020');
    p.tracks[1].density = 0;
    expect(playPattern(p)[1].levels.every((v) => v === 0)).toBe(true);
    expect(playPattern(p)[0].levels.some((v) => v > 0)).toBe(true);
  });

  it('shifting a follower moves its offset and wraps at the mother length', () => {
    const p = make();
    p.tracks[1] = shiftTrack(p, 1, -3);
    expect(p.tracks[1].offset).toBe(7);
    p.tracks[1] = shiftTrack(p, 1, 2);
    expect(p.tracks[1].offset).toBe(1);
  });

  it('followers of followers work, and loops do not hang', () => {
    const p = make();
    p.tracks[2] = { ...p.tracks[2], follow: 1, offset: 1 };
    expect(row(resolveTracks(p)[2])).toBe('02030020');
    expect(leadsTo(p, 2, 0)).toBe(true);
    expect(leadsTo(p, 0, 2)).toBe(false);
    p.tracks[0] = { ...p.tracks[0], follow: 2 };
    expect(resolveTracks(p)).toHaveLength(VOICES.length);
  });

  it('survives saving, and drops a track following itself', () => {
    const p = defaultProject();
    p.patterns[0].tracks[3] = { ...p.patterns[0].tracks[3], follow: 0, offset: 5 };
    expect(normalizeProject(JSON.parse(JSON.stringify(p)))).toEqual(p);
    p.patterns[0].tracks[3].follow = 3;
    expect(normalizeProject(JSON.parse(JSON.stringify(p))).patterns[0].tracks[3].follow).toBe(-1);
  });
});

describe('writeIn', () => {
  it('turns what density plays into written steps, leaving steps past the length alone', () => {
    const t = { ...emptyTrack(16, 0), steps: parseRow('x...x...x...x...xx') };
    expect(row(writeIn(t, 2, 0))).toBe('2000201020102010');
    expect(row(writeIn(t, 0.5, 0))).toBe(played(t, 0.5, 0).join(''));
    expect(writeIn(t, 2, 0).steps.slice(16, 18)).toEqual([2, 2]);
    expect(row(t)).toBe('2000200020002000');
  });

  it('then sounds the same with the slider back at centre', () => {
    const t = { ...emptyTrack(16, 5), steps: parseRow('x.xox.x.x.xox.x.'), mode: 'echo' as const };
    for (const d of [0.3, 0.8, 1.4, 2]) expect(played(writeIn(t, d, 5), 1, 5)).toEqual(played(t, d, 5));
  });
});

describe('randomFollows', () => {
  // a small repeatable random source
  const seeded = (seed: number) => () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const base = () => fromTemplate(TEMPLATES[0]);

  it('always leaves a mother with hits, and never chains or loops', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const p = base();
      p.tracks = randomFollows(p, seeded(seed));
      const followers = p.tracks.filter((t, i) => isFollower(t, i));
      expect(p.tracks.some((t, i) => !isFollower(t, i) && hitCount(t) > 0)).toBe(true);
      for (const f of followers) {
        const mother = p.tracks[f.follow];
        expect(mother.follow).toBe(-1);
        expect(hitCount(mother)).toBeGreaterThan(0);
        expect(f.offset).toBeGreaterThanOrEqual(1);
        expect(f.offset).toBeLessThan(mother.length);
      }
    }
  });

  it('actually links some tracks, differently for different rolls', () => {
    const links = (seed: number) => {
      const p = base();
      return randomFollows(p, seeded(seed)).map((t) => `${t.follow}:${t.follow < 0 ? 0 : t.offset}`).join(' ');
    };
    expect(links(1)).toMatch(/[0-7]:/);
    expect(new Set([1, 2, 3, 4, 5].map(links)).size).toBeGreaterThan(1);
  });

  it('leaves locked tracks alone', () => {
    const p = base();
    p.tracks[0] = { ...p.tracks[0], lock: true };
    p.tracks[3] = { ...p.tracks[3], lock: true, follow: 0, offset: 5 };
    for (let seed = 1; seed <= 50; seed++) {
      const out = randomFollows(p, seeded(seed));
      expect(out[0]).toBe(p.tracks[0]);
      expect(out[3]).toBe(p.tracks[3]);
    }
  });

  it('does nothing when no track has hits', () => {
    const p = emptyPattern();
    expect(randomFollows(p, seeded(7))).toBe(p.tracks);
  });
});

describe('varyEndings', () => {
  const seeded = (seed: number) => () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const kit = () => fromTemplate(TEMPLATES[0]).tracks;

  it('grows a one-bar track to four bars and leaves the groove alone', () => {
    for (let seed = 1; seed <= 50; seed++) {
      kit().forEach((before, voice) => {
        const after = varyEndings(before, voice, seeded(seed));
        expect(after.length).toBe(64);
        for (let bar = 0; bar < 4; bar++) {
          const kept = bar === 3 ? 8 : 12; // steps of the bar that must not change
          for (let pos = 0; pos < kept; pos++) expect(after.steps[bar * 16 + pos]).toBe(before.steps[pos]);
        }
      });
    }
  });

  it('changes the end of the fourth bar more than the others', () => {
    let small = 0;
    let big = 0;
    for (let seed = 1; seed <= 200; seed++) {
      kit().forEach((before, voice) => {
        const after = varyEndings(before, voice, seeded(seed));
        for (let i = 0; i < 64; i++) {
          if (after.steps[i] === before.steps[i % 16]) continue;
          if (i >= 48) big++;
          else small++;
        }
      });
    }
    expect(small).toBeGreaterThan(0);
    expect(big).toBeGreaterThan(small / 3); // one bar against three, and still at least as busy per bar
  });

  it('gives different endings on different rolls', () => {
    const hats = kit()[5];
    const rolls = new Set([1, 2, 3, 4, 5, 6].map((seed) => row(varyEndings(hats, 5, seeded(seed)))));
    expect(rolls.size).toBeGreaterThan(3);
  });

  it('leaves odd lengths at their length', () => {
    const t = setLength(kit()[0], 12);
    expect(varyEndings(t, 0, seeded(3)).length).toBe(12);
    const long = doubleTrack(doubleTrack(kit()[0]));
    expect(varyEndings(long, 0, seeded(3)).length).toBe(64);
  });
});

describe('diceTrack', () => {
  const half = () => 0.5;
  const with_ = (q: number, e: number, s: number, length = 16) => ({ ...emptyTrack(length), dice: { q, e, s } });

  it('puts hits on the note values whose chance beats the roll', () => {
    expect(row(diceTrack(with_(1, 0, 0), 0, half))).toBe('3000200020002000');
    expect(row(diceTrack(with_(0, 1, 0), 0, half))).toBe('0020002000200020');
    expect(row(diceTrack(with_(0, 0, 1), 0, half))).toBe('0101010101010101');
    expect(row(diceTrack(with_(0.9, 0.9, 0.9), 0, () => 0.95))).toBe('0'.repeat(16));
  });

  it('keeps snare and clap quarter hits mostly on beats 2 and 4', () => {
    expect(row(diceTrack(with_(1, 0, 0), 4, half))).toBe('0000200000002000');
    expect(row(diceTrack(with_(1, 0, 0), 7, half))).toBe('0000200000002000');
  });

  it('rolls the whole playing length and replaces what was there', () => {
    const t = { ...with_(1, 0, 0, 24), steps: parseRow('xxxxxxxxxxxxxxxxxxxxxxxxxxxx') };
    const r = diceTrack(t, 0, half);
    expect(row(r)).toBe('300020002000200030002000');
    expect(r.steps.slice(24, 28)).toEqual([2, 2, 2, 2]);
    expect(r.dice).toEqual(t.dice);
  });

  it('can roll just one page and leave the rest', () => {
    const t = { ...with_(1, 0, 0, 32), steps: parseRow('o'.repeat(32)) };
    const r = diceTrack(t, 0, half, 16, 32);
    expect(row(r)).toBe('1'.repeat(16) + '3000200020002000');
    const short = { ...with_(1, 0, 0, 16), steps: parseRow('o'.repeat(16)) };
    expect(diceTrack(short, 0, half, 16, 32)).toEqual(short);
  });

  it('gives each drum its own starting dice', () => {
    const p = emptyPattern();
    expect(p.tracks[0].dice.q).toBeGreaterThan(p.tracks[6].dice.q);
    expect(p.tracks[0].dice).not.toBe(emptyPattern().tracks[0].dice);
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

describe('versions', () => {
  const seeded = (seed: number) => () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const base = () => fromTemplate(TEMPLATES[0]);
  const heard = (p: { tracks: Track[] }) =>
    resolveTracks({ ...base(), tracks: p.tracks }).filter((t) => !t.mute && hitCount(t) > 0).length;

  it('makes B, C and D and leaves A exactly as drawn', () => {
    for (let seed = 1; seed <= 100; seed++) {
      const p = base();
      const made = makeVersions(p, seeded(seed));
      expect(made.versions).toHaveLength(4);
      expect(made.version).toBe(0);
      expect(made.tracks).toEqual(p.tracks);
      expect(made.versions[0]).toEqual(p.tracks);
    }
  });

  it('B has fewer drums playing but never none', () => {
    for (let seed = 1; seed <= 100; seed++) {
      const b = makeVersion(base(), 1, seeded(seed));
      expect(heard({ tracks: b })).toBeLessThan(heard(base()));
      expect(heard({ tracks: b })).toBeGreaterThan(0);
    }
  });

  it('C keeps every hit, only on other drums or other steps', () => {
    const count = (tracks: Track[]) => tracks.reduce((n, t) => n + hitCount(t), 0);
    for (let seed = 1; seed <= 100; seed++) {
      const p = base();
      const c = makeVersion(p, 2, seeded(seed));
      expect(count(c)).toBe(count(p.tracks));
      expect(c).not.toEqual(p.tracks);
      // the kick never ends up with a hat rhythm
      expect(c[0].steps).not.toEqual(p.tracks[5].steps);
      expect(c[0].steps).not.toEqual(p.tracks[6].steps);
    }
  });

  it('D repeats the pattern, keeps the first half, and changes the second', () => {
    for (let seed = 1; seed <= 100; seed++) {
      const p = base();
      const d = makeVersion(p, 3, seeded(seed));
      expect(d[0].length).toBe(32);
      // every drawn hit is still there in the first half
      p.tracks.forEach((t, v) => {
        for (let i = 0; i < t.length; i++) if (t.steps[i]) expect(d[v].steps[i]).toBe(t.steps[i]);
      });
      // bar lines keep their hits in the second half
      expect(d[0].steps[16]).toBe(p.tracks[0].steps[0]);
      expect(d.some((t, v) => t.steps.slice(16, 32).join() !== p.tracks[v].steps.slice(0, 16).join())).toBe(true);
    }
  });

  it('never changes a locked drum, and gives a different take each time', () => {
    const p = base();
    p.tracks = p.tracks.map((t) => ({ ...t, lock: true }));
    for (const slot of [1, 2, 3]) expect(makeVersion(p, slot, seeded(slot))).toEqual(p.tracks);
    const takes = new Set([1, 2, 3, 4, 5, 6].map((seed) => JSON.stringify(makeVersion(base(), 2, seeded(seed)))));
    expect(takes.size).toBeGreaterThan(2);
  });

  it('switches version, keeps edits to each, and survives saving', () => {
    let p = makeVersions(base(), seeded(7));
    const b = p.versions[1];
    p = switchVersion(p, 1);
    expect(p.version).toBe(1);
    expect(p.tracks).toEqual(b);
    p.tracks = p.tracks.map((t, i) => (i === 2 ? { ...t, steps: t.steps.map(() => 2 as const) } : t));
    const edited = p.tracks;
    p = switchVersion(p, 0);
    expect(p.tracks).toEqual(base().tracks);
    expect(sourceTracks(switchVersion(p, 3))).toEqual(base().tracks);
    p = switchVersion(p, 1);
    expect(p.tracks).toEqual(edited);
    const loaded = normalizeProject(JSON.parse(JSON.stringify({ ...defaultProject(), patterns: [p] }))).patterns[0];
    expect(loaded.version).toBe(1);
    expect(loaded.tracks).toEqual(edited);
    expect(loaded.versions[0]).toEqual(base().tracks);
  });

  it('makes B to D again from A whichever version is playing, and can drop them', () => {
    let p = switchVersion(makeVersions(base(), seeded(3)), 2);
    const again = makeVersions(p, seeded(4));
    expect(again.version).toBe(2);
    expect(again.versions[0]).toEqual(base().tracks);
    expect(again.tracks).toEqual(again.versions[2]);
    p = dropVersions(p);
    expect(p.versions).toEqual([]);
    expect(p.version).toBe(0);
    expect(switchVersion(p, 2)).toBe(p);
  });

  it('opens projects saved before versions existed', () => {
    const old = JSON.parse(JSON.stringify(defaultProject()));
    delete old.patterns[0].versions;
    delete old.patterns[0].version;
    const p = normalizeProject(old).patterns[0];
    expect(p.versions).toEqual([]);
    expect(p.version).toBe(0);
  });
});
