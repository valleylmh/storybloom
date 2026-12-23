# 双语绘本创作 / Picture-book direction

Start with what the child wants, a small obstacle, two different attempts, and a resolution visible in the final image. Use a recurring sound or object to invite participation. Let each page turn answer a question or reveal a change. Avoid a closing lecture.

For preschool readers use one or two short spoken lines per page. Translate the action and rhythm naturally. Read both versions aloud mentally, checking names, pronouns, numbers and emotional beats. Keep important actions in agreement with the illustrations.

## Character and scene sheet

Record face shape, relative height, age, distinguishing marks, outfit colors and carried objects for each character. Track time of day, weather, travel direction and where objects move. A wardrobe change needs a story event. Define medium, palette, framing and light once. Use the same reference image where the chosen tool accepts it.

## Per-image prompt

Repeat the fixed character and style details in every standalone prompt. Add the current location, one visible action, emotion, camera distance, continuity from the preceding page and a distinctive focal point. Use square artwork by default (1024 × 1024 or larger). Keep faces, hands and key objects inside the central 70%, especially on the first page, which also appears inside the arched cover. Keep the top corners clear on arched pages. If a panorama is requested, compose a wide scene with the focal point clear of the center fold and leave space for text. Captions are typeset separately. Request no text, labels, borders or watermark. Check adjacent images for duplicated poses, missing props and accidental costume changes.

Example beat: 小兔的蓝书包仍放在靠窗座位下。隧道里，她抬起一只爪子，玻璃里的小兔也抬起爪子。下一页用隧道出口的光揭晓倒影。


## StoryBloom edition

For the website defaults, omit edition. The same renderer produces a pine cloth cover, eight varied spreads and a back cover. Keep Chinese and English sentences aligned by line breaks. Check the cover crop, page order, bilingual line breaks and final dedication in the exported files.

When requested, supply an optional top-level edition object. Example:

```json
{"edition":{"theme":"ocean","coverLayout":"frame","byline":"安安","dedication":"送给最爱火车的你","layouts":["left","arch","right","gallery"],"fonts":["xiaowei"],"spans":[2,2,1,1]}}
```

- Themes: pine, cherry, ocean, cocoa. Covers: arch, full, band, frame, circle. To use a different interior image, set the root image to its file and edition.cover to its one-based position.
- layouts, spans, focusY and sizes follow page order. Use left, right, arch, gallery or night for square illustrations. Use overlay, note, top or bottom for wide images. Spans of 2 are spreads; adjacent 1s share a spread. focusY ranges from 0 to 100. Sizes are 0.86, 1, or 1.15.
- fonts starts with the cover and ends with the back cover. Choose serif, sans, playful, xiaowei or brush. Keep user-provided wording intact when adjusting type. For overflow try a smaller size or a wider layout before suggesting a rewrite.
