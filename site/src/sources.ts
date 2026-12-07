import { execFileSync } from 'node:child_process';
import { globSync } from 'node:fs';
import type { EntryKind } from './links.ts';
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

/**
 * The kind of every path of the git repository at `root`, its tracked files and the files git
 * would track (ignored files aside), and of the directories that hold them. A path on disk that
 * git ignores, such as `node_modules` or a local `.env`, has no page on GitHub.
 */
export const repositoryKinds = (root: string): ((path: string) => EntryKind | undefined) => {
  const files = execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
    { cwd: root, encoding: 'utf8' },
  )
    .split('\0')
    .filter((path) => path !== '');
  const directories = new Set(
    files.flatMap((file) =>
      file
        .split('/')
        .slice(0, -1)
        .map((_, index, parts) => parts.slice(0, index + 1).join('/')),
    ),
  );
  const fileSet = new Set(files);
  return (path) => {
    if (fileSet.has(path)) {
      return 'file';
    }
    return directories.has(path) ? 'directory' : undefined;
  };
};
