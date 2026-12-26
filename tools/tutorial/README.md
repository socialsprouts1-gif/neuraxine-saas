# The tutorial film

The three-minute tour that plays on **Guides → Watch: Neura Chat in 3 minutes**.

It is not a screen recording. Every frame is drawn in a browser from the
timeline in `script.js`, screenshotted, and encoded. That means a re-cut
costs a few minutes and differs from the last one only where the product
does — which is the whole reason to build it this way rather than to
record somebody clicking around once and never be able to change it.

## The pieces

| File | What it is |
| --- | --- |
| `script.js` | The timeline: every scene's start, end, on-screen words and narration, in English and Hinglish. The one file to edit. |
| `stage.html` | The renderer. Opens at 1920×1080 and draws whatever frame it is told to. Nothing animates on its own, so two runs are identical. |
| `render.cjs` | Drives the stage frame by frame and hands the frames to ffmpeg. |
| `sample.cjs` | A handful of frames, for looking at a change without rendering 5,400. |
| `narration.cjs` | Prints the narration script. |
| `narration.md` | The printed script, for recording a voiceover. Generated — do not edit. |
| `voice.cjs` | Writes `voice/` — the narration split one file per scene, for a text-to-speech tool. |
| `voice/` | What to hand to whoever makes the voice: nine clips per language, each with the seconds it has to fit. Generated. |
| `mix.cjs` | Lays a finished voiceover onto the film, line by line. |
| `fonts/` | Space Grotesk, the product's own typeface, so the film is set in it. |

## Changing it

```bash
cd tools/tutorial

# look at one frame per scene first — seconds, not minutes
node sample.cjs /tmp/look en

# then cut the whole thing (about 8 minutes per language)
node render.cjs en /tmp/tour
node render.cjs hi /tmp/tour

# and publish what it made
cp /tmp/tour/*/neura-chat-tour-*.{mp4,jpg} ../../public/guides/

# keep the recording scripts in step with the timeline
node narration.cjs > narration.md
node voice.cjs
```

The chapter list on the guide page is in `src/lib/guides.ts` and has to
match the scene starts in `script.js`. A test checks the files exist and
that the chapters are in order, but nothing can check that a chapter
label still describes what is on screen at that second — so read it.

## Sound

The film is cut silent, with an empty stereo track so that players and
uploaders behave and so a voiceover has somewhere to go. The words are
drawn into the picture on purpose: most people watch this on a phone with
the sound off.

Both cuts are voiced. Re-cutting the picture does not re-cut the sound,
so a change to the timeline means mixing both tracks again.

To re-do one, hand `voice/<lang>/` to a text-to-speech tool or a person,
get back **one continuous read of the whole script**, and run:

```bash
node mix.cjs hi ~/voice-hi.mp3 /tmp/mix
cp /tmp/mix/neura-chat-tour-hi.mp4 ../../public/guides/
```

It reads the **silent** cut out of `public/guides/`, so re-render the
picture before mixing — running it over an already-voiced file lays a
second voice on top of the first.

`mix.cjs` finds the nine lines inside the read and starts each one when
its scene does. Do not just lay the read over the film from the top: a
read is shorter than the film, so by the third scene it is describing a
picture that went by twenty seconds ago.

It prints how far each line is from the length its words predict. Within
a second or two is normal. A line several seconds out means a split
landed mid-sentence — listen to that clip before publishing. It refuses
outright if a line would run past its scene.
