// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { WikiText } from '../../src/features/wiki/WikiText';

afterEach(cleanup);

it('links known role names and source aliases to local role pages without splitting longer names', () => {
  const { container } = render(<WikiText text="小恶魔与红唇女郎；镜像双子、诺-达鲺。" />);
  expect(screen.getByRole('link', { name: '小恶魔' }).getAttribute('href')).toBe('#wiki/Imp');
  expect(screen.getByRole('link', { name: '红唇女郎' }).getAttribute('href')).toBe('#wiki/Scarletwoman');
  expect(screen.getByRole('link', { name: '镜像双子' }).getAttribute('href')).toBe('#wiki/Eviltwin');
  expect(screen.getByRole('link', { name: '诺-达鲺' }).getAttribute('href')).toBe('#wiki/Nodashii');
  expect(container.querySelector('[target="_blank"]')).toBeNull();
  expect(container.textContent).toBe('小恶魔与红唇女郎；镜像双子、诺-达鲺。');
});

it('preserves emphasis and inert text while avoiding redundant self-links', () => {
  const text = '**洗衣妇与图书管理员** <img src=x onerror=alert(1)>';
  const { container } = render(<WikiText text={text} currentRoleId="Washerwoman" />);
  expect(screen.queryByRole('link', { name: '洗衣妇' })).toBeNull();
  expect(screen.getByRole('link', { name: '图书管理员' }).getAttribute('href')).toBe('#wiki/Librarian');
  expect(container.querySelector('strong')?.textContent).toBe('洗衣妇与图书管理员');
  expect(container.querySelector('img')).toBeNull();
});
