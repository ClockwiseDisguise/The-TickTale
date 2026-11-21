// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as knowledge from '@ticktale/characters/knowledge/full';
import { FullRoleArticle } from '../../src/features/wiki/OfficialWikiAdvice';
import { ROLES } from '../../src/shared/roles/catalog';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('opens the complete local role in source order and hides it for a role without a local copy', async () => {
  vi.spyOn(knowledge, 'readRoleArticle').mockResolvedValueOnce([
    { heading: '范例', paragraphs: [], nodes: [{ kind: 'text', text: '本机示例正文' }] },
    { heading: '运作方式', paragraphs: [], nodes: [{ kind: 'text', text: '本机流程正文' }] },
  ]).mockResolvedValueOnce(undefined);
  const { rerender } = render(<FullRoleArticle key="first" role={ROLES[0]!} />);
  const summary = await screen.findByText('完整角色原文');
  const details = summary.closest('details')!;
  details.open = true;
  fireEvent(details, new Event('toggle'));
  await screen.findByText('本机流程正文');
  expect(screen.getAllByRole('heading').map(heading => heading.textContent)).toEqual(['范例', '运作方式']);
  rerender(<FullRoleArticle key="second" role={ROLES[1]!} />);
  await waitFor(() => expect(screen.queryByText('完整角色原文')).toBeNull());
});
