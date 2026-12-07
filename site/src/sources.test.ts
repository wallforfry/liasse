import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PAGES } from './pages.ts';
import { publishedPagesMismatch, unpublishedMarkdown } from './sources.ts';

const roots: string[] = [];

const repositoryWith = (...files: readonly string[]): string => {
  const root = mkdtempSync(join(tmpdir(), 'liasse-site-'));
  roots.push(root);
  files.forEach((file) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), '# x\n');
  });
  return root;
};

afterEach(() => {
  roots.splice(0).forEach((root) => {
    rmSync(root, { recursive: true, force: true });
  });
});

describe('unpublishedMarkdown', () => {
  it('lists every Markdown file that is not a page, ignored by git or not', () => {
    const root = repositoryWith(
      'docs/spec.md',
      'AGENTS.md',
      'data/notes.md',
      'coverage/x.md',
      '.changeset/a.md',
      'eval/corpus/doc.md',
    );
    writeFileSync(join(root, '.gitignore'), '/data/\ncoverage/\n');
    // A dot directory is skipped here as VitePress skips it: neither globs into it.
    expect(unpublishedMarkdown(root).sort()).toEqual([
      'AGENTS.md',
      'coverage/x.md',
      'data/notes.md',
      'eval/corpus/doc.md',
    ]);
  });

  it('skips node_modules', () => {
    expect(unpublishedMarkdown(repositoryWith('node_modules/a/README.md'))).toEqual([]);
  });
});

describe('publishedPagesMismatch', () => {
  it('accepts exactly the files of PAGES', () => {
    expect(publishedPagesMismatch(PAGES.map((page) => page.source))).toBeUndefined();
  });

  it('names a page that should not be published and a page that is missing', () => {
    const pages = [
      ...PAGES.map((page) => page.source).filter((p) => p !== 'docs/spec.md'),
      'AGENTS.md',
    ];
    expect(publishedPagesMismatch(pages)).toBe(
      'published but not in PAGES: AGENTS.md; in PAGES but not published: docs/spec.md',
    );
  });
});
