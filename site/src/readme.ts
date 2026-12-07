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
const COMMENT = /^<!--(?:(?!-->).)*-->\s*$/;
const NESTED_ITEM = /^\s+(?:[-*+]|\d+[.)])\s/;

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
 * The items of a list, each with its indented continuation lines joined to it. Any other line
 * after the list starts would be lost from the cards, so it is refused.
 */
const itemsOf = (lines: readonly string[]): readonly string[] =>
  lines.reduce<readonly string[]>((items, line) => {
    if (line.startsWith(ITEM)) {
      return [...items, line];
    }
    // An HTML comment, such as the start of an include region, renders as nothing.
    if (line.trim() === '' || COMMENT.test(line.trim())) {
      return items;
    }
    const last = items.at(-1);
    if (last === undefined || !/^\s/.test(line) || NESTED_ITEM.test(line)) {
      throw new Error(
        `README.md has a line under "## Why" that is not a reason or an indented continuation of one: ${line}`,
      );
    }
    return [...items.slice(0, -1), `${last} ${line.trim()}`];
  }, []);

/**
 * The hero and the feature cards of the landing page, read from the README: the paragraph that
 * opens with a bold pitch, and the paragraph and the bold list items under `## Why`. The README
 * stays the one place they are written.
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
  const firstItem = why.findIndex((line) => line.startsWith(ITEM));
  const reasons = itemsOf(firstItem === -1 ? [] : why.slice(firstItem)).map((item) => {
    const groups = REASON.exec(item)?.groups;
    if (groups?.title === undefined || groups.details === undefined) {
      throw new Error(
        `README.md has a list item under "## Why" that is not "- **Title.** Details": ${item}`,
      );
    }
    return { title: groups.title, details: groups.details };
  });
  if (reasons.length === 0) {
    throw new Error('README.md has no bold list items under "## Why"');
  }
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
