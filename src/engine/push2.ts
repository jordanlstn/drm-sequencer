// Ableton Push 2 as a control surface, over Web MIDI.
// Numbers are from Ableton's "Push 2 MIDI and Display Interface Manual" (rev 1.1).
// The pad grid formula is derived from the three corner examples in that manual.

const HEADER = [0xf0, 0x00, 0x21, 0x1d, 0x01, 0x01];
export const sysex = (...body: number[]) => [...HEADER, ...body, 0xf7];

export const SET_USER_MODE = sysex(0x0a, 0x01);
export const REAPPLY_PALETTE = sysex(0x05);

/** Pads: note 36 is bottom left, 99 is top right. `row` 0 is the bottom row. */
export const padNote = (row: number, col: number) => 36 + 8 * row + col;
export function padAt(note: number): { row: number; col: number } | undefined {
  if (note < 36 || note > 99) return undefined;
  return { row: (note - 36) >> 3, col: (note - 36) & 7 };
}

/** Encoders send 1..63 for clockwise steps and 127..64 for counter-clockwise. */
export const relative = (value: number) => (value < 64 ? value : value - 128);

const split = (v: number) => [v & 0x7f, (v >> 7) & 1];
/** Sysex that sets one palette colour (each value 0..255). */
export const paletteEntry = (index: number, r: number, g: number, b: number, w: number) =>
  sysex(0x03, index, ...split(r), ...split(g), ...split(b), ...split(w));

export const CC = {
  tempo: 14,
  swing: 15,
  below: 20, // 20..27, the buttons under the display, left to right
  sceneBottom: 36, // 36..43, the buttons right of the pads; 43 is the top one
  left: 44,
  right: 45,
  up: 46,
  down: 47,
  pageLeft: 62,
  pageRight: 63,
  encoder: 71, // 71..78, the knobs above the display, left to right
  master: 79,
  play: 85,
  above: 102, // 102..109, the buttons over the display, left to right
  undo: 119,
} as const;

// Colours. 0 and 122..127 are the Push's own defaults; 1..9 are ours, set on connect.
export const COLOR = {
  off: 0,
  ghost: 1,
  normal: 2,
  accent: 3,
  add: 4,
  cut: 5,
  beat: 6,
  muted: 7,
  amber: 8,
  dim: 9,
  white: 122,
  green: 126,
} as const;

const PALETTE: [number, number, number, number][] = [
  [COLOR.ghost, 70, 40, 6],
  [COLOR.normal, 215, 120, 12],
  [COLOR.accent, 255, 215, 130],
  [COLOR.add, 10, 70, 120],
  [COLOR.cut, 70, 8, 8],
  [COLOR.beat, 9, 9, 12],
  [COLOR.muted, 26, 18, 8],
  [COLOR.amber, 230, 140, 20],
  [COLOR.dim, 22, 22, 22],
];

export type Encoder = number | 'master' | 'tempo' | 'swing';

export class Push2 {
  private access: MIDIAccess | undefined;
  private ins: MIDIInput[] = [];
  private outs: MIDIOutput[] = [];
  private ports = '';
  private sent = new Map<number, number>();

  /** A pad was hit. `row` 0 is the bottom row. */
  onpad: (row: number, col: number, velocity: number) => void = () => {};
  /** A knob turned by `steps` (negative is counter-clockwise). 0..7 are the knobs above the display. */
  onencoder: (which: Encoder, steps: number) => void = () => {};
  onbutton: (cc: number) => void = () => {};
  /** The Push appeared, went away, or needs its lights sent again. */
  onchange: () => void = () => {};

  get supported() {
    return 'requestMIDIAccess' in navigator;
  }
  get asked() {
    return !!this.access;
  }
  get found() {
    return this.outs.length > 0;
  }

  async connect() {
    if (this.access || !this.supported) return;
    // sysex is needed to put the Push in User mode and to set pad colours
    this.access = await navigator.requestMIDIAccess({ sysex: true });
    this.access.onstatechange = () => this.scan();
    this.scan();
  }

  private scan() {
    if (!this.access) return;
    // The Push shows up as two ports (Live and User). Which is which is named
    // differently per system, so listen on both and send to both.
    const mine = (p: MIDIPort) => p.state === 'connected' && /Ableton Push 2/i.test(p.name ?? '');
    const ins = [...this.access.inputs.values()].filter(mine);
    const outs = [...this.access.outputs.values()].filter(mine);
    const ports = [...ins, ...outs].map((p) => p.id).join('|');
    if (ports === this.ports) return;
    this.ports = ports;
    this.ins.forEach((p) => (p.onmidimessage = null));
    this.ins = ins;
    this.outs = outs;
    this.ins.forEach((p) => (p.onmidimessage = (e) => e.data && this.receive(e.data)));
    this.sent.clear();
    this.send(SET_USER_MODE);
    for (const [i, r, g, b] of PALETTE) this.send(paletteEntry(i, r, g, b, Math.max(r, g, b) >> 1));
    this.send(REAPPLY_PALETTE);
    this.onchange();
  }

  private send(bytes: number[]) {
    for (const out of this.outs) {
      try {
        out.send(bytes);
      } catch {
        /* port went away or is held by another program */
      }
    }
  }

  private receive(data: Uint8Array) {
    const [status, a, b] = data;
    if (status === 0xf0) {
      // the Push confirms a mode change; its lights may have been reset by it
      if (data[6] === 0x0a) {
        this.sent.clear();
        this.onchange();
      }
      return;
    }
    if (status === 0x90 && b > 0) {
      const pad = padAt(a);
      if (pad) this.onpad(pad.row, pad.col, b);
    } else if (status === 0xb0) {
      if (a >= CC.encoder && a < CC.encoder + 8) this.onencoder(a - CC.encoder, relative(b));
      else if (a === CC.master) this.onencoder('master', relative(b));
      else if (a === CC.tempo) this.onencoder('tempo', relative(b));
      else if (a === CC.swing) this.onencoder('swing', relative(b));
      else if (b > 0) this.onbutton(a);
    }
  }

  /** Light a pad. Only sends when the colour changes. */
  pad(row: number, col: number, color: number) {
    const note = padNote(row, col);
    if (this.sent.get(note) === color) return;
    this.sent.set(note, color);
    this.send([0x90, note, color]);
  }

  /** Light a button. Only sends when the colour changes. */
  button(cc: number, color: number) {
    if (this.sent.get(256 + cc) === color) return;
    this.sent.set(256 + cc, color);
    this.send([0xb0, cc, color]);
  }
}
