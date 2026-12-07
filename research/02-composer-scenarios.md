# AI-native DAW: composer scenarios and acceptance criteria (2026-12-07)

Twenty requests a working composer brings to the DAW, in the order they arise while making a song.
Each has what the DAW should do and a check that tells you it worked.
Use them as acceptance tests for the product and as the Milestone 0 evaluation set for Qwen3.

## 1. Starting an idea

| # | Composer asks | DAW should | Satisfied when |
|---|---|---|---|
| 1 | "I'm feeling rainy evening, nostalgic. Give me 3 directions to start from." | Show 3 Song Plan cards (key, tempo, style, instruments), each with an 8-bar preview | The 3 plans clearly differ in key, tempo or feel. Nothing is added to the session until one is picked. |
| 2 | "I just played this melody on my keyboard. What key is it, and what chords fit?" | Detect the key, then offer 2-3 chord progressions as MIDI clips under the melody | The key is named. The chords contain the melody's strong-beat notes. |
| 3 | "Plan a 3-minute pop ballad: verse, chorus, verse, chorus, bridge, chorus." | Write markers, bar counts, tempo and chords per section | Total length is about 3:00 at the chosen tempo. Sections can be dragged on the timeline. |
| 4 | "Set up my session: 90 bpm, D minor, drums, bass, keys, pad, lead." | Create 5 named, colored tracks, each with an instrument loaded | Pressing Play on any track makes sound. Tempo and key are set. |

## 2. Harmony and melody

| # | Composer asks | DAW should | Satisfied when |
|---|---|---|---|
| 5 | "Give me an uplifting chorus progression that still stays in D minor." | Write a chord clip, possibly borrowing a chord, and explain each choice in one line | Every chord is either in key or explained. Notes move smoothly between chords, with no big jumps. |
| 6 | "Reharmonize verse 2 so it feels different but keep the melody." | Change the chords only | The melody is untouched. At least half the chords change. The melody still sounds right over the new chords. |
| 7 | "Write a melody a singer can sing, range A3 to E5." | Write melody MIDI over the chords | Every note is in range. Phrases leave gaps to breathe. Phrases end on stable notes. |
| 8 | "Add a string countermelody in the last chorus." | Write a second line in a different register | It moves when the main melody holds, never doubles it, and stays out of its pitch range. |

## 3. Rhythm and groove

| # | Composer asks | DAW should | Satisfied when |
|---|---|---|---|
| 9 | "Boom-bap drums, lazy swing, with ghost notes." | Write a drum clip with swing and soft extra snare hits | Off-beats are pushed late. Ghost notes are much quieter than the main snare. |
| 10 | "Make the bass lock with the kick." | Rewrite the bass rhythm to follow the kick | Bass notes start on kick hits. Chord roots land on downbeats. |
| 11 | "The piano sounds robotic. Humanize it." | Add small random changes to timing and velocity | Changes stay small (a few milliseconds). One Undo restores the original. |
| 12 | "Busier drums in the chorus, keep the verse sparse." | Edit chorus drum clips only | Only chorus clips change. The verse is identical to before. |

## 4. Arrangement and sound

| # | Composer asks | DAW should | Satisfied when |
|---|---|---|---|
| 13 | "Build energy into the chorus." | Add a drum fill, a filter sweep and an extra layer before the chorus | The last 1-2 bars before the chorus change. The chorus has more active tracks than the verse. |
| 14 | "Turn my 8-bar loop into a full song." | Create sections from the loop, with parts dropped or added in each | No two sections are exact copies. The intro and breakdown use fewer tracks. |
| 15 | "Make the pad warmer and further away." | Lower the filter cutoff and add reverb with pre-delay | Changed settings are listed in plain words. An A/B toggle lets you compare. |
| 16 | "Use my Splice drum kit instead of the default." | Find the kit in the plugin catalog and swap it, keeping the MIDI | The kick still plays a kick and the snare a snare. No notes are lost. |

## 5. Mix, review and export

| # | Composer asks | DAW should | Satisfied when |
|---|---|---|---|
| 17 | "Rough mix: lead upfront, nothing clipping." | Set volumes and pan, add gentle limiting on the master | The master peak stays below -1 dBFS. The lead is the loudest part. Instruments are spread left to right. |
| 18 | "Why does my mix sound muddy?" | Analyze the audio, name the tracks and the frequency range causing it, propose EQ fixes | The answer names specific tracks and a frequency range (e.g. 200-400 Hz). Nothing changes until Apply is pressed. |
| 19 | "What did you change in the last hour? Undo just the bassline changes." | Show history split by user and AI, and undo one group | Only the bassline returns to how it was. Later changes stay. |
| 20 | "Export stems, MIDI and a chord sheet for my collaborator." | Render one WAV per track, a MIDI file per track, and a chord chart by section | Every file starts at bar 1 so they line up. The chord sheet matches the song plan. |

## Gaps these scenarios reveal

| Scenario | Missing piece | Effort |
|---|---|---|
| 1 | Preview a plan without changing the session (temporary scratch Edit) | Medium |
| 2 | MIDI recording from a keyboard, plus key detection | Low |
| 9, 11 | `quantize`, `swing`, `humanize` commands | Low |
| 15 | A/B compare of plugin settings | Low |
| 17, 18 | Loudness and frequency analysis queries from the audio host | Medium |
| 19 | Selective undo: Tracktion's undo history is linear, so undoing an older group while keeping newer changes needs a custom "revert group" command | High |
| 20 | `exportMidi` and chord sheet export | Low |
