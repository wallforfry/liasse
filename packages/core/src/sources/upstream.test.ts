import { describe, expect, it } from 'vitest';

import { SourceUnavailableError } from './connector.ts';
import { readUpstream } from './upstream.ts';

const rejectedOnAbort = (signal: AbortSignal, failure: Error) => (): Promise<never> =>
  new Promise((_, reject) => {
    signal.addEventListener('abort', () => {
      reject(failure);
    });
  });

describe('readUpstream', () => {
  it('answers unavailable when its own bound ends the read', async () => {
    const bound = new AbortController();
    const read = readUpstream(
      'X',
      rejectedOnAbort(bound.signal, new Error('aborted')),
      bound.signal,
      undefined,
    );
    bound.abort();
    await expect(read).rejects.toBeInstanceOf(SourceUnavailableError);
  });

  it('passes the rejection on when the caller aborted', async () => {
    const caller = new AbortController();
    const failure = new Error('caller left');
    const read = readUpstream(
      'X',
      rejectedOnAbort(caller.signal, failure),
      caller.signal,
      caller.signal,
    );
    caller.abort();
    await expect(read).rejects.toBe(failure);
  });

  it('passes the rejection on when nothing aborted', async () => {
    const failure = new Error('reset');
    await expect(
      readUpstream('X', () => Promise.reject(failure), new AbortController().signal, undefined),
    ).rejects.toBe(failure);
  });
});
