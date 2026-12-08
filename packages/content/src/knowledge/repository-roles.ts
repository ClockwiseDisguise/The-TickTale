import repositoryRoles from '../../repository/roles.json' with { type: 'json' };
import type { Purpose, RoleWikiBlock } from './types.js';

interface RepositoryRoleArticle {
  source: { url: string; revisionId?: number; checkedAt?: string; snapshotSha256?: string };
  sections: Partial<Record<Purpose | 'overview', RoleWikiBlock[]>>;
}

export const repositoryRoleArticles = repositoryRoles.articles as Readonly<Record<string, RepositoryRoleArticle | undefined>>;
