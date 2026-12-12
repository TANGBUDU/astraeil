# Make your own character (experimental)

[中文](make-your-own-character.zh-CN.md)

One illustration becomes a rigged figure in four steps: draw a master image, let an image model split it into layers, let it
redraw the head with other mouths and closed eyes, and run one script that measures everything and writes the model the page
loads. No coordinate is typed by hand.

**Read this first.** The pipeline has been run end to end on one character, Astraeil. The prompts below describe her parts, and
`tools/build_model.py` still holds two colour rules written for her (the gold hair ornament and the skin colour of her hands).
Expect to edit both for another character. The figure cannot be imported into Live2D Cubism or VTube Studio.

Everything below was done in Google Flow with Nano Banana 3 in December 2026. At 1K and 2K the button showed "0 credits" for
every submission; 4K and 8K were paid upgrades and were not used. Check the counter next to the button before you submit.

## 1. The master image

3:4, 2K (ours came out at 1752 × 2336). What the rig needs from it:

- Front view, head upright, both eyes open, mouth closed in a gentle smile. Every expression is an edit of this neutral face.
- A margin above the head and at both sides: hair, ornaments, sleeves and both hands completely inside the image. Only the legs
  may be cut by the bottom edge.
- Hands away from the body and the face, covering nothing. Bangs that leave both eyes and both eyebrows visible.
- Flat light: no cast shadows, no glow, no particles.
- One plain light gray background, which becomes transparent when the layers are split.

The prompt we used, as one paragraph (a line break submits the form):

```
One original, highly polished anime illustration of a single adult female VTuber character, made as the master image for a Live2D-style 2D puppet rig. Framing: vertical 3:4, front view, knee-up shot showing her from the top of her head down to her knees; small empty margin above the head and on both sides, so her whole hair, hair ornament, both sleeves and both hands are completely inside the image; only her legs are cut by the bottom edge. Pose: standing gracefully, facing the viewer, relaxed shoulders, slight contrapposto; her head is upright and not tilted, her face is seen exactly from the front, symmetric, both eyes level, fully open and looking at the viewer, mouth closed in a gentle smile; her right hand (viewer's left) hangs relaxed a little away from her body with fingers lightly lifting her overskirt; her left hand (viewer's right) is raised beside her at shoulder height, palm up, fingers elegant, well away from her face. Hair: very long, voluminous, softly wavy, deep purple-black at the roots fading to light lavender toward the tips; long layered bangs with strands falling between the eyes but leaving both eyes and both eyebrows clearly visible; a small braid along the crown on the viewer's right; two long wavy side locks hang in front of her shoulders down to her chest; the rest falls behind her back, spreads wide on both sides and ends at hip level. Hair ornament on the viewer's right side of her head: a gold crescent moon holding a small four-pointed violet crystal star, with a short gold chain of tiny star charms and a purple satin ribbon bow with two long tails. Face: fair skin, large gentle violet eyes with detailed sparkling highlights and long dark lashes, thin dark eyebrows, a small mole under her left eye (viewer's right), soft blush. Long dangling earrings on both ears: a pale violet-blue diamond-shaped crystal on a fine gold chain. Outfit in white, black, violet and gold: a black choker collar with a faceted purple gem and a purple ribbon bow at the throat; a white frilled off-shoulder blouse with bare shoulders; long sheer translucent white puffy sleeves with a frilled band on each upper arm and frilled cuffs at the wrists, the arms visible through the fabric; a black underbust corset with gold trim and two black leather belts with gold buckles; at her left hip (viewer's right) a gold orbit-ring ornament around a glowing violet gem, with thin gold chains draped across the waist; a short layered skirt of white ruffled tiers with a black panel lined in violet and hanging purple ribbons; over it a long open overskirt of sheer translucent white fabric edged in gold and decorated with gold four-pointed stars and crescent moons, falling at both sides and behind her legs; a sheer black thigh-high stocking with a black garter strap and a small crystal charm on her right leg (viewer's left), the other leg bare. Style: modern high-end anime game key visual, official VTuber art; crisp thin clean line art, soft detailed cel shading with smooth gradients, glossy hair highlights; soft even frontal lighting, no strong cast shadows, no rim light, no glow, no bloom, no particles, no blur. Background: one plain flat solid light gray color, with no scenery, no floor, no shadow, no text, no logo, no frame, no extra panels and no other characters.
```

## 2. Splitting in Flow

Click the image, then "Edit": model Nano Banana 3, 2K, thinking level high. Download as "2K original size".

- **One edit returns one image.** "Decompose into 6 layers" returns a single empty picture, so each layer gets its own prompt.
- **Click the source image before every submission.** After a page refresh Flow selects the newest result, and the next edit
  silently splits the previous layer instead of the master.
- Jobs queue on the server: four can be submitted in a row.
- The history is not in submission order. Tell the downloaded files apart by what they show.

## 3. The layers

| Source | Result |
|---|---|
| Master | back hair, body, head (bald, with the face), front hair (with the hair ornament), hair ribbon, earrings |
| Head | blank face (no eyes, brows or mouth), eye whites, irises, lashes, brows |
| Head | seven mouths (half open, open, o, laugh, i, u, e) and two closed eyes (calm, smiling) |

The face parts are split from the bald head and not from the master, so the bangs cover nothing. The closed mouth is simply
cut from the head.

What we learned the hard way:

- **The ribbon is its own layer.** Drawn together with the front hair it cannot flutter by itself.
- **The earrings first came back enlarged and moved down.** The sentences about a pure erase operation fixed it.
- **Say that sheer cloth stays see-through.** Otherwise the hair and the background behind the sleeves are painted into the body.
- **Say what happens where bangs cross the eyes and brows** on the bald head: remove the strands and complete the features.

Every splitting prompt ends with the same passage, written **[tail]** below:

```
Keep the exact canvas size of the attached image and keep this part at its original pixel position, scale and proportions: do not move, resize, rotate, re-center, crop, restyle or redesign anything. Everything else must be fully transparent. Keep the original line art, colors and shading exactly, with zero white outline, zero glow and zero drop shadow. Do not add anything that is not in the image. Output one image only.
```

Change the descriptions of the parts to fit your character and keep the rest.

### From the master

Back hair (`back_hair.png`):

```
From the attached image, output exactly one image: a single transparent RGBA layer that contains only the BACK HAIR of the character, for rigging a 2D puppet. The back hair is all the long wavy hair that falls behind the head, neck, shoulders, arms and body, down to its lavender tips. Remove the gray background, the face, the body, the outfit, the bangs, the two side locks that hang in front of the shoulders and chest, the small braid, the gold moon hair ornament with its bead chains, the purple hair ribbon and the earrings. Wherever the back hair was hidden behind the head, neck, shoulders, arms, sheer sleeves, hand or body, paint the hidden hair in with its normal hair colors, so the back hair becomes one complete, solid shape with no holes: it must fill the whole area behind the head, neck and shoulders and continue down behind the arms and behind the sheer sleeves. Continue the strands naturally. [tail]
```

Body (`body.png`):

```
From the attached image, output exactly one image: a single transparent RGBA layer that contains only the BODY of the character, for rigging a 2D puppet. The body is the neck, the black collar with its purple gem and purple neck ribbon, the torso, both arms and hands, both sheer sleeves, the legs and the whole outfit with its blouse, corset, belts, gold orbit ornament and chains, skirt, skirt ribbons, sheer overskirt, stocking and garter. Remove the gray background, the head and all of the hair, the gold moon hair ornament, the purple hair ribbon with its two long tails and the earrings. Wherever the body was hidden behind hair or under the chin, paint it in: the top of the neck under the chin, the collar, both shoulders, the blouse frills, the chest and the upper sleeves, so the body is complete, with no holes and no leftover hair strands. The sheer sleeves and the sheer overskirt must stay see-through: where hair or gray background was visible through the sheer fabric, do not paint the hair or the background, keep only the translucent white fabric itself with its folds and gold decorations as partially transparent pixels. [tail]
```

Head, bald (`head.png`):

```
From the attached image, output exactly one image: a single transparent RGBA layer that contains only the HEAD of the character with no hair at all, for rigging a 2D puppet. The head is the face skin with the eyes, eyelashes, eyebrows, nose, mouth, blush, the small mole under the eye and both ears, down to the chin and the jaw line. Remove the gray background, all of the hair, the braid, the gold moon hair ornament with its bead chains, the purple hair ribbon, the earrings, the neck, the collar, the body and the outfit. Wherever the head was hidden under hair, paint it in with clean skin: the whole forehead up to the top of the skull, the temples, the sides of the face, the cheeks and both ears, so the head is one complete, smooth, bald head shape with no holes, no leftover hair strands and no hair shadows. Where strands of the bangs crossed over the eyes, eyelashes or eyebrows, remove the strands and complete the eyes, eyelashes and eyebrows naturally. Keep the eyes, eyebrows and every face feature exactly as they are, pixel for pixel. [tail]
```

Front hair (`front_hair.png`):

```
From the attached image, output exactly one image: a single transparent RGBA layer that contains only the FRONT HAIR of the character, for rigging a 2D puppet. The front hair is the bangs, all the hair on the top and crown of the head with its small braid, the two long side locks that fall in front of the ears, shoulders and chest down to their lavender tips, and the gold crescent moon hair ornament with its violet star and its gold bead chains with star charms. Remove the gray background, the face, the ears, the neck, the body, the outfit, the purple hair ribbon bow with its two long tails, the two dangling crystal earrings, and the long back hair that falls behind the shoulders, arms and body. Where the face showed through between the strands of the bangs, leave it fully transparent: do not paint any skin, eyes or eyebrows. [tail]
```

Hair ribbon (`ribbon.png`):

```
From the attached image, output exactly one image: a single transparent RGBA layer that contains only the purple HAIR RIBBON of the character, for rigging a 2D puppet: the purple satin ribbon bow that is tied in her hair behind the gold crescent moon, with its two loops, its knot and its two long hanging tails down to their ends. Remove everything else: the gray background, all hair, the gold moon ornament, the star and the bead chains, the earrings, the face, the neck, the purple neck ribbon at the collar, the body and the outfit. Where the ribbon was partly hidden behind the gold moon or behind hair strands, paint the hidden part in, so that the bow and both tails are complete. [tail]
```

Earrings (`earrings.png`):

```
From the attached image, output exactly one image: a single transparent RGBA layer that contains only the two small dangling EARRINGS of the character, for rigging a 2D puppet. They are very small and hang from her two earlobes, right beside her cheeks and jaw, in front of her hair: each one is a tiny gold stud, a short chain of small gold beads and a small pale blue-violet diamond-shaped crystal drop. Erase everything else and make it fully transparent: the gray background, all hair, the gold moon hair ornament and its bead chains, the purple ribbons, the face, the ears, the neck, the body and the outfit. This is a pure erase operation: the two earrings must stay exactly as they are drawn in the attached image, at exactly the same pixel position beside the face at the height of the mouth, and at exactly the same tiny size. Do not enlarge them, do not redraw them and do not move them lower. [tail]
```

### From the head

Blank face (`face_base.png`; this one does not take the tail):

```
Edit the attached image and output exactly one image, for rigging a 2D puppet: remove the two eyes completely (the eye whites, irises, pupils, eyelashes and eyelid lines), remove the two eyebrows and remove the mouth, and paint clean, smooth skin in their place, matching the surrounding skin tones and soft shading, so that the face is a blank face with no eyes, no eyebrows and no mouth. Keep the head shape and outline, both ears, the nose, the blush on the cheeks, the small mole and all skin shading exactly as they are. Keep the exact canvas size of the attached image and do not move, resize, rotate, re-center or crop anything. Keep the background fully transparent. Do not add anything that is not in the image. Output one image only.
```

Eye whites (`eye_white.png`):

```
From the attached image, output exactly one image: a single transparent RGBA layer that contains only the WHITES of the two eyes (the sclera), for rigging a 2D puppet. Each eye white is the complete almond-shaped eyeball area inside the eyelashes, in its original white color with its soft violet-gray shading. Remove the irises and pupils and paint the eye white in where they were, so that each eye white is one complete shape with no hole. Remove the eyelashes, the eyelid lines, the eyebrows, the skin, the nose, the mouth, the ears and everything else. [tail]
```

Irises (`iris.png`):

```
From the attached image, output exactly one image: a single transparent RGBA layer that contains only the two IRISES of the eyes, with their pupils and their highlights, for rigging a 2D puppet. Each iris must be one complete, whole oval disc: paint in the top and bottom parts of each iris that were hidden under the upper eyelid, the eyelashes and the lower eyelid, continuing the same violet colors, gradient and line art. Remove the eye whites, the eyelashes, the eyelid lines, the eyebrows, the skin, the nose, the mouth, the ears and everything else. [tail]
```

Lashes (`lash.png`):

```
From the attached image, output exactly one image: a single transparent RGBA layer that contains only the EYELASHES and eyelid lines of the two eyes, for rigging a 2D puppet: the thick dark upper lash line with its lashes and its outer wing, the thin double-eyelid crease line just above it, and the thin lower lash line with its small lashes. The inside of each eye must be fully transparent: no eye white, no iris, no pupil. Remove the eyebrows, the skin, the mole, the nose, the mouth, the ears and everything else. [tail]
```

Brows (`brow.png`):

```
From the attached image, output exactly one image: a single transparent RGBA layer that contains only the two EYEBROWS of the character, for rigging a 2D puppet: the two thin dark eyebrow strokes above the eyes, each one complete from its inner end to its outer tip. Remove the eyes, the eyelashes, the eyelid lines, the skin, the nose, the mouth, the ears and everything else. [tail]
```

## 4. Mouths and closed eyes

All of these are edits of the bald head. The seven mouths share one template; only the sentence that describes the mouth
changes (**<mouth>**):

```
Edit the attached image and output exactly one image, for rigging a 2D puppet: change only the mouth. <mouth>, in the same anime line art and coloring style, with the mouth centered at the same place as the closed mouth. Keep everything else exactly as it is, pixel for pixel: the head shape and outline, the chin, the eyes, the eyebrows, the nose, the blush, the mole, the ears and all skin shading. Keep the exact canvas size of the attached image and do not move, resize, rotate, re-center or crop anything. Keep the background fully transparent. Output one image only.
```

| File | <mouth> |
|---|---|
| `head_mouth_half.png` | `Open the mouth only slightly, in a small relaxed half-open shape, as if she is just starting to speak: a small narrow opening that is about half as tall as a normal talking mouth, with a thin dark outline and the dark warm inside of the mouth, no teeth` |
| `head_mouth_a.png` | `Open the mouth in a natural, relaxed, medium-wide 'ah' shape, as if she is speaking: show the dark warm inside of the mouth, a thin hint of the upper teeth and the pink tongue at the bottom` |
| `head_mouth_o.png` | `Make the mouth a small, round, slightly open surprised 'o' shape: a small rounded opening with a clean thin dark outline and a dark warm red inside, with no teeth, clearly smaller and rounder than a talking mouth` |
| `head_mouth_happy.png` | `Open the mouth in a wide, happy, laughing smile: a wide open smiling mouth with clearly upturned corners and an almost flat upper lip line, showing the dark warm inside of the mouth, a thin white band of upper teeth and the pink tongue at the bottom` |
| `head_mouth_i.png` | `Make the mouth a wide, flat 'ee' shape, as if she is saying 'ee': a little wider than the closed mouth and only slightly open, a thin, flat, horizontal opening with softly rounded corners that is filled with a white band of teeth, with a thin dark outline and no tongue` |
| `head_mouth_u.png` | `Make the mouth a small pursed 'oo' shape, as if she is saying 'oo': the lips are gently pushed forward into a small, narrow, rounded pout that is clearly narrower than the closed mouth, with a tiny dark oval opening in the middle and a hint of soft pink lip around it, no teeth` |
| `head_mouth_e.png` | `Open the mouth in a medium 'eh' shape, as if she is saying 'eh': about as wide as the closed mouth and about twice as wide as it is tall, a wide rounded opening with a fairly flat lower edge, showing the dark warm inside of the mouth and a thin white band of upper teeth, with no tongue` |

The two closed eyes share another template; only **<closing>** changes:

```
Edit the attached image and output exactly one image, for rigging a 2D puppet: change only the eyes. <closing>; paint clean skin with soft shading where the open eyes were, so that no eye whites, no irises and no pupils are left. Keep everything else exactly as it is, pixel for pixel: the head shape and outline, the chin, the eyebrows, the nose, the mouth, the blush, the mole, the ears and all skin shading. Keep the exact canvas size of the attached image and do not move, resize, rotate, re-center or crop anything. Keep the background fully transparent. Output one image only.
```

| File | <closing> |
|---|---|
| `head_eyes_closed.png` | `Close both eyes calmly, as if she is sleeping peacefully: each closed eye is one thick dark lash line that curves gently downward like a shallow bowl, with the eyelashes pointing down and the outer wing kept, drawn at the height where the lower half of the open eye was` |
| `head_eyes_smile.png` | `Close both eyes in a happy smile: each closed eye is one thick dark lash line that curves upward like an arch (a happy '^' shaped arc, like an upside-down bowl), with a few short eyelashes at the outer end, drawn at the middle height of where the open eye was` |

The model repaints the whole face on every edit, with a slight shift of the skin colour. That is why the build cuts out only
the small patch around the mouth or the eyes and matches its colour to the blank face.

## 5. Check the layers

```
python tools/qc.py raw/master.png raw/back_hair.png work/qc_back_hair.jpg
```

It reports the canvas size, how well the layer sits on the master and how much of it repeats the master's pixels. Our layers
came back on the master's canvas with less than one pixel of offset. Layers that are very small (ribbon, eye whites, lashes,
brows) do not give the check enough features: look at those by eye.

## 6. Build the model

Requirements: Python 3.10 or later and `pip install -r tools/requirements.txt`.

Put the downloads in one folder under these names: `master`, `back_hair`, `body`, `head`, `front_hair`, `ribbon`, `earrings`,
`face_base`, `eye_white`, `iris`, `lash`, `brow`, `head_mouth_half`, `head_mouth_a`, `head_mouth_o`, `head_mouth_happy`,
`head_mouth_i`, `head_mouth_u`, `head_mouth_e`, `head_eyes_closed`, `head_eyes_smile` (all `.png`).

Body keypoints (neck, shoulders, chest, waist, elbows, wrists) come from Gemini; `examples/astraeil/keypoints.json` shows the
result. Create `work/mychar/` first. Set `GEMINI_API_KEY` and pass `-` as the key file, or pass a file that holds only the key:

```
python tools/keypoints.py raw/master.png - work/mychar/keypoints.json work/mychar/keypoints_debug.jpg
```

Look at the debug picture: on Astraeil the elbow of the raised arm was placed on a sleeve frill, so her rig turns that hand at
the wrist only.

```
python tools/build_model.py raw work/mychar/keypoints.json work/mychar/model work/mychar/dbg
```

About 18 seconds. What it does:

- **Mouth patches.** Each edited head is compared with the original; the changed region around the mouth is cut out, all eight
  mouths on one footprint, with feathered edges. The colour difference to the blank face is measured in a ring of skin around
  the patch and removed smoothly, so no seam shows.
- **Closed-eye patches.** Two per eye, made the same way. The script also measures, column by column, where the drawn closed
  lid sits; the eyelid mesh closes onto that line, so the patch fades in exactly where the lid arrives.
- **Bone chains.** For every layer that swings, it first finds the part that does not: back hair above the chin, front hair
  above the hairline, the bow of the ribbon, the solid part of the body. Then it computes, for every pixel, the shortest way
  back to that part inside the layer. Local maxima of that distance are the tips; walking back from a tip gives a chain; chains
  that overlap an earlier one by more than 60% are dropped; each chain is cut into 2 to 7 bones.
- **Skinning.** Every mesh vertex is bound to its two nearest chains, and follows them fully only at some distance from the
  fixed part (16 px for earrings, 34 for the ribbon, 70 for front hair, 120 for back hair, 150 for sheer cloth).
- It crops every layer and writes `model.json` (layers, lid lines, mouths, keypoints) and `skin.json` (chains and weights).

For Astraeil that is 24 textures and 25 chains with 100 bones: 8 in the back hair, 7 in the front hair, 2 in the ribbon, 2 for
the earrings, 6 in the sheer cloth.

Before opening the page, look at the debug pictures: `dbg_chain_<layer>.jpg` shows the fixed part and the chains of each layer,
`dbg_mouths.jpg` and `dbg_eyes.jpg` show the patches pasted back on the face.

## 7. Open it

```
python tools/serve.py
```

Then open `http://127.0.0.1:8765/?mdir=/__work/mychar/model/`. The page loads the model from `work/mychar/model/` instead of
`web/model/`. To make it the default, replace the contents of `web/model/`.

Tuning lives at the top of `web/app.js`: `CHAIN_CFG` (frequency, damping and wind per kind of chain), `SCENES` (backgrounds),
`PARAMS` and `EXPRESSIONS`.

## What this pipeline does not do

- **Sharpness.** At 2K the face is about 360 px wide; a close-up at three times that size looks soft.
- **The head turn is pseudo-3D.** Natural within about ±16°; there is no drawing of the side of the face.
- **The body moves little.** Sway, breathing, chest, one wrist. Arms do not wave and legs do not move.
- **The chains are automatic.** Nobody corrected them lock by lock; in broad waves a chain may run across two locks.
- **One character so far.** See the note at the top.

Not tried: local repainting with black and white masks, the API's layered output (3 to 6 layers per call), and a comparison
with See-through (open-source layer splitting that runs locally).
