const GATE_MS = 15; // the DRM1 only needs a short trigger

/** Web MIDI output. Does nothing until `connect` succeeds and an output is chosen. */
export class MidiOut {
  private access: MIDIAccess | undefined;
  private output: MIDIOutput | undefined;
  onchange: () => void = () => {};

  get supported() {
    return 'requestMIDIAccess' in navigator;
  }

  get connected() {
    return !!this.access;
  }

  async connect() {
    if (this.access || !this.supported) return;
    this.access = await navigator.requestMIDIAccess();
    this.access.onstatechange = () => this.onchange();
  }

  outputs(): string[] {
    return this.access ? [...this.access.outputs.values()].map((o) => o.name ?? o.id) : [];
  }

  /** Returns whether an output with that name was found. */
  select(name: string): boolean {
    this.output = this.access
      ? [...this.access.outputs.values()].find((o) => (o.name ?? o.id) === name)
      : undefined;
    return !!this.output;
  }

  /** `at` is a performance.now() timestamp in milliseconds. */
  note(channel: number, note: number, velocity: number, at: number) {
    if (!this.output) return;
    const ch = (channel - 1) & 0x0f;
    this.output.send([0x90 | ch, note, velocity], at);
    this.output.send([0x80 | ch, note, 0], at + GATE_MS);
  }
}
