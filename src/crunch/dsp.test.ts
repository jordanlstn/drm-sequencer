import { describe, expect, it } from 'vitest';
import { CHARACTERS, Crunch, DEFAULTS, testBreak, type Params } from './dsp';

const SR = 48000;
const loop = testBreak(SR);

function run(params: Partial<Params>, input = loop, passes = 2) {
  const c = new Crunch(SR);
  c.set({ ...DEFAULTS, ...params });
  const out = new Float32Array(input.length);
  const scratch = new Float32Array(input.length);
  // more than one pass, so the loudness match has settled
  for (let i = 0; i < passes; i++) c.process(input, input, out, scratch);
  return out;
}
const rms = (x: Float32Array) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
const peak = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const crest = (x: Float32Array) => peak(x) / rms(x);

describe('crunch', () => {
  it('has a test loop that is audible and not clipping', () => {
    expect(peak(loop)).toBeGreaterThan(0.3);
    expect(peak(loop)).toBeLessThan(1);
  });

  it('passes sound through untouched when bypassed or fully clean', () => {
    expect(run({ bypass: true })).toEqual(loop);
    const clean = run({ mix: 0 }, loop, 4);
    const tail = loop.length - 1000;
    for (let i = tail; i < loop.length; i += 97) expect(clean[i]).toBeCloseTo(loop[i], 4);
  });

  it('stays silent on silence, in every character', () => {
    const quiet = new Float32Array(4800);
    CHARACTERS.forEach((_, character) => {
      expect(peak(run({ character, drive: 1, squash: 1 }, quiet))).toBeLessThan(1e-6);
    });
  });

  it('never produces a runaway or broken signal', () => {
    for (const crunchFirst of [false, true]) {
      CHARACTERS.forEach((_, character) => {
        const out = run({ character, drive: 1, squash: 1, pump: 1, tone: 1, crunchFirst });
        expect(out.every(Number.isFinite)).toBe(true);
        expect(peak(out)).toBeLessThan(4);
      });
    }
  });

  it('squashes: a quiet hit ends up closer in level to a loud one', () => {
    // half a second of loud tone, then half a second of quiet tone
    const half = SR / 2;
    const tone = new Float32Array(SR).map((_, i) => (i < half ? 0.8 : 0.1) * Math.sin((2 * Math.PI * 200 * i) / SR));
    const spread = (out: Float32Array) => rms(out.subarray(half * 0.5, half)) / rms(out.subarray(half * 1.5));
    const open = spread(run({ squash: 0, drive: 0, tone: 1, pump: 0, match: false }, tone));
    const tight = spread(run({ squash: 1, drive: 0, tone: 1, pump: 0, match: false }, tone));
    expect(open).toBeGreaterThan(6);
    expect(tight).toBeLessThan(open / 3);
  });

  it('distorts: more drive flattens the peaks further', () => {
    CHARACTERS.forEach((_, character) => {
      const soft = crest(run({ character, squash: 0, drive: 0, tone: 1 }));
      const hard = crest(run({ character, squash: 0, drive: 1, tone: 1 }));
      expect(hard).toBeLessThan(soft);
    });
  });

  it('keeps the loudness close to the clean sound when matching', () => {
    CHARACTERS.forEach((_, character) => {
      const out = run({ character, drive: 0.8, squash: 0.8 }, loop, 6);
      expect(rms(out) / rms(loop)).toBeGreaterThan(0.7);
      expect(rms(out) / rms(loop)).toBeLessThan(1.4);
    });
  });

  it('gets darker as tone comes down', () => {
    const rough = (x: Float32Array) => {
      let d = 0;
      for (let i = 1; i < x.length; i++) d += (x[i] - x[i - 1]) ** 2;
      return Math.sqrt(d / x.length) / rms(x);
    };
    expect(rough(run({ tone: 0 }))).toBeLessThan(rough(run({ tone: 1 })) * 0.5);
  });

  it('the four characters really are different', () => {
    const outs = CHARACTERS.map((_, character) => run({ character, drive: 0.7, squash: 0 }));
    for (let a = 0; a < outs.length; a++)
      for (let b = a + 1; b < outs.length; b++) {
        const diff = new Float32Array(loop.length).map((_, i) => outs[a][i] - outs[b][i]);
        expect(rms(diff) / rms(outs[a])).toBeGreaterThan(0.05);
      }
  });
});
