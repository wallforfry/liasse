import { globSync } from 'node:fs';
import { PAGES } from './pages.ts';

const SKIPPED_DIRECTORIES = new Set(['node_modules', '.git']);

/**
 * Every Markdown file under `root` that is not a page, for `srcExclude`: VitePress publishes every
 * Markdown file of its `srcDir` that is not excluded, ignored by git or not, and its globs have no
 * negation to say "only these".
 */
export const unpublishedMarkdown = (root: string): string[] => {
  const published = new Set(PAGES.map((page) => page.source));
  return globSync('**/*.md', {
    cwd: root,
    exclude: (entry) => SKIPPED_DIRECTORIES.has(entry.name),
    withFileTypes: true,
  })
    .filter((entry) => entry.isFile())
    .map((entry) => `${entry.parentPath}/${entry.name}`.slice(root.length).replace(/^\/+/, ''))
    .filter((path) => !published.has(path));
};

/**
 * Why the pages VitePress found, by their path from the repository root, are not exactly the
 * files of `PAGES`, or `undefined` when they are.
 */
export const publishedPagesMismatch = (pages: readonly string[]): string | undefined => {
  const expected = new Set(PAGES.map((page) => page.source));
  const found = new Set(pages);
  const extra = [...found].filter((path) => !expected.has(path)).sort();
  const missing = [...expected].filter((path) => !found.has(path)).sort();
  if (extra.length === 0 && missing.length === 0) {
    return undefined;
  }
  return [
    ...(extra.length > 0 ? [`published but not in PAGES: ${extra.join(', ')}`] : []),
    ...(missing.length > 0 ? [`in PAGES but not published: ${missing.join(', ')}`] : []),
  ].join('; ');
};
