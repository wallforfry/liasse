import { MERMAID_CLASS } from '../../src/markdown-mermaid.ts';

const draw = async (dark: boolean): Promise<void> => {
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

let drawn: Promise<void> = Promise.resolve();

/**
 * Draws the Mermaid diagrams of the current page, again on a change of theme: Mermaid replaces
 * the source of a diagram with its SVG, so the source is kept in `data-source`. Mermaid is loaded
 * only by a page that has a diagram. Draws run one after the other: `initialize` is global to
 * Mermaid, and a draw that resets the nodes another is still drawing makes that one throw.
 */
export const drawDiagrams = (dark: boolean): Promise<void> => {
  const next = drawn.then(() => draw(dark));
  drawn = next.catch(() => undefined);
  return next;
};
