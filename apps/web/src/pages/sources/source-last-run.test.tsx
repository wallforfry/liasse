import type { SourceRun } from '@liasse/sdk';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SourceLastRun } from './source-last-run.tsx';

const RUN: SourceRun = {
  started_at: '2026-11-18T08:00:00.000Z',
  finished_at: '2026-11-18T08:01:00.000Z',
  ingested: 0,
  duplicates: 0,
  skipped: 0,
  removed: 0,
  replaced: 0,
  skipped_items: [],
  error: null,
};

const line = (run: SourceRun) => {
  render(<SourceLastRun run={run} kind="gdrive" />);
  return screen.getByText(/^Last run finished/u);
};

describe('the last run of a source', () => {
  it('says how many documents lost their file at the source, and how many a new version replaced', () => {
    expect(line({ ...RUN, removed: 2, replaced: 1 })).toHaveTextContent(
      'Last run finished 2026-11-18 08:01 UTC: 0 ingested, 0 duplicates, 0 skipped, ' +
        '2 removed at the source and kept, 1 replaced by a new version.',
    );
  });

  it('leaves out the removed and replaced documents when there are none', () => {
    expect(line({ ...RUN, ingested: 1 })).toHaveTextContent(
      'Last run finished 2026-11-18 08:01 UTC: 1 ingested, 0 duplicates, 0 skipped.',
    );
  });
});
