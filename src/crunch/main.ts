import '../style.css';
import './crunch.css';
import { CHARACTERS, DEFAULTS, testBreak, type Params } from './dsp';
import processorUrl from './processor.ts?worker&url';

const STORAGE_KEY = 'crunch-v1';
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const SLIDERS = ['drive', 'squash', 'pump', 'tone', 'mix'] as const;

// Places to start from. Names describe the sound, nothing more.
const PRESETS: { name: string; params: Partial<Params> }[] = [
  { name: 'Dusty sampler', params: { character: 3, drive: 0.45, squash: 0.45, pump: 0.15, tone: 0.55, mix: 1, crunchFirst: false } },
  { name: 'Smashed kit', params: { character: 0, drive: 0.55, squash: 0.85, pump: 0.35, tone: 0.5, mix: 1, crunchFirst: true } },
  { name: 'Warm and thick', params: { character: 1, drive: 0.4, squash: 0.5, pump: 0.25, tone: 0.6, mix: 0.7, crunchFirst: false } },
  { name: 'Hard and loud', params: { character: 2, drive: 0.6, squash: 0.6, pump: 0.1, tone: 0.75, mix: 1, crunchFirst: false } },
  { name: 'Barely there', params: { character: 0, drive: 0.15, squash: 0.25, pump: 0.3, tone: 0.9, mix: 1, crunchFirst: false } },
];

function load(): Params {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}'), bypass: false };
  } catch {
    return { ...DEFAULTS };
  }
}
let params = load();

// ---- sound -----------------------------------------------------------------

type Source = 'loop' | 'file' | 'live';
let ctx: AudioContext | undefined;
let node: AudioWorkletNode | undefined;
let volume: GainNode | undefined;
let playing: AudioNode | undefined;
let source: Source = 'loop';
let fileBuffer: AudioBuffer | undefined;
let stream: MediaStream | undefined;

async function ensureAudio() {
  if (ctx) return;
  ctx = new AudioContext({ latencyHint: 'interactive' });
  await ctx.audioWorklet.addModule(processorUrl);
  node = new AudioWorkletNode(ctx, 'crunch', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
  node.port.onmessage = (e) => showMeter(e.data as number);
  volume = ctx.createGain();
  volume.gain.value = Number($<HTMLInputElement>('volume').value);
  node.connect(volume).connect(ctx.destination);
  send();
}

const send = () => node?.port.postMessage(params);

function stop() {
  if (playing instanceof AudioBufferSourceNode) playing.stop();
  playing?.disconnect();
  playing = undefined;
  stream?.getTracks().forEach((t) => t.stop());
  stream = undefined;
  showMeter(0);
  $('play').textContent = 'Play';
}

async function start() {
  await ensureAudio();
  await ctx!.resume();
  stop();
  $('status').textContent = '';
  if (source === 'live') {
    try {
      // ask for the raw input: no echo cancelling or automatic levelling
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
    } catch {
      $('status').textContent = 'The audio input was blocked or not found.';
      return;
    }
    playing = ctx!.createMediaStreamSource(stream);
  } else {
    let buffer = fileBuffer;
    if (source === 'loop' || !buffer) {
      const data = testBreak(ctx!.sampleRate);
      buffer = ctx!.createBuffer(1, data.length, ctx!.sampleRate);
      buffer.getChannelData(0).set(data);
    }
    const player = ctx!.createBufferSource();
    player.buffer = buffer;
    player.loop = true;
    player.start();
    playing = player;
  }
  playing.connect(node!);
  $('play').textContent = 'Stop';
}

const toggle = () => (playing ? stop() : void start());

// ---- controls --------------------------------------------------------------

function showMeter(db: number) {
  $('meterFill').style.width = `${Math.min(100, (db / 30) * 100)}%`;
}

function render() {
  SLIDERS.forEach((id) => ($<HTMLInputElement>(id).value = String(params[id])));
  document.querySelectorAll<HTMLElement>('#character button').forEach((b) => {
    b.classList.toggle('on', Number(b.dataset.character) === params.character);
  });
  document.querySelectorAll<HTMLElement>('#order button').forEach((b) => {
    b.classList.toggle('on', (b.dataset.first === 'true') === params.crunchFirst);
  });
  document.querySelectorAll<HTMLElement>('#source button').forEach((b) => b.classList.toggle('on', b.dataset.source === source));
  $('match').classList.toggle('on', params.match);
  $('bypass').classList.toggle('on', params.bypass);
  $('bypass').textContent = params.bypass ? 'Clean (on)' : 'Clean';
}

function change(next: Partial<Params>) {
  params = { ...params, ...next };
  // saved with the Clean switch as it is, so the sequencer page can follow it live
  localStorage.setItem(STORAGE_KEY, JSON.stringify(params));
  send();
  render();
}

$('character').innerHTML = CHARACTERS.map(
  (c, i) => `<button data-character="${i}">${c.name}<small>${c.about}</small></button>`,
).join('');
$('presets').innerHTML = PRESETS.map((p, i) => `<button data-preset="${i}">${p.name}</button>`).join('');

$('character').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('button');
  if (b) change({ character: Number(b.dataset.character) });
});
$('presets').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('button');
  if (b) change(PRESETS[Number(b.dataset.preset)].params);
});
$('order').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('button');
  if (b) change({ crunchFirst: b.dataset.first === 'true' });
});
SLIDERS.forEach((id) => {
  $<HTMLInputElement>(id).addEventListener('input', (e) => change({ [id]: Number((e.target as HTMLInputElement).value) }));
});
$('match').addEventListener('click', () => change({ match: !params.match }));
$('bypass').addEventListener('click', () => change({ bypass: !params.bypass }));
$<HTMLInputElement>('volume').addEventListener('input', (e) => {
  if (volume) volume.gain.value = Number((e.target as HTMLInputElement).value);
});

$('play').addEventListener('click', toggle);
window.addEventListener('keydown', (e) => {
  const tag = (e.target as HTMLElement).tagName;
  if (e.code !== 'Space' || tag === 'INPUT') return;
  e.preventDefault();
  if (tag === 'BUTTON') (e.target as HTMLElement).blur();
  change({ bypass: !params.bypass }); // space flips between clean and processed
});

const fileInput = $<HTMLInputElement>('file');
$('source').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('button');
  if (!b) return;
  const picked = b.dataset.source as Source;
  if (picked === 'file') return fileInput.click();
  source = picked;
  render();
  void start();
});
fileInput.addEventListener('change', async () => {
  const file = fileInput.files?.[0];
  fileInput.value = '';
  if (!file) return;
  await ensureAudio();
  try {
    fileBuffer = await ctx!.decodeAudioData(await file.arrayBuffer());
  } catch {
    $('status').textContent = 'That file could not be read as audio.';
    return;
  }
  source = 'file';
  render();
  void start();
});

render();
