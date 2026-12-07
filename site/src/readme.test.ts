import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { landingOf } from './readme.ts';

const README = [
  '# Liasse',
  '',
  '[Website](https://example.com)',
  '',
  '**Short pitch.** Longer pitch, with _emphasis_.',
  '',
  '## Why',
  '',
  'Lead sentence.',
  '',
  '- **First.** One thing.',
  '- **Second point.** Another, _quoted_ thing.',
  '',
  '## Next',
  '',
  '- **Not a feature.** Elsewhere.',
].join('\n');

describe('landingOf', () => {
  it('reads the pitch and the reasons of the README', () => {
    expect(landingOf(README)).toEqual({
      text: 'Short pitch.',
      tagline: 'Longer pitch, with _emphasis_.',
      lead: 'Lead sentence.',
      reasons: [
        { title: 'First', details: 'One thing.' },
        { title: 'Second point', details: 'Another, _quoted_ thing.' },
      ],
    });
  });

  it('refuses a README without its pitch', () => {
    expect(() => landingOf(README.replace('**Short pitch.**', 'Short pitch.'))).toThrow(
      'README.md has no paragraph that opens with a bold pitch',
    );
  });

  it('refuses a README without reasons under Why', () => {
    expect(() => landingOf(README.replace('## Why', '## Because'))).toThrow(
      'README.md has no bold list items under "## Why"',
    );
  });

  it('refuses a list item under Why that is not a bold title and its details', () => {
    expect(() => landingOf(README.replace('**First.**', '**First:**'))).toThrow(
      'README.md has a list item under "## Why" that is not "- **Title.** Details": - **First:** One thing.',
    );
  });

  it('joins the wrapped lines of a reason', () => {
    expect(
      landingOf(README.replace('- **First.** One thing.', '- **First.** One\n  thing.')).reasons[0],
    ).toEqual({ title: 'First', details: 'One thing.' });
  });

  it('leaves an indented comment out of the text of its reason', () => {
    expect(landingOf(README.replace('One thing.', 'One thing.\n  <!-- x -->')).reasons[0]).toEqual({
      title: 'First',
      details: 'One thing.',
    });
  });

  it('refuses a line under Why after its list starts that belongs to no item', () => {
    expect(() =>
      landingOf(README.replace('- **Second point.**', 'Loose text.\n\n- **Second point.**')),
    ).toThrow(
      'README.md has a line under "## Why" that is not a reason or an indented continuation of one: Loose text.',
    );
  });

  it('refuses a nested list item and a comment followed by text', () => {
    expect(() => landingOf(README.replace('One thing.', 'One thing.\n  - a sub item'))).toThrow(
      'an indented continuation of one:   - a sub item',
    );
    expect(() =>
      landingOf(README.replace('One thing.', 'One thing.\n<!-- note --> Visible text.')),
    ).toThrow('an indented continuation of one: <!-- note --> Visible text.');
    expect(() =>
      landingOf(README.replace('One thing.', 'One thing.\n<!-- a --> Visible text. <!-- b -->')),
    ).toThrow('an indented continuation of one: <!-- a --> Visible text. <!-- b -->');
  });

  it('refuses a Why without its lead paragraph', () => {
    expect(() => landingOf(README.replace('Lead sentence.', ''))).toThrow(
      'README.md has no paragraph under "## Why" before its list',
    );
  });

  it('reads the README of the repository', () => {
    const landing = landingOf(readFileSync(new URL('../../README.md', import.meta.url), 'utf8'));
    expect(landing.text).toBe('Lightweight, agent-first document management.');
    expect(landing.reasons.map((reason) => reason.title)).toContain('Agent first');
  });
});
