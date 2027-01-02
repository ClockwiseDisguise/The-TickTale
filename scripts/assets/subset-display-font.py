"""Build local, unicode-ranged WOFF2 fonts from official ChillJinshuSong OTFs.

Usage: python scripts/assets/subset-display-font.py path/to/font.otf [--weight 300|400|500|900] [--tc]
Requires fonttools[woff]. Original source and license: public/fonts/README.md.
"""
import argparse
import hashlib
import json
import re
import subprocess
from pathlib import Path
from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.pens.basePen import BasePen
from fontTools.pens.t2CharStringPen import T2CharStringPen

root = Path(__file__).resolve().parents[2]
parser = argparse.ArgumentParser()
parser.add_argument('source', type=Path)
parser.add_argument('--weight', type=int, choices=(300, 400, 500, 900), default=900)
parser.add_argument('--tc', action='store_true', help='Build the separate Traditional Chinese font family')
args = parser.parse_args()
source = args.source
body = args.weight != 900
family = ('TickTale TC ' if args.tc else 'TickTale ') + ('Text' if body else 'Display')
style = {300: 'Light', 400: 'Regular', 500: 'Medium', 900: 'Heavy'}[args.weight]
postscript = f'{family.replace(" ", "")}-{style}'
face = f'text-{args.weight}' if body else 'display'
prefix = ('ticktale-tc-' if args.tc else 'ticktale-') + face
css_name = f'fonts-tc-{face}.css' if args.tc else (f'fonts-{face}.css' if body else 'fonts.css')
output = root / 'public/fonts'
output.mkdir(parents=True, exist_ok=True)
original = TTFont(source)
if ('TC' in (original['name'].getDebugName(1) or '')) != args.tc or original['OS/2'].usWeightClass != args.weight:
    parser.error('Source font does not match the selected family and weight')
supported = set(original.getBestCmap())
original.close()


def characters(paths, phrases=None):
    codes = set()
    for path in paths:
        text = path.read_text(encoding='utf-8')
        codes.update(map(ord, text))
        if args.tc and phrases is not None:
            phrases.update(re.findall(r'[\u3400-\u9fff]+', text))
    return codes & supported


def traditional_codes(*groups):
    # Convert whole phrases like zh-TW.ts, including characters only produced at runtime.
    # Also retain the source characters for untranslated names and mixed-language text.
    converted = subprocess.run(
        ['node', '--input-type=module', '-e', """
            import { readFileSync } from 'node:fs';
            import { Converter } from 'opencc-js/cn2t';
            const tc = Converter({ from: 'cn', to: 'twp' });
            const groups = JSON.parse(readFileSync(0, 'utf8'));
            process.stdout.write(JSON.stringify(groups.map(group => [...new Set(tc(group))].join(''))));
        """], cwd=root / 'apps/web', input=json.dumps(['\n'.join(sorted(group)) for group in groups]),
        encoding='utf-8', stdout=subprocess.PIPE, check=True)
    return [set(map(ord, text)) & supported for text in json.loads(converted.stdout)]


# 所有入口、字重共用相同的分组。短标签只用于优先分组，覆盖范围由完整语料决定。
web = root / 'apps/web/src'
content = root / 'packages/content'
titles, interface, articles = set(), set(), set()
ui = characters(web.rglob('*.tsx'), interface) | characters(web.rglob('*.ts'), interface)
primary = (set(range(0x20, 0x100)) | set(range(0x3000, 0x3040))) & supported
primary.update(code for code in ui if not 0x3400 <= code <= 0x9FFF)
primary.update(characters([content / 'src/built-in-scripts.ts'], titles))
for path in web.rglob('*.tsx'):
    for label in re.findall(r"""[>'"]([^<>{}'"\r\n]{1,8})[<'"]""", path.read_text(encoding='utf-8')):
        primary.update(map(ord, label))
        if args.tc:
            titles.add(label)
primary &= supported

app = set(ui)
app.update(characters(web.rglob('*.css')))
app.update(characters((root / 'packages/characters/src').rglob('*.ts'), interface))
app.update(characters((content / 'src').rglob('*.ts'), interface))
app.update(characters([content / 'knowledge/roles-index.json'], interface))
reading = characters((content / 'knowledge').rglob('*.json'), articles)
if args.tc:
    tc_titles, tc_app, tc_reading = traditional_codes(titles, interface, articles)
    primary.update(tc_titles)
    app.update(tc_app)
    reading.update(tc_reading)
app -= primary
reading -= primary | app
chunks = [('titles', primary), ('app', app), ('reading', reading)]

# 用户昵称、自定义剧本等未出现在仓库里的文字仍按 Unicode 块加载。
common = set()
# Big5 first-level characters cover common traditional names and user text.
high = range(0xA4, 0xC7) if args.tc else range(0xA1, 0xF8)
for hi in high:
    for lo in range(0x40 if args.tc else 0xA1, 0xFF):
        if args.tc and hi == 0xC6 and lo > 0x7E:
            break
        try:
            common.add(ord(bytes([hi, lo]).decode('big5' if args.tc else 'gb2312')))
        except UnicodeDecodeError:
            pass
common = (common & supported) - primary - app - reading
for index in range(0, 0x10000, 512):
    chars = {c for c in common if index <= c < index + 512}
    if chars:
        chunks.append((f'{index:04x}', chars))


def unicode_ranges(chars):
    """Compact each subset without claiming any missing code points."""
    ranges = []
    for code in sorted(chars):
        if ranges and code == ranges[-1][1] + 1:
            ranges[-1][1] = code
        else:
            ranges.append([code, code])
    return ','.join(f'U+{start:X}' if start == end else f'U+{start:X}-{end:X}'
                    for start, end in ranges)


def read_glyph_contours(font, name):
    glyphset = font.getGlyphSet()
    contours = []

    class ContourPen(BasePen):
        def __init__(self):
            super().__init__(glyphset)
            self.contours = []
            self.current = None

        def _moveTo(self, pt):
            self.current = [('M', pt)]

        def _lineTo(self, pt):
            self.current.append(('L', pt))

        def _curveToOne(self, a, b, c):
            self.current.append(('C', a, b, c))

        def _closePath(self):
            self.contours.append(self.current)

    pen = ContourPen()
    glyphset[name].draw(pen)
    return pen.contours, glyphset[name].width


def fix_yuan_dot(font):
    """ChillJinshuSong Heavy 1.700 ships 员 with its bottom-right 点 cut off.

    The outline stops at (735,-2) and leaves the last 20x22 units of the stroke
    floating at (757..777, -73..-51), which reads as a chewed corner at UI sizes.
    Rebuild the tail after 贝/负 in the same face. Only applied while the broken
    outline is present verbatim, so a fixed upstream release passes through.
    """
    if 'CFF ' not in font or 0x5458 not in font.getBestCmap():
        return
    name = font.getBestCmap()[0x5458]
    contours, width = read_glyph_contours(font, name)
    if len(contours) != 4:
        return
    main = contours[0]
    if main[7] != ('C', (613, 68), (675, 24), (718, -14)) or main[11] != ('C', (797, 103), (864, 121), (867, 143)):
        return
    tail = [
        ('C', (754, -46), (778, -66), (784, -74)),
        ('C', (812, -66), (846, -24), (862, 32)),
        ('C', (868, 70), (869, 112), (867, 143)),
    ]
    charstrings = font['CFF '].cff.topDictIndex[0].CharStrings
    old = charstrings[name]
    pen = T2CharStringPen(width, None)
    for ops in [main[:8] + tail + main[12:], contours[1], contours[2]]:
        for op in ops:
            if op[0] == 'M':
                pen.moveTo(op[1])
            elif op[0] == 'L':
                pen.lineTo(op[1])
            else:
                pen.curveTo(*op[1:])
        pen.closePath()
    new = pen.getCharString()
    new.private = old.private
    new.globalSubrs = old.globalSubrs
    charstrings[name] = new


def write_subset(name, chars):
    # 保留源文件的时间戳，避免重建相同分块时改变缓存版本。
    font = TTFont(source, recalcTimestamp=False)
    options = subset.Options()
    options.flavor = 'woff2'
    options.desubroutinize = True
    if args.tc:
        options.name_IDs += [13, 14]  # Retain license text and URL.
    subsetter = subset.Subsetter(options=options)
    subsetter.populate(unicodes=chars)
    subsetter.subset(font)
    if args.tc:
        # FontTools may retain a mirrored symbol along with its requested counterpart.
        chars.update(font.getBestCmap())
    else:
        fix_yuan_dot(font)
    # Subsetting is a modification. Respect the upstream reserved font name.
    for record in font['name'].names:
        names = {1: family, 2: style, 3: f'{postscript}-1.0', 4: f'{family} {style}', 6: postscript, 16: family, 17: style}
        if record.nameID in names:
            record.string = names[record.nameID].encode(record.getEncoding())
    if 'CFF ' in font:
        font['CFF '].cff.fontNames = [postscript]
        top = font['CFF '].cff.topDictIndex[0]
        top.FamilyName = family
        top.FullName = f'{family} {style}'
    font.flavor = 'woff2'
    filename = f'{prefix}-{name}.woff2'
    font.save(output / filename)
    font.close()
    return filename


source_family = 'ChillJinshuSong TC' if args.tc else 'ChillJinshuSong'
rules = [f'/* Generated by scripts/assets/subset-display-font.py; source: {source_family} {style}, OFL-1.1. */']
for name, chars in chunks:
    filename = write_subset(name, chars)
    digest = hashlib.sha256((output / filename).read_bytes()).hexdigest()[:12]
    url = f'/fonts/{filename}?v={digest}'
    ranges = unicode_ranges(chars)
    # 仅当首个来源失败时浏览器才尝试第二个 URL，绕开本页缓存的失败响应。
    rules.append(f"""@font-face {{
  font-family: '{family}';
  src: url('{url}') format('woff2'), url('{url}&retry=1') format('woff2');
  font-style: normal;
  font-weight: {args.weight};
  font-display: swap;
  unicode-range: {ranges};
}}""")
(root / f'apps/web/src/styles/{css_name}').write_text('\n'.join(rules) + '\n', encoding='utf-8')
print(f'{family} {style}: {len(chunks)} subsets, {sum((output / f"{prefix}-{name}.woff2").stat().st_size for name, _ in chunks):,} bytes total; UI subset {(output / f"{prefix}-titles.woff2").stat().st_size:,} bytes')
