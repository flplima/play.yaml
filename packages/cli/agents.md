# Writing play.yaml scores: rules for coding agents

play.yaml is a YAML score format. A `.play.yaml` file compiles to MIDI,
sheet music (PDF, MusicXML) and live playback. You write the file, the
compiler checks it. Follow these rules and do not invent syntax: if a form
is not in this file, it is not in the language.

## The one thing to remember

**Each line is one bar. The tokens on the line share the bar equally.**
There are no duration letters. Four tokens in 4/4 are four quarter notes.
Eight tokens are eight eighth notes. To change a note's length, change how
many tokens are in the bar, or hold a note with `_`.

## A minimal complete score

```yaml
title: Twinkle
tempo: 90
play: |
  c c g g
  a a g ~
  f f e e
  d d c ~
```

- The document itself is a track. Defaults: 80 bpm, 4/4, piano, octave 4.
- `~` is a rest. `_` holds the note before it.
- Save as `name.play.yaml`.

## A waltz, start to finish

Three tokens per bar in 3/4 are three quarter notes. Chords are capital
letters. `[ ]` stacks notes. `{ }` splits one slot.

```yaml
title: Small waltz
tempo: 132
measure: 3/4
tracks:
  melody:
    preset: flute
    octave: 5
    dynamic: mezzoforte
    play: |
      e _ g
      c6 _ _
      a _ f
      g _ _
  bass:
    preset: bass
    octave: 2
    dynamic: piano
    play: |
      c ~ ~
      c ~ ~
      f ~ ~
      g ~ ~
  chords:
    preset: piano
    octave: 3
    dynamic: piano
    play: |
      ~ [c e g] [c e g]
      ~ [c e g] [c e g]
      ~ [f a c4] [f a c4]
      ~ [g b d4] [g b d4]
```

## Document skeleton

| key | what it does |
|---|---|
| `title`, `composer` | text for the file and the printed page |
| `tempo` | bpm, a plain number (`96`) |
| `measure` | time signature (`4/4`, `3/4`, `6/8`) |
| `scale` | what scale degrees mean (`d minor`, `g lydian`) |
| `tracks` | named instruments, each with its own `play` |
| `sections` | song form: named parts, each holding parallel tracks |
| `play` | the music: a `|` block or a list of bars |
| `preset` | the sound (`piano`, `cello`, `flute`, `bass`, `pad`, `lead`) |
| `kit` | makes a track read drum names (`acoustic`, `808`, `percussion`) |
| `octave` | the octave bare notes use (default 4) |
| `dynamic` | starting loudness, spelled out (`piano`, `forte`) |
| `articulation` | `legato`, `staccato`, `tenuto`, `portato` |
| `wait` | bars of rest before a track enters |
| `seed` | drives every random feature (default 1) |
| `set` | patches several props at once (`g lydian, octave 2`) |

- A track inherits every prop from its parent except `play`.
- Top-level props (`tempo`, `preset`, `octave`, ...) are shared by all tracks.
- A key the compiler does not know is an error. A typo gets a hint.
- With one track, put `play` at the top and skip `tracks`.
- Sounds: `piano`, `epiano`, `pad`, `lead`, `bass`, `violin`, `viola`, `cello`,
  `harp`, `flute`, `oboe`, `clarinet`, `bassoon`, `trumpet`, `horn`,
  `trombone`, `tuba`, `choir`, `vibraphone`, `timpani`, and the sections
  `violins`, `strings`, `brass`, `woodwinds`.
- Without the sample library, orchestral names fall back to the synth.

## Bars: two ways to write them

A `|` block, one bar per line. A line that is only a comment takes no bar.

```yaml
play: |
  c d e f      # bar 1
  g a b g^     # bar 2
```

A list. Use it for repeats, numbered bars and generators. **Quote any bar
that contains `[`, `{` or `:`**, or YAML reads it as something else.

```yaml
play:
  - "c d e f"
  - "[c e g] ~ {d e} f"
  - 2x: ["g a g f", "e d c ~"]
```

## Tokens

| token | meaning |
|---|---|
| `c` `d#` `eb3` `f#2` | note: lowercase letter, optional `#` or `b`, optional octave digit (default 4) |
| `1` `5` `8` `4#` `7b` | scale degree in the track's `scale`. `1` is the root, `8` is the root an octave up |
| `5^` `5^^` `c+` `5-` | octave up (`^` or `+`) or down (`-`), repeatable |
| `_5` | a leading `_` drops one octave. It is not a hold when it starts a token |
| `~` | rest |
| `_` | hold: keeps the previous note sounding through this slot. Works across bars |
| `[c e g]` | chord: notes together for the whole slot |
| `{c d e}` | group: the slot is split equally among the items. Nests: `{c {d e}}` |
| `C` `Dm7` `G7/B` | chord symbol: capital letter, sounds as a stacked chord at the track's `octave` |
| `5>` `5<` | accent (louder) and ghost note (softer). Work on chords too |
| `[c e g]~` | rolled chord (strum), written order, bass first. `~~` is slower |
| `c4:` `c4.` | duration weight: `:` doubles the share, `.` is x1.5. They stack |
| `==Dm7==` | chord or scale change inside a bar. Later degrees follow it |

**`c4` is the note C in octave 4, not a quarter note.** The digit is
always an octave.

- Note names are lowercase. A capitalised word is read as a chord symbol,
  so `A-` and `C4` stay silent.
- A bare `f` is the note F, never forte. Write `forte` for the dynamic.
- Chord qualities: `m` `dim` `aug` `sus2` `sus4` `5` `6` `m6` `69` `7`
  `maj7` `m7` `mM7` `dim7` `m7b5` `7sus4` `aug7` `9` `maj9` `m9` `add9`
  `7b9` `7#9` `11` `m11` `13` `maj7#11`.
- Weights: in 4/4, `"c4: d4 e4"` is a half note and two quarters.
  `"c4. d4."` fills 3/4.
- Rests and holds take weights too: `~:` is a rest twice as long.

### Swing and triplets

A group splits its slot, so triplets are three items in one slot.

```yaml
tempo: 120
play: |
  {c _ d} {e _ f} {g _ a} {b _ c5}   # swung eighths: long, short
  {c d e} {f g a} {b c5 d5} {e5 f5 g5}   # eighth-note triplets
```

### Scale degrees

Degrees follow the track's `scale`. `scale: d minor` makes `1 3 5` D F A.
Let plain numbers cover about two octaves (`1` to `16`) and use `^` or `-`
only for strays.

Example: `scale: d minor` with `octave: 3` makes `1 3 5 8` read D3 F3 A3 D4.

Scales: `major`, `minor`, the Greek modes (`dorian`, `lydian`, `mixolydian`
...), `harmonic minor`, `melodic minor`, `harmonic major`, `octatonic`,
`bebop dominant`, `bebop major`.

## Dynamics and expression words

Write the words a score uses. Abbreviations are errors.

| group | words |
|---|---|
| dynamics | `pianississimo` `pianissimo` `piano` `mezzopiano` `mezzoforte` `forte` `fortissimo` `fortississimo` (also `quiet`, `loud`, `softer`, `louder`) |
| hairpins | `crescendo`, `diminuendo`, with a target and span: `crescendo to forte over 2` |
| articulation | `staccatissimo` `staccato` `portato` `detached` `tenuto` `legato` `spiccato` |
| character | `dolce` `cantabile` `espressivo` `sotto voce` `leggiero` `grazioso` `marcato` `pesante` `maestoso` `agitato` `tranquillo` |
| rubato | `rubato`, `poco rubato`, `molto rubato`, `a battuta` (strict again) |
| mix | `dry` `room` `hall` `church` `cathedral`, `pan left`, `pan right`, `fade out` |

Use them two ways. As a track prop for the start, and as a bare string or
`set:` item between bars for a change mid-song:

```yaml
dynamic: piano
play:
  - "c d e f"
  - "dolce, crescendo to forte over 2"
  - "g a b g^"
  - set: legato, diminuendo to piano over 1
  - "g f e d"
  - "c _ _ ~"
```

- A hairpin with `over 2` spans the next two bars.
- If every token of a string reads as a note, it is a bar, not a mark.
  Use `set:` when in doubt.
- Dynamics (`piano`) and volume (`fade out`) are different: `piano` is how
  hard it is played, `fade out` pulls the channel down.
- Numbered bars (`- 1: "c d e f"`) are optional labels. A gap in the
  numbers becomes silence.

## Tempo, meter and ramps

| want | write |
|---|---|
| start tempo | `tempo: 96`, a number |
| set tempo mid-song | `- set: tempo 120` (snaps at once) or a word: `- set: allegro` |
| ramp to a tempo | `- set: tempo 60 over 2` |
| slow down | `ritardando`, `rallentando`, `allargando`, each with `to` and `over` |
| speed up | `accelerando`, `stringendo` |
| back to the start | `a tempo` |
| change meter | a bare `2/4` or `measure 2/4` as a `set:` item |

Tempo words: `grave` `largo` `lento` `adagio` `andante` `moderato`
`allegretto` `allegro` `vivace` `presto`.

```yaml
tempo: 120
play:
  - "c d e f"
  - set: allargando to adagio over 2
  - "g f e d"
  - "c _ _ ~"
  - set: a tempo
```

Tempo is global: a change in any track moves all of them.

## Changing scale or octave mid-song

A mapping item in a `play` list changes the running state and adds no bar.
Inside a bar, `||...||` does the same at that spot.

```yaml
scale: g major
play:
  - "1 2 3 4"
  - set: g lydian, octave up
  - "1 2 ||c lyd, oct up|| 3 4"
```

## Sections and repeats

Repeat a bar run with `Nx:`. Repeats nest. `0x:` skips.

```yaml
play:
  - 2x: ["c d e f", "g f e d"]
  - "c _ _ ~"
```

Reuse one bar with a YAML anchor (`&name`) and alias (`*name`). Anchors need
a numbered bar or a list item:

```yaml
play:
  - 1: &theme "c e g e"
  - 2: "f a c5 a"
  - 3: *theme
```

For song form, use `sections:`. They play in the order written. The
instruments go under `tracks:` with props only, no music. Each section
holds the parts.

```yaml
tempo: 100
tracks:
  lead: { preset: flute, octave: 5, dynamic: mezzoforte }
  drums: { kit: acoustic }
sections:
  intro:
    loop: false
    drums: { play: ["bd hh sd hh"] }
    lead:
      wait: 1
      play: ["~ ~ ~ {c d}"]
  theme:
    lead: { play: ["e _ g _", "f _ d _"] }
    drums: { play: ["bd hh sd hh", "bd hh sd oh"] }
```

- `loop: true` is the default. Those sections must come last. Playback
  cycles them forever after the earlier ones play once.
- `loop: false` plays once. `loop: 3` plays three times. `loop: 0` mutes.
- `wait: N` on a section or a track rests N bars first. It counts once.
- A section is as long as its longest part. A track not mentioned rests.
- Bar numbers inside a section count from the section start.
- For a song that ends, set `loop: false` on every section.

## Percussion

A track with `kit:` reads drum names, not pitches. It uses MIDI channel 10.
Scales, octaves and degrees do nothing here. An unknown word is a rest.

| token | drum |
|---|---|
| `bd` `sd` `rim` `cp` | kick, snare, cross-stick, clap |
| `hh` `ph` `oh` | closed, pedal, open hat |
| `ft` `lt` `mt` `ht` | toms |
| `cy` `rd` `rb` | crash, ride, ride bell |
| `cb` `tamb` `bongo` `conga` `quinto` `tumba` `cabasa` `shaker` `maracas` `clave` `wb` `tri` `guiro` | hand percussion |

Long names work (`kick`, `snare`, `clap`, `cowbell`). A bare number plays
that General MIDI key.

```yaml
tempo: 96
kit: acoustic
tracks:
  groove:
    play: |
      bd ~ sd ~ {~ bd} bd sd ~
      bd ~ sd ~ bd ~ {sd sd} {mt ft}
  hats:
    velocity: 72
    play: |
      hh> hh hh hh hh> hh {hh hh} oh
      hh> hh hh hh hh> hh {hh hh} oh
```

- Same grammar: `{ }` for fills, `[ ]` to stack, `>` accent, `<` ghost
  (`sd<<` is softer), `_` lets a cymbal ring.
- A `~` suffix rolls a hit: `sd~` is a snare roll, `[sd sd]~` a flam.
- Kits: `acoustic` and `percussion` are sampled, `808` is synthesized.
- Give each limb its own track (kick and snare, hats) so bars stay short.

## Generators

Named list items that expand into plain bars when compiled. They are
deterministic: the same `seed` gives the same MIDI.

```yaml
seed: 11
scale: d dorian
tempo: 100
tracks:
  drums:
    kit: acoustic
    play:
      - spread:
          steps: 16
          bd: 5
          hh: [13, 2]
      - 4x:
          - alternate:
              - "hh hh hh hh hh hh hh hh"
              - "hh hh hh hh hh hh {hh hh hh} sd<"
  keys:
    preset: piano
    humanize: 0.4
    play:
      - arp: {chord: Dm7, mode: updown, steps: 8}
  lead:
    preset: flute
    octave: 5
    set: chance 0.9
    play:
      - walk: {steps: 8, start: 1, span: [-2, 9]}
```

| generator | what it does |
|---|---|
| `spread:` | euclidean rhythm over `steps`. Each other key is a token with `pulses` or `[pulses, rotate]` |
| `alternate:` | a list of bars, one per pass of an `Nx:` repeat |
| `arp:` | chord tones as a pattern. `chord:` or `notes:`, `mode:` `up down updown downup converge diverge random`, `steps:` |
| `walk:` | seeded walk over the scale in degrees. `steps`, `start`, `span` |
| `chance`, `humanize` | track props or `set` clauses: note probability, timing and velocity looseness |

## Other track props

- `transpose: -12` shifts every pitch in semitones. `octave` only moves bare notes.
- `velocity: 72` base velocity. `gate: 0.9` is the share of a slot a note
  sounds, and above 1 the notes overlap (legato).
- `lyrics: |` one syllable per struck note. A trailing `-` joins syllables,
  `_` is a melisma. Only write words that are free to share.
- `key: g major` sets the printed key signature and changes no sound.

## Mistakes to avoid

Most of these compile with no error and sound wrong. Check the notes after
you compile (see the next section).

| you wrote (from) | what happens | write this |
|---|---|---|
| `bd*2`, `c*2` (Tidal) | the word is unknown, so it is a silent rest | repeat the token: `bd bd`, or `{bd bd}` to share one slot |
| `bd(3,8)` (Tidal euclid) | unknown word, silent | `- spread: {steps: 8, bd: 3}` |
| `c?`, `c!`, `c@3` (Tidal) | unknown words, silent | write the bar out, or use `chance` and `alternate:` |
| `<c d> e` (Tidal) | `<c` is unknown and rests, `d>` is an accent | write each bar, or `alternate:` |
| `[c d e]` to split a beat | `[ ]` is a chord, all notes at once | `{c d e}` |
| `c, d, e` (commas) | `c,` is unknown, the bar is silent | spaces only |
| `c4 d8 e8 f4` (LilyPond) | `4` and `8` are octaves, not lengths | count tokens: `c {d e} f` |
| `c2 d2` (ABC) | octave 2 notes, not half notes | `c: d:` or `c _ d _` |
| `dynamic: mf` or `f` | error | `mezzoforte`, `forte` |
| `C D E F` | capitals are chords, so this is four chords | lowercase `c d e f` |
| `A-`, `C4` as notes | capitalised, so silent | `a`, `c4` |
| `c d e [g b` (no `]`) | the bar loses its tail, no error | close every bracket |
| `- 1: c d: e f` | YAML misreads the colon | quote it: `- 1: "c d: e f"` |
| `tempo: 120bpm`, `tempo: andante` | stored as text, not a number | `tempo: 120`, or `- set: andante` |
| 16 tokens in one 4/4 bar | the notes are squeezed into one bar | 4 or 8 tokens per bar, `{ }` for a fast beat |

- The tokens in a bar never need to match the time signature. They always
  fill the bar. `measure: 3/4` with eight tokens is eight eighths in 3
  beats.
- Unknown words become silent rests with no warning. If a bar has fewer
  notes than you wrote, look for a stray symbol glued to a token.

## Check your work

The commands below ship in this package. Use `npx` to run them.

1. Compile and see the notes. This is the real check.

   ```bash
   npx play-yaml -i score.play.yaml --json
   ```

   Look at `bpm`, `measureBeats`, `lengthBeats` (a whole number of bars?)
   and each track's `timeline` (right pitches, right count). An error is
   printed as one line and exits 1.

2. Write the sheet music. This also prints compiler warnings (`  ! ...`)
   that the MIDI path does not.

   ```bash
   npx play-yaml -i score.play.yaml -o score.musicxml
   ```

3. Write the MIDI: `npx play-yaml -i score.play.yaml -o score.mid`

If you transcribe a piece from a reference MIDI file you may use (public
domain only):

```bash
npx play-yaml-import song.mid -o song.play.yaml --verify
# ... missing 0 extra 0 ... | EXACT
npx play-yaml-fidelity song.play.yaml song.mid
```

- `--verify` proves the import lost no note. `missing 0 extra 0` is the goal.
- `play-yaml-fidelity` grades a score 0 to 100 against a reference and lists
  the weakest bars. Aim for 92 or more, fix the weakest bars, run it again.
- `play-yaml-play score.play.yaml` plays a score through the speakers.
- Fix every warning before you hand a score over.

## Copyright

Only write music that is in the public domain or your own. A note-for-note
copy of a copyrighted song is not allowed, even by ear.
Never write song lyrics you do not own. Keep third-party `.mid` and sheet
music out of commits.

## Style

- Open with a comment: what it is, the key, the source.
- Melody around octave 4 or 5, bass around 2. Set `dynamic` on every track.
- Start small, compile, then add one thing at a time. Copy from the repo's
  `examples/` (`twinkle`, `drum-lab`, `generative-lab`).
