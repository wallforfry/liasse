import { SourceUnavailableError } from './connector.ts';

/**
 * `fetch` to a service a source depends on, named `service` in messages. A request that
 * fails before any answer, on the network or once `init.signal` ends it, rejects with
 * `SourceUnavailableError`; when `caller` aborted, the caller stopped waiting, and the
 * rejection of `fetch` is passed on as it is.
 */
export const fetchUpstream = async (
  service: string,
  url: URL | string,
  init: RequestInit,
  caller: AbortSignal | undefined,
): Promise<Response> => {
  try {
    return await fetch(url, init);
  } catch (error) {
    if (caller?.aborted === true) throw error;
    throw new SourceUnavailableError(`${service} did not answer.`, { cause: error });
  }
};

/**
 * What `read` takes from a service, such as an access token or the body of an answer,
 * while `signal`, the caller's own bounded by ours, lasts. Our bound running out rejects
 * with `SourceUnavailableError`; any other rejection, an abort of `caller` included, is
 * passed on as it is.
 */
export const readUpstream = async <Value>(
  service: string,
  read: () => Promise<Value>,
  signal: AbortSignal,
  caller: AbortSignal | undefined,
): Promise<Value> => {
  try {
    return await read();
  } catch (error) {
    if (!signal.aborted || caller?.aborted === true) throw error;
    throw new SourceUnavailableError(`${service} did not answer in time.`, { cause: error });
  }
};
