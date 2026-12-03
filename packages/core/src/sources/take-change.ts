import type { Database } from '../db/client.ts';
import type { DeleteDocumentDeps } from '../ingest/delete-document.ts';
import { FileTooLargeError, IngestError } from '../ingest/errors.ts';
import { ingestFile } from '../ingest/ingest-file.ts';
import { cleanFilename } from '../ingest/untrusted-text.ts';
import type { Storage } from '../storage/port.ts';
import { type SourceChange, type SourceItem, SourceItemError } from './connector.ts';
import { markOriginsRemoved, markSupersededOrigins, recordOrigin } from './origins.ts';
import { type ItemOutcome, summaryMessage } from './run-summary.ts';
import type { StoredSource } from './store.ts';
import { replaceOlderVersions } from './versions.ts';

export interface TakeChangeDeps {
  readonly db: Database;
  readonly storage: Storage;
  /** In bytes; `max_file_size` of the settings. */
  readonly maxFileSize: number;
  /** What a deletion of a replaced version runs in its transaction, as any deletion does. */
  readonly onDocumentDeleted?: DeleteDocumentDeps['onDeleted'];
}

// An item refused for what it is: the cursor moves past it, and no later run takes it.
const takeItem = async (
  { db, storage, maxFileSize, onDocumentDeleted }: TakeChangeDeps,
  source: StoredSource,
  item: SourceItem,
): Promise<ItemOutcome> => {
  const skipped = (reason: string): ItemOutcome => ({
    kind: 'skipped',
    item: {
      external_id: item.externalId,
      name: cleanFilename(item.name),
      reason: summaryMessage(reason),
    },
  });
  if (item.size !== undefined && item.size > maxFileSize) {
    return skipped(new FileTooLargeError(maxFileSize).message);
  }
  try {
    const { reference } = item;
    const origin = {
      sourceId: source.id,
      externalId: item.externalId,
      name: item.name,
      checksum: reference?.checksum ?? null,
      config: source.config,
    };
    const result = await ingestFile(
      { db, storage, maxFileSize },
      {
        stream: await item.open(),
        filename: item.name,
        source: 'connector',
        hint: source.hint ?? undefined,
        private: source.private,
        byReference: reference !== undefined,
        onIngested: (tx, ingested) => recordOrigin(tx, origin, ingested),
      },
    );
    const replaced =
      reference === undefined
        ? 0
        : await replaceOlderVersions(
            onDocumentDeleted === undefined ? { db } : { db, onDeleted: onDocumentDeleted },
            source.id,
            item.externalId,
            result.id,
          );
    return { kind: result.duplicate ? 'duplicate' : 'ingested', replaced };
  } catch (error) {
    if (error instanceof IngestError || error instanceof SourceItemError) {
      return skipped(error.message);
    }
    throw error;
  }
};

// The version an item skipped holds is the one at the source: an earlier one is gone.
const takeOrSupersede = async (
  deps: TakeChangeDeps,
  source: StoredSource,
  item: SourceItem,
): Promise<readonly ItemOutcome[]> => {
  const outcome = await takeItem(deps, source, item);
  if (outcome.kind !== 'skipped') return [outcome];
  const version = { externalId: item.externalId, checksum: item.reference?.checksum ?? null };
  const count = await markSupersededOrigins(deps.db, source.id, version);
  return [outcome, { kind: 'removed', count }];
};

/** What one change of a listing does to the documents and origins of its source. */
export const takeChange = async (
  deps: TakeChangeDeps,
  source: StoredSource,
  change: SourceChange,
): Promise<readonly ItemOutcome[]> => {
  if (change.item !== undefined) return takeOrSupersede(deps, source, change.item);
  if (change.removed !== undefined) {
    return [
      { kind: 'removed', count: await markOriginsRemoved(deps.db, source.id, change.removed) },
    ];
  }
  if (change.superseded !== undefined) {
    const count = await markSupersededOrigins(deps.db, source.id, change.superseded);
    return [{ kind: 'removed', count }];
  }
  return [];
};
