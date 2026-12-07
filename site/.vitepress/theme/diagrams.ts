import { MERMAID_CLASS } from '../../src/markdown-mermaid.ts';

/**
 * Draws the Mermaid diagrams of the current page, again on a change of theme: Mermaid replaces
 * the source of a diagram with its SVG, so the source is kept in `data-source`. Mermaid is loaded
 * only by a page that has a diagram.
 */
export const drawDiagrams = async (dark: boolean): Promise<void> => {
  const diagrams = [...document.querySelectorAll<HTMLElement>(`pre.${MERMAID_CLASS}`)];
  if (diagrams.length === 0) {
    return;
  }
  const { default: mermaid } = await import('mermaid');
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: dark ? 'dark' : 'neutral',
    fontFamily: 'var(--vp-font-family-base)',
  });
  diagrams.forEach((diagram) => {
    diagram.dataset.source ??= diagram.textContent;
    diagram.textContent = diagram.dataset.source;
    diagram.removeAttribute('data-processed');
  });
  await mermaid.run({ nodes: diagrams });
};
