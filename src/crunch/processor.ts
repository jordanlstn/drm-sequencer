// Runs the crunch on the browser's audio thread.
import { Crunch, type Params } from './dsp';

declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, ctor: unknown): void;

class CrunchProcessor extends AudioWorkletProcessor {
  private crunch = new Crunch(sampleRate);
  private blocks = 0;

  constructor() {
    super();
    this.port.onmessage = (e) => this.crunch.set(e.data as Params);
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input?.length || !output?.length) return true; // nothing plugged in yet
    const inL = input[0];
    const inR = input[1] ?? input[0];
    const outL = output[0];
    const outR = output[1] ?? new Float32Array(outL.length);
    this.crunch.process(inL, inR, outL, outR);
    // tell the page how hard the compressor is working, about 20 times a second
    if (++this.blocks % 18 === 0) this.port.postMessage(this.crunch.reduction);
    return true;
  }
}

registerProcessor('crunch', CrunchProcessor);
