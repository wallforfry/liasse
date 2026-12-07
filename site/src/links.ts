import { join } from 'node:path/posix';
import { GITHUB_REPOSITORY, LINK_TARGETS } from './pages.ts';

const SCHEME = /^[a-z][a-z\d+.-]*:/i;

export type EntryKind = 'file' | 'directory';

/** What the site does with a link: rewrite it, keep it as written, or refuse it. */
export type LinkResolution =
  | { readonly kind: 'rewrite'; readonly href: string }
  | { readonly kind: 'keep' }
  | { readonly kind: 'missing'; readonly path: string };

const KEEP: LinkResolution = { kind: 'keep' };

/**
 * What a relative link of the repository becomes on the site: the route of a published file, or
 * the page of any other file on GitHub. `from` is the directory the link resolves from, from the
 * repository root. A link to nothing in the repository is `missing`: VitePress checks only links
 * to Markdown pages, so a missing file of another kind would otherwise be published as a 404.
 */
export const resolveLink = (
  href: string,
  from: string,
  kindOf: (path: string) => EntryKind | undefined,
): LinkResolution => {
  if (href === '' || href.startsWith('#') || href.startsWith('/') || SCHEME.test(href)) {
    return KEEP;
  }
  const hashAt = href.indexOf('#');
  const target = hashAt === -1 ? href : href.slice(0, hashAt);
  const anchor = hashAt === -1 ? '' : href.slice(hashAt);
  const path = join(from, target).replace(/\/$/, '');
  if (path === '..' || path.startsWith('../')) {
    return KEEP;
  }
  const route = LINK_TARGETS.get(path);
  if (route !== undefined) {
    return { kind: 'rewrite', href: `${route}${anchor}` };
  }
  const kind = kindOf(path);
  if (kind === undefined) {
    return { kind: 'missing', path };
  }
  const view = kind === 'directory' ? 'tree' : 'blob';
  return { kind: 'rewrite', href: `${GITHUB_REPOSITORY}/${view}/main/${path}${anchor}` };
};
