# Astraeil

[中文](README.zh-CN.md)

One AI illustration, cut into layers and rigged by a script, moving with your face in a browser tab.

The camera drives her head, eyes, brows and mouth. The microphone tells her which vowel you are saying. Everything runs in the
page: no Live2D runtime, no game engine, nothing to install, and no picture or sound is sent anywhere.

![A filmed speaker on the left, Astraeil following her on the right](docs/media/hero.webp)

<sub>Left: Wikitongues, "Emily speaking Norwegian" (CC BY 3.0), cropped. Right: this repository's page, given that clip in place
of a camera.</sub>

**Live demo:** <https://tangbudu.github.io/astraeil/> (needs a camera; phones work too)

## What you get

- **A mouth that follows yours.** Your lips set how far it opens. A small network trained on Mandarin, Japanese and English
  speech listens to the microphone and rounds or spreads the lips for the vowel.
- **A shut mouth stays shut.** Somebody else talking, a TV or music in the room does not move it: 0 of 629 test frames
  ([how this was measured](docs/benchmarks.md)).
- **Expressions from your face.** Blinks, gaze, smiles, a frown, one raised brow, wide eyes, eyes that close into arcs when you
  laugh. Fourteen presets sit on buttons, ten of them on the number keys, and `Q` `W` `E` `R` `T` add manga symbols: anger
  mark, sweat drop, gloom lines, tears, blush.
- **Hair, ribbon, earrings and sheer cloth that swing** on 25 bone chains (100 bones) which the build script finds in the
  layers by itself.
- **Ready for streaming.** Bust and close-up framing, green or transparent background, a record button, and an OBS recipe
  below.
- **No camera at hand?** Give it a video file instead.

![Ten of the expressions](docs/media/expressions.jpg)

<img src="docs/media/physics.webp" width="360" alt="Wind in the hair and the cloth, then the same motion shown as meshes and bone chains">

## Run it

```
git clone https://github.com/TANGBUDU/astraeil
cd astraeil
python tools/serve.py
```

Open <http://127.0.0.1:8765/>, press **开始捕捉** (start capture) and allow the camera and the microphone. Keep a relaxed face
with your lips together for a second while it calibrates.

On Windows, `start.bat` does the same. Python 3.8 or later is enough, with no packages; any static file server pointed at
`web/` works as well. Tested in Chrome on Windows and on iPhone.

The interface is in Chinese for now:

| On the page | Meaning |
|---|---|
| 开始捕捉 | start capture |
| 重新校准 | recalibrate (relaxed face, lips together) |
| 口型语言 | lip-sync language: mixed, Mandarin, Japanese, English |
| 幅度和平滑 | gains and smoothing |
| 用一段视频代替摄像头 | use a video file in place of the camera |
| 全身 · 半身 · 特写 | full body · bust · close-up |
| 只留角色（全屏） | character only, full screen |
| 录制 | record a clip |

## Options in the address

| Option | Effect |
|---|---|
| `?live=1` | start capture as soon as the page opens |
| `?clean=1` | character only, no panel |
| `?frame=full`, `bust`, `face` | framing |
| `?bg=terrace`, `observatory`, `meadow` | painted backgrounds |
| `?bg=bg-green`, `bg-none`, `bg-dark`, `bg-light` | green screen, transparent, plain |
| `?lipLang=auto`, `zh`, `ja`, `en` | lip-sync language |
| `?lips=14` | the earlier lip logic: the width of your lips gives the mouth's shape |
| `?mirror=0` | do not mirror |
| `?mic=0` | camera only |
| `?delegate=CPU` | track the face without the GPU |
| `?mdir=/__work/<name>/model/` | load a model you built (see below) |

Combine them with `&`: `?live=1&clean=1&frame=bust`.

## OBS and meeting apps

1. Start the local server (`python tools/serve.py`).
2. Start OBS with `--enable-media-stream --use-fake-ui-for-media-stream`, so that a Browser Source may use the camera and the
   microphone.
3. Add a Browser Source, 1280 × 720, with the address `http://127.0.0.1:8765/?live=1&clean=1&frame=bust`. Append `&bg=bg-none`
   for a transparent background.
4. Press Start Virtual Camera and choose "OBS Virtual Camera" in the meeting app.

## Make your own character

[docs/make-your-own-character.md](docs/make-your-own-character.md) walks through the whole pipeline and prints every prompt:
draw a master image, let an image model split it into layers and redraw the mouths and closed eyes, then run one script that
cuts the patches, finds the bone chains and writes the model. It has been run end to end on one character so far, so expect to
adjust it.

The result is this project's own format. It cannot be opened in Live2D Cubism or VTube Studio.

## How it works

```
camera ──► MediaPipe Face Landmarker (in a worker) ──► head pose + 52 expression scores
       ──► minus your resting face ──► One Euro filters ──► rig parameters
mic    ──► 40 mel bands every 16 ms ──► 13-class speech-shape network ──► rounded / spread lips
rig parameters ──► meshes moved on the CPU (pseudo-3D head, eyelids, a mouth drawn anew each frame)
               ──► pendulum chains for hair and cloth ──► WebGL2
```

More in [docs/how-it-works.md](docs/how-it-works.md). Numbers and method in [docs/benchmarks.md](docs/benchmarks.md).

## Limits

- The interface is Chinese only.
- With the camera on, your lips alone decide how far the mouth opens; the trained network only picks its shape. Speech with
  little lip movement shows little mouth movement.
- The head turn is pseudo-3D: natural within about ±16°, and there is no drawing of the side of the face.
- The body sways and breathes and one wrist turns. Arms and hands do not follow you.
- One character. The build script still holds two colour rules written for her.
- The character art and the lip-sync weights are non-commercial; the code is MIT. See below.

## Licence and credits

Code: [MIT](LICENSE). Character, backgrounds and lip-sync weights: CC BY-NC 4.0. Face tracking: MediaPipe (Apache-2.0).
Details, the reason for the non-commercial weights and the full credits are in [LICENSES.md](LICENSES.md).

Not affiliated with Live2D Inc. This project does not use the Live2D Cubism SDK or its file formats.
