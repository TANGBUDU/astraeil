# What was measured

[简体中文](benchmarks.zh-CN.md) · [Back to the project](../README.md)

These measurements come from offline replays on 13 December 2026. The last section covers what changes in live capture.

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
| **Following the lips.** Correlation between the drawn opening and the speaker's tracked lip gap | **0.93** (Tao), **0.95** and **0.95** (Ying Li); best match at no delay, in steps of 40 ms |
| **Syllables.** Loudness peaks followed by an open mouth within 160 ms | 299 of 313 (Tao), 80 of 100 and 62 of 76 (Ying Li) |
| **Mouth shapes.** Telling open (a), rounded (o, u) and spread (i, e, …) syllables apart from the drawn mouth's width and height alone, 356 Mandarin syllables | 60.8% balanced accuracy (chance: 33.3%); by class 55%, 70%, 58% |
| **Rounded against spread.** How often a spread syllable is drawn wider than a rounded one | 84% of pairs (i against u: 74%) |

### The steadiness slider

**Lip stabilization** trades quick response for a calmer mouth. Tao's clip, 127 s:

| Setting | Opening reverses within one frame | Width reverses within one frame | Correlation with the lip gap |
|---|---|---|---|
| 0 | 77 times | 114 times | 0.971 |
| 0.35 | 24 | 88 | 0.958 |
| 0.70 (default) | 29 | 62 | 0.933 |
| 1.0 | 28 | 62 | 0.923 |

A reversal is a step one way, followed at once by one the other way: at least three pixels each for the opening and four for
the width (the mouth patch is 125 × 95). The count includes real movements of the mouth. The mouth-shape scores above stay
within one point over the whole range of the slider.

## What these numbers do not say

- **They are replays.** No camera delay, no dropped pictures, no slow phone. How it feels live is something to try, not to
  read here.
- **The lip gap comes from face landmarks too**, averaged over two separate runs. The correlation says how faithfully the
  drawing follows the tracker, not how right the tracker is.
- **The opening follows the lips alone.** A speaker who barely moves the lips gets a mouth that barely moves, which is why the
  syllable count is lower in the Ying Li clips. The trained network picks the lip shape and not the height, so vowels that
  differ mainly in how far the mouth opens are told apart only as far as the speaker's own lips do.
- **Tao's clip is not a blind test.** It was looked at while the settings were chosen. Four other Mandarin speakers played
  no part in choosing them (BAAI Chinese-LiPS, CC BY-NC-SA 4.0, used for local testing only and not redistributed here). On
  the outline the rig computes for them, the three-class score was 47%, and 64% once sound and picture were put in step.
  The score leans on the height to tell an open vowel from a spread one, and real lips do not separate the two cleanly:
  these speakers' lips were further apart for a than for e or i in 75% of pairs. The lip shape alone (plain, rounded,
  spread) was right for 72% of their syllables.
- **The lip-language setting changes the steadiness.** Set to Mandarin, the width reversed 85 times on Tao's clip, against 62
  with the default mixed setting, for one more point of mouth-shape accuracy.
- **Syllable times are automatic**: transcription, then forced alignment, one speaker. Some are wrong.
- **The scripts that produced these numbers are not in the repository yet.**
