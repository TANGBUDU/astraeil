# What was measured

Numbers for v0.1.0, taken on 12 December 2026. They come from replays, not from live sessions: read the caveats at the end.

## Method

- **Clips.** Openly licensed recordings of people talking to a camera, from Wikitongues on Wikimedia Commons:
  Tao (Mandarin with a Yunnan accent, 127 s, CC BY-SA 4.0), Ying Li (Henan dialect, two clips, 70 s together, CC BY-SA 4.0),
  and still, shut-mouth stretches made from frames of Tao, Emily and Karl (the latter two CC BY 3.0). The clips are not
  redistributed here.
- **Replay.** MediaPipe's face landmarker was run once over each clip. Its output and the clip's sound were then replayed
  through the page's own capture code at 25 pictures a second in headless Chrome, one rig step per picture.
- **Reading the mouth.** For the speech tests the mouth was rendered and measured from the picture: the width and the height
  of the opening, in pixels. The shut-mouth tests read the opening the rig was told to draw. Either way, "open" means 16% of
  the widest mouth or more.

## Results

| Test | Result |
|---|---|
| **Another voice in the room.** Three people with their mouths shut (629 frames) while recorded speech plays at a quarter, half and full level | the mouth opened in **0, 0 and 0** frames |
| **Quiet, lips together.** 46 such frames inside the two Ying Li clips | opened in **0** |
| **Following the lips.** Correlation between the drawn opening and the speaker's tracked lip gap | **0.94** (Tao), **0.95** and **0.95** (Ying Li); best match at no delay, in steps of 40 ms |
| **Syllables.** Loudness peaks followed by an open mouth within 160 ms | 300 of 313 (Tao), 80 of 100 and 62 of 76 (Ying Li) |
| **Mouth shapes.** Telling open (a), rounded (o, u) and spread (i, e, …) syllables apart from the drawn mouth's width and height alone, 356 Mandarin syllables | 47.8% balanced accuracy (chance: 33.3%); by class 52%, 67%, 24% |
| **Rounded against spread.** How often a spread syllable is drawn wider than a rounded one | 74% of pairs (i against u: 72%) |

### The steadiness slider

"口型防抖" (lip steadiness) trades quick response for a calmer mouth. Tao's clip, 127 s:

| Setting | Opening reverses within one frame | Correlation with the lip gap |
|---|---|---|
| 0 | 77 times | 0.975 |
| 0.35 | 24 | 0.964 |
| 0.70 (default) | 29 | 0.939 |
| 1.0 | 30 | 0.929 |

A reversal is a step of at least three pixels one way (the mouth patch is 125 × 95), followed at once by one the other way.
The mouth-shape scores above stay within three points over the whole range of the slider.

## What these numbers do not say

- **They are replays.** No camera delay, no dropped pictures, no slow phone. How it feels live is something to try, not to
  read here.
- **The lip gap comes from face landmarks too**, averaged over two separate runs. The correlation says how faithfully the
  drawing follows the tracker, not how right the tracker is.
- **The mouth follows the lips first.** A speaker who barely moves the lips gets a mouth that barely moves, which is why the
  syllable count is lower in the Ying Li clips. The trained network shifts the shape only a little; the mouth-shape scores
  show it.
- **Syllable times are automatic**: transcription, then forced alignment, one speaker. Some are wrong.
- **The scripts that produced these numbers are not in the repository yet.**
