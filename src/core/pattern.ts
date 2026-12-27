// Pattern model and edits. Pure data and functions only: no DOM, audio or MIDI,
// so this file is the part that carries over to a plugin later.

export const MAX_STEPS = 64;
export const NAME_MAX = 40;

/** The DRM1's eight instruments, in panel order. Notes are defaults; the unit learns its own. */
export const VOICES = [
  { id: 'kick', name: 'Kick', note: 36 },
  { id: 'drum1', name: 'Drum 1', note: 41 },
  { id: 'drum2', name: 'Drum 2', note: 45 },
  { id: 'multi', name: 'Multi', note: 56 },
  { id: 'snare', name: 'Snare', note: 38 },
  { id: 'hh1', name: 'Hi-Hat 1', note: 42 },
  { id: 'hh2', name: 'Hi-Hat 2', note: 46 },
  { id: 'clap', name: 'Clap', note: 39 },
] as const;

/** 0 off, 1 ghost, 2 normal, 3 accent */
export type Level = 0 | 1 | 2 | 3;
export const VELOCITY: Record<Level, number> = { 0: 0, 1: 45, 2: 100, 3: 127 };

export interface Track {
  /** Always MAX_STEPS long; only the first `length` steps play. */
  steps: Level[];
  length: number;
  mute: boolean;
}

export interface Pattern {
  name: string;
  tracks: Track[];
}

export interface Project {
  bpm: number;
  /** 0..0.6: how far every second 16th is pushed late, as a fraction of a step. */
  swing: number;
  current: number;
  patterns: Pattern[];
  midi: { output: string; channel: number; notes: number[] };
  preview: boolean;
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function emptyTrack(length = 16): Track {
  return { steps: new Array<Level>(MAX_STEPS).fill(0), length, mute: false };
}

export function emptyPattern(name = 'Pattern 1', length = 16): Pattern {
  return { name, tracks: VOICES.map(() => emptyTrack(length)) };
}

/** First unused "Pattern N" style name, counting up from `from`. */
export function nextName(patterns: Pattern[], base = 'Pattern', from = 1): string {
  for (let n = from; ; n++) {
    const name = `${base} ${n}`;
    if (!patterns.some((p) => p.name === name)) return name;
  }
}

export function defaultProject(): Project {
  return {
    bpm: TEMPLATES[0].bpm,
    swing: 0,
    current: 0,
    patterns: [fromTemplate(TEMPLATES[0])],
    midi: { output: '', channel: 10, notes: VOICES.map((v) => v.note) },
    preview: true,
  };
}

/** Rotate the playing part of a track. Positive moves hits later. */
export function rotate(track: Track, by: number): Track {
  const n = track.length;
  const steps = track.steps.slice();
  for (let i = 0; i < n; i++) steps[(((i + by) % n) + n) % n] = track.steps[i];
  return { ...track, steps };
}

/** Evenly spread `hits` over `length` steps, first hit on step 0. */
export function euclid(hits: number, length: number): boolean[] {
  const h = clamp(Math.round(hits), 0, length);
  return Array.from({ length }, (_, i) => (i * h) % length < h);
}

export function applyEuclid(track: Track, hits: number): Track {
  const steps = track.steps.slice();
  euclid(hits, track.length).forEach((on, i) => (steps[i] = on ? 2 : 0));
  return { ...track, steps };
}

export function setLength(track: Track, length: number): Track {
  return { ...track, length: clamp(Math.round(length) || 1, 1, MAX_STEPS) };
}

/**
 * Repeat the playing part into the steps after it and double the length, so the
 * track sounds the same but has a second copy to vary. A track too long to
 * double within MAX_STEPS is returned unchanged.
 */
export function doubleTrack(track: Track): Track {
  const n = track.length;
  if (n * 2 > MAX_STEPS) return track;
  const steps = track.steps.slice();
  for (let i = 0; i < n; i++) steps[n + i] = track.steps[i];
  return { ...track, steps, length: n * 2 };
}

export function clearTrack(track: Track): Track {
  return { ...track, steps: new Array<Level>(MAX_STEPS).fill(0) };
}

export function hitCount(track: Track): number {
  return track.steps.slice(0, track.length).filter((s) => s > 0).length;
}

// ---- starting points -------------------------------------------------------

export interface Template {
  name: string;
  bpm: number;
  /** Per voice id: 'x' hit, 'X' accent, 'o' ghost, anything else rest. */
  rows: Partial<Record<(typeof VOICES)[number]['id'], string>>;
}

export const TEMPLATES: Template[] = [
  {
    name: 'Dub techno',
    bpm: 122,
    rows: {
      kick: 'X...x...x...x...',
      hh2: '..x...x...x...x.',
      hh1: 'o.o.o.o.o.o.o.oo',
      clap: '....x.......x...',
      multi: '...x......x.....',
      drum1: '..............o.',
    },
  },
  {
    name: 'Broken',
    bpm: 130,
    rows: {
      kick: 'X..x......x..x..',
      snare: '....x.......x...',
      hh1: 'x.xox.x.x.xox.x.',
      hh2: '......x.......x.',
      drum2: '.........o.....o',
      multi: '..x.......o.....',
    },
  },
  {
    name: 'Two-step DnB',
    bpm: 172,
    rows: {
      kick: 'X.........x.....',
      snare: '....X.......X...',
      hh1: 'x.x.x.x.x.x.x.x.',
      hh2: '..............x.',
      drum1: '.......o.o......',
    },
  },
  {
    name: 'Steppers dub',
    bpm: 140,
    rows: {
      kick: 'X...x...x...x...',
      snare: '........X.......',
      hh2: '..x...x...x...x.',
      multi: '....x.......x..o',
      drum1: '.............o.o',
    },
  },
];

export function parseRow(row: string): Level[] {
  const steps = new Array<Level>(MAX_STEPS).fill(0);
  [...row].slice(0, MAX_STEPS).forEach((c, i) => {
    steps[i] = c === 'X' ? 3 : c === 'x' ? 2 : c === 'o' ? 1 : 0;
  });
  return steps;
}

export function fromTemplate(t: Template): Pattern {
  return {
    name: t.name,
    tracks: VOICES.map((v) => {
      const row = t.rows[v.id];
      return row ? { steps: parseRow(row), length: row.length, mute: false } : emptyTrack();
    }),
  };
}

/** Coerce anything loaded from disk or storage into a valid project. */
export function normalizeProject(raw: unknown): Project {
  const base = defaultProject();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<Project>;
  const src: Partial<Pattern>[] = Array.isArray(r.patterns) ? r.patterns : [];

  let patterns: Pattern[] = src.map((pat, p) => ({
    name:
      typeof pat?.name === 'string' && pat.name.trim() ? pat.name.trim().slice(0, NAME_MAX) : `Pattern ${p + 1}`,
    tracks: VOICES.map((_, t) => {
      const tr = pat?.tracks?.[t];
      const steps = new Array<Level>(MAX_STEPS).fill(0);
      if (Array.isArray(tr?.steps)) {
        tr.steps.slice(0, MAX_STEPS).forEach((s, i) => (steps[i] = clamp(Number(s) | 0, 0, 3) as Level));
      }
      return { steps, length: clamp(Number(tr?.length) || 16, 1, MAX_STEPS), mute: !!tr?.mute };
    }),
  }));
  let current = clamp(Number(r.current) | 0, 0, Math.max(0, patterns.length - 1));

  // Older projects had eight unnamed slots: keep the ones in use, drop the blanks.
  if (src.some((pat) => typeof pat?.name !== 'string')) {
    const open = patterns[current];
    patterns = patterns.filter((pat) => pat === open || pat.tracks.some((t) => hitCount(t) > 0));
    current = patterns.indexOf(open);
  }
  if (!patterns.length) {
    patterns = base.patterns;
    current = 0;
  }

  return {
    bpm: clamp(Number(r.bpm) || base.bpm, 40, 300),
    swing: clamp(Number(r.swing) || 0, 0, 0.6),
    current,
    patterns,
    midi: {
      output: typeof r.midi?.output === 'string' ? r.midi.output : '',
      channel: clamp(Number(r.midi?.channel) || 10, 1, 16),
      notes: VOICES.map((v, i) => clamp(Number(r.midi?.notes?.[i] ?? v.note) | 0, 0, 127)),
    },
    preview: r.preview !== false,
  };
}
