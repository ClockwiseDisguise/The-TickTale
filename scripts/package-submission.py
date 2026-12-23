"""Assemble the local review bundle. Requires Python 3.10+ and Git.

Put the final deck and its PowerPoint PDF export in artifacts/submission/input/
as The-TickTale-USTC-终期汇报.pptx and .pdf. Run from the repository with
python scripts/package-submission.py. The demo login is taken from the last
slide and used only in the local review README. Keep this output private.
"""
from __future__ import annotations

import posixpath
import re
import shutil
import subprocess
import tempfile
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path, PurePosixPath
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'artifacts/submission'
NAME = 'The-TickTale-提交包'
DECK = 'The-TickTale-USTC-终期汇报'
DOCS = (
    '01-需求分析说明书', '02-系统设计文档',
    '03-用户手册与部署指南', '04-测试与性能验证报告',
)
ROOT_FILES = {
    'README.md', 'CONTRIBUTING.md', 'package.json', 'pnpm-lock.yaml',
    'pnpm-workspace.yaml', 'tsconfig.base.json', 'deploy.sh', '.gitattributes',
    '.gitignore', '.github/workflows/deploy.yml', 'docs/README.md',
    'docs/records/README.md', 'docs/records/validation/release/quality-20261222.md',
    'docs/records/validation/release/runtime-20261222.md',
    'docs/records/experiments/two-fixed-front-validation.md',
    'docs/records/experiments/two-fixed-front-validation.json',
    'docs/records/experiments/speech-pacing-261203.md',
}
TREES = (
    'apps/', 'packages/', 'public/', 'room-lab/', 'scripts/', 'patches/', 'deploy/',
    'docs/design/', 'docs/guides/', 'docs/reference/',
)
SKIP = {
    'AGENTS.md', '.git', '.codex', '.impeccable', '.codex-attachments',
    '.data', 'dist', 'coverage', 'node_modules', '.cache', '.runtime',
    '__pycache__', 'artifacts', 'test-results', '.mcp.json', '.npmrc',
}
LINK = re.compile(r'(?P<start>\]\(|(?:href|src)=")(?P<url>[^)"\n]+)(?P<end>[)"])')
REMOTE = 'https://github.com/ClockwiseDisguise/The-TickTale/'


def demo_login() -> tuple[str, str]:
    """Read the visible demo login without storing it in the repository or build log."""
    with zipfile.ZipFile(OUTPUT / 'input' / (DECK + '.pptx')) as slides:
        presentation = ET.fromstring(slides.read('ppt/presentation.xml'))
        last = presentation.findall('./{*}sldIdLst/{*}sldId')[-1]
        rid = last.get('{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id')
        rels = ET.fromstring(slides.read('ppt/_rels/presentation.xml.rels'))
        target = next(rel.attrib['Target'] for rel in rels if rel.get('Id') == rid)
        slide = ET.fromstring(slides.read(posixpath.join('ppt', target)))
    for para in slide.findall('.//{*}p'):
        text = ''.join(node.text or '' for node in para.findall('.//{*}t')).strip()
        match = re.fullmatch(r'体验账号[：:]\s*(\S+?)\s*[，,]\s*密码[：:]\s*(\S+)', text)
        if match:
            return match[1], match[2]
    raise ValueError('Expected demo login on the final slide')


def reviewer_readme() -> str:
    username, password = demo_login()
    rows = '\n'.join(
        f'| {d[3:]} | [PDF](Docs/{d}.pdf) | [Markdown](Docs/Markdown/{d}.md) |'
        for d in DOCS
    )
    return f"""# The TickTale

Clockwise Disguise 团队 · 吴启轩、祝一铭

The TickTale 是支持真人与 AI 同桌的《血染钟楼》应用，支持远程联机、单设备线下说书和多视角单人模拟。建议先看[终期汇报](Presentation/{DECK}.pdf)，再对照用户手册第五章体验一局。

## 在线体验

请打开[在线体验地址](https://ticktale.online/)，直接使用以下账号登录。该账号供评审共用，请勿修改密码、绑定个人资料或保存自己的 API 密钥。

| 体验账号 | 密码 |
| --- | --- |
| `{username}` | `{password}` |

在「设置 → AI 配置」中确认平台体验额度，然后进入「联机对局」创建五人房间。在「房间成员」中选择「交给 AI 说书人」，自己入座后再用 AI 补齐空位。开局后即可体验夜间选人、白天提名和投票。只想查看主持流程时，也可以直接打开[线下说书助手](https://ticktale.online/storyteller/)。

## 文档与汇报

| 评审文档 | 阅读版 | 源文件 |
| --- | --- | --- |
{rows}

[终期汇报 PDF](Presentation/{DECK}.pdf) · [演示文稿 PPTX](Presentation/{DECK}.pptx) · [源码导览](Source/README.md) · [工程文档](Source/docs/README.md)

## 本地启动

在解压后的提交包根目录打开终端，使用 Node.js 22.12 或更高版本和 pnpm 10.8.1。首次创建本地账号时按提示设置密码。

```sh
cd Source
pnpm install --frozen-lockfile
pnpm account:create --username keeper --email keeper@example.com --display-name "说书人"
pnpm dev
```

打开 <http://127.0.0.1:5173>，用刚创建的本地账号登录。下次启动只需在 `Source` 内运行 `pnpm dev`。线上账号与本地账号相互独立。默认使用 PGlite，基础对局无需另装数据库。模型与语音的配置见[部署指南](Docs/03-用户手册与部署指南.pdf)。
"""


def source_file(name: str) -> bool:
    if name in ROOT_FILES:
        return True
    p = PurePosixPath(name)
    if not name.startswith(TREES) or SKIP.intersection(p.parts):
        return False
    if name in {'room-lab/PLAN.md', 'scripts/package-submission.py'}:
        return False
    if p.name.startswith('.env'):
        return name == 'apps/server/.env.example'
    return p.suffix.lower() not in {
        '.log', '.pem', '.p12', '.key', '.pyc', '.zip', '.pptx', '.pdf', '.bak',
    }


def get_files() -> dict[str, str]:
    names = subprocess.check_output(['git', 'ls-files', '-z'], cwd=ROOT).decode().split('\0')
    files = {name: 'Source/' + name for name in names if source_file(name)}
    # Locally documented source credits may accompany outstanding artwork edits.
    credits = 'public/char-avatar/README.md'
    if (ROOT / credits).is_file():
        files[credits] = 'Source/' + credits
    for title in DOCS:
        md = f'docs/submission/{title}.md'
        files[md] = f'Docs/Markdown/{title}.md'
        files[f'docs/submission/pdf/{title}.pdf'] = f'Docs/{title}.pdf'
        text = (ROOT / md).read_text('utf-8')
        for asset in re.findall(r'!\[[^\]]*\]\((assets/[\w.-]+)\)', text):
            files['docs/submission/' + asset] = 'Docs/Markdown/' + asset
    for ext in ['pdf', 'pptx']:
        files[f'artifacts/submission/input/{DECK}.{ext}'] = f'Presentation/{DECK}.{ext}'
    for name in files:
        path = ROOT / name
        if not path.is_file() or path.is_symlink() or path.resolve() != path:
            raise ValueError(f'Missing file or unsafe source: {name}')
    return files


def rewrite(text: str, source: str, dest: str, paths: dict[str, str]) -> str:
    def adjust(match: re.Match) -> str:
        url = match['url']
        if re.match(r'^(?:[a-zA-Z]+:|/|#)', url):
            return match[0]
        path, sep, frag = url.partition('#')
        original = posixpath.normpath(posixpath.join(posixpath.dirname(source), unquote(path)))
        if original in paths:
            resolved = posixpath.relpath(paths[original], posixpath.dirname(dest))
        elif (ROOT / original).exists() and (ROOT / original).resolve().is_relative_to(ROOT):
            # Historical design drafts and validation runs stay in Git.
            kind = 'tree' if (ROOT / original).is_dir() else 'blob'
            resolved = REMOTE + f'{kind}/main/' + original
        else:
            raise ValueError(f'Unresolved link in {source}: {url}')
        return match['start'] + resolved + sep + frag + match['end']
    return LINK.sub(adjust, text)


def assemble(tree: Path) -> None:
    files = get_files()
    paths = dict(files)
    for name, dest in files.items():
        if dest.startswith('Source/'):
            for parent in PurePosixPath(name).parents:
                paths.setdefault(str(parent), 'Source/' + str(parent))
    paths['docs/submission/README.md'] = 'README.md'
    paths['docs/submission'] = 'Docs'
    for name, dest in files.items():
        src, dst = ROOT / name, tree / dest
        dst.parent.mkdir(exist_ok=True, parents=True)
        if name.endswith('.md'):
            out = rewrite(src.read_text('utf-8'), name, dest, paths)
            dst.write_bytes(out.encode())
        else:
            shutil.copyfile(src, dst)
    (tree / 'README.md').write_bytes(reviewer_readme().encode())


def write_zip(tree: Path, temp: Path) -> None:
    with zipfile.ZipFile(temp, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as output:
        for f in sorted(tree.rglob('*')):
            if f.is_file():
                output.write(f, NAME + '/' + f.relative_to(tree).as_posix())
    with zipfile.ZipFile(temp) as archive:
        if archive.testzip() or archive.read(NAME + '/README.md') != (tree / 'README.md').read_bytes():
            raise ValueError('ZIP integrity check failed')
        print(f'{len(archive.namelist())} files, {temp.stat().st_size / 1048576:.1f} MiB')


def main() -> None:
    tree, archive = OUTPUT / NAME, OUTPUT / (NAME + '.zip')
    if OUTPUT.resolve() != OUTPUT or tree.exists() or archive.exists():
        raise FileExistsError('Use the local artifacts directory and move the previous package aside first')
    OUTPUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=OUTPUT) as work:
        temp = Path(work) / archive.name
        fresh = Path(work) / NAME
        assemble(fresh)
        write_zip(fresh, temp)
        fresh.rename(tree)
        temp.rename(archive)
    print(archive)


if __name__ == '__main__':
    main()
