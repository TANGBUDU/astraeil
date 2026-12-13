# How it works

[简体中文](how-it-works.zh-CN.md) · [Back to the project](../README.md)

A static server can serve `web/` directly. The viewer loads its own scripts and model. The film in `demo/` loads only when you open the demo page.

| File | What it does |
|---|---|
| `app.js` | the rig: loads the model, moves the meshes, simulates the bone chains, draws with WebGL2, and holds the page's controls |
| `i18n.js` | interface labels, live status text and saved language choice. `lang` selects the interface and `lipLang` selects the speech model |
| `track.js` | face capture (`window.FaceDrive`): camera and microphone in, rig parameters out |
| `track-worker.js` | runs MediaPipe's face landmarker off the main thread |
| `voice-front.js` | the sound front end, as an AudioWorklet: 40 mel bands every 16 ms |
| `voice.js` + `voice_multi.json` | the speech-shape network and its weights (257 KB) |
| `mouth.js` | the mouth, drawn anew every frame |
| `model/` | the character: 24 textures, `model.json`, `skin.json` |
| `vendor/mediapipe/` | MediaPipe Tasks Vision and the face landmarker model, unchanged |

## Face capture

```
camera frame ─► MediaPipe Face Landmarker ─► head pose + 52 expression scores
             ─► minus the resting values ─► rig units, with a soft limit at the rig's range
             ─► One Euro filter per channel ─► eased to the display rate
```

- **Calibration.** When capture starts, about a second of your relaxed face is taken as zero, and it keeps drifting slowly
  afterwards. That is why a neutral face gives a neutral character whatever your features are.
- **Detection runs in a worker**, so a slow detection never delays a drawn frame. Between detections the head is carried on
  at the speed it was turning.
- **Dim rooms.** A webcam that drops to 15 pictures a second in low light is asked, where the browser allows it, for an
  exposure short enough for 30.
- **Losing the face.** The capture weight fades out, and the character's own idle motion and blinking fade back in.

## The mouth

Three sources, in this order of authority:

1. **Your lips.** The gap between them sets how far the mouth opens. Lips together means a shut mouth, whatever the
   microphone hears. Without a voice, their width against your recent average rounds or spreads the mouth.
2. **The speech-shape network.** Every 16 ms it reads the last few mel spectra and names one of 13 shapes: the vowels
   A E I O U, Japanese う, the English central vowel, an r-coloured vowel, a nasal, lips together, lip to teeth, another
   consonant, silence. It has a shared encoder, one output for mixed speech and one each for Mandarin, Japanese and English.
   While your lips move and a voice is heard, it names the lip family: plain, rounded or spread. A camera cannot tell these
   apart reliably in running speech; the sound can. One family leads at a time, and the lead changes hands only on clear
   evidence and at most every 80 ms or so, which keeps the shape from fluttering. The network never opens the mouth by itself.
3. **Expressions.** A smile or a pout at rest comes from the expression scores.

`?lips=14` gives the earlier behaviour, where the lips' width gave the shape and the network only corrected it.

The mouth on screen is not one of eight pictures. `mouth.js` draws two lip lines from corner to corner, the inside, the teeth
and the tongue, and blends the measurements of the eight drawn mouths point by point, so any mix of open, round, spread and
smiling is one clean mouth.

## The rig

- **Layers.** Every layer is a textured grid mesh. Its vertices are moved on the CPU each frame and drawn with WebGL2.
- **Head.** A pseudo-3D deformer: the whole head shifts, and the features, the fringe and the back hair shift by their depth.
- **Eyes.** Closed eyes are drawn patches. The eyelid mesh closes onto the line where the drawn lid sits, and the patch fades
  in as it arrives.
- **Hair, ribbon, earrings, sheer cloth.** One chain of rigid bones per lock, simulated as a chain of pendulums. Every vertex
  rides on its two nearest chains.
- **Hop.** The whole figure rises and lands as one rigid piece; only the chains trail behind.

## Building a model

`tools/build_model.py` turns the layer pictures into `model.json` and `skin.json`. It cuts the mouth and closed-eye patches
and matches their colour to the face, finds the part of each layer that does not move, traces chains from the tips of the hair
back to that part, and binds the vertices. See [make-your-own-character.md](make-your-own-character.md).

## Checks

```
node tools/mouth_regression.cjs
node tools/voice_profiles.cjs
```

Neither needs a camera, a microphone or a browser. The first feeds a scripted face through the capture code at 15, 25, 30 and
60 pictures a second and with a live camera's timing, and checks what the mouth does. The second checks the shipped weights
and the streaming interface of the speech-shape network.
