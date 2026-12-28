// Stand-in drum sounds for sketching without the DRM1 connected.
// Voice order matches VOICES in core/pattern.ts. These are rough analog-style
// approximations, not a model of the DRM1.

export class DrumSynth {
  private out: GainNode;
  private noise: AudioBuffer;

  constructor(private ctx: AudioContext, to: AudioNode = ctx.destination) {
    const comp = ctx.createDynamicsCompressor();
    comp.connect(to);
    this.out = ctx.createGain();
    this.out.gain.value = 0.7;
    this.out.connect(comp);

    this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }

  trigger(voice: number, velocity: number, t: number) {
    const g = (velocity / 127) ** 1.5;
    switch (voice) {
      case 0: // kick
        this.tone(t, 160, 46, 0.07, 0.45, g);
        break;
      // Drums 1 and 2 are tuned as bass notes a fourth apart (A1 and D2). A triangle
      // wave gives them overtones, so they still read on small speakers.
      case 1: // drum 1
        this.tone(t, 75, 55, 0.04, 0.4, g * 0.9, 'triangle');
        break;
      case 2: // drum 2
        this.tone(t, 100, 73.4, 0.04, 0.34, g * 0.85, 'triangle');
        break;
      case 3: // multi: two detuned squares, bell-ish
        this.tone(t, 540, 540, 0.01, 0.14, g * 0.18, 'square', 1800);
        this.tone(t, 807, 807, 0.01, 0.1, g * 0.18, 'square', 1800);
        break;
      case 4: // snare
        this.tone(t, 280, 170, 0.04, 0.12, g * 0.5);
        this.hiss(t, 'highpass', 1800, 0.7, 0.17, g * 0.6);
        break;
      case 5: // closed hat
        this.hiss(t, 'highpass', 7500, 0.7, 0.045, g * 0.4);
        break;
      case 6: // open hat
        this.hiss(t, 'highpass', 6500, 0.7, 0.32, g * 0.35);
        break;
      case 7: // clap: three quick bursts then a tail
        for (const dt of [0, 0.011, 0.022]) this.hiss(t + dt, 'bandpass', 1300, 1.5, 0.012, g * 0.7);
        this.hiss(t + 0.03, 'bandpass', 1300, 1.2, 0.16, g * 0.7);
        break;
    }
  }

  private env(t: number, decay: number, gain: number) {
    const amp = this.ctx.createGain();
    amp.gain.setValueAtTime(Math.max(gain, 0.0002), t);
    amp.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    amp.connect(this.out);
    return amp;
  }

  private tone(
    t: number,
    from: number,
    to: number,
    sweep: number,
    decay: number,
    gain: number,
    type: OscillatorType = 'sine',
    bandpass?: number,
  ) {
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(from, t);
    osc.frequency.exponentialRampToValueAtTime(to, t + sweep);
    let node: AudioNode = osc;
    if (bandpass) {
      const f = this.ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = bandpass;
      osc.connect(f);
      node = f;
    }
    node.connect(this.env(t, decay, gain));
    osc.start(t);
    osc.stop(t + decay + 0.02);
  }

  private hiss(t: number, type: BiquadFilterType, freq: number, q: number, decay: number, gain: number) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    src.connect(f).connect(this.env(t, decay, gain));
    src.start(t, Math.random() * 0.5);
    src.stop(t + decay + 0.02);
  }
}
