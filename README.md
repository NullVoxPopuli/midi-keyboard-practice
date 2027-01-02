# midi-keyboard-practice

Practice getting used to finger movements on MIDI keyboards.

Notes fall toward the keys, and playback waits until you press the right ones.

- **Songs**: "Carol of the Bells" and "Korobeiniki" (the Tetris theme) are built in. Drop other MIDI files anywhere on the song list, or on an open song. They stay in your browser.
- **Parts**: for each track, choose Practice (you play it), Listen (the app plays it), or Off.
  Then choose the bars, or one of the named parts of the song.
- **Loops**: drag the two handles on the progress bar to repeat a part of the song. They snap to the bar lines.
- **Octaves**: "MIDI" on an open song shows which keys the song uses, and which octave of a small controller reaches the most.
- **Chords**: hold all keys of a chord together. A key that you let go before that has to be pressed again.
- **Sheet music**: the button next to Repeat shows it under the keyboard. It follows the song, and also works for your own MIDI files.
- **Fundamentals**: drills for notes, intervals, chords, scales, arpeggios, and chord progressions.
  They only ask for keys that your controller has. You can also do most of them by ear.
  The root of a chord, a scale, or an interval has an "R" on the piano and next to its name.
  The exercise shows as sheet music above the piano. By ear, it shows after the answer.
  For notes, "By ear" plays one random note after the other, and never shows sheet music. The name of a note shows when you find it.
  The notes drill remembers the first key that you press for each note, and keeps "By ear" apart. It shows how often that key was right and how many keys away it was, for the last 10 notes, for each day, and for each note. A repeat, or a note whose key was lit, does not count.
  Its sharps and flats are on the notes. For scales and progressions, "Key signature" puts them at the start of the staff instead.
  "Show the keys" lights up the keys. Without it, they light up after three mistakes.
  "Fingers" draws your left or right hand on the piano, and puts a finger number next to each note. 1 is the thumb. Scales and arpeggios have the usual fingers from scale books.
  For scales, "Whole keyboard" goes from the lowest to the highest root on your controller and back, instead of one octave. The notes show two octaves at a time.
  Each scale that you finish gets a score for even timing. 100% is the same time between all keys, at any tempo. 90% means that the gaps are on average 10% longer or shorter than the average gap.
  A key that is still down more than 50 ms after the next one is an overlap. Its name shows at once, and it takes away the score of that gap: one overlap in a scale of 15 notes costs about 7%.
  After the scale, a chart shows which gaps were too long or too short, and how much of the score they cost. It stays until you finish the next scale.
  The browser remembers the scores of each scale, and a chart shows the average of each day.
  An exercise repeats until you skip it. "Random from this drill" and "Random from all drills" go on to a random one instead.
  "Circle of fifths" goes on to the same exercise with one more sharp or flat: C, G, F, D, B♭, and so on. "Order" can also go around in fifths or in fourths. Pick a root on the circle to start there.
- **Drums**: beats for the 8 pads of your controller. Each pad has a lane, and its notes scroll up to a target, like in DDR. The scroll speed can be changed without the tempo. The Grid view shows the whole beat at once.
  Hit the pads of notes in the same row together.
  The beat waits for you, keeps time and tells you if you are early or late, or plays for you to listen.
  There are basic beats, metal beats, beats in other time signatures, konnakol with its syllables on the notes, and rhythms from Cuba, the Middle East and the Balkans. The ones from a tradition link to their source. The challenge plays random rhythms in random time signatures, at one tempo.
  The pads are expected to send the notes 36 to 43. If yours do not, hit each pad once in Pads. The order of the lanes can be changed there too.
- **Keep time**: a song can wait for your keys, go on without you, or play for you to listen. When it goes on, it counts in for one bar, and the metronome can be turned off.
- **Score**: songs and drums have a score from 0 to 100%, for the whole run and for the last 16, 24, and 32 measures. Repeated measures count each time.
  A step is perfect (100%) within 30 ms, great (80%) within 50 ms, and good (50%) within 120 ms. Notes at the same time are one step, and the least exact one decides.
  In a song, only the tracks that you practice count.
  A missed step and a wrong note are 0%.
  When playback waits for you, the time that it had to wait is how late you are. More than 120 ms early or late is OK (20%).
  The first note starts the music, so it is always perfect.
- **Screen**: it stays on while you play, until 10 minutes after the last note.
- **Range**: press the first and the last key of your controller once.
  Each song, track, and part then shows if it fits on those keys.
  When a note to practice has no key on your controller, the app plays it and does not wait for it.

It needs a browser with [Web MIDI](https://caniuse.com/midi), such as Chrome, Edge, or Firefox, and a big screen.
Without a controller, you can click the keys on the screen.

## How it works

- `app/utils/song`: reads a MIDI file into tracks, bars, and named parts.
- `app/utils/range`: compares notes with the keys of the controller.
- `app/utils/practice-engine`: decides what plays and where playback waits. It has no clock and no sound, so tests can step through it.
- `app/utils/score`: turns early and late hits into points, and adds them up for the run and for the last measures.
- `app/utils/notation`: turns the notes of a MIDI file into note values, rests, and ties. [VexFlow](https://vexflow.com) draws them.
- `app/utils/synth`: the piano sound, made with Web Audio.
- `app/utils/theory`: how intervals, chords, and scales are built, and how their notes are written.
- `app/routes/fundamentals/drill/drills`: the drills, and the questions they ask.
- `app/routes/fundamentals/drill/fingering`: decides which finger plays which key. `hand-pose`, next to it, finds the position and the turn that reach those keys, and `hand-shape` draws the hand.
- `app/routes/fundamentals/drill/evenness`: turns the times of the keys into the score for even timing, and remembers it.
- `app/routes/fundamentals/drill/guesses`: turns the guesses of the notes drill into points by day and by note, and remembers them.
- `app/utils/beat-engine`: compares the pads that you hit with a beat. Like the practice engine, it has no clock and no sound.
- `app/routes/drums/beat/beats`: the beats, written as text. `challenge`, next to it, makes the random ones.
- `app/routes/song/time-judge`: compares the keys that you press with a song that does not wait, also across repeats.
- `app/routes/song/session`: connects these to the screen, the clock, and the controller.

`node scripts/build-carol-of-the-bells.mjs` and `node scripts/build-korobeiniki.mjs` write the built-in songs.
The notes of "Carol of the Bells" are from the 1916 score by Mykola Leontovych, which is in the public domain.

## Getting Started

### Prerequisites

- Node.js >= 24
- pnpm

### Installation

```sh
pnpm install
```

### Development

To start the local development server:

```sh
pnpm dev
```

### Production build

To build the app, then serve the build on `$PORT` (default 4200):

```sh
pnpm build
pnpm preview
```

## Features & Tooling

### Styling

#### Scoped CSS

[ember-scoped-css](https://github.com/auditboard/ember-scoped-css) scopes the CSS of each component to that component.
Put the CSS in a `<style scoped>` block in the template, or in a `.css` file next to the component.

### GitHub Actions

Continuous Integration (CI) is configured under `.github/workflows/ci.yml` for automated testing and linting.

### Icons

[@svg-jar/plugin](https://github.com/svg-jar/plugin) turns each imported `.svg` file into a component.
The build puts the icons into a sprite sheet.

```gjs
import Arrow from "#app/icons/arrow.svg";

<template><Arrow class="icon" aria-hidden="true" /></template>
```

### Routes

Each route has a folder in `app/routes/`, for example `app/routes/about/`:

- `+route`: the Route class, when the route loads data.
- `+template`: the template.
- `+controller`: the Controller, only for query params.

Components, helpers, and other files that only one route uses go in the same folder.

### Prettier

Code formatting is managed with [Prettier](https://prettier.io/).

- `pnpm format` - Format code
- `pnpm lint:prettier` - Check code formatting

### TypeScript

This project uses TypeScript 7 and [ember-content-mapper](https://github.com/NullVoxPopuli/ember-content-mapper) for static type checking.

- `pnpm lint:types` - Typecheck code with TypeScript
- Imports of `.gts` and `.gjs` modules must include the extension
- Editor setup: see [ember-content-mapper's editors section](https://github.com/NullVoxPopuli/ember-content-mapper#editors)
