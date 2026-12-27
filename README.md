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

- Click or drag across steps to draw or erase hits. Shift-click or right-click a hit to cycle normal, accent, ghost.
- Per track: mute (click the name), rotate ◀ ▶, `hits` spreads that many hits evenly, `len` sets the track's own length (1 to 64) so tracks can loop against each other.
- Rotate all, swing, eight pattern slots with copy and paste, and four starting patterns.
- Space starts and stops.
- Under **MIDI and files**: pick the MIDI output and channel, set the note each DRM1 instrument listens to, turn the built-in sounds off, and save or open a project as JSON.

Everything saves to the browser automatically.

The default note numbers are placeholders. Set them to whatever your DRM1 has learned.

## Layout

- `src/core/pattern.ts`: the pattern model and all edits (rotate, even spread, lengths, templates). No browser code, so it can move to a plugin unchanged in spirit.
- `src/engine/`: scheduler, built-in sounds, MIDI out.
- `src/main.ts`: the UI.

## Not built yet

- **VST3 plugin**, so the sequencer runs inside the DAW and follows its transport while the DRM1's outputs record as separate tracks. The plan is to reuse this UI and pattern format.
- **Octatrack handoff**, so patterns sketched here can be played from the Octatrack's MIDI tracks. Approach undecided.
