export interface Reason {
  readonly title: string;
  /** Inline Markdown. */
  readonly details: string;
}

export interface Landing {
  /** The bold opening of the pitch. */
  readonly text: string;
  /** The rest of the pitch, inline Markdown. */
  readonly tagline: string;
  readonly reasons: readonly Reason[];
}

const PITCH = /^\*\*(?<text>[^*]+)\*\*\s+(?<tagline>.+)$/;
const REASON = /^- \*\*(?<title>[^*]+?)\.\*\*\s+(?<details>.+)$/;

const whySection = (lines: readonly string[]): readonly string[] => {
  const start = lines.indexOf('## Why');
  if (start === -1) {
    return [];
  }
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith('## '));
  return end === -1 ? rest : rest.slice(0, end);
};

/**
 * The hero and the feature cards of the landing page, read from the README: the paragraph that
 * opens with a bold pitch, and the bold list items under `## Why`. The README stays the one
 * place they are written.
 */
export const landingOf = (readme: string): Landing => {
  const lines = readme.split('\n');
  const pitch = lines
    .map((line) => PITCH.exec(line)?.groups)
    .find((groups) => groups !== undefined);
  if (pitch?.text === undefined || pitch.tagline === undefined) {
    throw new Error('README.md has no paragraph that opens with a bold pitch');
  }
  const reasons = whySection(lines).flatMap((line) => {
    const groups = REASON.exec(line)?.groups;
    return groups?.title !== undefined && groups.details !== undefined
      ? [{ title: groups.title, details: groups.details }]
      : [];
  });
  if (reasons.length === 0) {
    throw new Error('README.md has no bold list items under "## Why"');
  }
  return { text: pitch.text, tagline: pitch.tagline, reasons };
};
