import io
import json
import os
import sys
import urllib.parse
import urllib.request
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
ROLES_JSON = ROOT / 'packages' / 'content' / 'repository' / 'descriptions.json'
AVATAR_DIR = ROOT / 'public' / 'char-avatar'
HEADERS = {'User-Agent': 'The-TickTale-IconSync/1.0'}

CN_TITLE_OVERRIDES = {
    'Cultleader': '异教领袖',
}

# English official Wiki file name overrides when role.id.lower() differs
EN_ICON_OVERRIDES = {
    'Alhadikhia': 'Icon_alhadikhia.png',
    'Lordoftyphon': 'Icon_lordoftyphon.png',
    'Lilmonsta': 'Icon_lilmonsta.png',
    'Villageidiot': 'Icon_villageidiot.png',
    'Organgrinder': 'Icon_organgrinder.png',
    'Cultleader': 'Icon_cultleader.png',
    'Plaguedoctor': 'Icon_plaguedoctor.png',
    'Bountyhunter': 'Icon_bountyhunter.png',
}


def fetch_json(url: str):
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=20) as resp:
        return json.loads(resp.read().decode('utf-8'))


def fetch_bytes(url: str) -> bytes:
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=30) as resp:
        return resp.read()


def query_image_url(api_base: str, filename: str) -> str | None:
    title = filename if filename.startswith('File:') else f'File:{filename}'
    params = urllib.parse.urlencode({
        'action': 'query',
        'titles': title,
        'prop': 'imageinfo',
        'iiprop': 'url',
        'format': 'json',
        'redirects': '1',
    })
    data = fetch_json(f'{api_base}?{params}')
    pages = data.get('query', {}).get('pages', {})
    for page in pages.values():
        infos = page.get('imageinfo')
        if infos and infos[0].get('url'):
            return infos[0]['url']
    return None


def find_icon_url(role_id: str, role_name: str) -> str | None:
    # 1. Try Chinese official wiki page images first (fast & reliable in CN)
    cn_api = 'https://clocktower-wiki.gstonegames.com/api.php'
    cn_title = CN_TITLE_OVERRIDES.get(role_id, role_name)
    try:
        params = urllib.parse.urlencode({
            'action': 'parse',
            'page': cn_title,
            'prop': 'images',
            'format': 'json',
            'redirects': '1',
        })
        data = fetch_json(f'{cn_api}?{params}')
        images = data.get('parse', {}).get('images', [])
        candidates = [
            img for img in images
            if img.lower().endswith('.png') and (
                role_id.lower() in img.lower().replace('_', '').replace('-', '')
                or role_name in img
                or 'icon' in img.lower()
            )
        ]
        # Prefer files containing role_id or icon and not generic badges
        candidates.sort(key=lambda s: (
            0 if role_id.lower() in s.lower().replace('_', '').replace('-', '') else 1,
            0 if 'icon' in s.lower() else 1,
            len(s),
        ))
        for img in candidates:
            url = query_image_url(cn_api, img)
            if url:
                return url
    except Exception as exc:
        print(f'  [CN fallback warn] {role_id}: {exc}', file=sys.stderr)

    # 2. Fallback to English official Wiki
    en_api = 'https://wiki.bloodontheclocktower.com/api.php'
    en_file = EN_ICON_OVERRIDES.get(role_id, f'Icon_{role_id.lower()}.png')
    try:
        url = query_image_url(en_api, en_file)
        if url:
            return url
    except Exception as exc:
        print(f'  [EN fallback warn] {role_id}: {exc}', file=sys.stderr)

    return None


def main():
    descriptions = json.loads(ROLES_JSON.read_text(encoding='utf-8'))
    existing = {p.stem for p in AVATAR_DIR.glob('*.webp')}
    missing = [r for r in descriptions if r['id'] not in existing]
    print(f'Found {len(missing)} missing role icons.')
    saved = []
    failed = []
    for role in missing:
        role_id = role['id']
        role_name = role['name']
        url = find_icon_url(role_id, role_name)
        if not url:
            print(f'MISSING URL: {role_id} ({role_name})')
            failed.append(role_id)
            continue
        try:
            raw = fetch_bytes(url)
            img = Image.open(io.BytesIO(raw))
            if img.mode not in ('RGB', 'RGBA'):
                img = img.convert('RGBA')
            out_path = AVATAR_DIR / f'{role_id}.webp'
            img.save(out_path, 'webp', quality=85)
            saved.append(role_id)
            print(f'OK: {role_id}.webp <- {url}')
        except Exception as exc:
            print(f'FAILED: {role_id} ({url}): {exc}')
            failed.append(role_id)

    print(json.dumps({'saved': len(saved), 'failed': failed}, ensure_ascii=False, indent=2))
    if failed:
        sys.exit(1)


if __name__ == '__main__':
    main()
