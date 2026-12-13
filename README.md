# Astraeil

**English** · [简体中文](README.zh-CN.md)

**A browser avatar with real-time lip sync for Mandarin, Japanese and English.**

[Try it with your webcam](https://tangbudu.github.io/astraeil/?lang=en) · [See the mouth close-up at 0:26](https://tangbudu.github.io/astraeil/demo/?lang=en&t=26) · [Watch the full demo](https://tangbudu.github.io/astraeil/demo/?lang=en) · [Rig your own character](docs/make-your-own-character.md)

I wanted to show up on a video call as the girl in this drawing. The tricky part was getting her to stop talking when I did.

Say “oo” and then “ee” at the same volume. Watch her lips round, then spread. The webcam measures how far your lips open. The microphone helps pick the vowel shape. When you close your lips, background speech alone can’t open her mouth. Both inputs stay on your device.

![A filmed speaker on the left, Astraeil following her on the right](docs/media/hero.webp)

<sub>The left side shows an excerpt from [Emily speaking Norwegian](https://commons.wikimedia.org/wiki/File:WIKITONGUES-_Emily_speaking_Norwegian.webm) by Wikitongues, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/), cropped and resized. The right side shows Astraeil following the recording in an offline replay.</sub>

## How closely does her mouth follow yours?

In a 127-second Mandarin replay, the avatar’s mouth opening had a **0.93 correlation** with the speaker’s tracked lip gap. In a separate closed-mouth test with speech playing in the background, the avatar opened her mouth in **0 of 629 frames** at each of three volume levels.

Those figures measure opening and closing. Individual vowel shapes are harder to match. Across 356 Mandarin syllables, the rendered mouth distinguished open, rounded and spread vowels with 60.8% balanced accuracy. Live results vary with lighting and camera speed. [Test method, results and limitations](docs/benchmarks.md)

## Things to try

- **Switch languages mid-sentence.** Leave **Lip-sync language** on Auto to mix Mandarin, Japanese and English. You can also pick one language.
- **Turn your head, then stop.** The hair, earrings and ribbon take a moment to settle. The rigging script finds 25 bone chains with 100 bones in this drawing.
- **Press `R` for tears, then `R` again to clear them.** Try `9` for a smug look. The panel has 14 expressions and five effects. The first ten expressions use the number keys, and the effects use `Q W E R T`.
- **Bring her to a call.** Choose a close-up or a bust shot, set a green or transparent background, then use [OBS Virtual Camera](#obs-and-meeting-apps). You can also record a clip right in the page.

![Ten of the expressions](docs/media/expressions.jpg)

<img src="docs/media/physics.webp" width="360" alt="Wind in the hair and the cloth, then the same motion shown as meshes and bone chains">

## Run it

```
git clone https://github.com/TANGBUDU/astraeil
cd astraeil
python tools/serve.py
```

On Windows you can also double-click `start.bat`. The server uses Python 3.8 or later and needs no extra packages. Any static server pointed at `web/` also works.

1. Open [Astraeil in English](http://127.0.0.1:8765/?lang=en) or [中文](http://127.0.0.1:8765/?lang=zh). To watch without a camera, open the [local film player](http://127.0.0.1:8765/demo/?lang=en). It has English narration and switchable English and Chinese subtitles.
2. Select **Start capture** and grant camera and microphone access. Look at the screen with your lips gently closed for about a second while the tracker calibrates.
3. To use a recording, open **Sensitivity and smoothing** and choose **Use a video instead of the camera**.

**English / 中文** at the top of the panel changes the interface without interrupting capture. The first visit follows your browser language and the switch saves your choice on this device. A `lang` in the URL takes priority.

**Lip-sync language** controls the speech model separately. Choose Mandarin, Japanese or English, or leave it on Auto for mixed speech. For English controls with Mandarin speech, use [this combination](http://127.0.0.1:8765/?lang=en&lipLang=zh).

## Options in the address

| Option | Effect |
|---|---|
| `?lang=en`, `zh` | interface language |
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
