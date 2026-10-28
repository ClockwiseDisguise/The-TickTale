# TickTale font family

Source: [寒蝉锦书宋 Heavy / ChillJinshuSong Heavy v1.700](https://github.com/Warren2060/ChillJinshuSong), by ChillType, derived from Source Han Serif.

Official originals in `寒蝉锦书宋Pro_v1.7/`:

- `ChillJinshuSongHeavy.otf` — Heavy / 900, headings.
- `ChillJinshuSongTextRegular.otf` — Text Regular / 400, running text.
- `ChillJinshuSongTextMedium.otf` — Text Medium / 500, controls and emphasis.
License: SIL Open Font License 1.1, reproduced in `OFL-ChillJinshuSong.txt`.

The WOFF2 subsets retain the original outlines. Modified internal families are renamed **TickTale Display** (Heavy) and **TickTale Text** (Regular/Medium) to respect the reserved upstream font name. Copyright and license records remain in each file.

`scripts/assets/subset-display-font.py` generates subsets and their CSS declarations. Heavy uses `fonts.css`; Text Regular and Medium use `fonts-text-400.css` and `fonts-text-500.css`. The title subset contains recurring headings; each Text UI subset contains the interface copy, avoiding many initial font requests. Remaining GB2312 and application characters are split by Unicode block. Uncommon characters fall back to system Songti/SimSun. All font requests are local.

Regenerate with Python and `fonttools[woff]`, passing the original OTF and `--weight 900`, `--weight 400` or `--weight 500`. Re-run after changing UI text to update character coverage.
