import { VELOCITY, ducked, playPattern, resolveTracks, type Project } from '../core/pattern';

const LOOKAHEAD = 0.12; // seconds scheduled ahead of the audio clock
const TICK_MS = 25;

export interface SchedulerHooks {
  project: () => Project;
  /** A voice fires. `time` is on the AudioContext clock. */
  trig: (voice: number, velocity: number, time: number) => void;
  /** A step starts, whether or not anything fires on it. */
  step: (step: number, time: number) => void;
}

/**
 * Looks a short way ahead on the audio clock and hands out exact trigger times.
 * The tick comes from a worker so playback keeps going in a background tab.
 */
export class Scheduler {
  private worker: Worker | undefined;
  private nextTime = 0;
  private stepIndex = 0;

  constructor(
    private ctx: AudioContext,
    private hooks: SchedulerHooks,
  ) {}

  get playing() {
    return !!this.worker;
  }

  start() {
    if (this.worker) return;
    this.stepIndex = 0;
    this.nextTime = this.ctx.currentTime + 0.06;
    const src = `setInterval(() => postMessage(0), ${TICK_MS})`;
    this.worker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    this.worker.onmessage = () => this.tick();
    this.tick();
  }

  stop() {
    this.worker?.terminate();
    this.worker = undefined;
  }

  private tick() {
    while (this.nextTime < this.ctx.currentTime + LOOKAHEAD) {
      const p = this.hooks.project();
      const stepDur = 60 / p.bpm / 4;
      const time = this.nextTime + (this.stepIndex % 2 ? p.swing * stepDur : 0);
      this.hooks.step(this.stepIndex, time);
      const pattern = p.patterns[p.current];
      const tracks = resolveTracks(pattern);
      const plays = playPattern(pattern, tracks);
      tracks.forEach((track, voice) => {
        if (track.mute) return;
        const i = this.stepIndex % track.length;
        const level = plays[voice].levels[i];
        if (!level || ducked(tracks, plays, voice, this.stepIndex)) return;
        // a roll fires again inside the step, a little quieter
        const count = plays[voice].rolls[i];
        for (let k = 0; k < count; k++) {
          const velocity = k ? Math.round(VELOCITY[level] * 0.7) : VELOCITY[level];
          this.hooks.trig(voice, velocity, time + (k * stepDur) / count);
        }
      });
      this.stepIndex++;
      this.nextTime += stepDur;
    }
  }
}
