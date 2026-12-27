import './style.css';
import {
  MAX_STEPS,
  PATTERN_SLOTS,
  TEMPLATES,
  VELOCITY,
  VOICES,
  applyEuclid,
  clamp,
  clearTrack,
  defaultProject,
  emptyPattern,
  fromTemplate,
  hitCount,
  normalizeProject,
  rotate,
  setLength,
  type Level,
  type Pattern,
  type Project,
  type Track,
} from './core/pattern';
import { MidiOut } from './engine/midi';
import { Scheduler } from './engine/scheduler';
import { DrumSynth } from './engine/synth';

const STORAGE_KEY = 'drm-sequencer-v1';
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// ---- state -----------------------------------------------------------------

function load(): Project {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? normalizeProject(JSON.parse(raw)) : defaultProject();
  } catch {
    return defaultProject();
  }
}

let project = load();
let clipboard: Pattern | undefined;

const pattern = () => project.patterns[project.current];

function commit() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(project));
  render();
}

function editTrack(index: number, fn: (t: Track) => Track) {
  pattern().tracks[index] = fn(pattern().tracks[index]);
  commit();
}

function editAll(fn: (t: Track) => Track) {
  pattern().tracks = pattern().tracks.map(fn);
  commit();
}

// ---- playback --------------------------------------------------------------

const midi = new MidiOut();
let ctx: AudioContext | undefined;
let synth: DrumSynth | undefined;
let scheduler: Scheduler | undefined;
const playhead: { step: number; time: number }[] = [];
let shownStep = -1;

function ensureAudio() {
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: 'interactive' });
    synth = new DrumSynth(ctx);
    const audio = ctx;
    scheduler = new Scheduler(audio, {
      project: () => project,
      step: (step, time) => playhead.push({ step, time }),
      trig: (voice, velocity, time) => {
        if (project.preview) synth!.trigger(voice, velocity, time);
        const at = performance.now() + (time - audio.currentTime) * 1000;
        midi.note(project.midi.channel, project.midi.notes[voice], velocity, at);
      },
    });
  }
  void ctx.resume();
}

function togglePlay() {
  ensureAudio();
  if (scheduler!.playing) {
    scheduler!.stop();
    playhead.length = 0;
    shownStep = -1;
    showPlayhead();
  } else {
    scheduler!.start();
  }
  $('play').textContent = scheduler!.playing ? 'Stop' : 'Play';
}

function audition(voice: number, level: Level) {
  if (scheduler?.playing || !level) return;
  ensureAudio();
  const velocity = VELOCITY[level];
  if (project.preview) synth!.trigger(voice, velocity, ctx!.currentTime + 0.01);
  midi.note(project.midi.channel, project.midi.notes[voice], velocity, performance.now());
}

function showPlayhead() {
  document.querySelectorAll('.cell.ph').forEach((c) => c.classList.remove('ph'));
  if (shownStep < 0) return;
  pattern().tracks.forEach((t, i) => {
    document.querySelector(`.cell[data-t="${i}"][data-s="${shownStep % t.length}"]`)?.classList.add('ph');
  });
}

function frame() {
  if (ctx && scheduler?.playing) {
    let changed = false;
    while (playhead.length && playhead[0].time <= ctx.currentTime) {
      shownStep = playhead.shift()!.step;
      changed = true;
    }
    if (changed) showPlayhead();
  }
  requestAnimationFrame(frame);
}

// ---- grid ------------------------------------------------------------------

const grid = $('grid');

function render() {
  const p = pattern();
  grid.innerHTML = p.tracks
    .map((t, i) => {
      const cells = Array.from(
        { length: t.length },
        (_, s) => `<div class="cell l${t.steps[s]}" data-t="${i}" data-s="${s}"></div>`,
      ).join('');
      return `<div class="row${t.mute ? ' muted-row' : ''}">
        <button class="name${t.mute ? ' muted' : ''}" data-act="mute" data-t="${i}" title="Mute">${VOICES[i].name}</button>
        <button class="mini" data-act="rotL" data-t="${i}" title="Rotate one step earlier">◀</button>
        <button class="mini" data-act="rotR" data-t="${i}" title="Rotate one step later">▶</button>
        <span class="lbl">hits</span><input type="number" min="0" max="${t.length}" value="${hitCount(t)}" data-act="hits" data-t="${i}" title="Spread this many hits evenly" />
        <span class="lbl">len</span><input type="number" min="1" max="${MAX_STEPS}" value="${t.length}" data-act="len" data-t="${i}" title="Track length in steps" />
        <button class="mini" data-act="clear" data-t="${i}" title="Clear track">×</button>
        <div class="cells">${cells}</div>
      </div>`;
    })
    .join('');

  $('slots').innerHTML = project.patterns
    .map((pat, i) => {
      const used = pat.tracks.some((t) => hitCount(t) > 0);
      return `<button data-slot="${i}" class="${i === project.current ? 'on' : ''}${used ? ' used' : ''}">${i + 1}</button>`;
    })
    .join('');

  $<HTMLInputElement>('bpm').value = String(project.bpm);
  $<HTMLInputElement>('swing').value = String(project.swing);
  $('swingOut').textContent = `${Math.round(project.swing * 100)}%`;
  $<HTMLInputElement>('allLen').value = String(Math.max(...p.tracks.map((t) => t.length)));
  $<HTMLInputElement>('midiCh').value = String(project.midi.channel);
  $<HTMLInputElement>('preview').checked = project.preview;
  showPlayhead();
}

// drawing: the first cell touched decides whether the drag adds or removes hits
let paint: Level | undefined;

function setStep(t: number, s: number, level: Level) {
  const track = pattern().tracks[t];
  if (track.steps[s] === level) return;
  track.steps[s] = level;
  commit();
}

grid.addEventListener('pointerdown', (e) => {
  const cell = (e.target as HTMLElement).closest<HTMLElement>('.cell');
  if (!cell) return;
  e.preventDefault();
  const t = Number(cell.dataset.t);
  const s = Number(cell.dataset.s);
  const now = pattern().tracks[t].steps[s];
  if (e.shiftKey || e.button === 2) {
    const next = (now === 0 ? 2 : now === 2 ? 3 : now === 3 ? 1 : 2) as Level;
    setStep(t, s, next);
    audition(t, next);
    return;
  }
  paint = now ? 0 : 2;
  setStep(t, s, paint);
  audition(t, paint);
});

grid.addEventListener('pointerover', (e) => {
  if (paint === undefined || !(e.buttons & 1)) return;
  const cell = (e.target as HTMLElement).closest<HTMLElement>('.cell');
  if (cell) setStep(Number(cell.dataset.t), Number(cell.dataset.s), paint);
});

window.addEventListener('pointerup', () => (paint = undefined));
grid.addEventListener('contextmenu', (e) => e.preventDefault());

grid.addEventListener('click', (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('button[data-act]');
  if (!el) return;
  const t = Number(el.dataset.t);
  switch (el.dataset.act) {
    case 'mute':
      return editTrack(t, (tr) => ({ ...tr, mute: !tr.mute }));
    case 'rotL':
      return editTrack(t, (tr) => rotate(tr, -1));
    case 'rotR':
      return editTrack(t, (tr) => rotate(tr, 1));
    case 'clear':
      return editTrack(t, clearTrack);
  }
});

grid.addEventListener('change', (e) => {
  const el = e.target as HTMLInputElement;
  const t = Number(el.dataset.t);
  if (el.dataset.act === 'hits') editTrack(t, (tr) => applyEuclid(tr, Number(el.value)));
  if (el.dataset.act === 'len') editTrack(t, (tr) => setLength(tr, Number(el.value)));
});

// ---- transport and pattern controls ----------------------------------------

$('play').addEventListener('click', togglePlay);

window.addEventListener('keydown', (e) => {
  const tag = (e.target as HTMLElement).tagName;
  if (e.code !== 'Space' || tag === 'INPUT' || tag === 'SELECT') return;
  e.preventDefault();
  if (tag === 'BUTTON') (e.target as HTMLElement).blur(); // or keyup would also click it
  togglePlay();
});

$<HTMLInputElement>('bpm').addEventListener('change', (e) => {
  project.bpm = clamp(Number((e.target as HTMLInputElement).value) || project.bpm, 40, 300);
  commit();
});

$<HTMLInputElement>('swing').addEventListener('input', (e) => {
  project.swing = Number((e.target as HTMLInputElement).value);
  $('swingOut').textContent = `${Math.round(project.swing * 100)}%`;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(project));
});

$('slots').addEventListener('click', (e) => {
  const slot = (e.target as HTMLElement).dataset.slot;
  if (slot === undefined) return;
  project.current = Number(slot);
  commit();
});

$('copy').addEventListener('click', () => (clipboard = structuredClone(pattern())));
$('paste').addEventListener('click', () => {
  if (!clipboard) return;
  project.patterns[project.current] = structuredClone(clipboard);
  commit();
});

const templateSelect = $<HTMLSelectElement>('template');
TEMPLATES.forEach((t, i) => templateSelect.add(new Option(`${t.name} (${t.bpm})`, String(i))));
templateSelect.addEventListener('change', () => {
  const t = TEMPLATES[Number(templateSelect.value)];
  templateSelect.value = '';
  if (!t) return;
  project.patterns[project.current] = fromTemplate(t);
  project.bpm = t.bpm;
  commit();
});

$<HTMLInputElement>('allLen').addEventListener('change', (e) => {
  const len = Number((e.target as HTMLInputElement).value);
  editAll((t) => setLength(t, len));
});
$('rotAllL').addEventListener('click', () => editAll((t) => rotate(t, -1)));
$('rotAllR').addEventListener('click', () => editAll((t) => rotate(t, 1)));
$('clearAll').addEventListener('click', () => {
  project.patterns[project.current] = emptyPattern();
  commit();
});

// ---- MIDI and files --------------------------------------------------------

const midiOutSelect = $<HTMLSelectElement>('midiOut');

function renderMidi() {
  const names = midi.outputs();
  midiOutSelect.innerHTML = '<option value="">None</option>';
  names.forEach((n) => midiOutSelect.add(new Option(n, n)));
  const found = midi.select(project.midi.output);
  midiOutSelect.value = found ? project.midi.output : '';
  $('midiConnect').hidden = midi.connected;
  $('midiStatus').textContent = !midi.supported
    ? 'This browser has no Web MIDI. Use Chrome or Edge.'
    : !midi.connected
      ? ''
      : !names.length
        ? 'No MIDI outputs found.'
        : project.midi.output && !found
          ? `"${project.midi.output}" is not connected.`
          : '';
}

async function connectMidi() {
  try {
    await midi.connect();
  } catch {
    $('midiStatus').textContent = 'MIDI access was blocked for this page.';
    return;
  }
  renderMidi();
}

midi.onchange = renderMidi;
$('midiConnect').addEventListener('click', connectMidi);

midiOutSelect.addEventListener('change', () => {
  project.midi.output = midiOutSelect.value;
  commit();
  renderMidi();
});

$<HTMLInputElement>('midiCh').addEventListener('change', (e) => {
  project.midi.channel = clamp(Number((e.target as HTMLInputElement).value) || 10, 1, 16);
  commit();
});

$<HTMLInputElement>('preview').addEventListener('change', (e) => {
  project.preview = (e.target as HTMLInputElement).checked;
  commit();
});

function renderNotes() {
  $('notes').innerHTML = VOICES.map(
    (v, i) =>
      `<label>${v.name} <input type="number" min="0" max="127" data-note="${i}" value="${project.midi.notes[i]}" /></label>`,
  ).join('');
}

$('notes').addEventListener('change', (e) => {
  const el = e.target as HTMLInputElement;
  project.midi.notes[Number(el.dataset.note)] = clamp(Number(el.value) | 0, 0, 127);
  commit();
});

$('export').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'drm-project.json';
  a.click();
  URL.revokeObjectURL(a.href);
});

const importFile = $<HTMLInputElement>('importFile');
$('import').addEventListener('click', () => importFile.click());
importFile.addEventListener('change', async () => {
  const file = importFile.files?.[0];
  importFile.value = '';
  if (!file) return;
  try {
    project = normalizeProject(JSON.parse(await file.text()));
  } catch {
    alert('That file is not a DRM sequencer project.');
    return;
  }
  commit();
  renderNotes();
  renderMidi();
});

// ---- start -----------------------------------------------------------------

console.assert(project.patterns.length === PATTERN_SLOTS);
render();
renderNotes();
renderMidi();
// Reconnect quietly if this page was already allowed to use MIDI.
if (project.midi.output && midi.supported) {
  navigator.permissions
    ?.query({ name: 'midi' as PermissionName })
    .then((s) => {
      if (s.state === 'granted') void connectMidi();
    })
    .catch(() => {});
}
requestAnimationFrame(frame);
