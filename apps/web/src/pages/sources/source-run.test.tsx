import { screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { POLL_MILLISECONDS } from '../../lib/processing.ts';
import { type Answer, fakeServer, json, renderApp } from '../../test/render.test-helper.tsx';
import { isList, isRun, SOURCE, sourcesServer } from './sources.test-helper.ts';

const FINISHED = {
  ...SOURCE,
  last_run: {
    ...SOURCE.last_run,
    started_at: '2026-11-18T09:00:00.000Z',
    finished_at: '2026-11-18T09:02:00.000Z',
    ingested: 5,
  },
};

/** Lists the source as it was for the first `before` reads, then with its new run. */
const listing =
  (before: number): Answer =>
  (request) =>
    isList(request) ? json({ sources: [before-- > 0 ? SOURCE : FINISHED] }) : undefined;

const card = async () => within(await screen.findByRole('region', { name: SOURCE.name }));

describe('a run asked for on the sources page', () => {
  it('says that a run already due waits for a free worker', async () => {
    renderApp(
      '/sources',
      fakeServer(sourcesServer({ run: () => json({ queued: false }, 202) })).fetch,
    );

    await userEvent.setup().click((await card()).getByRole('button', { name: 'Run now' }));

    expect(
      await screen.findByText(
        'A run was already waiting for a free worker. This card shows what it did once it finishes.',
      ),
    ).toBeInTheDocument();
  });

  it('reads the sources again until the run finishes, then stops', async () => {
    // The card reads the sources again on a timer: the clock is moved, not waited for.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      // The page's read and the one after the request still show the run before.
      const server = fakeServer(listing(2), sourcesServer());
      renderApp('/sources', server.fetch);
      await userEvent
        .setup({ advanceTimers: vi.advanceTimersByTime })
        .click((await card()).getByRole('button', { name: 'Run now' }));
      expect(
        await screen.findByText('A run is queued. This card shows what it did once it finishes.'),
      ).toBeInTheDocument();
      expect(server.requests.filter(isRun)).toHaveLength(1);

      await vi.advanceTimersByTimeAsync(POLL_MILLISECONDS);
      expect(
        await (
          await card()
        ).findByText('Last run finished 2026-11-18 09:02 UTC: 5 ingested, 1 duplicate, 1 skipped.'),
      ).toBeInTheDocument();
      const reads = server.requests.filter(isList).length;
      await vi.advanceTimersByTimeAsync(POLL_MILLISECONDS * 3);
      expect(server.requests.filter(isList)).toHaveLength(reads);
    } finally {
      vi.useRealTimers();
    }
  });
});
