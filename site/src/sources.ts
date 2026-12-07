import { execFileSync } from 'node:child_process';
import { PAGES } from './pages.ts';

/**
 * Every Markdown file of the repository at `root` that is not a page, tracked or not (ignored
 * files aside), for `srcExclude`: VitePress publishes every Markdown file of its `srcDir` that
 * is not excluded, and its globs have no negation to say "only these".
 */
export const unpublishedMarkdown = (root: string): string[] => {
  const published = new Set(PAGES.map((page) => page.source));
  return execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', '*.md'],
    { cwd: root, encoding: 'utf8' },
  )
    .split('\0')
    .filter((path) => path !== '' && !published.has(path));
};
