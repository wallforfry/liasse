import { statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import type { MarkdownRenderer } from 'vitepress';
import { type EntryKind, type LinkResolution, resolveLink } from './links.ts';
import { PAGES } from './pages.ts';

type Token = ReturnType<MarkdownRenderer['parse']>[number];

const KEEP: LinkResolution = { kind: 'keep' };

// VitePress gives a page its rewritten path in `path` and `relativePath`, and its own path in
// `realPath`; the search index renders the files themselves and gives only `path`.
const sourceFileOf = (env: unknown): string | undefined => {
  if (typeof env !== 'object' || env === null) {
    return undefined;
  }
  if ('realPath' in env && typeof env.realPath === 'string') {
    return env.realPath;
  }
  return 'path' in env && typeof env.path === 'string' ? env.path : undefined;
};

const linkBaseOf = (source: string): string => {
  const base = PAGES.find((page) => page.source === source)?.linkBase;
  return base ?? dirname(source).replace(/^\.$/, '');
};

const linksOf = (tokens: readonly Token[]): readonly Token[] =>
  tokens.flatMap((token) => [
    ...(token.type === 'link_open' ? [token] : []),
    ...linksOf(token.children ?? []),
  ]);

/**
 * A markdown-it plugin that rewrites the relative links of every page with `resolveLink`, from the
 * repository at `root`, and fails the render on a link to nothing in it. It runs as a core rule,
 * before VitePress renders and checks the links.
 */
export const linkRewrite =
  (root: string) =>
  (md: MarkdownRenderer): void => {
    const kindOf = (path: string): EntryKind | undefined => {
      const entry = statSync(join(root, path), { throwIfNoEntry: false });
      if (entry === undefined) {
        return undefined;
      }
      return entry.isDirectory() ? 'directory' : 'file';
    };
    md.core.ruler.after('inline', 'liasse-link-rewrite', (state) => {
      const sourceFile = sourceFileOf(state.env);
      if (sourceFile === undefined) {
        return;
      }
      const source = relative(root, sourceFile).split(sep).join('/');
      const from = linkBaseOf(source);
      linksOf(state.tokens).forEach((token) => {
        const href = token.attrGet('href');
        const resolved = href === null ? KEEP : resolveLink(href, from, kindOf);
        if (resolved.kind === 'missing') {
          throw new Error(`Dead link in ${source}: ${resolved.path} is not in the repository`);
        }
        if (resolved.kind === 'rewrite') {
          token.attrSet('href', resolved.href);
        }
      });
    });
  };
