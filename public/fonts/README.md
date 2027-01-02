# TickTale font family

Source: [寒蝉锦书宋 Pro / ChillJinshuSong v1.700](https://github.com/Warren2060/ChillJinshuSong/tree/main/寒蝉锦书宋Pro_v1.7), by ChillType, derived from Source Han Serif.

Official originals in `寒蝉锦书宋Pro_v1.7/`:

- `ChillJinshuSongHeavy.otf` — Heavy / 900, headings.
- `ChillJinshuSongLight.otf` — Light / 300, standard-width phone reading text (up to 600px).
- `ChillJinshuSongTextRegular.otf` — Text Regular / 400, running text.
- `ChillJinshuSongTextMedium.otf` — Text Medium / 500, controls and emphasis.
License: SIL Open Font License 1.1, reproduced in `OFL-ChillJinshuSong.txt`.

The WOFF2 subsets retain the original outlines, with one local correction: ChillJinshuSong Heavy v1.700 draws 员 (U+5458) with its bottom-right 点 truncated — the stroke stops at y=-2 and the last 20 units float as a separate sliver at (757..777, -73..-51), which reads as a damaged corner at UI sizes. `subset-display-font.py` rebuilds that tail after 贝/负 in the same face before subsetting; it only applies while the broken outline matches the upstream one verbatim, so a fixed upstream release passes through unchanged. Modified internal families are renamed **TickTale Display** (Heavy) and **TickTale Text** (Light/Regular/Medium) to respect the reserved upstream font name. Copyright and license records remain in each file.

[Base styles](../../apps/web/src/styles/base.css) load the [default declarations](../../apps/web/src/styles/full-fonts.css) used by Simplified Chinese and English across all web entries, including guest storytelling and previews.

Traditional Chinese uses [寒蝉锦书宋 TC](https://github.com/Warren2060/ChillJinshuSong/tree/main/寒蝉锦书宋TC_v1.0) from ChillType (OTF version 1.200, same SIL Open Font License). Its subsets use the names **TickTale TC Text** and **TickTale TC Display** and preserve the original TC outlines. The [zh-TW module](../../apps/web/src/shared/i18n/zh-TW.ts) loads [its own declarations](../../apps/web/src/styles/zh-TW.css). Only the font families change for `html:lang(zh-TW)`. Both Chinese locales share the same weight and size rules.

Browsers request only the ranges they need. Each WOFF2 URL carries a content digest. If loading fails, the browser can try a second local URL once before falling back to system fonts.

[`subset-display-font.py`](../../scripts/assets/subset-display-font.py) generates the same disjoint character groups for all four weights.

- `titles` prioritizes Latin text, punctuation, short interface labels and built-in script titles.
- `app` supplies the remaining web interface, character and role catalogue text.
- `reading` covers additional characters in the knowledge base.
- Unicode blocks supply the remaining GB2312 characters for the default families and Big5 first-level characters for TC, covering names, chat and custom scripts. Characters outside this coverage use the system fallback stack.

To refresh coverage after content changes, install `fonttools[woff]` and run the following from the repository root with the original OTFs. Commit the WOFF2 files together with their generated CSS and update the [asset hashes](../../.impeccable/asset-provenance.json).

```sh
python scripts/assets/subset-display-font.py path/to/ChillJinshuSongLight.otf --weight 300
python scripts/assets/subset-display-font.py path/to/ChillJinshuSongTextRegular.otf --weight 400
python scripts/assets/subset-display-font.py path/to/ChillJinshuSongTextMedium.otf --weight 500
python scripts/assets/subset-display-font.py path/to/ChillJinshuSongHeavy.otf --weight 900
```

For TC, install the web workspace dependencies first. The generator uses Node.js and the app's `opencc-js` converter to include both the original text and the Taiwanese variants produced at runtime.

```sh
python scripts/assets/subset-display-font.py path/to/ChillJinshuSongTCLight.otf --weight 300 --tc
python scripts/assets/subset-display-font.py path/to/ChillJinshuSongTCTextRegular.otf --weight 400 --tc
python scripts/assets/subset-display-font.py path/to/ChillJinshuSongTCTextMedium.otf --weight 500 --tc
python scripts/assets/subset-display-font.py path/to/ChillJinshuSongTCHeavy.otf --weight 900 --tc
```
