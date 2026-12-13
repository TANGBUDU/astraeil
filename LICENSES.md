# Licences

[简体中文](LICENSES.zh-CN.md)

Different parts of the repository have different terms.

| Part | Where | Licence |
|---|---|---|
| Code | project source code | [MIT](LICENSE) |
| The character Astraeil: layers, textures, model data, pictures of her | `web/model/`, `web/og.jpg`, `docs/media/`, `examples/astraeil/`, artwork in `web/demo/` | [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/) |
| Backgrounds | `web/backgrounds/` | [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/) |
| Lip-sync weights | `web/voice_multi.json` | [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/), see below |
| MediaPipe Face Landmarker, program and model | `web/vendor/mediapipe/` | Apache-2.0, Google ([licence text](web/vendor/mediapipe/LICENSE)) |
| Audio front end: the filter, window, FFT and mel bank follow HeadAudio | part of `web/voice-front.js` | MIT, © 2025 Mika Suominen (notice in the file) |

In short: build on the code freely, including commercially. Bring your own character and train your own weights if the result
is commercial.

## The character and the backgrounds

Astraeil and the three backgrounds were generated with Google's Nano Banana 3 from our own prompts (they are printed in
[docs/make-your-own-character.md](docs/make-your-own-character.md)) and then cut, measured and bound by the tools in this
repository. To the extent we hold rights in them, they are offered under CC BY-NC 4.0: show her, stream with her, change her,
with credit and not for sale.

## Why the lip-sync weights are non-commercial

The model was trained here, from public recordings. One step of the Mandarin part used a non-commercial tool: the timing of each
syllable was found with torchaudio's `MMS_FA` forced aligner, whose weights are CC BY-NC 4.0. Whether that licence reaches a
model trained on the aligner's output is not settled. We take the careful reading and release the weights as non-commercial.
The Japanese and English parts used sources under CC BY 4.0 and Apache-2.0. Re-aligning the Mandarin recordings with a
permissive aligner would lift the restriction; that work is not done.

## Recordings and tools behind the weights

No recording or transcript is distributed here: the weights file holds numbers only. Full credits are in
[web/voice-credits.txt](web/voice-credits.txt).

- FLEURS (Google; Mandarin, Japanese, US English), CC BY 4.0
- LibriSpeech with Montreal Forced Aligner phoneme alignments, CC BY 4.0
- `pyopenjtalk-plus` for Japanese pronunciation, and `prj-beatrice/japanese-hubert-base-phoneme-ctc-v2` (Apache-2.0) for its timing
- torchaudio `MMS_FA` (CC BY-NC 4.0) for Mandarin syllable timing

## Footage in the demo clip

The left half of `docs/media/hero.webp` is from "WIKITONGUES- Emily speaking Norwegian" by Wikitongues,
[CC BY 3.0](https://creativecommons.org/licenses/by/3.0/), cropped, resized and shortened:
<https://commons.wikimedia.org/wiki/File:WIKITONGUES-_Emily_speaking_Norwegian.webm>. The right half is the character.

The film [From PNG to webcam](web/demo/Astraeil.mp4) uses excerpts from the same recording from 0:16 to 0:32. The video was cropped, resized and annotated with tracking overlays. The soundtrack was edited and mixed with narration and music. This is a frame-by-frame replay. The speaker is not affiliated with this project.

The film and its cover show Astraeil artwork. The score and sound effects were synthesized for this film. English narration was synthesized locally with Kokoro (af_heart). The speaker in the source recording did not narrate the film.

## Names

Live2D is a trademark of Live2D Inc. This project does not use the Live2D Cubism SDK or its file formats and is not affiliated
with Live2D Inc.
