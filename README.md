# DRM Sequencer

A drum-only step sequencer for sketching beats quickly and turning a simple pattern into something that moves, without having to think hard about variation.

It was built for the Vermona DRM1 (eight drums, played over MIDI) and a touch-screen laptop, but it works with any drum machine that takes MIDI notes, or on its own with the built-in sounds.

It runs in the browser. Nothing is installed besides Node.

## What it does

- **Eight drum tracks**, up to 64 steps each, shown 16 steps (one bar) at a time across four pages.
- **Three hit levels**: ghost, normal and accent.
- **Density sliders**, one per drum and a master. Left thins the pattern out; right adds hits where that drum tends to want them. The drawn pattern is never changed unless you choose to keep the result.
- **Randomize**: new hits for everything, for one page, or just for the **endings** of bars, with the biggest change at the end of bar 4.
- **Follows**: a drum can copy another drum's hits a few steps later, and stay linked to it.
- **Go quiet**: a drum can step aside whenever chosen other drums play.
- **Undo** for every change, and a **?** help mode that explains anything you tap.
- **Ableton Push 2** as a hands-on control surface (untested on hardware, see below).
- **Crunch box**: a second page with a compressor and distortion for finding a crunchy drum sound.

## Run it

You need [Node.js](https://nodejs.org) 20 or newer.

```
npm install
npm run dev
```

Open http://localhost:5173 in **Chrome or Edge**. Those are needed for MIDI; other browsers only play the built-in sounds.

| Command | Does |
|---|---|
| `npm run dev` | Start the app with live reload |
| `npm test` | Run the tests |
| `npm run build` | Type-check and build into `dist/` |

## First five minutes

1. Press **Play** (or the space bar). A starter pattern plays with the built-in sounds.
2. Tap or drag on the steps to draw hits. **Draw** at the top chooses ghost, normal or accent. Tapping a hit of the same level removes it.
3. Move a drum's **density slider** left and right and listen.
4. Tap **Randomize → Endings** a few times.
5. Tap **?** and then anything you're unsure about.

Everything saves in the browser as you go. To keep patterns safe, or move them to another computer, use **Setup → Save project file**.

## The screen

The whole app fits one screen with no scrolling.

- **Top bar**: play, tempo, pattern, draw level, and switches to hide the row buttons or the bottom panel when you want bigger steps.
- **Second bar**: pages, master density, Follows, Randomize and Undo. These are the controls for use while it plays.
- **Grid**: one row per drum, with its name, mute, randomize, move ◀ ▶, density slider and steps.
- **Tabs at the bottom**: Track, Density and Randomize act on the selected drum. Pattern and Setup cover everything else.

Step colours: amber is a hit (dim for ghost, bright for accent), a dashed outline is a hit density has added, a plain outline is one it is holding back, and a green outline is the step playing now.

## Features in more detail

**Density.** Below the middle, the weakest hits drop out first (ghosts before accents). Above the middle, what gets added depends on the drum's mode, set in the Density tab: ghost hits, echoes a set number of steps later, repeats within a step, louder accents, or nothing. **New variation** changes which hits are chosen. **Keep this** turns what you hear into the drawn pattern and re-centres the sliders. **Reset** goes back to exactly what was drawn.

**Randomize.** Each drum has three chances: hits on beats, on 8ths and on 16ths. **All** and **Page** roll new hits from those chances. **Endings** leaves the groove alone and changes only the end of each bar, a little in bars 1 to 3 and more in bar 4, where in-between notes are likelier so it reads as a fill. A one or two bar pattern is first repeated out to four bars. **Lock** protects a drum from all of these.

**Follows.** A follower plays another drum's hits, later by its offset, and changes whenever that drum does. Its own hits are kept and return when it stops following. The **Follows** button opens an editor for all eight drums, with **Randomize** to deal the links out at random.

**Lengths and pages.** Every drum has its own length, so drums can loop against each other. A shorter drum's repeats show dimmed on the later pages; tapping one changes the step it copies. **Duplicate page**, by the page buttons, copies what is there into new pages after it and doubles the length; the Track tab has one for a single drum. **Move page** ◀ ▶ shifts whole bars round, for when bar 1 sounds like it should come last. **Follow** keeps the playing page on screen.

**Versions.** **Make variations** turns a pattern into four versions. A is the one you drew. B has drums dropping out, C has two drums trading rhythms and one shifting, and D is busier with a second half that answers the first. The A to D buttons switch between them; while playing, the switch waits for the next bar. **New take** makes the version on screen again, and locked drums are never changed. Each version can be edited by hand.

**Patterns.** Named, and chosen from the dropdown. Rename, copy, add, delete, or replace with one of four ready-made beats. One tempo is shared by every pattern.

## MIDI

In **Setup**: tap **Enable MIDI**, choose the output, and set the channel. Each drum has its own note number. The defaults are placeholders, so set them to match your drum machine.

Timing uses time-stamped MIDI scheduled slightly ahead, so a busy screen does not delay notes. It has not been measured against hardware yet.

## Push 2

**Setup → Connect Push 2**, with Ableton Live closed. The browser asks for full MIDI control, which is needed to switch the Push to its User mode and set pad colours.

This was written from Ableton's published interface manual and checked only against a simulated Push. It has not been tried on a real one.

| Push 2 | Does |
|---|---|
| Pad rows | The 8 drums, Kick on top. Each row is 8 steps (half the screen's page). |
| Hitting a pad | Soft = ghost, medium = normal, hard = accent. Hitting a lit pad clears it. |
| Page ◀ ▶ | Move the pads half a page |
| 8 knobs | Density per drum |
| Master knob | Master density |
| Tempo / Swing knobs | Tempo / swing |
| Buttons above display | Mute |
| Buttons below display | Randomize |
| Buttons right of the pads | Select a drum |
| Arrows ◀ ▶ / ▲ ▼ | Move the selected drum a step / select the drum above or below |
| Play, Undo | Play/stop, undo the last change |

The Push's display is not used yet.

## Crunch box

http://localhost:5173/crunch.html is a separate page: a compressor and a distortion, in either order, for finding a crunchy drum sound by ear.

- **Sources**: a built-in test loop, an audio file, or the live audio input.
- **Character**: Tape, Tube, Clip, or Sampler (an old 12-bit sampler).
- **Sliders**: Drive, Squash, Pump, Tone, Mix.
- **Clean** (or the space bar) flips to the unprocessed sound. **Match loudness** keeps the two equally loud, so louder doesn't pass for better.

To hear the sequencer through it, turn on **Crunch box** in the sequencer's Setup tab and open the crunch page in a second window. Its knobs then shape the sequencer's built-in sounds live.

## How the code is laid out

| Path | What it is |
|---|---|
| `src/core/pattern.ts` | The pattern model and every edit. No browser code, so it can be carried into a plugin. |
| `src/engine/` | Scheduler, built-in sounds, MIDI out, Push 2. |
| `src/main.ts` | The sequencer's interface. |
| `src/crunch/` | The crunch box. `dsp.ts` is the sound code, also free of browser code. |

Built with TypeScript and Vite, with no framework. Tests use Vitest.

## Not built yet

- A standalone desktop app, with the Push 2's display.
- A plugin version that runs inside a DAW.
- A way to hand patterns to an Elektron Octatrack.
- Clock sync to other gear.
