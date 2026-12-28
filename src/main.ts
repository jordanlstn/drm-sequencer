import './style.css';
import {
  ECHO_MAX,
  MAX_STEPS,
  MODES,
  TEMPLATES,
  VELOCITY,
  VOICES,
  applyEuclid,
  clamp,
  clearTrack,
  defaultProject,
  diceTrack,
  doubleTrack,
  ducked,
  emptyPattern,
  fromTemplate,
  hitCount,
  isFollower,
  leadsTo,
  nextName,
  normalizeProject,
  playPattern,
  randomFollows,
  resolveTracks,
  rotate,
  setLength,
  shiftTrack,
  varyEndings,
  VERSION_KINDS,
  VERSION_NAMES,
  dropVersions,
  makeVersion,
  makeVersions,
  switchVersion,
  type Level,
  type Mode,
  type TrackPlay,
  effectiveDensity,
  writeIn,
  type Project,
  type Track,
} from './core/pattern';
import { DEFAULTS as CRUNCH_DEFAULTS } from './crunch/dsp';
import crunchUrl from './crunch/processor.ts?worker&url';
import { MidiOut } from './engine/midi';
import { CC, COLOR, Push2, type Encoder } from './engine/push2';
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
let selected = 0; // track shown in the track bar
let drawLevel: Level = 2;
const PAGE = 16; // steps on screen at once
let page = 0;
let follow = true; // keep the playing page on screen

const longest = () => Math.max(...resolveTracks(pattern()).map((t) => t.length));
const pageCount = () => Math.ceil(longest() / PAGE);
/** The page the playhead is on, judged by the longest track. */
const playPage = () => (shownStep < 0 ? -1 : Math.floor((shownStep % longest()) / PAGE));

const pattern = () => project.patterns[project.current];

// Every change can be undone. Each save keeps what was there before; changes that
// belong to one gesture (a drag, a slider move) share a name and count as one step.
const undoStack: string[] = [];
let savedState = JSON.stringify(project);
let lastGesture = '';
let lastGestureAt = 0;

function save(gesture = '') {
  const now = JSON.stringify(project);
  if (now === savedState) return;
  const at = performance.now();
  const same = gesture !== '' && gesture === lastGesture && at - lastGestureAt < 1200;
  if (!same) {
    undoStack.push(savedState);
    if (undoStack.length > 100) undoStack.shift();
  }
  lastGesture = gesture;
  lastGestureAt = at;
  savedState = now;
  localStorage.setItem(STORAGE_KEY, now);
}

/** Keep a change that isn't worth an undo step of its own, such as switching version. */
function persist() {
  savedState = JSON.stringify(project);
  localStorage.setItem(STORAGE_KEY, savedState);
}

// Versions. A switch asked for while playing waits for the next bar, so it lands in time.
let pendingVersion = -1;
let redraw = false; // set from the scheduler; the next frame draws
function showVersion(to: number) {
  pendingVersion = -1;
  project.patterns[project.current] = switchVersion(pattern(), to);
  persist();
}

function commit(gesture = '') {
  save(gesture);
  render();
}

function undo() {
  const before = undoStack.pop();
  if (before === undefined) return;
  project = normalizeProject(JSON.parse(before));
  pendingVersion = -1;
  savedState = before;
  lastGesture = '';
  localStorage.setItem(STORAGE_KEY, before);
  render();
  renderNotes();
  renderMidi();
}

function editTrack(index: number, fn: (t: Track) => Track) {
  pattern().tracks[index] = fn(pattern().tracks[index]);
  commit();
}

/** Change every track that has steps of its own; followers just keep following. */
function editOwn(fn: (t: Track, i: number) => Track) {
  pattern().tracks = pattern().tracks.map((t, i) => (isFollower(t, i) ? t : fn(t, i)));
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

// The built-in sounds can run through the crunch box. Its settings live in the
// crunch page's storage, so turning a knob there changes the sound here at once.
const CRUNCH_KEY = 'crunch-v1';
const CRUNCH_ON_KEY = 'drm-sequencer-crunch';
let crunchOn = localStorage.getItem(CRUNCH_ON_KEY) === 'on';
let bus: GainNode | undefined;
let crunchNode: AudioWorkletNode | undefined;
let crunchLoading: Promise<void> | undefined;

function crunchParams() {
  try {
    return { ...CRUNCH_DEFAULTS, ...JSON.parse(localStorage.getItem(CRUNCH_KEY) ?? '{}') };
  } catch {
    return CRUNCH_DEFAULTS;
  }
}

async function routeCrunch() {
  if (!ctx || !bus) return;
  if (crunchOn && !crunchNode) {
    crunchLoading ??= ctx.audioWorklet.addModule(crunchUrl);
    await crunchLoading;
    crunchNode ??= new AudioWorkletNode(ctx, 'crunch', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
    crunchNode.connect(ctx.destination);
  }
  bus.disconnect();
  if (crunchOn && crunchNode) {
    crunchNode.port.postMessage(crunchParams());
    bus.connect(crunchNode);
  } else bus.connect(ctx.destination);
}

window.addEventListener('storage', (e) => {
  if (e.key === CRUNCH_KEY) crunchNode?.port.postMessage(crunchParams());
});

function ensureAudio() {
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: 'interactive' });
    bus = ctx.createGain();
    bus.connect(ctx.destination);
    synth = new DrumSynth(ctx, bus);
    void routeCrunch();
    const audio = ctx;
    scheduler = new Scheduler(audio, {
      project: () => project,
      step: (step, time) => {
        if (pendingVersion >= 0 && step % 16 === 0) {
          showVersion(pendingVersion);
          redraw = true;
        }
        playhead.push({ step, time });
      },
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
  paintPush();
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
  const playing = playPage();
  document.querySelectorAll<HTMLElement>('#pages button').forEach((b) => {
    b.classList.toggle('playing', Number(b.dataset.page) === playing);
  });
  paintPush();
  if (shownStep < 0) return;
  resolveTracks(pattern()).forEach((t, i) => {
    // a short drum can have the same step on screen more than once
    document.querySelectorAll(`.cell[data-t="${i}"][data-s="${shownStep % t.length}"]`).forEach((c) => c.classList.add('ph'));
  });
}

function frame() {
  if (redraw) {
    redraw = false;
    render();
  }
  if (ctx && scheduler?.playing) {
    let changed = false;
    while (playhead.length && playhead[0].time <= ctx.currentTime) {
      shownStep = playhead.shift()!.step;
      changed = true;
    }
    if (changed) {
      // don't turn the page under a finger that is drawing
      if (follow && !paint && playPage() !== page) {
        page = playPage();
        render();
      } else showPlayhead();
    }
  }
  requestAnimationFrame(frame);
}

// ---- grid ------------------------------------------------------------------

const grid = $('grid');
const patternSelect = $<HTMLSelectElement>('pattern');
let patternSig = '';
const modeSelect = $<HTMLSelectElement>('mode');
const duckButtons = $('duck');
const motherSelect = $<HTMLSelectElement>('mother');
motherSelect.add(new Option('Nothing', '-1'));
VOICES.forEach((v, i) => motherSelect.add(new Option(v.name, String(i))));
MODES.forEach((m) => modeSelect.add(new Option(m.name, m.id)));
duckButtons.innerHTML = VOICES.map((v, i) => `<button data-duck="${i}">${v.name}</button>`).join('');

/** One page of a track's steps, marking what density and ducking change. */
function cellsHtml(tracks: Track[], i: number, plays: TrackPlay[]): string {
  const t = tracks[i];
  const first = page * PAGE;
  const play = plays[i];
  // A drum shorter than the longest one keeps looping, so later pages show its
  // repeats, dimmed. Tapping a repeat changes the step it is a copy of.
  const shown = clamp(Math.max(...tracks.map((x) => x.length)) - first, 0, PAGE);
  return Array.from({ length: shown }, (_, k) => {
    const at = first + k;
    const s = at % t.length;
    const wrote = t.steps[s];
    const sounds = ducked(tracks, plays, i, at) ? 0 : play.levels[s];
    let cls = `l${wrote}`;
    if (wrote && !sounds) cls += ' cut';
    else if (!wrote && sounds) cls += ' add';
    else if (sounds > wrote) cls = `l${sounds} up`;
    if (sounds && play.rolls[s] > 1) cls += ' roll';
    if (Math.floor(at / 4) % 2) cls += ' alt';
    if (at >= t.length) cls += ' rep';
    return `<div class="cell ${cls}" data-t="${i}" data-s="${s}"></div>`;
  }).join('');
}

/** Redraw only the steps, leaving a slider that is being dragged alone. */
function refreshCells() {
  const tracks = resolveTracks(pattern());
  const plays = playPattern(pattern(), tracks);
  grid.querySelectorAll<HTMLElement>('.cells').forEach((el) => {
    const i = Number(el.dataset.row);
    el.innerHTML = cellsHtml(tracks, i, plays);
  });
  showPlayhead();
}

/** The slider's middle is "as written"; make it easy to land on. */
const snapDensity = (v: number) => (Math.abs(v - 1) < 0.07 ? 1 : v);

function render() {
  const p = pattern();
  const pages = pageCount();
  const tracks = resolveTracks(p);
  const plays = playPattern(p, tracks);
  page = clamp(page, 0, pages - 1);
  const spacer = '<span class="mini"></span>'.repeat(4);
  const beats = Array.from({ length: PAGE }, (_, k) => `<span>${k % 4 ? '' : page * PAGE + k + 1}</span>`).join('');
  const head = `<div class="row head">
      <span class="name"></span>${spacer}
      <span class="denshead" title="Each drum's density slider. Left thins its hits out, right adds more. The middle mark plays it exactly as drawn."><span>thin</span><b>Density</b><span>add</span></span>
      <div class="beats" title="Step numbers. A number marks the start of each beat.">${beats}</div>
    </div>`;
  grid.innerHTML = head + tracks
    .map((t, i) => {
      const cells = cellsHtml(tracks, i, plays);
      const linked = isFollower(t, i);
      const under = linked ? `<small>follows ${VOICES[t.follow].name}</small>` : '';
      const why = linked
        ? `Greyed out because this drum copies ${VOICES[t.follow].name}. Randomize ${VOICES[t.follow].name} instead.`
        : t.lock
          ? 'Greyed out because this drum is locked. Unlock it in the Randomize tab.'
          : 'Randomize: new random hits for this drum.';
      return `<div class="row${t.mute ? ' muted-row' : ''}${i === selected ? ' selected' : ''}${t.lock ? ' locked' : ''}${linked ? ' follower' : ''}">
        <button class="name" data-act="select" data-t="${i}" title="${VOICES[i].name}. Tap to choose it for the tabs below.${linked ? ` It is copying ${VOICES[t.follow].name}, so its steps cannot be drawn on.` : ''}${t.lock ? ' L means locked: skipped when randomizing all.' : ''}">${VOICES[i].name}${under}</button>
        <button class="mini${t.mute ? ' on' : ''}" data-act="mute" data-t="${i}" title="Mute: silence this drum, or bring it back.">M</button>
        <button class="mini" data-act="roll" data-t="${i}" title="${why}"${t.lock || linked ? ' disabled' : ''}>🎲</button>
        <button class="mini" data-act="rotL" data-t="${i}" title="Move this drum's hits one step earlier.">◀</button>
        <button class="mini" data-act="rotR" data-t="${i}" title="Move this drum's hits one step later.">▶</button>
        <input type="range" class="dens" min="0" max="2" step="0.02" value="${t.density}" data-act="density" data-t="${i}" title="Density for ${VOICES[i].name}. Left thins its hits out, right adds more. The middle mark plays it exactly as drawn." />
        <div class="cells" data-row="${i}">${cells}</div>
      </div>`;
    })
    .join('');

  const sel = tracks[selected];
  // A follower has no steps of its own to edit: its hits come from its mother.
  const following = isFollower(sel, selected);
  motherSelect.value = String(following ? sel.follow : -1);
  [...motherSelect.options].forEach((o) => {
    const i = Number(o.value);
    o.disabled = i >= 0 && leadsTo(p, i, selected);
  });
  $('offsetGroup').hidden = !following;
  $<HTMLInputElement>('motherOffset').value = String(sel.offset);
  $<HTMLInputElement>('motherOffset').max = String(sel.length - 1);
  document
    .querySelectorAll<HTMLButtonElement | HTMLInputElement>('#hits, #len, [data-target="hits"], [data-target="len"], #clearTrack')
    .forEach((el) => (el.disabled = following));
  $('trackName').textContent = VOICES[selected].name;
  $<HTMLInputElement>('hits').value = String(hitCount(sel));
  $<HTMLInputElement>('hits').max = String(sel.length);
  $<HTMLInputElement>('len').value = String(sel.length);
  $<HTMLInputElement>('diceQ').value = String(sel.dice.q);
  $<HTMLInputElement>('diceE').value = String(sel.dice.e);
  $<HTMLInputElement>('diceS').value = String(sel.dice.s);
  $('lock').classList.toggle('on', sel.lock);
  $<HTMLButtonElement>('roll').disabled = sel.lock || following;
  $<HTMLButtonElement>('rollTrackPage').disabled = sel.lock || following || page * PAGE >= sel.length;
  $<HTMLButtonElement>('rollAll').disabled = p.tracks.every((t) => t.lock);
  $<HTMLButtonElement>('rollPage').disabled = $<HTMLButtonElement>('rollAll').disabled;
  $<HTMLButtonElement>('rollEnds').disabled = $<HTMLButtonElement>('rollAll').disabled;
  $<HTMLButtonElement>('rollTrackEnds').disabled = sel.lock || following;
  $<HTMLButtonElement>('undoRoll').disabled = !undoStack.length;
  modeSelect.value = sel.mode;
  $('echoGroup').hidden = sel.mode !== 'echo';
  $<HTMLInputElement>('echoGap').value = String(sel.echo);
  duckButtons.querySelectorAll<HTMLButtonElement>('button').forEach((b) => {
    const i = Number(b.dataset.duck);
    b.classList.toggle('on', sel.duck.includes(i));
    b.hidden = i === selected;
  });
  $<HTMLButtonElement>('unshuffle').disabled = sel.seed === 0;
  $<HTMLButtonElement>('writeIn').disabled = following || effectiveDensity(p, sel) === 1;
  $<HTMLButtonElement>('writeInAll').disabled = tracks.every((t, i) => isFollower(t, i) || effectiveDensity(p, t) === 1);
  $<HTMLButtonElement>('doubleTrack').disabled = following || sel.length * 2 > MAX_STEPS;
  $<HTMLButtonElement>('doubleAll').disabled = p.tracks.every((t) => t.length * 2 > MAX_STEPS);
  document.querySelectorAll<HTMLElement>('#draw button').forEach((b) => {
    b.classList.toggle('on', Number(b.dataset.level) === drawLevel);
  });

  // Only rebuild the list when it changes, so an open dropdown isn't disturbed.
  const sig = JSON.stringify([project.current, project.patterns.map((x) => x.name)]);
  if (sig !== patternSig) {
    patternSig = sig;
    patternSelect.innerHTML = '';
    project.patterns.forEach((x, i) => patternSelect.add(new Option(x.name, String(i))));
    patternSelect.value = String(project.current);
    $<HTMLButtonElement>('deletePattern').disabled = project.patterns.length < 2;
  }

  $<HTMLInputElement>('density').value = String(p.density);
  $<HTMLInputElement>('bpm').value = String(project.bpm);
  $<HTMLInputElement>('swing').value = String(project.swing);
  $('swingOut').textContent = `${Math.round(project.swing * 100)}%`;
  $<HTMLInputElement>('allLen').value = String(longest());
  $('pages').innerHTML = [0, 1, 2, 3]
    .map(
      (i) =>
        `<button data-page="${i}" class="${i === page ? 'on' : ''}"${i < pages ? '' : ' disabled'} title="Page ${i + 1}: steps ${i * PAGE + 1} to ${(i + 1) * PAGE}. Amber is the page on screen; a green outline is the page playing now.${i < pages ? '' : ' Greyed out because no drum is that long yet.'}">${i + 1}</button>`,
    )
    .join('');
  const made = p.versions.length > 0;
  $('versions').innerHTML = VERSION_NAMES.map((name, i) => {
    const state = i === p.version ? 'on' : i === pendingVersion ? 'queued' : '';
    const what = i === 0 ? 'the pattern as you drew it' : ['', 'some drums drop out', 'two drums trade rhythms and one shifts', 'busier, and the second half answers the first'][i];
    const title = made
      ? `Version ${name}: ${what}. While playing, the switch waits for the next bar so it lands in time.`
      : i === 0
        ? 'Version A: the pattern as you drew it. Tap Make variations to get B, C and D.'
        : `Version ${name}: ${what}. Tap Make variations first.`;
    return `<button data-version="${i}" class="${state}"${made || i === 0 ? '' : ' disabled'} title="${title}">${name}<small>${VERSION_KINDS[i]}</small></button>`;
  }).join('');
  const make = $<HTMLButtonElement>('versionMake');
  make.textContent = !made ? 'Make variations' : p.version === 0 ? 'Remake B C D' : 'New take';
  make.title = !made
    ? 'Makes three variations of this pattern. B has drums dropping out, C has drums trading rhythms and shifting, D is busier with an answering second half. Your pattern stays as version A. Locked drums are never changed.'
    : p.version === 0
      ? 'Throws away B, C and D and makes three new ones from A. Undo brings the old ones back.'
      : `A different take on version ${VERSION_NAMES[p.version]}, made from A. Only this version changes. Undo brings the old one back.`;
  $<HTMLButtonElement>('versionDrop').disabled = !made;
  $('follow').classList.toggle('on', follow);
  $<HTMLButtonElement>('pagesL').disabled = $<HTMLButtonElement>('pagesR').disabled = pages < 2;
  $<HTMLInputElement>('midiCh').value = String(project.midi.channel);
  $<HTMLInputElement>('preview').checked = project.preview;
  showPlayhead();
}

// Drawing. The first step touched decides whether the stroke adds or removes
// hits, and a stroke stays on the track it started on.
let paint: { track: number; level: Level } | undefined;

let stroke = 0; // one drawn stroke is one undo step

function setStep(t: number, s: number, level: Level, gesture = '') {
  const track = pattern().tracks[t];
  if (track.steps[s] === level) return;
  track.steps[s] = level;
  commit(gesture);
}

grid.addEventListener('pointerdown', (e) => {
  const cell = (e.target as HTMLElement).closest<HTMLElement>('.cell');
  if (!cell) return;
  e.preventDefault();
  const t = Number(cell.dataset.t);
  const s = Number(cell.dataset.s);
  const now = pattern().tracks[t].steps[s];
  selected = t;
  if (isFollower(pattern().tracks[t], t)) return render(); // nothing to draw on: it copies its mother
  if (e.shiftKey || e.button === 2) {
    // mouse shortcut: cycle the level of one step
    const next = (now === 0 ? 2 : now === 2 ? 3 : now === 3 ? 1 : 2) as Level;
    setStep(t, s, next);
    audition(t, next);
    return;
  }
  paint = { track: t, level: now === drawLevel ? 0 : drawLevel };
  stroke++;
  try {
    // keep receiving moves on the grid: the cell itself is replaced on every edit
    grid.setPointerCapture(e.pointerId);
  } catch {
    /* pointer already gone */
  }
  if (now === paint.level) render();
  else setStep(t, s, paint.level, `stroke${stroke}`);
  audition(t, paint.level);
});

grid.addEventListener('pointermove', (e) => {
  if (!paint) return;
  const cell = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest<HTMLElement>('.cell');
  if (cell && Number(cell.dataset.t) === paint.track) setStep(paint.track, Number(cell.dataset.s), paint.level, `stroke${stroke}`);
});

const endPaint = () => (paint = undefined);
window.addEventListener('pointerup', endPaint);
window.addEventListener('pointercancel', endPaint);
grid.addEventListener('contextmenu', (e) => e.preventDefault());

grid.addEventListener('click', (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('button[data-act]');
  if (!el) return;
  const t = Number(el.dataset.t);
  selected = t;
  switch (el.dataset.act) {
    case 'select':
      return render();
    case 'roll':
      return rollTrack(t);
    case 'mute':
      return editTrack(t, (tr) => ({ ...tr, mute: !tr.mute }));
    case 'rotL':
      return editTrack(t, () => shiftTrack(pattern(), t, -1));
    case 'rotR':
      return editTrack(t, () => shiftTrack(pattern(), t, 1));
  }
});

grid.addEventListener('input', (e) => {
  const el = e.target as HTMLInputElement;
  if (el.dataset.act !== 'density') return;
  pattern().tracks[Number(el.dataset.t)].density = snapDensity(Number(el.value));
  save(`density${el.dataset.t}`);
  refreshCells();
});
// let go near the middle and the slider settles on it
grid.addEventListener('change', (e) => {
  const el = e.target as HTMLInputElement;
  if (el.dataset.act === 'density') el.value = String(pattern().tracks[Number(el.dataset.t)].density);
});

$<HTMLInputElement>('density').addEventListener('input', (e) => {
  pattern().density = snapDensity(Number((e.target as HTMLInputElement).value));
  save('density');
  refreshCells();
});
$<HTMLInputElement>('density').addEventListener('change', (e) => {
  (e.target as HTMLInputElement).value = String(pattern().density);
});
$('densityReset').addEventListener('click', () => {
  pattern().density = 1;
  editAll((t) => ({ ...t, density: 1 }));
});

// ---- selected track bar ----------------------------------------------------

$<HTMLInputElement>('hits').addEventListener('change', (e) => {
  editTrack(selected, (tr) => applyEuclid(tr, Number((e.target as HTMLInputElement).value)));
});
$<HTMLInputElement>('len').addEventListener('change', (e) => {
  editTrack(selected, (tr) => setLength(tr, Number((e.target as HTMLInputElement).value)));
});
$('doubleTrack').addEventListener('click', () => editTrack(selected, doubleTrack));
$('clearTrack').addEventListener('click', () => editTrack(selected, clearTrack));

$('draw').addEventListener('click', (e) => {
  const level = (e.target as HTMLElement).dataset.level;
  if (!level) return;
  drawLevel = Number(level) as Level;
  render();
});

motherSelect.addEventListener('change', () => {
  editTrack(selected, (tr) => ({ ...tr, follow: Number(motherSelect.value) }));
});
$<HTMLInputElement>('motherOffset').addEventListener('change', (e) => {
  const offset = clamp(Math.round(Number((e.target as HTMLInputElement).value)) || 0, 0, MAX_STEPS - 1);
  editTrack(selected, (tr) => ({ ...tr, offset }));
});
modeSelect.addEventListener('change', () => {
  editTrack(selected, (tr) => ({ ...tr, mode: modeSelect.value as Mode }));
});
$<HTMLInputElement>('echoGap').addEventListener('change', (e) => {
  const gap = clamp(Math.round(Number((e.target as HTMLInputElement).value)) || 3, 1, ECHO_MAX);
  editTrack(selected, (tr) => ({ ...tr, echo: gap }));
});
duckButtons.addEventListener('click', (e) => {
  const d = (e.target as HTMLElement).dataset.duck;
  if (d === undefined) return;
  const i = Number(d);
  editTrack(selected, (tr) => ({
    ...tr,
    duck: tr.duck.includes(i) ? tr.duck.filter((x) => x !== i) : [...tr.duck, i].sort(),
  }));
});
$('reshuffle').addEventListener('click', () => {
  editTrack(selected, (tr) => ({ ...tr, seed: 1 + Math.floor(Math.random() * 99999) }));
});
$('unshuffle').addEventListener('click', () => editTrack(selected, (tr) => ({ ...tr, seed: 0 })));

// ---- follows editor --------------------------------------------------------

const followDialog = $<HTMLDialogElement>('followDialog');

function renderFollows() {
  const p = pattern();
  const tracks = resolveTracks(p);
  $('followRows').innerHTML = p.tracks
    .map((t, i) => {
      const linked = isFollower(t, i);
      const options = VOICES.map((v, j) => {
        if (j === i) return '';
        const chosen = linked && t.follow === j ? ' selected' : '';
        return `<option value="${j}"${chosen}${leadsTo(p, j, i) ? ' disabled' : ''}>${v.name}</option>`;
      }).join('');
      return `<div class="frow${t.lock ? ' locked' : ''}">
        <strong>${VOICES[i].name}</strong>
        <select data-follow="${i}"><option value="-1">Nothing</option>${options}</select>
        <div class="group"${linked ? '' : ' hidden'}>
          <span>Offset</span>
          <button data-step="-1" data-target="followOffset${i}">−</button>
          <input id="followOffset${i}" data-offset="${i}" type="number" min="0" max="${tracks[i].length - 1}" value="${t.offset}" />
          <button data-step="1" data-target="followOffset${i}">+</button>
        </div>
      </div>`;
    })
    .join('');
  $<HTMLButtonElement>('followUndo').disabled = !undoStack.length;
}

$('openFollows').addEventListener('click', () => {
  renderFollows();
  followDialog.showModal();
});
$('followDone').addEventListener('click', () => followDialog.close());

$('followRows').addEventListener('change', (e) => {
  const el = e.target as HTMLInputElement | HTMLSelectElement;
  const tracks = pattern().tracks;
  if (el.dataset.follow !== undefined) {
    const i = Number(el.dataset.follow);
    tracks[i] = { ...tracks[i], follow: Number(el.value) };
  } else if (el.dataset.offset !== undefined) {
    const i = Number(el.dataset.offset);
    tracks[i] = { ...tracks[i], offset: clamp(Math.round(Number(el.value)) || 0, 0, MAX_STEPS - 1) };
  } else return;
  commit();
  renderFollows();
});

$('followRandom').addEventListener('click', () => {
  roll(() => (pattern().tracks = randomFollows(pattern(), Math.random)));
  renderFollows();
});
$('followClear').addEventListener('click', () => {
  roll(() => (pattern().tracks = pattern().tracks.map((t) => ({ ...t, follow: -1 }))));
  renderFollows();
});
$('followUndo').addEventListener('click', () => {
  $('undoRoll').click();
  renderFollows();
});

// ---- help mode -------------------------------------------------------------
// Explanations live in each control's title. Touch screens never show those, so
// help mode puts a clear sheet over the page and explains whatever is tapped.

let helpMark: HTMLElement | undefined;

function explain(el: HTMLElement): string {
  if (!el.classList.contains('cell')) {
    const name = el.tagName === 'BUTTON' ? (el.textContent ?? '').trim() : '';
    return name && name.length < 24 && !el.title.startsWith(name) ? `${name}: ${el.title}` : el.title;
  }
  const c = el.classList;
  const what = c.contains('cut')
    ? 'A hit you drew that density is holding back. Turn that drum\'s density up to hear it again.'
    : c.contains('add')
      ? 'A hit that density has added. It is not part of the drawn pattern unless you tap Keep this.'
      : c.contains('up')
        ? 'A hit that density has made louder.'
        : c.contains('l3')
          ? 'An accent: the loudest kind of hit.'
          : c.contains('l2')
            ? 'A normal hit.'
            : c.contains('l1')
              ? 'A ghost: a quiet hit.'
              : 'An empty step. Tap or drag to draw hits, at the level chosen next to Draw.';
  return what + (c.contains('roll') ? ' The stripes mean it fires more than once in its step.' : '') + (c.contains('ph') ? ' The green outline is the step playing now.' : '');
}

function setHelp(on: boolean) {
  $('helpShade').hidden = $('helpBox').hidden = !on;
  $('help').classList.toggle('on', on);
  helpMark?.classList.remove('helpmark');
  $('helpBox').classList.remove('top');
  $('helpText').textContent = 'Tap anything to read what it does. Tap ? again when you are done.';
}
$('help').addEventListener('click', () => setHelp($('helpShade').hidden));
window.addEventListener('keydown', (e) => {
  if (e.code === 'Escape' && !$('helpShade').hidden) setHelp(false);
});

$('helpShade').addEventListener('pointerdown', (e) => {
  e.preventDefault();
  // the smallest explained thing under the finger
  let best: HTMLElement | undefined;
  let bestArea = Infinity;
  document.querySelectorAll<HTMLElement>('[title], .cell').forEach((el) => {
    if (el.closest('dialog, #helpBox') || (!el.title && !el.classList.contains('cell'))) return;
    const r = el.getBoundingClientRect();
    const area = r.width * r.height;
    if (!area || e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return;
    if (area < bestArea) [best, bestArea] = [el, area];
  });
  helpMark?.classList.remove('helpmark');
  helpMark = best;
  best?.classList.add('helpmark');
  $('helpText').textContent = best ? explain(best) : 'Nothing to explain there. Try a button, a slider or a step.';
  // keep the box away from what was tapped
  $('helpBox').classList.toggle('top', e.clientY > window.innerHeight / 2);
});

// ---- tabs ------------------------------------------------------------------

// One panel of controls shows under the grid at a time; tapping the open tab closes
// it and gives the grid the room.
const TAB_KEY = 'drm-sequencer-tab';
let tab = localStorage.getItem(TAB_KEY) ?? 'track';

// The whole footer (tabs and panel) can be put away to give the grid its height.
const FOOTER_KEY = 'drm-sequencer-footer';
let footerOpen = localStorage.getItem(FOOTER_KEY) !== 'closed';

function showTab() {
  $('tabs').hidden = !footerOpen;
  $('settings').classList.toggle('on', footerOpen);
  document
    .querySelectorAll<HTMLElement>('[data-panel]')
    .forEach((el) => (el.hidden = !footerOpen || el.dataset.panel !== tab));
  document.querySelectorAll<HTMLElement>('#tabs [data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
}
$('tabs').addEventListener('click', (e) => {
  const name = (e.target as HTMLElement).closest<HTMLElement>('[data-tab]')?.dataset.tab;
  if (!name) return;
  tab = tab === name ? '' : name;
  localStorage.setItem(TAB_KEY, tab);
  showTab();
});
// The mute, roll and move buttons on each row can be put away to widen the steps.
const SIDE_KEY = 'drm-sequencer-side';
let sideOpen = localStorage.getItem(SIDE_KEY) !== 'closed';
function showSide() {
  grid.classList.toggle('compact', !sideOpen);
  $('sideControls').classList.toggle('on', sideOpen);
}
$('sideControls').addEventListener('click', () => {
  sideOpen = !sideOpen;
  localStorage.setItem(SIDE_KEY, sideOpen ? 'open' : 'closed');
  showSide();
});
showSide();

$('settings').addEventListener('click', () => {
  footerOpen = !footerOpen;
  localStorage.setItem(FOOTER_KEY, footerOpen ? 'open' : 'closed');
  showTab();
});
showTab();

// ---- dice ------------------------------------------------------------------

function roll(change: () => void) {
  change();
  commit();
}

function rollTrack(index: number) {
  const t = pattern().tracks[index];
  if (t.lock || isFollower(t, index)) return;
  roll(() => (pattern().tracks[index] = diceTrack(t, index, Math.random)));
}
$('roll').addEventListener('click', () => rollTrack(selected));
$('rollTrackPage').addEventListener('click', () => {
  const t = pattern().tracks[selected];
  const from = page * PAGE;
  if (t.lock || isFollower(t, selected) || from >= t.length) return;
  roll(() => (pattern().tracks[selected] = diceTrack(t, selected, Math.random, from, from + PAGE)));
});
$('rollAll').addEventListener('click', () => {
  roll(() => (pattern().tracks = pattern().tracks.map((t, i) => (t.lock || isFollower(t, i) ? t : diceTrack(t, i, Math.random)))));
});
$('rollPage').addEventListener('click', () => {
  const from = page * PAGE;
  roll(() => {
    pattern().tracks = pattern().tracks.map((t, i) => (t.lock || isFollower(t, i) ? t : diceTrack(t, i, Math.random, from, from + PAGE)));
  });
});
// Endings: the groove stays, the ends of the bars change. Starts from the page
// playing or shown, so it is easy to hear the new fourth bar come round.
const canVary = (t: Track, i: number) => !t.lock && !isFollower(t, i);
$('rollEnds').addEventListener('click', () => {
  roll(() => (pattern().tracks = pattern().tracks.map((t, i) => (canVary(t, i) ? varyEndings(t, i, Math.random) : t))));
});
$('rollTrackEnds').addEventListener('click', () => {
  const t = pattern().tracks[selected];
  if (canVary(t, selected)) roll(() => (pattern().tracks[selected] = varyEndings(t, selected, Math.random)));
});
$('undoRoll').addEventListener('click', undo);
// Write in: what density is playing becomes the pattern, and the sliders go back to
// centre. Undo takes it back, like a roll.
$('writeIn').addEventListener('click', () => {
  const p = pattern();
  const t = p.tracks[selected];
  if (isFollower(t, selected)) return;
  roll(() => {
    // centre this track's effective density even if the master slider is off centre
    p.tracks[selected] = { ...writeIn(t, effectiveDensity(p, t), selected), density: clamp(2 - p.density, 0, 2) };
  });
});
$('writeInAll').addEventListener('click', () => {
  const p = pattern();
  roll(() => {
    p.tracks = p.tracks.map((t, i) => {
      const d = effectiveDensity(p, t);
      // a follower has no steps to write; it keeps its own density so it sounds the same
      return isFollower(t, i) ? { ...t, density: d } : { ...writeIn(t, d, i), density: 1 };
    });
    p.density = 1;
  });
});
$('lock').addEventListener('click', () => editTrack(selected, (tr) => ({ ...tr, lock: !tr.lock })));

for (const [id, key] of [['diceQ', 'q'], ['diceE', 'e'], ['diceS', 's']] as const) {
  $<HTMLInputElement>(id).addEventListener('input', (e) => {
    pattern().tracks[selected].dice[key] = Number((e.target as HTMLInputElement).value);
    save('chances');
  });
}

// − / + buttons next to a number box, so nothing needs the on-screen keyboard
document.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLElement>('button[data-step]');
  if (!btn) return;
  const input = $<HTMLInputElement>(btn.dataset.target!);
  const lo = input.min === '' ? -Infinity : Number(input.min);
  const hi = input.max === '' ? Infinity : Number(input.max);
  input.value = String(clamp(Number(input.value) + Number(btn.dataset.step), lo, hi));
  input.dispatchEvent(new Event('change', { bubbles: true }));
});

$('fullscreen').addEventListener('click', () => {
  if (document.fullscreenElement) void document.exitFullscreen();
  else void document.documentElement.requestFullscreen();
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
  save('swing');
});

// ---- pattern list ----------------------------------------------------------

const dialog = $<HTMLDialogElement>('dialog');
const dialogName = $<HTMLInputElement>('dialogName');
$('dialogCancel').addEventListener('click', () => dialog.close('cancel'));

/**
 * Ask for a name, or just for a yes when `name` is null.
 * Resolves to the trimmed name ('' for a plain yes), or null if cancelled or left blank.
 */
function ask(title: string, name: string | null, ok: string): Promise<string | null> {
  $('dialogTitle').textContent = title;
  $('dialogOk').textContent = ok;
  dialogName.hidden = name === null;
  dialogName.value = name ?? '';
  dialog.returnValue = '';
  dialog.showModal();
  if (name !== null) dialogName.select();
  return new Promise((resolve) => {
    dialog.addEventListener(
      'close',
      () => {
        const value = dialogName.value.trim();
        resolve(dialog.returnValue === 'ok' && (name === null || value) ? value : null);
      },
      { once: true },
    );
  });
}

function openPattern(index: number) {
  pendingVersion = -1;
  project.current = index;
  page = 0;
  commit();
}

patternSelect.addEventListener('change', () => openPattern(Number(patternSelect.value)));

$('rename').addEventListener('click', async () => {
  const name = await ask('Rename pattern', pattern().name, 'Rename');
  if (name === null) return;
  pattern().name = name;
  commit();
});

$('saveAs').addEventListener('click', async () => {
  const name = await ask('Save a copy as', nextName(project.patterns, pattern().name.replace(/\s+\d+$/, ''), 2), 'Save');
  if (name === null) return;
  project.patterns.push({ ...structuredClone(pattern()), name });
  openPattern(project.patterns.length - 1);
});

$('newPattern').addEventListener('click', () => {
  project.patterns.push(emptyPattern(nextName(project.patterns)));
  openPattern(project.patterns.length - 1);
});

$('deletePattern').addEventListener('click', async () => {
  if (project.patterns.length < 2) return;
  if ((await ask(`Delete "${pattern().name}"? This can't be undone.`, null, 'Delete')) === null) return;
  project.patterns.splice(project.current, 1);
  openPattern(Math.min(project.current, project.patterns.length - 1));
});

const templateSelect = $<HTMLSelectElement>('template');
TEMPLATES.forEach((t, i) => templateSelect.add(new Option(`${t.name} (${t.bpm})`, String(i))));
templateSelect.addEventListener('change', () => {
  const t = TEMPLATES[Number(templateSelect.value)];
  templateSelect.value = '';
  if (!t) return;
  project.patterns[project.current] = { ...fromTemplate(t), name: pattern().name };
  project.bpm = t.bpm;
  commit();
});

$<HTMLInputElement>('allLen').addEventListener('change', (e) => {
  const len = Number((e.target as HTMLInputElement).value);
  editAll((t) => setLength(t, len));
});
$('rotAllL').addEventListener('click', () => editOwn((t) => rotate(t, -1)));
$('rotAllR').addEventListener('click', () => editOwn((t) => rotate(t, 1)));
$('doubleAll').addEventListener('click', () => {
  const before = pageCount();
  pattern().tracks = pattern().tracks.map((t, i) => (isFollower(t, i) ? t : doubleTrack(t)));
  if (pageCount() > before) page = before; // show the new copy
  commit();
});

// Move whole pages round the pattern. Tracks of one page or less have nothing to move.
function rotatePages(by: number) {
  const pages = pageCount();
  if (pages < 2) return;
  page = (page + by + pages) % pages; // keep looking at the same material
  editOwn((t) => (t.length > PAGE ? rotate(t, by * PAGE) : t));
}
$('pagesL').addEventListener('click', () => rotatePages(-1));
$('pagesR').addEventListener('click', () => rotatePages(1));

$('pages').addEventListener('click', (e) => {
  const p = (e.target as HTMLElement).dataset.page;
  if (p === undefined) return;
  page = Number(p);
  follow = false; // choosing a page by hand means staying on it
  render();
});
$('follow').addEventListener('click', () => {
  follow = !follow;
  if (follow && playPage() >= 0) page = playPage();
  render();
});
$('versions').addEventListener('click', (e) => {
  const v = (e.target as HTMLElement).closest<HTMLElement>('[data-version]')?.dataset.version;
  if (v === undefined || !pattern().versions.length) return;
  const to = Number(v);
  if (to === pattern().version || to === pendingVersion) pendingVersion = -1; // tap again to call it off
  else if (scheduler?.playing) pendingVersion = to;
  else showVersion(to);
  render();
});
$('versionMake').addEventListener('click', () => {
  const p = pattern();
  if (!p.versions.length || p.version === 0) project.patterns[project.current] = makeVersions(p, Math.random);
  else {
    // a take can come out the same as the last one; try again so the button always does something
    const before = JSON.stringify(p.tracks);
    for (let tries = 0; tries < 8; tries++) {
      p.tracks = makeVersion(p, p.version, Math.random);
      if (JSON.stringify(p.tracks) !== before) break;
    }
  }
  commit();
});
$('versionDrop').addEventListener('click', () => {
  pendingVersion = -1;
  project.patterns[project.current] = dropVersions(pattern());
  commit();
});
$('clearAll').addEventListener('click', () => {
  pendingVersion = -1;
  project.patterns[project.current] = emptyPattern(pattern().name);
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
      `${i ? '' : '<span class="head">MIDI notes</span>'}<label>${v.name} <input type="number" min="0" max="127" data-note="${i}" value="${project.midi.notes[i]}" /></label>`,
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

$('crunch').classList.toggle('on', crunchOn);
$('crunch').addEventListener('click', () => {
  crunchOn = !crunchOn;
  localStorage.setItem(CRUNCH_ON_KEY, crunchOn ? 'on' : 'off');
  $('crunch').classList.toggle('on', crunchOn);
  void routeCrunch();
});

// ---- Push 2 ----------------------------------------------------------------
// Pad rows are the drums, Kick on top like the screen. A row holds 8 steps, so the
// pads show half of the screen's page; Page ◀ ▶ on the Push moves by half a page.

const PUSH_KEY = 'drm-sequencer-push';
const PADS = 8;
const push = new Push2();
let padHalf = 0; // which half of the screen's page the pads show
const padFirst = () => page * PAGE + padHalf * PADS;

/** How hard a pad was hit decides the level. Thresholds are a first guess. */
const levelFor = (velocity: number): Level => (velocity < 45 ? 1 : velocity < 105 ? 2 : 3);
const HIT = [COLOR.off, COLOR.ghost, COLOR.normal, COLOR.accent];

function paintPush() {
  if (!push.found) return;
  const p = pattern();
  const tracks = resolveTracks(p);
  const plays = playPattern(p, tracks);
  const first = padFirst();
  tracks.forEach((t, i) => {
    const at = shownStep < 0 ? -1 : shownStep % t.length;
    for (let col = 0; col < PADS; col++) {
      const s = first + col;
      let color: number = COLOR.off;
      if (s < t.length) {
        const wrote = t.steps[s];
        const sounds = ducked(tracks, plays, i, s) ? 0 : plays[i].levels[s];
        if (s === at) color = COLOR.white;
        else if (t.mute) color = wrote || sounds ? COLOR.muted : COLOR.off;
        else if (wrote && !sounds) color = COLOR.cut;
        else if (!wrote && sounds) color = COLOR.add;
        else if (sounds) color = HIT[sounds];
        else if (s % 4 === 0) color = COLOR.beat;
      }
      push.pad(7 - i, col, color);
    }
    push.button(CC.above + i, t.mute ? COLOR.amber : COLOR.dim);
    push.button(CC.below + i, t.lock || isFollower(t, i) ? COLOR.off : COLOR.dim);
    push.button(CC.sceneBottom + 7 - i, i === selected ? COLOR.white : COLOR.dim);
  });
  const here = page * 2 + padHalf;
  push.button(CC.pageLeft, here > 0 ? COLOR.white : COLOR.off);
  push.button(CC.pageRight, here < pageCount() * 2 - 1 ? COLOR.white : COLOR.off);
  push.button(CC.play, scheduler?.playing ? COLOR.green : COLOR.white);
  push.button(CC.undo, undoStack.length ? COLOR.white : COLOR.off);
}

push.onpad = (row, col, velocity) => {
  const i = 7 - row;
  const s = padFirst() + col;
  const t = pattern().tracks[i];
  selected = i;
  // a follower copies its mother, and steps past the end don't exist: just select
  if (isFollower(t, i) || s >= t.length) return render();
  const level = t.steps[s] ? 0 : levelFor(velocity);
  setStep(i, s, level);
  audition(i, level);
};

const turn = (value: number, steps: number) => Math.round(clamp(value + steps * 0.01, 0, 2) * 100) / 100;
push.onencoder = (which: Encoder, steps) => {
  if (which === 'tempo') project.bpm = clamp(project.bpm + steps, 40, 300);
  else if (which === 'swing') project.swing = Math.round(clamp(project.swing + steps * 0.01, 0, 0.6) * 100) / 100;
  else if (which === 'master') pattern().density = turn(pattern().density, steps);
  else pattern().tracks[which].density = turn(pattern().tracks[which].density, steps);
  commit(`knob${which}`);
};

function movePads(by: number) {
  const next = clamp(page * 2 + padHalf + by, 0, pageCount() * 2 - 1);
  page = next >> 1;
  padHalf = next & 1;
  follow = false; // choosing by hand means staying there
  render();
}

push.onbutton = (cc) => {
  if (cc >= CC.above && cc < CC.above + 8) return editTrack(cc - CC.above, (t) => ({ ...t, mute: !t.mute }));
  if (cc >= CC.below && cc < CC.below + 8) return rollTrack(cc - CC.below);
  if (cc >= CC.sceneBottom && cc < CC.sceneBottom + 8) {
    selected = 7 - (cc - CC.sceneBottom);
    return render();
  }
  switch (cc) {
    case CC.play:
      return togglePlay();
    case CC.undo:
      return $('undoRoll').click();
    case CC.pageLeft:
      return movePads(-1);
    case CC.pageRight:
      return movePads(1);
    case CC.left:
      return editTrack(selected, () => shiftTrack(pattern(), selected, -1));
    case CC.right:
      return editTrack(selected, () => shiftTrack(pattern(), selected, 1));
    case CC.up:
    case CC.down:
      selected = clamp(selected + (cc === CC.up ? -1 : 1), 0, VOICES.length - 1);
      return render();
  }
};

function renderPush() {
  $('pushConnect').hidden = push.asked;
  $('pushStatus').textContent = !push.supported
    ? 'This browser has no Web MIDI. Use Chrome or Edge.'
    : !push.asked
      ? ''
      : push.found
        ? 'Push 2 connected.'
        : 'No Push 2 found. Plug it in and close Live.';
  paintPush();
}
push.onchange = renderPush;

async function connectPush() {
  try {
    await push.connect();
    localStorage.setItem(PUSH_KEY, 'on');
  } catch {
    $('pushStatus').textContent = 'MIDI access was blocked for this page.';
    return;
  }
  renderPush();
}
$('pushConnect').addEventListener('click', connectPush);

// ---- start -----------------------------------------------------------------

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
renderPush();
// Same for the Push, if it was connected last time.
if (localStorage.getItem(PUSH_KEY) === 'on' && push.supported) {
  navigator.permissions
    ?.query({ name: 'midi', sysex: true } as PermissionDescriptor)
    .then((s) => {
      if (s.state === 'granted') void connectPush();
    })
    .catch(() => {});
}
requestAnimationFrame(frame);
