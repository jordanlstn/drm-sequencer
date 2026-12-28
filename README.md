# DRM Sequencer

A drum-only step sequencer for the Vermona DRM1: eight fixed tracks, quick to sketch on, easy to rotate.

This is the browser prototype. It plays the DRM1 over MIDI and has rough built-in drum sounds for sketching without the hardware.

## Run

```
npm install
npm run dev
```

Open http://localhost:5173 in Chrome or Edge (Web MIDI is needed for the DRM1; Firefox and Safari will only play the built-in sounds).

`npm test` runs the pattern logic tests. `npm run build` type-checks and builds.

## Using it

The screen is laid out for a touch-screen laptop (about 1440 x 900) and fits without scrolling:

- **Top two rows** hold what you use while it plays: transport, pattern, draw level, pages, master density and the roll buttons.
- **The grid** fills the middle. Each row has the drum's name, `M` (mute), 🎲 (randomize), ◀ ▶ and its density slider.
- **Tabs under the grid** show one panel at a time. Track, Density and Randomize act on the selected track; Pattern and Setup are for everything else (naming, swing, lengths, MIDI, files). Tap the open tab again to close it, or tap **Bottom panel** (top right) to hide the tabs altogether, and the grid takes the room. **Row buttons** (next to it) hides the `M`, 🎲 and ◀ ▶ buttons on every row, leaving the name and density slider, so the steps get wider.

- The layout is sized for a touch screen. Tap or drag along a track to draw hits at the level chosen under **Draw** (ghost, normal, accent). Tapping a hit that is already at that level removes it.
- Per track: tap the name to select it, `M` mutes, ◀ ▶ rotate.
- The bar under the grid edits the selected track: `Hits` spreads that many hits evenly, `Length` sets the track's own length (1 to 64) so tracks can loop against each other.
- The grid shows 16 steps at a time. Longer patterns get pages (up to four). **Follow** keeps the playing page on screen; picking a page yourself turns Follow off so you can stay and edit.
- **Density** sliders, one per track and a master: left of centre thins what plays (ghosts drop out first, accents last), right of centre adds ghost hits where that drum tends to want them (kick on off-beats, snare around the backbeat, hats towards 16ths), keeping clear of existing hits so it doesn't turn into rolls. The written pattern is never changed. Held-back hits show as outlines and added ones as dashed steps. **As written** puts everything back to centre. **Write in** does the opposite: what the sliders are playing becomes the written pattern, and the sliders return to centre (one for all tracks next to the master, one per track in the Density tab). Rolls can't be written as steps, so they are dropped. **Undo** takes a write-in back.
- Under the track bar, each track has its own density settings:
  - **Turning up adds**: ghost hits, echo (a quiet copy a set number of steps later, 1 to 8, then again at twice that), rolls (hits fire two or three times in their step), accents (hits get louder, nothing is added), or nothing.
  - **Go quiet when these play**: tap one or more drums, and this track stays silent on steps where any of them plays.
  - **New variation** changes which hits are added and which drop out first; **First variation** goes back to the standard placement.
- **Follows** (in the track bar) links a track to another drum: it plays that drum's hits, later by **Offset** steps, and changes whenever that drum changes. A follower's row shows rounded steps and can't be drawn on; its ◀ ▶ buttons move the offset. Its own mute, density, mode and ducking still apply. Set Follows back to Nothing and the track's own steps return.
- **Follows** in the second row opens an editor listing all eight tracks with what each follows and its offset. **Randomize** deals out new links (locked tracks are left alone, and at least one drum with hits stays a mother), **Clear all** unlinks everything, and **Undo** steps back.
- **Randomize endings** (the **Endings** button in the second row, or per drum in the Randomize tab) keeps the groove and changes only how each bar ends: a few steps of the last beat in bars 1 to 3, and the last two beats of bar 4, where in-between notes are likelier so it reads as a fill. A one or two bar pattern is first repeated out to four bars. Tap again for different endings; Undo takes it back.
- **Randomize**: each track has three sliders for how likely a hit is on quarter notes, off-beat 8ths and the 16ths between. **Randomize** replaces that track's hits with new random ones; **Randomize all** does every track except those with **Lock** on (marked `L`). **Roll page** does the same for only the 16 steps on screen, and the track's own **Roll page** does that for just the selected track. **Undo roll** steps back through earlier rolls. Density and Reshuffle then work on whatever was rolled.
- **Move pages** ◀ ▶ shifts every page one place earlier or later, wrapping round, so page 1 can become page 4 in one tap.
- **Double** repeats what is there into the next steps and doubles the length, for the whole pattern or just the selected track, so you can vary the second half. It stops at 64 steps.
- Patterns are named and chosen from the **Pattern** dropdown. **Save as** keeps a copy under a new name, **New** adds an empty one, plus **Rename** and **Delete**.
- Rotate all, swing, and four starting patterns.
- Space starts and stops.
- Under **MIDI and files**: pick the MIDI output and channel, set the note each DRM1 instrument listens to, turn the built-in sounds off, and save or open a project as JSON.

Everything saves to the browser automatically.

The default note numbers are placeholders. Set them to whatever your DRM1 has learned.

## Layout

- `src/core/pattern.ts`: the pattern model and all edits (rotate, even spread, lengths, templates). No browser code, so it can move to a plugin unchanged in spirit.
- `src/engine/`: scheduler, built-in sounds, MIDI out.
- `src/main.ts`: the UI.

## Finding your way

- **?** (top right) is help mode: tap it, then tap any button, slider or step to read what it does. It also shows a key to the step colours.
- **Undo** takes back any change, one step at a time: drawing, clearing, randomizing, sliders, tempo.

## Push 2 (untested on hardware)

Setup → **Connect Push 2**. Close Live first. Chrome asks for full MIDI control, which is needed to switch the Push to its User mode and set pad colours. Written from Ableton's published spec and checked only against a simulated Push.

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

Pad colours: amber = hit (dim ghost, bright accent), blue = added by density, dark red = thinned out, white = playhead. The Push's display is not used yet.

## Crunch box (a second page)

`http://localhost:5173/crunch.html` is a separate experiment: a compressor and distortion for finding a crunchy drum sound by ear. Play the built-in test loop, an audio file, or the live input through it; pick a character (Tape, Tube, Clip, Sampler), the order, and five sliders. **Clean** (or the space bar) flips to the unprocessed sound, and **Match loudness** keeps the two equally loud. To hear the sequencer through it, turn on **Crunch box** in the sequencer's Setup tab and open the crunch page in a second window: its knobs change the sequencer's built-in sounds as you move them. The sound code is in `src/crunch/dsp.ts`, free of browser code so it can move into a plugin.

## Not built yet

- **VST3 plugin**, so the sequencer runs inside the DAW and follows its transport while the DRM1's outputs record as separate tracks. The plan is to reuse this UI and pattern format.
- **Octatrack handoff**, so patterns sketched here can be played from the Octatrack's MIDI tracks. Approach undecided.
