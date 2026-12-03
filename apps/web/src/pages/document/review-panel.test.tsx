import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POLL_MILLISECONDS } from '../../lib/processing.ts';
import {
  errorBody,
  fakeServer,
  json,
  jsonBody,
  renderApp,
} from '../../test/render.test-helper.tsx';

const MARKUP = '<img src=x onerror="alert(1)"><b>bold</b>';

const reviewed = (name: string, section: 'core' | 'fields', doubtful: boolean) => ({
  section,
  name,
  confidence: doubtful ? 0.4 : 0.95,
  page: 2,
  quote: `Quote of ${name} ${MARKUP}`,
  manual: false,
  doubtful,
  confirmable: true,
});

// A flagged document with the review the server gives it.
const FLAGGED_DOCUMENT = {
  id: 'doc_01FLAGGED',
  status: 'needs_review',
  state: 'current',
  type: 'note',
  title: 'Flagged note',
  summary: null,
  mime: 'application/pdf',
  original_name: 'note.pdf',
  source: 'api',
  private: false,
  confidence: 0.4,
  error: null,
  ingested_at: '2026-11-15T10:00:00.000Z',
  updated_at: '2026-11-15T10:00:00.000Z',
  schema_version: 1,
  hint: null,
  analysis_pending: false,
  fields: { note: 'Synthetic note' },
  text: { content: 'Synthetic text', offset: 0, total_length: 14, has_more: false },
  core: { issuer: `Issuer ${MARKUP}`, reference: 'SYN-1', amount: { amount: 12, currency: 'EUR' } },
  review: {
    threshold: 0.7,
    reasons: ['low_confidence'],
    rejected_values: 0,
    rejections: [],
    type: { confidence: 0.9, outcome: 'existing', manual: false, doubtful: false, refusal: null },
    values: [
      reviewed('issuer', 'core', true),
      reviewed('reference', 'core', true),
      reviewed('amount', 'core', true),
      reviewed('note', 'fields', false),
    ],
  },
};

const serve = () =>
  fakeServer((request) =>
    request.path.startsWith('/documents/doc_01FLAGGED') ? json(FLAGGED_DOCUMENT) : undefined,
  );

describe('the review panel', () => {
  it('reviews a flagged document in one correction, values accepted unless rejected or edited', async () => {
    const server = serve();
    const { container } = renderApp('/documents/doc_01FLAGGED', server.fetch);
    const user = userEvent.setup();
    expect(await screen.findByText('To review')).toBeInTheDocument();
    expect(
      screen.getByText('Its confidence, 40%, is below the threshold of 70%.'),
    ).toBeInTheDocument();
    expect(screen.getByText(`Quote of issuer ${MARKUP}`)).toBeInTheDocument();
    expect(container.querySelector('b')).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Correct' })).toBeNull();
    expect(screen.getAllByText('Synthetic note')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Other values' }));
    expect(screen.getAllByText('Synthetic note')).toHaveLength(2);
    const decision = (name: string) => screen.getByRole('group', { name: `Decision for ${name}` });
    await user.click(within(decision('Reference')).getByRole('button', { name: 'Reject' }));
    await user.click(within(decision('Amount')).getByRole('button', { name: 'Edit' }));
    const amount = screen.getByLabelText('New value of Amount');
    await user.clear(amount);
    await user.click(amount);
    await user.paste('{"amount":13,"currency":"EUR"}');
    await user.click(screen.getByRole('button', { name: 'Submit review' }));
    await waitFor(() => {
      expect(jsonBody(server.requests.find(({ method }) => method === 'PATCH'))).toEqual({
        type: 'note',
        confirm: { issuer: `Issuer ${MARKUP}` },
        core: { reference: null, amount: { amount: 13, currency: 'EUR' } },
      });
    });
  });

  it('says what lowers the confidence, what was left out, and what submitting sends', async () => {
    const document = {
      ...FLAGGED_DOCUMENT,
      review: {
        ...FLAGGED_DOCUMENT.review,
        reasons: ['low_confidence', 'rejected_values'],
        rejected_values: 1,
        rejections: [{ section: 'core', name: 'due_date', reason: 'quote_not_found', count: 1 }],
        type: { ...FLAGGED_DOCUMENT.review.type, confidence: 0.5 },
        values: [reviewed('reference', 'core', true), reviewed('amount', 'core', true)],
      },
    };
    const note = {
      slug: 'note',
      aliases: [],
      description: 'A short synthetic note.',
      parent_slug: null,
      version: 1,
      status: 'stable',
      fields: {},
      document_count: 1,
    };
    const server = fakeServer((request) => {
      if (request.path.startsWith('/types')) return json({ types: [note] });
      return request.path.startsWith('/documents/doc_01FLAGGED') ? json(document) : undefined;
    });
    renderApp('/documents/doc_01FLAGGED', server.fetch);
    const user = userEvent.setup();
    expect(
      await screen.findByText(
        'Least sure: the type (confidence 50%), Reference (confidence 40%), Amount (confidence 40%).',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Due date: the passage the model quoted is on no page of the text.'),
    ).toBeInTheDocument();
    expect(await screen.findByText('A short synthetic note.')).toBeInTheDocument();
    expect(screen.getAllByText('(common value, text)')).toHaveLength(1);
    expect(screen.getAllByRole('link', { name: 'page 2' })[0]).toHaveAttribute(
      'href',
      '/documents/doc_01FLAGGED/file#page=2',
    );
    expect(
      screen.getByText('Submitting keeps the type note and accepts 2 values.'),
    ).toBeInTheDocument();
    const reference = screen.getByRole('group', { name: 'Decision for Reference' });
    await user.click(within(reference).getByRole('button', { name: 'Reject' }));
    expect(
      screen.getByText('Submitting keeps the type note, accepts 1 value and clears 1 value.'),
    ).toBeInTheDocument();
  });

  it('resets every decision with Set all to Accept', async () => {
    const server = serve();
    renderApp('/documents/doc_01FLAGGED', server.fetch);
    const user = userEvent.setup();
    const reference = await screen.findByRole('group', { name: 'Decision for Reference' });
    await user.click(within(reference).getByRole('button', { name: 'Reject' }));
    await user.click(screen.getByRole('button', { name: 'Set all to Accept' }));
    expect(within(reference).getByRole('button', { name: 'Accept' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await user.click(screen.getByRole('button', { name: 'Submit review' }));
    await waitFor(() => {
      expect(jsonBody(server.requests.find(({ method }) => method === 'PATCH'))).toEqual({
        type: 'note',
        confirm: {
          issuer: `Issuer ${MARKUP}`,
          reference: 'SYN-1',
          amount: { amount: 12, currency: 'EUR' },
        },
      });
    });
  });

  it('leaves the fields out of a review that changes the type', async () => {
    const document = {
      ...FLAGGED_DOCUMENT,
      review: {
        ...FLAGGED_DOCUMENT.review,
        values: [reviewed('reference', 'core', true), reviewed('note', 'fields', true)],
      },
    };
    const types = {
      types: [
        {
          slug: 'invoice',
          aliases: [],
          description: 'A request for payment.',
          parent_slug: null,
          version: 1,
          status: 'stable',
          fields: {},
          document_count: 0,
        },
      ],
    };
    const server = fakeServer((request) => {
      if (request.path.startsWith('/types')) return json(types);
      return request.path.startsWith('/documents/doc_01FLAGGED') ? json(document) : undefined;
    });
    renderApp('/documents/doc_01FLAGGED', server.fetch);
    const user = userEvent.setup();
    const typeDecision = await screen.findByRole('group', { name: 'Decision for the type' });
    await user.click(within(typeDecision).getByRole('button', { name: 'Change' }));
    await user.click(screen.getByRole('combobox', { name: 'Type' }));
    await user.click(await screen.findByRole('option', { name: /^invoice/ }));
    expect(screen.getByText('Will be extracted again for the new type.')).toBeInTheDocument();
    const note = screen.getByRole('group', { name: 'Decision for Note' });
    expect(within(note).getByRole('button', { name: 'Accept' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Submit review' }));
    await waitFor(() => {
      expect(jsonBody(server.requests.find(({ method }) => method === 'PATCH'))).toEqual({
        type: 'invoice',
        confirm: { reference: 'SYN-1' },
      });
    });
  });

  it('lists what the server refused in the review', async () => {
    const server = fakeServer((request) => {
      if (request.method === 'PATCH') {
        return errorBody(400, 'invalid_correction', 'The correction was refused.', {
          errors: [{ code: 'unknown_field', message: 'There is no value "issuer" to confirm.' }],
        });
      }
      return request.path.startsWith('/documents/doc_01FLAGGED')
        ? json(FLAGGED_DOCUMENT)
        : undefined;
    });
    renderApp('/documents/doc_01FLAGGED', server.fetch);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Submit review' }));
    expect(await screen.findByText('The correction was not saved')).toBeInTheDocument();
    expect(screen.getByText('There is no value "issuer" to confirm.')).toBeInTheDocument();
    // Any other refusal leaves the document as it was read, and the card as it is.
    const documentReads = server.requests.filter(
      ({ method, path }) => method === 'GET' && path.startsWith('/documents/doc_01FLAGGED'),
    );
    expect(documentReads).toHaveLength(1);
    expect(screen.queryByText(/The document changed since it was read/)).not.toBeInTheDocument();
  });

  it('reads the document again when a confirmed value changed since it was read', async () => {
    const reads = { count: 0 };
    const server = fakeServer((request) => {
      if (request.method === 'PATCH') {
        return errorBody(400, 'invalid_correction', 'The correction was refused.', {
          errors: [
            {
              code: 'value_changed',
              message: 'The value of "issuer" is no longer the one confirmed.',
            },
          ],
        });
      }
      if (!request.path.startsWith('/documents/doc_01FLAGGED')) return undefined;
      reads.count += 1;
      return json(
        reads.count === 1
          ? FLAGGED_DOCUMENT
          : {
              ...FLAGGED_DOCUMENT,
              core: { ...FLAGGED_DOCUMENT.core, issuer: 'Issuer read again' },
              updated_at: '2026-11-15T11:00:00.000Z',
            },
      );
    });
    renderApp('/documents/doc_01FLAGGED', server.fetch);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Submit review' }));
    expect(
      await screen.findByText(
        'The document changed since it was read. Its values were read again: review them again.',
      ),
    ).toBeInTheDocument();
    expect((await screen.findAllByText('Issuer read again')).length).toBeGreaterThan(0);
  });

  describe('after a new analysis of the type is asked for', () => {
    const classified = (outcome: 'succeeded' | 'failed') => ({
      id: `evt_${outcome}`,
      occurred_at: '2026-11-15T10:05:00.000Z',
      stage: 'classification',
      outcome,
      status: 'needs_review',
      attempt: outcome === 'failed' ? 3 : null,
      max_attempts: outcome === 'failed' ? 3 : null,
      error_code: outcome === 'failed' ? 'model_provider_failed' : null,
      error_name: null,
      http_status: null,
      provider_code: null,
      retryable: outcome === 'failed' ? false : null,
      model: 'synthetic-model',
      details: {},
    });

    const isReclassify = (request: { readonly method: string; readonly path: string }) =>
      request.method === 'POST' && request.path === '/documents/doc_01FLAGGED/reclassify';

    // The flagged document until the reanalysis is asked for, then pending for the read that
    // follows the request, then, from the next read, as the job left it with its events.
    const serveReanalysis = (ended: { readonly document: unknown; readonly events: unknown[] }) => {
      const job = { asked: false, pendingReads: 0 };
      const done = () => job.pendingReads > 1;
      return fakeServer((request) => {
        if (isReclassify(request)) {
          job.asked = true;
          return json({ ...FLAGGED_DOCUMENT, analysis_pending: true }, 202);
        }
        if (request.path === '/documents/doc_01FLAGGED/events') {
          return json({ events: done() ? ended.events : [] });
        }
        if (!request.path.startsWith('/documents/doc_01FLAGGED')) return undefined;
        if (!job.asked) return json(FLAGGED_DOCUMENT);
        job.pendingReads += 1;
        return done()
          ? json(ended.document)
          : json({ ...FLAGGED_DOCUMENT, analysis_pending: true });
      });
    };

    // The page reads the document again on a timer while the analysis is pending: the clock is
    // moved, not waited for.
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    const fakeClockUser = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

    const askAgain = async (hint: string): Promise<void> => {
      const user = fakeClockUser();
      const typeDecision = await screen.findByRole('group', { name: 'Decision for the type' });
      await user.click(within(typeDecision).getByRole('button', { name: 'Analyse again' }));
      await user.type(screen.getByLabelText('What the document is (optional)'), hint);
      await user.click(screen.getByRole('button', { name: 'Analyse the type again' }));
    };

    it('asks the model for the type again from the review, then follows the analysis to its end', async () => {
      const server = serveReanalysis({
        document: {
          ...FLAGGED_DOCUMENT,
          status: 'indexed',
          type: 'water_bill',
          updated_at: '2026-11-15T11:00:00.000Z',
        },
        events: [classified('succeeded')],
      });
      renderApp('/documents/doc_01FLAGGED', server.fetch);
      const user = fakeClockUser();
      const typeDecision = await screen.findByRole('group', { name: 'Decision for the type' });
      await user.click(within(typeDecision).getByRole('button', { name: 'Analyse again' }));
      expect(screen.getAllByText('Will be read again once the type is analysed.')).toHaveLength(3);
      const issuer = screen.getByRole('group', { name: 'Decision for Issuer' });
      expect(within(issuer).getByRole('button', { name: 'Accept' })).toBeDisabled();
      await user.type(screen.getByLabelText('What the document is (optional)'), ' A water bill ');
      await user.click(screen.getByRole('button', { name: 'Analyse the type again' }));
      expect(await screen.findByText('The document is being analysed again')).toBeInTheDocument();
      expect(jsonBody(server.requests.find(isReclassify))).toEqual({ hint: 'A water bill' });
      expect(server.requests.some(({ method }) => method === 'PATCH')).toBe(false);
      expect(screen.queryByText('To review')).toBeNull();
      await vi.advanceTimersByTimeAsync(POLL_MILLISECONDS);
      expect(
        await screen.findByText('The document was analysed again: its type is water_bill.'),
      ).toBeInTheDocument();
      expect(screen.queryByText('The document is being analysed again')).toBeNull();
    });

    it('says so when the new analysis failed, and gives the review back', async () => {
      const server = serveReanalysis({
        document: { ...FLAGGED_DOCUMENT, updated_at: '2026-11-15T11:00:00.000Z' },
        events: [classified('failed')],
      });
      renderApp('/documents/doc_01FLAGGED', server.fetch);
      await askAgain('A water bill');
      await vi.advanceTimersByTimeAsync(POLL_MILLISECONDS);
      expect(
        await screen.findByText(
          'The new analysis failed (model_provider_failed): the document is as it was.',
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText('The document was analysed again: its type is note.')).toBeNull();
      expect(screen.getByText('To review')).toBeInTheDocument();
    });

    it('says nothing was done when the jobs logged nothing', async () => {
      const server = serveReanalysis({ document: FLAGGED_DOCUMENT, events: [] });
      renderApp('/documents/doc_01FLAGGED', server.fetch);
      await askAgain('A water bill');
      await vi.advanceTimersByTimeAsync(POLL_MILLISECONDS);
      expect(
        await screen.findByText(
          'The document changed before it could be analysed again: nothing was done.',
        ),
      ).toBeInTheDocument();
    });
  });
});
