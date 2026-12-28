// The sound of the crunch box: a compressor and a distortion, in either order,
// then a tone filter and a dry/wet mix. Plain arithmetic only (no browser APIs),
// so the same steps can be carried into a plugin later.

export const CHARACTERS = [
  { id: 'tape', name: 'Tape', about: 'Soft and rounded. Takes the top off.' },
  { id: 'tube', name: 'Tube', about: 'Warm and lopsided. Thickens the low end.' },
  { id: 'clip', name: 'Clip', about: 'Hard edges. Loud and flat-topped.' },
  { id: 'sampler', name: 'Sampler', about: 'Old 12-bit sampler. Gritty and grainy.' },
] as const;

export interface Params {
  character: number; // index into CHARACTERS
  drive: number; // 0..1, how hard the distortion is pushed
  squash: number; // 0..1, how much compression
  pump: number; // 0..1, how slowly the compressor lets go
  tone: number; // 0..1, dark to bright
  mix: number; // 0..1, clean to processed
  crunchFirst: boolean; // distort then compress, instead of compress then distort
  match: boolean; // keep the processed sound as loud as the clean one
  bypass: boolean;
}

export const DEFAULTS: Params = {
  character: 0,
  drive: 0.35,
  squash: 0.5,
  pump: 0.3,
  tone: 0.7,
  mix: 1,
  crunchFirst: false,
  match: true,
  bypass: false,
};

const SAMPLER_RATE = 26040; // the SP-1200's sample rate
const SAMPLER_STEPS = 2047; // 12 bits
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

export class Crunch {
  /** How many dB the compressor is turning down right now, for a meter. */
  reduction = 0;
  private p: Params = { ...DEFAULTS };
  private drive = 1;
  private mix = 1;
  private env = 0;
  private gain = 1;
  private matchGain = 1;
  private msDry = 0;
  private msWet = 0;
  // per channel
  private tape = [0, 0];
  private dcIn = [0, 0];
  private dcOut = [0, 0];
  private phase = [1, 1];
  private held = [0, 0];
  private lp1 = [0, 0];
  private lp2 = [0, 0];

  constructor(private sr: number) {}

  set(p: Params) {
    this.p = { ...p };
  }

  private shape(x: number, ch: number): number {
    let y: number;
    switch (this.p.character) {
      case 1: // tube: the two halves of the wave bend differently
        y = x >= 0 ? 1 - Math.exp(-x) : -(1 - Math.exp(0.6 * x)) / 0.6;
        break;
      case 2: {
        // clip: flat tops with slightly rounded corners
        const c = clamp(x, -1, 1);
        y = 1.5 * c - 0.5 * c * c * c;
        break;
      }
      case 3: // sampler: hold each sample too long, and round it to 12 bits
        this.phase[ch] += SAMPLER_RATE / this.sr;
        if (this.phase[ch] >= 1) {
          this.phase[ch] -= 1;
          this.held[ch] = Math.round(clamp(x, -1, 1) * SAMPLER_STEPS) / SAMPLER_STEPS;
        }
        y = this.held[ch];
        break;
      default: {
        // tape: gentle squashing, a little lopsided, with the highs rolled off
        const bent = Math.tanh(x + 0.15) - Math.tanh(0.15);
        this.tape[ch] += (1 - Math.exp((-2 * Math.PI * 9000) / this.sr)) * (bent - this.tape[ch]);
        y = this.tape[ch];
      }
    }
    // lopsided shapes shift the wave off centre; bring it back
    const out = y - this.dcIn[ch] + 0.9995 * this.dcOut[ch];
    this.dcIn[ch] = y;
    this.dcOut[ch] = out;
    return out;
  }

  process(inL: Float32Array, inR: Float32Array, outL: Float32Array, outR: Float32Array) {
    const p = this.p;
    const sr = this.sr;
    const driveTo = 10 ** ((p.drive * 36) / 20);
    const ratio = 1 + p.squash * 19;
    const threshold = -6 - p.squash * 30; // dB
    const slope = 1 - 1 / ratio;
    const makeup = -threshold * slope * 0.5; // dB
    const attack = Math.exp(-1 / (0.00005 * sr)); // near instant, so hits are flattened rather than poking through
    const release = Math.exp(-1 / ((0.04 + p.pump * 0.56) * sr));
    const cutoff = Math.min(800 * 25 ** p.tone, 0.45 * sr);
    const lp = 1 - Math.exp((-2 * Math.PI * cutoff) / sr);
    const slow = 1 / sr; // about a second
    let reduction = 0;

    for (let i = 0; i < inL.length; i++) {
      const dryL = inL[i];
      const dryR = inR[i];
      if (p.bypass) {
        outL[i] = dryL;
        outR[i] = dryR;
        continue;
      }
      this.drive += (driveTo - this.drive) * 0.002;
      this.mix += (p.mix - this.mix) * 0.002;
      let l = dryL;
      let r = dryR;

      for (let stage = 0; stage < 2; stage++) {
        if ((stage === 0) === p.crunchFirst) {
          l = this.shape(l * this.drive, 0);
          r = this.shape(r * this.drive, 1);
        } else {
          // compressor: follow the louder channel so the stereo picture stays put
          const level = Math.max(Math.abs(l), Math.abs(r));
          const k = level > this.env ? attack : release;
          this.env = k * this.env + (1 - k) * level;
          const over = 20 * Math.log10(this.env + 1e-9) - threshold;
          // ease in over 6 dB around the threshold
          reduction = over <= -3 ? 0 : over < 3 ? (slope * (over + 3) ** 2) / 12 : slope * over;
          this.gain = 10 ** ((makeup - reduction) / 20);
          l *= this.gain;
          r *= this.gain;
        }
      }

      // tone: two gentle low-pass stages
      this.lp1[0] += lp * (l - this.lp1[0]);
      this.lp2[0] += lp * (this.lp1[0] - this.lp2[0]);
      this.lp1[1] += lp * (r - this.lp1[1]);
      this.lp2[1] += lp * (this.lp1[1] - this.lp2[1]);
      l = this.lp2[0];
      r = this.lp2[1];

      // loudness match: compare average power over the last second or so
      this.msDry += slow * (dryL * dryL + dryR * dryR - this.msDry);
      this.msWet += slow * (l * l + r * r - this.msWet);
      if (this.msDry > 1e-8) {
        const want = clamp(Math.sqrt(this.msDry / (this.msWet + 1e-12)), 0.05, 4);
        this.matchGain += (want - this.matchGain) * 0.0005;
      }
      if (p.match) {
        l *= this.matchGain;
        r *= this.matchGain;
      }

      outL[i] = dryL + (l - dryL) * this.mix;
      outR[i] = dryR + (r - dryR) * this.mix;
    }
    this.reduction = p.bypass ? 0 : reduction;
  }
}

/** A plain two-bar drum loop to test with, so there is something to play straight away. */
export function testBreak(sr: number, bpm = 92): Float32Array {
  const step = 60 / bpm / 4;
  const out = new Float32Array(Math.round(step * 32 * sr));
  let seed = 12345;
  const noise = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 31) - 1;
  const at = (s: number) => Math.round((s + (s % 2 ? 0.16 : 0)) * step * sr); // swung
  const add = (start: number, length: number, fn: (t: number) => number) => {
    for (let i = 0; i < length * sr; i++) out[(start + i) % out.length] += fn(i / sr);
  };
  const kick = (s: number, g = 1) =>
    add(at(s), 0.35, (t) => g * 0.8 * Math.exp(-t / 0.09) * Math.sin(2 * Math.PI * (48 * t + (70 * (1 - Math.exp(-t / 0.03))) * 0.03)));
  const snare = (s: number, g = 1) => {
    let last = 0;
    add(at(s), 0.25, (t) => {
      const n = noise();
      const hiss = n - last; // crude high-pass
      last = n;
      return g * (0.3 * Math.exp(-t / 0.05) * Math.sin(2 * Math.PI * 185 * t) + 0.22 * Math.exp(-t / 0.07) * hiss);
    });
  };
  const hat = (s: number, g = 1) => {
    let a = 0;
    let b = 0;
    add(at(s), 0.08, (t) => {
      const n = noise();
      const d1 = n - a;
      const d2 = d1 - b;
      a = n;
      b = d1;
      return g * 0.07 * Math.exp(-t / 0.018) * d2;
    });
  };
  [0, 7, 10, 16, 19, 26].forEach((s) => kick(s));
  kick(29, 0.6);
  [4, 12, 20, 28].forEach((s) => snare(s));
  snare(31, 0.35);
  for (let s = 0; s < 32; s += 2) hat(s, s % 4 ? 0.6 : 1);
  [15, 23].forEach((s) => hat(s, 0.5));
  return out;
}
