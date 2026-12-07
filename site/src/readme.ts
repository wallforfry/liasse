/** The class of the paragraph that opens `## Why`, above the feature cards. */
export const LEAD_CLASS = 'landing-lead';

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
  /** The paragraph that opens `## Why`, inline Markdown. */
  readonly lead: string;
  readonly reasons: readonly Reason[];
}

const PITCH = /^\*\*(?<text>[^*]+)\*\*\s+(?<tagline>.+)$/;
const REASON = /^- \*\*(?<title>[^*]+?)\.\*\*\s+(?<details>.+)$/;
const ITEM = '- ';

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
 * opens with a bold pitch, and the paragraph and the bold list items under `## Why`. The README stays the one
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
  const why = whySection(lines);
  const reasons = why
    .filter((line) => line.startsWith(ITEM))
    .map((line) => {
      const groups = REASON.exec(line)?.groups;
      if (groups?.title === undefined || groups.details === undefined) {
        throw new Error(
          `README.md has a list item under "## Why" that is not "- **Title.** Details": ${line}`,
        );
      }
      return { title: groups.title, details: groups.details };
    });
  if (reasons.length === 0) {
    throw new Error('README.md has no bold list items under "## Why"');
  }
  const firstItem = why.findIndex((line) => line.startsWith(ITEM));
  const lead = why
    .slice(0, firstItem)
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .join(' ');
  if (lead === '') {
    throw new Error('README.md has no paragraph under "## Why" before its list');
  }
  return { text: pitch.text, tagline: pitch.tagline, lead, reasons };
};
