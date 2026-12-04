import type { GdriveSourceConfig, ImapSourceConfig } from '@liasse/contract';
import type { SourceKind } from '@liasse/contract/domain';
import type { JsonObject } from '../db/columns.ts';

/** One file a source holds, not downloaded yet. */
export interface SourceItem {
  /** What the source calls the item, unique within the source. */
  readonly externalId: string;
  /** A file name for the document: untrusted text. */
  readonly name: string;
  /** In bytes, when the source tells it before the download: a larger item is not opened. */
  readonly size?: number | undefined;
  /** The bytes of the item. Called at most once, before the next change is asked for. */
  readonly open: () => Promise<AsyncIterable<Uint8Array>>;
  /**
   * Set when the source keeps the file: Liasse reads the bytes for their hash, type and
   * text and never stores them. `checksum` is what the source says of those bytes; a later
   * read compares it first, and an item of the same id with another checksum is a new
   * version, which replaces the document of the old one.
   */
  readonly reference?: { readonly checksum: string };
}

/** The bytes a source holds for an item: `checksum` as `reference` would give it, or null. */
export interface SourceVersion {
  readonly externalId: string;
  readonly checksum: string | null;
}

/**
 * A step of a listing. Once its item, its removal or its superseded version, if any, is
 * handled, a run stores `cursor` and the next run starts after it. A change with none of
 * them moves the cursor past what the connector left out, such as messages without an
 * attachment.
 */
export type SourceChange =
  | {
      readonly cursor: JsonObject;
      readonly item?: SourceItem;
      readonly removed?: never;
      readonly superseded?: never;
    }
  | {
      readonly cursor: JsonObject;
      /** The external id of an item the source no longer holds where it was read from. */
      readonly removed: string;
      readonly item?: never;
      readonly superseded?: never;
    }
  | {
      readonly cursor: JsonObject;
      /**
       * An item the source holds in a version it does not hand over, such as a file of a
       * type never taken: what was read of other bytes under its id is no longer there.
       */
      readonly superseded: SourceVersion;
      readonly item?: never;
      readonly removed?: never;
    };

/** A file kept at its source, as an origin of its document recorded it. */
export interface SourceFileRef {
  readonly externalId: string;
  readonly checksum: string | null;
}

/** An open connection to a source, used by one run at a time. */
export interface SourceSession {
  /**
   * What the source holds after `cursor`, oldest first. A cursor of another shape, or
   * null, starts from the beginning the configuration names.
   */
  readonly changes: (cursor: JsonObject | null) => AsyncIterable<SourceChange>;
  readonly close: () => Promise<void>;
}

/**
 * The protocol of one kind of source. Any error other than the two below is transient:
 * the next attempt may not meet it.
 */
export interface SourceConnector<Config> {
  /** Rejects with `SourceCredentialsError` when the source refuses the credentials. */
  readonly connect: (
    config: Config,
    secret: string | undefined,
    signal: AbortSignal,
  ) => Promise<SourceSession>;
  /**
   * For a kind whose files stay at the source: the bytes of one, once the source confirmed
   * that it still holds them with the recorded checksum. Rejects with
   * `SourceFileChangedError` or `SourceFileUnavailableError` of `@liasse/core/ingest`, or
   * with `SourceCredentialsError`.
   */
  readonly openFile?: (
    config: Config,
    secret: string | undefined,
    file: SourceFileRef,
    signal?: AbortSignal,
  ) => Promise<AsyncIterable<Uint8Array>>;
  /** Tells the source that the credentials will not be used again, as a revocation does. */
  readonly forget?: (secret: string, signal: AbortSignal) => Promise<void>;
}

/** The configuration of each kind, as its schema in `@liasse/contract` outputs it. */
export interface SourceConfigs {
  readonly imap: ImapSourceConfig;
  readonly gdrive: GdriveSourceConfig;
}

export type SourceConnectors = {
  readonly [Kind in SourceKind]: SourceConnector<SourceConfigs[Kind]>;
};

/** The source refused the credentials: polling stops until a person saves the source. */
export class SourceCredentialsError extends Error {
  override readonly name = 'SourceCredentialsError';
}

/**
 * The source failed or did not answer in time, which says nothing of the credentials or
 * of a file: a later attempt may succeed.
 */
export class SourceUnavailableError extends Error {
  override readonly name = 'SourceUnavailableError';
}

/** One item cannot be read, and reading it again would not help: it is skipped. */
export class SourceItemError extends Error {
  override readonly name = 'SourceItemError';
}
