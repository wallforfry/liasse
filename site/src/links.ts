import { join } from 'node:path/posix';
import { GITHUB_REPOSITORY, LINK_TARGETS } from './pages.ts';

const SCHEME = /^[a-z][a-z\d+.-]*:/i;

export type EntryKind = 'file' | 'directory';

/**
 * The href a relative link of the repository takes on the site: the route of a published file,
 * or the page of any other file on GitHub. `from` is the directory the link resolves from, from
 * the repository root. Returns `undefined` for a link the site leaves as written, which includes
 * a link to nothing in the repository: VitePress then reports it as a dead link.
 */
export const resolveLink = (
  href: string,
  from: string,
  kindOf: (path: string) => EntryKind | undefined,
): string | undefined => {
  if (href === '' || href.startsWith('#') || href.startsWith('/') || SCHEME.test(href)) {
    return undefined;
  }
  const hashAt = href.indexOf('#');
  const target = hashAt === -1 ? href : href.slice(0, hashAt);
  const anchor = hashAt === -1 ? '' : href.slice(hashAt);
  const path = join(from, target).replace(/\/$/, '');
  if (path === '..' || path.startsWith('../')) {
    return undefined;
  }
  const route = LINK_TARGETS.get(path);
  if (route !== undefined) {
    return `${route}${anchor}`;
  }
  const kind = kindOf(path);
  if (kind === undefined) {
    return undefined;
  }
  return `${GITHUB_REPOSITORY}/${kind === 'directory' ? 'tree' : 'blob'}/main/${path}${anchor}`;
};
