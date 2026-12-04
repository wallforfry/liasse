import { screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POLL_MILLISECONDS } from '../../lib/processing.ts';
import {
  type Answer,
  fakeServer,
  json,
  type Request,
  renderApp,
} from '../../test/render.test-helper.tsx';
import { isList, isRun, SOURCE, sourcesServer } from './sources.test-helper.ts';
import { RUN_FOLLOW_MILLISECONDS } from './use-source-actions.ts';

const FINISHED = {
  ...SOURCE,
  last_run: {
    ...SOURCE.last_run,
    started_at: '2026-11-18T09:00:00.000Z',
    finished_at: '2026-11-18T09:02:00.000Z',
    ingested: 5,
  },
};

/** Lists the source as it was for the first `before` reads, then as `after`. */
const listing =
  (before: number, after: unknown = FINISHED): Answer =>
  (request) =>
    isList(request) ? json({ sources: [before-- > 0 ? SOURCE : after] }) : undefined;

/** Asks for a run of the source, with the clock faked, and waits for its answer. */
const askForRun = async () => {
  await userEvent
    .setup({ advanceTimers: vi.advanceTimersByTime })
    .click((await card()).getByRole('button', { name: 'Run now' }));
  expect(
    await screen.findByText('A run is queued. This card shows what it did once it finishes.'),
  ).toBeInTheDocument();
};

/** How many times the sources were read. */
const reads = (requests: readonly Request[]) => requests.filter(isList).length;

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

  // The card reads the sources again on a timer: the clock is moved, not waited for.
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads the sources again until the run finishes, then stops', async () => {
    // The page's read, the one after the request and the first of the card still show the run before.
    const server = fakeServer(listing(3), sourcesServer());
    renderApp('/sources', server.fetch);
    await askForRun();
    expect(server.requests.filter(isRun)).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(POLL_MILLISECONDS);
    expect(
      await (
        await card()
      ).findByText('Last run finished 2026-11-18 09:02 UTC: 5 ingested, 1 duplicate, 1 skipped.'),
    ).toBeInTheDocument();
    const done = reads(server.requests);
    await vi.advanceTimersByTimeAsync(POLL_MILLISECONDS * 3);
    expect(reads(server.requests)).toBe(done);
  });

  it.each([
    ['disabled', { ...SOURCE, enabled: false }],
    ['refused', { ...SOURCE, needs_attention: true }],
  ])('stops reading the sources once the source is %s, which drops its run', async (_, after) => {
    const server = fakeServer(listing(2, after), sourcesServer());
    renderApp('/sources', server.fetch);
    await askForRun();

    await vi.advanceTimersByTimeAsync(POLL_MILLISECONDS);
    const stopped = reads(server.requests);
    expect(stopped).toBe(3);
    await vi.advanceTimersByTimeAsync(POLL_MILLISECONDS * 3);
    expect(reads(server.requests)).toBe(stopped);
  });

  it('stops reading the sources when the run never ends', async () => {
    const server = fakeServer(sourcesServer());
    renderApp('/sources', server.fetch);
    await askForRun();

    await vi.advanceTimersByTimeAsync(RUN_FOLLOW_MILLISECONDS);
    const stopped = reads(server.requests);
    expect(stopped).toBeGreaterThan(RUN_FOLLOW_MILLISECONDS / POLL_MILLISECONDS / 2);
    await vi.advanceTimersByTimeAsync(POLL_MILLISECONDS * 3);
    expect(reads(server.requests)).toBe(stopped);
  });
});
