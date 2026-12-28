"""Build local, unicode-ranged WOFF2 fonts from official ChillJinshuSong OTFs.

Usage: python scripts/assets/subset-display-font.py path/to/font.otf [--weight 300|400|500|900]
Requires fonttools[woff]. Original source and license: public/fonts/README.md.
"""
from pathlib import Path
import argparse
import json
from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.pens.basePen import BasePen
from fontTools.pens.t2CharStringPen import T2CharStringPen

root = Path(__file__).resolve().parents[2]
parser = argparse.ArgumentParser()
parser.add_argument('source', type=Path)
parser.add_argument('--weight', type=int, choices=(300, 400, 500, 900), default=900)
parser.add_argument('--held-only', action='store_true', help='Build just the guest held-information supplement for Text Medium')
args = parser.parse_args()
if args.held_only and args.weight != 500:
    parser.error('--held-only requires --weight 500')
source = args.source
body = args.weight != 900
family = 'TickTale Text' if body else 'TickTale Display'
style = {300: 'Light', 400: 'Regular', 500: 'Medium', 900: 'Heavy'}[args.weight]
postscript = f'{family.replace(" ", "")}-{style}'
prefix = f'ticktale-text-{args.weight}' if body else 'ticktale-display'
css_name = f'fonts-text-{args.weight}.css' if body else 'fonts.css'
output = root / 'public/fonts'
output.mkdir(parents=True, exist_ok=True)
original = TTFont(source)
supported = set(original.getBestCmap())
original.close()

# One small title set for the first view; common Chinese is downloaded only as needed.
titles = '''钟声响起故事从你开始欢迎回到楼每一次都是新端个人主页信息对局顾胜率统计自定义剧本游戏选择角色设置全日志聊天室公开声明提名投票能力决策我的暗流涌动黯月初升梦殒春宵座位与时间配置今夜将以何种身份入说书玩家创建加入房间镇民外来者爪牙恶魔首第白天剩余已结束确认取消返回大厅暂失去连接正在打未你的还没有获善良邪阵营故事落幕抽取随机分发角色密码重设邮箱验证登记忘记历史回顾能力描述目标行动提交当前等待操作完成''' 
primary = (set(range(0x20, 0x100)) | {ord(c) for c in titles} | set(range(0x3000, 0x3040))) & supported
common = set()
for hi in range(0xA1, 0xF8):
    for lo in range(0xA1, 0xFF):
        try:
            common.add(ord(bytes([hi, lo]).decode('gb2312')))
        except UnicodeDecodeError:
            pass
ui_characters = set()
for path in (root / 'apps/web/src').rglob('*.tsx'):
    ui_characters.update(ord(c) for c in path.read_text(encoding='utf-8') if ord(c) > 127)
common.update(ui_characters)
if body:
    # Keep visible UI copy in one initial subset, so running text does not trigger
    # dozens of requests; names and role descriptions load their other blocks on demand.
    primary.update(ui_characters & supported)
common = (common & supported) - primary
chunks = [('titles', primary)]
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
    font = TTFont(source)
    options = subset.Options()
    options.flavor = 'woff2'
    options.desubroutinize = True
    subsetter = subset.Subsetter(options=options)
    subsetter.populate(unicodes=chars)
    subsetter.subset(font)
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


def write_held_supplement():
    # 游客页不加载整套分块字库。只在持机展示用到时补齐角色名、能力及结果文案。
    roles = json.loads((root / 'packages/content/knowledge/roles-index.json').read_text(encoding='utf-8'))
    copy = ''.join(role['name'] + role['text'] for role in roles)
    for path in ('apps/web/src/features/single-player/live-storytelling/HeldInformation.tsx',
                 'packages/characters/src/reference.ts', 'apps/web/src/features/game/journal/journalRendering.ts'):
        copy += (root / path).read_text(encoding='utf-8')
    with TTFont(output / f'{prefix}-titles.woff2') as ui:
        extra = (set(map(ord, copy)) & supported) - set(ui.getBestCmap())
    print(write_subset('held', extra), len(extra), 'additional characters')


if args.held_only:
    write_held_supplement()
    raise SystemExit

rules = [f'/* Generated by scripts/assets/subset-display-font.py; source: ChillJinshuSong {style}, OFL-1.1. */']
for name, chars in chunks:
    filename = write_subset(name, chars)
    ranges = unicode_ranges(chars)
    rules.append(f"@font-face {{\n  font-family: '{family}';\n  src: url('/fonts/{filename}') format('woff2');\n  font-style: normal;\n  font-weight: {args.weight};\n  font-display: swap;\n  unicode-range: {ranges};\n}}")
(root / f'apps/web/src/styles/{css_name}').write_text('\n'.join(rules) + '\n', encoding='utf-8')
if args.weight == 500:
    write_held_supplement()
print(f'{family} {style}: {len(chunks)} subsets, {sum((output / f"{prefix}-{name}.woff2").stat().st_size for name, _ in chunks):,} bytes total; UI subset {(output / f"{prefix}-titles.woff2").stat().st_size:,} bytes')
