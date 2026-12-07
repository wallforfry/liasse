import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { createMarkdownRenderer } from 'vitepress';
import { describe, expect, it } from 'vitest';
import { isMermaidFence } from './markdown-mermaid.ts';
import { PAGES } from './pages.ts';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const md = await createMarkdownRenderer(ROOT);

// Mermaid sanitizes its labels with DOMPurify, which binds to the `window` it finds when it is
// loaded: under plain Node it has none, and `parse` fails on `DOMPurify.addHook`. The jsdom
// environment of Vitest cannot run this file, since VitePress loads esbuild, which refuses the
// `TextEncoder` of jsdom.
Object.assign(globalThis, { window: new JSDOM('').window });
const { default: mermaid } = await import('mermaid');

const diagramsOf = (source: string): readonly string[] =>
  md
    .parse(readFileSync(new URL(`../../${source}`, import.meta.url), 'utf8'), {})
    .filter((token) => token.type === 'fence' && isMermaidFence(token.info))
    .map((token) => token.content);

const DIAGRAMS = PAGES.flatMap((page) =>
  diagramsOf(page.source).map((diagram, index) => ({
    name: `${page.source} #${String(index + 1)}`,
    diagram,
  })),
);

describe('the Mermaid diagrams of the published pages', () => {
  it('include the diagrams of the design', () => {
    expect(DIAGRAMS.some(({ name }) => name.startsWith('docs/spec.md'))).toBe(true);
  });

  it.each(DIAGRAMS)('$name parses', async ({ diagram }) => {
    await expect(mermaid.parse(diagram)).resolves.toBeTruthy();
  });

  it('a diagram with a syntax error does not parse', async () => {
    await expect(mermaid.parse('flowchart LR\n  A --> {')).rejects.toThrow('Parse error');
  });
});
