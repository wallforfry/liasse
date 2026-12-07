import { fileURLToPath } from 'node:url';
import { createMarkdownRenderer } from 'vitepress';
import { describe, expect, it } from 'vitest';
import { mermaidFences } from './markdown-mermaid.ts';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

const render = async (source: string): Promise<string> => {
  const md = await createMarkdownRenderer(ROOT, { config: mermaidFences });
  return md.render(source, {});
};

describe('mermaidFences', () => {
  it('renders a mermaid fence as an escaped diagram element Vue leaves alone', async () => {
    expect(await render('```mermaid\nflowchart LR\n  A{"x"} --> B<br/>\n```\n')).toBe(
      '<pre class="mermaid-diagram" v-pre>flowchart LR\n  A{&quot;x&quot;} --&gt; B&lt;br/&gt;\n</pre>\n',
    );
  });

  it('leaves any other fence to VitePress', async () => {
    const html = await render('```ts\nconst a = 1;\n```\n');
    expect(html).not.toContain('mermaid-diagram');
    expect(html).toContain('language-ts');
  });
});
