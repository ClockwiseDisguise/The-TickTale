# TickTale font family

Source: [寒蝉锦书宋 Pro / ChillJinshuSong v1.700](https://github.com/Warren2060/ChillJinshuSong/tree/main/寒蝉锦书宋Pro_v1.7), by ChillType, derived from Source Han Serif.

Official originals in `寒蝉锦书宋Pro_v1.7/`:

- `ChillJinshuSongHeavy.otf` — Heavy / 900, headings.
- `ChillJinshuSongLight.otf` — Light / 300, standard-width phone reading text (up to 600px).
- `ChillJinshuSongTextRegular.otf` — Text Regular / 400, running text.
- `ChillJinshuSongTextMedium.otf` — Text Medium / 500, controls and emphasis.
License: SIL Open Font License 1.1, reproduced in `OFL-ChillJinshuSong.txt`.

The WOFF2 subsets retain the original outlines, with one local correction: ChillJinshuSong Heavy v1.700 draws 员 (U+5458) with its bottom-right 点 truncated — the stroke stops at y=-2 and the last 20 units float as a separate sliver at (757..777, -73..-51), which reads as a damaged corner at UI sizes. `subset-display-font.py` rebuilds that tail after 贝/负 in the same face before subsetting; it only applies while the broken outline matches the upstream one verbatim, so a fixed upstream release passes through unchanged. Modified internal families are renamed **TickTale Display** (Heavy) and **TickTale Text** (Light/Regular/Medium) to respect the reserved upstream font name. Copyright and license records remain in each file.

`scripts/assets/subset-display-font.py` generates subsets and their CSS declarations. Heavy uses `fonts.css`. Light, Text Regular and Text Medium use `fonts-text-300.css`, `fonts-text-400.css` and `fonts-text-500.css`. The title subset contains recurring headings. Each Text UI subset contains the interface copy, avoiding many initial font requests. Remaining GB2312 and application characters are split by Unicode block. Uncommon characters fall back to system Songti/SimSun. All font requests are local.

Regenerate with Python and `fonttools[woff]`, passing the original OTF and `--weight 900`, `--weight 300`, `--weight 400` or `--weight 500`. Re-run after changing UI text to update character coverage.

The 500 build also generates `ticktale-text-500-held.woff2` for the guest storyteller's full-screen player messages. It contains only characters missing from the Medium UI subset. After changes to roles or messages, use `--weight 500 --held-only` to update it against the existing UI subset.
