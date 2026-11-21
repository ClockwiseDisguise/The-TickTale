import { expect, it } from 'vitest';
import { extractArticle } from '../scripts/wiki-source.js';

it('preserves ordered role sections, nested guidance and text outside paragraphs in local reading', () => {
  const html = '<div id="toc"><h2>目录</h2></div><div class="mw-heading mw-heading2"><h2>角色简介</h2></div><p>例句</p>'
    + '<h2><span id="伪装成调查员">伪装成调查员</span><span class="mw-editsection">编辑</span></h2>'
    + '<ul><li>甲<ul><li><a href="/index.php/厨师">乙</a></li></ul></li></ul>'
    + '<h2>角色信息</h2><div>资料</div><script>ignore()</script>';
  const sections = extractArticle(html, { id: 'Investigator', name: '调查员' }, { bluff: '伪装成调查员' });
  expect(sections.map(section => section.heading)).toEqual(['角色简介', '伪装成调查员', '角色信息']);
  expect(sections[1]?.paragraphs.map(p => p.text)).toEqual(['甲', '乙']);
  expect(sections[1]?.paragraphs[0]?.id).toMatch(/^Investigator\.bluff\./);
  expect(JSON.stringify(sections[1]?.nodes)).toContain('https://clocktower-wiki.gstonegames.com');
  expect(sections[2]?.nodes).toContainEqual({ kind: 'text', text: '资料' });
  expect(JSON.stringify(sections)).not.toContain('ignore()');
});
