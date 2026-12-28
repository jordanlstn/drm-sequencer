// Pattern model and edits. Pure data and functions only: no DOM, audio or MIDI,
// so this file is the part that carries over to a plugin later.

export const MAX_STEPS = 64;
export const NAME_MAX = 40;
export const ECHO_MAX = 8;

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

/** What the right half of a track's density slider does. */
export type Mode = 'ghosts' | 'echo' | 'rolls' | 'accents' | 'off';
export const MODES: { id: Mode; name: string }[] = [
  { id: 'ghosts', name: 'Ghost hits' },
  { id: 'echo', name: 'Echo' },
  { id: 'rolls', name: 'Rolls' },
  { id: 'accents', name: 'Accents' },
  { id: 'off', name: 'Nothing' },
];

export interface Track {
  /** Always MAX_STEPS long; only the first `length` steps play. */
  steps: Level[];
  length: number;
  mute: boolean;
  /** 0..2. 1 plays the track as written, lower thins it, higher adds ghost hits. */
  density: number;
  mode: Mode;
  /** Echo mode: steps between a hit and its first echo (the second is twice as far). */
  echo: number;
  /** 0 is the standard placement; any other value reshuffles what density adds and drops. */
  seed: number;
  /** Tracks this one steps aside for: it is silent on steps where any of them plays. */
  duck: number[];
  /**
   * Index of a "mother" track this one copies, or -1. A follower plays the mother's
   * steps and length, `offset` steps later, and ignores its own steps.
   */
  follow: number;
  offset: number;
  /** Dice roll: how likely a hit is on quarter notes, off-beat 8ths and the 16ths between, 0..1 each. */
  dice: Dice;
  /** A locked track is left alone when every track is rolled. */
  lock: boolean;
}

export interface Dice {
  q: number;
  e: number;
  s: number;
}

/** Starting dice settings per drum, in VOICES order, so a first roll is usable. */
const DICE_DEFAULTS: Dice[] = [
  { q: 0.9, e: 0.15, s: 0.05 }, // kick
  { q: 0.1, e: 0.2, s: 0.15 }, // drum 1
  { q: 0.05, e: 0.2, s: 0.2 }, // drum 2
  { q: 0.1, e: 0.35, s: 0.2 }, // multi
  { q: 0.6, e: 0.15, s: 0.1 }, // snare
  { q: 0.6, e: 0.8, s: 0.3 }, // hi-hat 1
  { q: 0.05, e: 0.6, s: 0.05 }, // hi-hat 2
  { q: 0.6, e: 0.05, s: 0.05 }, // clap
];
/** Per drum, how much each of the four beats counts: snare and clap lean on 2 and 4. */
const BEAT_BIAS: Record<number, number[]> = { 4: [0.15, 1, 0.15, 1], 7: [0.1, 1, 0.1, 1] };

/**
 * Roll a new set of hits for a track from its dice settings. `rng` returns 0..1.
 * Only steps from `from` up to (not including) `to` are rolled; the rest are kept.
 * Quarter-note hits are normal (accented on the bar line), off-beat 8ths normal, 16ths ghosts.
 */
export function diceTrack(track: Track, voice: number, rng: () => number, from = 0, to = MAX_STEPS): Track {
  const steps = track.steps.slice();
  const beats = BEAT_BIAS[voice] ?? [1, 1, 1, 1];
  for (let i = Math.max(0, from); i < Math.min(to, track.length); i++) {
    const pos = i % 16;
    const [chance, level]: [number, Level] =
      pos % 4 === 0
        ? [track.dice.q * beats[pos / 4], pos === 0 ? 3 : 2]
        : pos % 2 === 0
          ? [track.dice.e, 2]
          : [track.dice.s, 1];
    steps[i] = rng() < chance ? level : 0;
  }
  return { ...track, steps };
}

/**
 * Keep the groove and vary how each bar ends, most of all the end of every fourth
 * bar. `rng` returns 0..1.
 *
 * A track of one or two bars is first repeated out to four, so there is a phrase to
 * vary. Then, in every bar, some of the last beat's steps are rolled again; in the
 * fourth bar it is the last two beats, more of them change, and the in-between notes
 * are likelier to land, so it reads as a fill. Everything before those endings is
 * left exactly as it was.
 */
export function varyEndings(track: Track, voice: number, rng: () => number): Track {
  let t = track;
  while (t.length === 16 || t.length === 32) t = doubleTrack(t);
  const steps = t.steps.slice();
  const beats = BEAT_BIAS[voice] ?? [1, 1, 1, 1];
  for (let bar = 0; bar * 16 < t.length; bar++) {
    const big = bar % 4 === 3;
    const change = big ? 0.8 : 0.5; // how many of the ending's steps are rolled again
    const lift = big ? 0.25 : 0.1; // extra chance for the notes between the beats
    for (let pos = big ? 8 : 12; pos < 16; pos++) {
      const i = bar * 16 + pos;
      if (i >= t.length || rng() >= change) continue;
      const [chance, level]: [number, Level] =
        pos % 4 === 0
          ? [t.dice.q * beats[pos / 4], 2]
          : pos % 2 === 0
            ? [t.dice.e + lift, 2]
            : [t.dice.s + lift, 1];
      steps[i] = rng() < chance ? level : 0;
    }
  }
  return { ...t, steps };
}

export interface Pattern {
  name: string;
  /** Master density, 0..2. Shifts every track's density by (this - 1). */
  density: number;
  tracks: Track[];
  /**
   * Versions A to D of this pattern, or empty when none have been made. `tracks` is
   * always the version being played and edited; its own slot here is out of date
   * until another version is switched to.
   */
  versions: Track[][];
  /** Which version `tracks` is, 0..3. */
  version: number;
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

export function emptyTrack(length = 16, voice = -1): Track {
  return {
    steps: new Array<Level>(MAX_STEPS).fill(0),
    length,
    mute: false,
    density: 1,
    mode: 'ghosts',
    echo: 3,
    seed: 0,
    duck: [],
    dice: { ...(DICE_DEFAULTS[voice] ?? { q: 0.5, e: 0.3, s: 0.1 }) },
    lock: false,
    follow: -1,
    offset: 0,
  };
}

export function emptyPattern(name = 'Pattern 1', length = 16): Pattern {
  return { name, density: 1, tracks: VOICES.map((_, i) => emptyTrack(length, i)), versions: [], version: 0 };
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

// ---- density ----------------------------------------------------------------

/** A reference to another track, or -1 if it isn't a valid one. */
const voiceOr = (v: unknown, self: number) =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < VOICES.length && v !== self ? v : -1;
const chanceOr = (v: unknown, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) ? clamp(v, 0, 1) : fallback;
const densityOr1 = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, 0, 2) : 1);

/** How strong a step's position is in the bar: downbeat 5, down to odd 16ths 1. */
const weight = (s: number) => (s % 16 === 0 ? 5 : s % 8 === 0 ? 4 : s % 4 === 0 ? 3 : s % 2 === 0 ? 2 : 1);
/** A fixed 0..1 value per step, so ties break the same way every time. */
const jitter = (s: number) => {
  let x = (s + 1) * 2654435761;
  x = ((x >>> 0) ^ ((x >>> 0) >>> 15)) * 2246822519;
  return (x >>> 0) / 2 ** 32;
};

export function effectiveDensity(pattern: Pattern, track: Track): number {
  return clamp(track.density + pattern.density - 1, 0, 2);
}

/**
 * Where each drum likes extra ghost hits, per 16th of a bar (0 never, 1 first choice).
 * `apart` is how strongly an added hit avoids sitting right next to another hit:
 * that is what turns additions into rolls. `most` is the share of empty steps
 * filled with the slider fully right.
 */
interface AddProfile {
  want: number[];
  apart: number;
  most: number;
}

const ADD_PROFILES: AddProfile[] = [
  // kick: syncopated pushes, mostly off-beat 8ths late in the bar
  { want: [0.9, 0.05, 0.2, 0.55, 0.5, 0.05, 0.45, 0.6, 0.7, 0.1, 0.75, 0.4, 0.5, 0.1, 0.65, 0.3], apart: 0.35, most: 0.25 },
  // drum 1 (low): answers at the end of the bar
  { want: [0.1, 0.05, 0.1, 0.3, 0.1, 0.05, 0.35, 0.4, 0.15, 0.1, 0.3, 0.5, 0.3, 0.6, 0.7, 0.65], apart: 0.35, most: 0.3 },
  // drum 2 (high): interlocks with drum 1
  { want: [0.1, 0.1, 0.15, 0.35, 0.1, 0.2, 0.3, 0.3, 0.1, 0.55, 0.45, 0.3, 0.6, 0.4, 0.5, 0.6], apart: 0.35, most: 0.3 },
  // multi: syncopated percussion
  { want: [0.15, 0.3, 0.35, 0.7, 0.2, 0.3, 0.65, 0.3, 0.2, 0.4, 0.7, 0.55, 0.2, 0.35, 0.6, 0.4], apart: 0.35, most: 0.35 },
  // snare: backbeats if missing, then ghost notes around them
  { want: [0.05, 0.1, 0.15, 0.45, 0.8, 0.1, 0.3, 0.65, 0.2, 0.7, 0.4, 0.2, 0.8, 0.2, 0.45, 0.6], apart: 0.35, most: 0.3 },
  // hi-hat 1 (closed): off-beat 8ths, then beats, then 16ths. Runs are fine here.
  { want: [0.7, 0.4, 0.9, 0.4, 0.7, 0.4, 0.9, 0.5, 0.7, 0.4, 0.9, 0.4, 0.7, 0.4, 0.9, 0.5], apart: 0, most: 0.6 },
  // hi-hat 2 (open): off-beat 8ths and little else
  { want: [0.1, 0.1, 0.9, 0.1, 0.1, 0.1, 0.9, 0.25, 0.1, 0.1, 0.9, 0.1, 0.1, 0.1, 0.9, 0.3], apart: 0.35, most: 0.25 },
  // clap: backbeats, and the odd pickup
  { want: [0.05, 0.05, 0.05, 0.1, 0.9, 0.05, 0.05, 0.25, 0.05, 0.05, 0.05, 0.3, 0.9, 0.05, 0.1, 0.35], apart: 0.35, most: 0.15 },
];
const DEFAULT_PROFILE: AddProfile = { want: new Array(16).fill(0.5), apart: 0.35, most: 0.5 };

export interface TrackPlay {
  /** Level of each playing step after density. */
  levels: Level[];
  /** How many times each step fires within its 16th: 1 normally, 2 or 3 for a roll. */
  rolls: number[];
}

/**
 * What a track actually plays at a given density. The written steps are never changed.
 *
 * Below 1, hits drop out weakest first: ghosts before normal hits before accents,
 * and off-beat positions before strong ones.
 *
 * Above 1, the track's mode decides:
 *  - ghosts: ghost hits in empty steps, placed by the drum's own preferences
 *    (`voice` is its index in VOICES)
 *  - echo: a ghost copy of each hit `track.echo` steps later, then another twice as far
 *  - rolls: hits late in the bar fire two or three times within their step
 *  - accents: hits are raised a level, strongest positions first
 *  - off: nothing
 *
 * For a given seed the order is fixed, so moving the slider back always gives the same result.
 */
export function playTrack(track: Track, density: number, voice = -1): TrackPlay {
  const n = track.length;
  const levels = track.steps.slice(0, n);
  const rolls = new Array<number>(n).fill(1);
  const result = { levels, rolls };
  if (density === 1) return result;
  const hits: number[] = [];
  const empty: number[] = [];
  levels.forEach((level, i) => (level ? hits : empty).push(i));
  if (!hits.length) return result;

  // A reshuffled track gets a different, and stronger, random nudge per step.
  const shuffled = track.seed !== 0;
  const jit = (i: number) => jitter(i + track.seed * 7919);
  const strength = (i: number) => levels[i] * 10 + weight(i) + jit(i) * (shuffled ? 2.5 : 0.9);
  const strongestFirst = (list: number[], by: (i: number) => number) => list.slice().sort((a, b) => by(b) - by(a));

  if (density < 1) {
    strongestFirst(hits, strength)
      .slice(Math.round(density * hits.length))
      .forEach((i) => (levels[i] = 0));
    return result;
  }

  const amount = density - 1;
  switch (track.mode) {
    case 'ghosts': {
      const profile = ADD_PROFILES[voice] ?? DEFAULT_PROFILE;
      const score = new Map(empty.map((i) => [i, profile.want[i % 16] + jit(i) * (shuffled ? 0.4 : 0.1)]));
      const crowd = (i: number) => {
        for (const near of [(i + 1) % n, (i - 1 + n) % n]) {
          if (score.has(near)) score.set(near, score.get(near)! - profile.apart);
        }
      };
      hits.forEach(crowd);
      // Take the best step, then make its neighbours less attractive, and repeat.
      for (let left = Math.round(amount * empty.length * profile.most); left > 0; left--) {
        let best = -1;
        for (const [i, v] of score) if (best < 0 || v > score.get(best)!) best = i;
        if (best < 0) break;
        levels[best] = 1;
        score.delete(best);
        crowd(best);
      }
      break;
    }
    case 'echo': {
      const spots: number[] = [];
      for (const gap of [track.echo, track.echo * 2]) {
        for (const i of strongestFirst(hits, strength)) {
          const at = (i + gap) % n;
          if (!levels[at] && !spots.includes(at)) spots.push(at);
        }
      }
      spots.slice(0, Math.round(amount * spots.length)).forEach((i) => (levels[i] = 1));
      break;
    }
    case 'rolls': {
      const late = (i: number) => (i % 16) / 16 + jit(i) * (shuffled ? 1 : 0.3);
      const count = Math.round(amount * hits.length * 0.6);
      strongestFirst(hits, late)
        .slice(0, count)
        .forEach((i, k) => (rolls[i] = k < count * (amount - 0.5) ? 3 : 2));
      break;
    }
    case 'accents': {
      const raisable = hits.filter((i) => levels[i] < 3);
      strongestFirst(raisable, (i) => weight(i) + jit(i) * (shuffled ? 2.5 : 0.9))
        .slice(0, Math.round(amount * raisable.length))
        .forEach((i) => (levels[i] = (levels[i] + 1) as Level));
      break;
    }
    case 'off':
      break;
  }
  return result;
}

// ---- mother patterns --------------------------------------------------------

export const isFollower = (track: Track, index: number) => track.follow >= 0 && track.follow !== index;

/**
 * The tracks as they should be shown and played: each follower takes its mother's
 * steps and length, shifted later by its offset. Everything else about a follower
 * (mute, density, mode, ducking) stays its own. Followers of followers work; a loop
 * of followers just stops resolving after a few hops.
 */
export function resolveTracks(pattern: Pattern): Track[] {
  const resolve = (i: number, depth: number): Track => {
    const t = pattern.tracks[i];
    if (!isFollower(t, i) || !pattern.tracks[t.follow] || depth >= pattern.tracks.length) return t;
    const mother = resolve(t.follow, depth + 1);
    return { ...t, steps: rotate(mother, t.offset).steps, length: mother.length };
  };
  return pattern.tracks.map((_, i) => resolve(i, 0));
}

/** Whether following `from` would lead back to `target` (so linking them would make a loop). */
export function leadsTo(pattern: Pattern, from: number, target: number): boolean {
  for (let i = from, hops = 0; i >= 0 && hops <= pattern.tracks.length; i = pattern.tracks[i].follow, hops++) {
    if (i === target) return true;
  }
  return false;
}

/**
 * Deal out new follow links at random. `rng` returns 0..1.
 * Locked tracks are left exactly as they are. Of the rest, at least one track with
 * hits stays itself as a mother, some others stay themselves too, and the remainder
 * each follow one of the mothers at a random offset. Mothers never follow anything,
 * so no loops can form. With no hits anywhere there is nothing to follow, and the
 * tracks come back unchanged.
 */
export function randomFollows(pattern: Pattern, rng: () => number): Track[] {
  const tracks = pattern.tracks;
  const pick = <T>(list: T[]) => list[Math.min(list.length - 1, Math.floor(rng() * list.length))];
  const all = tracks.map((_, i) => i);
  const free = all.filter((i) => !tracks[i].lock);
  const mothers = all.filter((i) => tracks[i].lock && !isFollower(tracks[i], i) && hitCount(tracks[i]) > 0);
  const playable = free.filter((i) => hitCount(tracks[i]) > 0);
  if (!mothers.length && !playable.length) return tracks;

  const staying = new Set<number>();
  if (!mothers.length) {
    const first = pick(playable);
    mothers.push(first);
    staying.add(first);
  }
  for (const i of free) {
    if (staying.has(i) || rng() >= 0.4) continue;
    staying.add(i);
    if (hitCount(tracks[i]) > 0) mothers.push(i);
  }

  return tracks.map((t, i) => {
    if (t.lock) return t;
    if (staying.has(i)) return { ...t, follow: -1 };
    const mother = pick(mothers);
    const n = tracks[mother].length;
    return { ...t, follow: mother, offset: n > 1 ? 1 + Math.min(n - 2, Math.floor(rng() * (n - 1))) : 0 };
  });
}

/** Move a track's hits by `by` steps: a follower changes its offset, any other track is rotated. */
export function shiftTrack(pattern: Pattern, index: number, by: number): Track {
  const t = pattern.tracks[index];
  if (!isFollower(t, index)) return rotate(t, by);
  const n = resolveTracks(pattern)[index].length;
  return { ...t, offset: (((t.offset + by) % n) + n) % n };
}

/**
 * Make what density is playing the written steps: thinned hits are removed, added
 * ghosts and echoes become real hits, accents stay raised. Rolls can't be written
 * as steps, so those hits go back to firing once. Density itself is left for the
 * caller to reset. `track` should be a track with steps of its own, not a follower.
 */
export function writeIn(track: Track, density: number, voice: number): Track {
  const steps = track.steps.slice();
  playTrack(track, density, voice).levels.forEach((level, i) => (steps[i] = level));
  return { ...track, steps };
}

/** Just the levels from playTrack. */
export function played(track: Track, density: number, voice = -1): Level[] {
  return playTrack(track, density, voice).levels;
}

/** Every track of a pattern at its current density, before ducking. */
export function playPattern(pattern: Pattern, tracks = resolveTracks(pattern)): TrackPlay[] {
  return tracks.map((t, voice) => playTrack(t, effectiveDensity(pattern, t), voice));
}

/**
 * Whether `voice` is silenced on a step because the track it steps aside for plays there.
 * `tracks` are the resolved tracks. `step` counts from the start of playback, so tracks
 * of different lengths line up correctly.
 */
export function ducked(tracks: Track[], plays: TrackPlay[], voice: number, step: number): boolean {
  return tracks[voice].duck.some((d) => {
    const by = tracks[d];
    return d !== voice && !!by && !by.mute && plays[d].levels[step % by.length] > 0;
  });
}

// ---- versions ---------------------------------------------------------------

/** A pattern can have four versions: A is the one that was drawn, B to D are made from it. */
export const VERSIONS = 4;
export const VERSION_NAMES = ['A', 'B', 'C', 'D'];
/** What each version is, in a word, for the buttons. */
export const VERSION_KINDS = ['yours', 'less', 'twist', 'more'];

/** Version A's tracks: what B to D are made from. */
export function sourceTracks(pattern: Pattern): Track[] {
  return pattern.versions.length && pattern.version !== 0 ? pattern.versions[0] : pattern.tracks;
}

/** Put another version in `tracks`, keeping the one that was there. */
export function switchVersion(pattern: Pattern, to: number): Pattern {
  if (!pattern.versions.length || to === pattern.version || !pattern.versions[to]) return pattern;
  const versions = pattern.versions.slice();
  versions[pattern.version] = pattern.tracks;
  return { ...pattern, versions, tracks: versions[to], version: to };
}

type Rng = () => number;
const pickFrom = <T>(list: T[], rng: Rng) => list[Math.min(list.length - 1, Math.floor(rng() * list.length))];
/** Drums that can be heard: not muted, and with hits once follows are worked out. */
const heard = (tracks: Track[]) => {
  const resolved = resolveTracks({ name: '', density: 1, tracks, versions: [], version: 0 });
  return tracks.map((t, i) => !t.mute && hitCount(resolved[i]) > 0);
};
/** Unlocked drums with hits of their own, the ones whose steps a move may rewrite. */
const ownVoices = (tracks: Track[]) =>
  tracks.map((_, i) => i).filter((i) => !tracks[i].lock && !isFollower(tracks[i], i) && hitCount(tracks[i]) > 0);

/** Strip: one or two of the drums that can be heard drop out. Always leaves something playing. */
function stripMove(tracks: Track[], rng: Rng): Track[] {
  const on = heard(tracks);
  const playing = on.filter(Boolean).length;
  const free = tracks.map((_, i) => i).filter((i) => on[i] && !tracks[i].lock);
  const out = tracks.slice();
  for (let n = Math.min(playing >= 5 ? 2 : 1, playing - 1); n > 0 && free.length; n--) {
    const i = free.splice(Math.min(free.length - 1, Math.floor(rng() * free.length)), 1)[0];
    out[i] = { ...out[i], mute: true };
  }
  return out;
}

/** Shift: one drum slides a step or two against the rest. The kick is the last choice. */
function shiftMove(tracks: Track[], rng: Rng, skip: number[] = []): Track[] {
  const on = heard(tracks);
  const free = tracks.map((_, i) => i).filter((i) => on[i] && !tracks[i].lock && !skip.includes(i));
  const pool = free.some((i) => i !== 0) ? free.filter((i) => i !== 0) : free;
  if (!pool.length) return tracks;
  const i = pickFrom(pool, rng);
  const by = pickFrom([-2, -1, 1, 2], rng);
  const out = tracks.slice();
  out[i] = shiftTrack({ name: '', density: 1, tracks, versions: [], version: 0 }, i, by);
  return out;
}

/** Swap: two drums trade rhythms. The kick and the hats never trade with each other. */
function swapMove(tracks: Track[], rng: Rng): { tracks: Track[]; swapped: number[] } {
  const own = ownVoices(tracks);
  const hat = (i: number) => i === 5 || i === 6;
  const pairs: [number, number][] = [];
  for (const a of own) for (const b of own) if (a < b && !(a === 0 && hat(b))) pairs.push([a, b]);
  if (!pairs.length) return { tracks, swapped: [] };
  const [a, b] = pickFrom(pairs, rng);
  const out = tracks.slice();
  out[a] = { ...tracks[a], steps: tracks[b].steps, length: tracks[b].length };
  out[b] = { ...tracks[b], steps: tracks[a].steps, length: tracks[a].length };
  return { tracks: out, swapped: [a, b] };
}

/**
 * Answer: the first half stays as drawn and the second half replies. A drum is first
 * repeated to twice its length where there is room, then in its second half some hits
 * drop out and some move a step or two into a gap. Hits on the bar line stay.
 */
function answerMove(tracks: Track[], rng: Rng): Track[] {
  const own = ownVoices(tracks);
  return tracks.map((track, v) => {
    if (!own.includes(v)) return track;
    const t = doubleTrack(track);
    const half = Math.floor(t.length / 2);
    const steps = t.steps.slice();
    for (let i = half; i < t.length; i++) {
      if (!t.steps[i] || i % 16 === 0) continue;
      const r = rng();
      if (r < 0.25) steps[i] = 0;
      else if (r < 0.55) {
        const to = i + pickFrom([-2, -1, 1, 2], rng);
        if (to >= half && to < t.length && !steps[to]) {
          steps[to] = steps[i];
          steps[i] = 0;
        }
      }
    }
    return { ...t, steps };
  });
}

/** Push: ghost hits in the gaps, where each drum likes them, and more in the last beat of a bar. */
function pushMove(tracks: Track[], rng: Rng): Track[] {
  const own = ownVoices(tracks);
  return tracks.map((t, v) => {
    if (!own.includes(v)) return t;
    const profile = ADD_PROFILES[v] ?? DEFAULT_PROFILE;
    const steps = t.steps.slice();
    for (let i = 0; i < t.length; i++) {
      if (t.steps[i]) continue;
      const crowded = profile.apart > 0 && (t.steps[(i + 1) % t.length] > 0 || t.steps[(i - 1 + t.length) % t.length] > 0);
      const chance = profile.want[i % 16] * profile.most * (i % 16 >= 12 ? 1.5 : 0.7) * (crowded ? 0.4 : 1);
      if (rng() < chance) steps[i] = i % 2 === 0 && rng() < 0.3 ? 2 : 1;
    }
    return { ...t, steps };
  });
}

/**
 * A new take on version B, C or D (`slot` 1 to 3), made from version A. `rng` returns 0..1.
 *  - B, less: drums drop out, and sometimes one shifts
 *  - C, twist: two drums trade rhythms and another shifts
 *  - D, more: the second half answers the first, with ghost hits in the gaps
 * Locked drums are never changed.
 */
export function makeVersion(pattern: Pattern, slot: number, rng: Rng): Track[] {
  const from = sourceTracks(pattern);
  if (slot === 1) {
    const stripped = stripMove(from, rng);
    return rng() < 0.5 ? shiftMove(stripped, rng) : stripped;
  }
  if (slot === 2) {
    const { tracks, swapped } = swapMove(from, rng);
    const shifted = shiftMove(tracks, rng, swapped);
    return swapped.length ? shifted : shiftMove(shifted, rng);
  }
  return pushMove(answerMove(from, rng), rng);
}

/** Make, or make again, versions B to D from version A. The version being played stays the same one. */
export function makeVersions(pattern: Pattern, rng: Rng): Pattern {
  const a = sourceTracks(pattern);
  const base = { ...pattern, tracks: a, version: 0 };
  const versions = [a, makeVersion(base, 1, rng), makeVersion(base, 2, rng), makeVersion(base, 3, rng)];
  const version = pattern.versions.length ? pattern.version : 0;
  return { ...pattern, versions, version, tracks: versions[version] };
}

/** Go back to one version: the one being played is kept and the others are thrown away. */
export function dropVersions(pattern: Pattern): Pattern {
  return { ...pattern, versions: [], version: 0 };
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
    density: 1,
    tracks: VOICES.map((v, i) => {
      const row = t.rows[v.id];
      return row ? { ...emptyTrack(row.length, i), steps: parseRow(row) } : emptyTrack(16, i);
    }),
    versions: [],
    version: 0,
  };
}

/** Coerce one stored track into a valid one. `t` is its index in VOICES. */
function normalizeTrack(tr: Partial<Track> | undefined, t: number): Track {
  const steps = new Array<Level>(MAX_STEPS).fill(0);
  if (Array.isArray(tr?.steps)) {
    tr.steps.slice(0, MAX_STEPS).forEach((s, i) => (steps[i] = clamp(Number(s) | 0, 0, 3) as Level));
  }
  return {
    steps,
    length: clamp(Number(tr?.length) || 16, 1, MAX_STEPS),
    mute: !!tr?.mute,
    density: densityOr1(tr?.density),
    mode: MODES.some((m) => m.id === tr?.mode) ? tr!.mode! : 'ghosts',
    echo: clamp(Number(tr?.echo) | 0 || 3, 1, ECHO_MAX),
    seed: clamp(Number(tr?.seed) | 0, 0, 1e6),
    dice: {
      q: chanceOr(tr?.dice?.q, DICE_DEFAULTS[t].q),
      e: chanceOr(tr?.dice?.e, DICE_DEFAULTS[t].e),
      s: chanceOr(tr?.dice?.s, DICE_DEFAULTS[t].s),
    },
    lock: !!tr?.lock,
    follow: voiceOr(tr?.follow, t),
    offset: clamp(Number(tr?.offset) | 0, 0, MAX_STEPS - 1),
    // older projects stored a single track here
    duck: [...new Set([tr?.duck].flat().map((d) => voiceOr(d, t)))].filter((d) => d >= 0).sort(),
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
    density: densityOr1(pat?.density),
    tracks: VOICES.map((_, t) => normalizeTrack(pat?.tracks?.[t], t)),
    versions:
      Array.isArray(pat?.versions) && pat.versions.length === VERSIONS
        ? pat.versions.map((v) => VOICES.map((_, t) => normalizeTrack(v?.[t], t)))
        : [],
    version: Array.isArray(pat?.versions) && pat.versions.length === VERSIONS ? clamp(Number(pat?.version) | 0, 0, VERSIONS - 1) : 0,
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
