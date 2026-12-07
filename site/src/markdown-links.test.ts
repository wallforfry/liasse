import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMarkdownRenderer } from 'vitepress';
import { describe, expect, it } from 'vitest';
import { linkRewrite } from './markdown-links.ts';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

// A page as VitePress renders it: `path` is the rewritten file, `realPath` the file itself.
const render = async (source: string, file: string): Promise<string> => {
  const md = await createMarkdownRenderer(ROOT, { config: linkRewrite(ROOT) });
  return md.render(source, {
    path: join(ROOT, 'rewritten.md'),
    realPath: join(ROOT, file),
    cleanUrls: true,
  });
};

describe('linkRewrite', () => {
  it('rewrites a link from the directory of its page', async () => {
    expect(await render('[a](../docs/spec.md)', 'eval/README.md')).toContain('href="/spec"');
  });

  it('rewrites the links of the landing page from the repository root', async () => {
    expect(await render('[b](docs/spec.md)', 'site/index.md')).toContain('href="/spec"');
  });

  it('sends a link to a directory of the repository to its tree on GitHub', async () => {
    expect(await render('[c](examples/)', 'site/index.md')).toContain(
      'href="https://github.com/wallforfry/liasse/tree/main/examples"',
    );
  });

  it('reads the file from `path` when VitePress gives no `realPath`', async () => {
    const md = await createMarkdownRenderer(ROOT, { config: linkRewrite(ROOT) });
    expect(
      md.render('[e](spec.md)', { path: join(ROOT, 'docs/deployment.md'), cleanUrls: true }),
    ).toContain('href="/spec"');
  });

  it('fails the render on a link to a file missing from the repository', async () => {
    await expect(render('[f](missing.yml)', 'docs/deployment.md')).rejects.toThrow(
      'Dead link in docs/deployment.md: docs/missing.yml is not in the repository',
    );
  });

  it('leaves an external link as written', async () => {
    expect(await render('[d](https://ollama.com)', 'site/index.md')).toContain(
      'href="https://ollama.com"',
    );
  });
});
