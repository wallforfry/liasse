import type { MarkdownRenderer } from 'vitepress';

export const MERMAID_CLASS = 'mermaid-diagram';

export const isMermaidFence = (info: string): boolean => info.trim() === 'mermaid';

/**
 * A markdown-it plugin that renders a `mermaid` fence as an element the theme draws in the
 * browser. `v-pre` keeps Vue, which compiles every page as a template, from reading the braces
 * of a diagram as interpolations.
 */
export const mermaidFences = (md: MarkdownRenderer): void => {
  const fence = md.renderer.rules.fence;
  md.renderer.rules.fence = (tokens, index, options, env, self) => {
    const token = tokens[index];
    if (token === undefined || !isMermaidFence(token.info)) {
      return fence === undefined
        ? self.renderToken(tokens, index, options)
        : fence(tokens, index, options, env, self);
    }
    return `<pre class="${MERMAID_CLASS}" v-pre>${md.utils.escapeHtml(token.content)}</pre>\n`;
  };
};
