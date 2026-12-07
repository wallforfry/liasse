import { readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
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

const INCLUDE = /<!--@include:\s*(?<path>[^#\s]+)(?:#\S+)?\s*-->/g;

const textOf = (source: string): string => readFileSync(join(ROOT, source), 'utf8');

/**
 * A published file and the files it includes, which `md.parse` does not expand: VitePress does
 * that before parsing. An included file is taken whole, a superset of its included regions.
 */
const sourcesOf = (source: string): readonly string[] => [
  source,
  ...[...textOf(source).matchAll(INCLUDE)].flatMap((match) =>
    match.groups?.path === undefined
      ? []
      : sourcesOf(relative(ROOT, join(ROOT, dirname(source), match.groups.path))),
  ),
];

const diagramsOf = (source: string): readonly string[] =>
  md
    .parse(textOf(source), {})
    .filter((token) => token.type === 'fence' && isMermaidFence(token.info))
    .map((token) => token.content);

const SOURCES = [...new Set(PAGES.flatMap((page) => sourcesOf(page.source)))];

const DIAGRAMS = SOURCES.flatMap((source) =>
  diagramsOf(source).map((diagram, index) => ({
    name: `${source} #${String(index + 1)}`,
    diagram,
  })),
);

describe('the Mermaid diagrams of the published pages', () => {
  it('include the files the landing page includes', () => {
    expect(SOURCES).toContain('README.md');
  });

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
