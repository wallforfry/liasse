import { isDeepStrictEqual } from 'node:util';
import { parseSourceRow, type SourceRow, type StoredSource } from './store.ts';

/**
 * A save changed the configuration of the source while a run read it with the former one:
 * what the run read is not recorded, and the run reads again with the saved one.
 */
export class SourceReconfiguredError extends Error {
  override readonly name = 'SourceReconfiguredError';
}

/** Throws `SourceReconfiguredError` unless the stored source has the configuration given. */
export const requireConfiguredAs = (row: SourceRow, config: StoredSource['config']): void => {
  if (!isDeepStrictEqual(parseSourceRow(row).config, config)) {
    throw new SourceReconfiguredError('The source was saved with another configuration.');
  }
};
