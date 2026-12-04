export const DOCUMENT_STATUSES = [
  'received',
  'extracted',
  'classified',
  'indexed',
  'failed',
  'needs_review',
  // A tombstone: the row keeps the hash of a deleted file and nothing of its content.
  'deleted',
] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export const TOMBSTONE_STATUS = 'deleted' satisfies DocumentStatus;

/** False for the tombstone of a deleted document, which is not a document any more. */
export const isLiveStatus = (status: DocumentStatus): boolean => status !== TOMBSTONE_STATUS;

// A document still on its way through the pipeline.
export const IN_PROGRESS_STATUSES = [
  'received',
  'extracted',
  'classified',
] as const satisfies readonly DocumentStatus[];

/** Indexed and queryable; `needs_review` is also flagged for a person to look at. */
export const SETTLED_STATUSES: readonly DocumentStatus[] = ['indexed', 'needs_review'];

// What `documents.error` says when the job of a document ended for good without its work:
// the worker stopped during the last attempt, the handler failed in a way it could not
// give a code for, a re-extraction never succeeded, or a person cancelled the processing
// while it was queued.
export const DOCUMENT_JOB_FAILURE_CODES = {
  stale: 'processing_abandoned',
  error: 'processing_failed',
  reextraction: 'reextraction_failed',
  cancelled: 'processing_cancelled',
} as const;

// How a document got its type: an offered type the model chose, a type it created, or no
// type at all, when the new type it proposed could not be created. `fallback`, the
// closest candidate given in that case, is no longer assigned; documents classified
// before keep it.
export const CLASSIFICATION_OUTCOMES = ['existing', 'new', 'fallback', 'untyped'] as const;
export type ClassificationOutcome = (typeof CLASSIFICATION_OUTCOMES)[number];

// Why the new type the model proposed was not created: the document is private and the
// embedder outside the installation; the registry refused the proposal twice (naming,
// fields, hierarchy); or it named the type a person rejected. `quota_exceeded`, the daily
// quota of new types that was removed, is no longer assigned; documents classified
// before keep it.
export const TYPE_REFUSALS = [
  'quota_exceeded',
  'private_document',
  'invalid_proposal',
  'rejected_type',
] as const;
export type TypeRefusal = (typeof TYPE_REFUSALS)[number];

// Why a settled document is flagged for review: its confidence is below the threshold,
// or unknown until the extraction its new type owes; it got the closest type, or none;
// its last re-extraction never succeeded; or it was flagged at settlement by a rule or a
// threshold that no longer flags it. `rejected_values` tells that the model returned
// values that were dropped, which weighs on the confidence.
// The reasons of the flag that come from how the type was decided: those a
// reclassification can clear.
export const TYPE_REVIEW_REASONS = ['type_fallback', 'type_untyped'] as const;
export type TypeReviewReason = (typeof TYPE_REVIEW_REASONS)[number];

export const REVIEW_REASONS = [
  'low_confidence',
  'type_pending_extraction',
  ...TYPE_REVIEW_REASONS,
  'reextraction_failed',
  'flagged_at_settlement',
  'rejected_values',
] as const;
export type ReviewReason = (typeof REVIEW_REASONS)[number];

// Where a value of a document is: the common core, or the fields of its type.
export const VALUE_SECTIONS = ['core', 'fields'] as const;
export type ValueSection = (typeof VALUE_SECTIONS)[number];

// Where a value the model returned and the extraction dropped was: a section of values,
// whose entries have a name, or a part of the knowledge of the document, whose do not.
export const REJECTION_SECTIONS = [
  'core',
  'fields',
  'extra',
  'facts',
  'subjects',
  'notice_period',
] as const;
export type RejectionSection = (typeof REJECTION_SECTIONS)[number];

// Why the extraction dropped a value the model returned: not the shape of a value with
// its page, quote and confidence; a quote found on no page; a quote that does not state
// the value; a value the registry refuses; an `extra` key that could never be a field
// name, or that names a field of the type the model filled as well; over the limit of
// keys, facts or subjects; an entity name that resolves to no entity; an identifier
// masking cannot keep; an identifier of a subject the text does not write.
export const REJECTION_REASONS = [
  'malformed',
  'quote_not_found',
  'quote_not_stating_value',
  'invalid_value',
  'invalid_key',
  'duplicate_of_field',
  'over_limit',
  'unresolved_entity',
  'sensitive_identifier',
  'identifier_not_in_text',
] as const;
export type RejectionReason = (typeof REJECTION_REASONS)[number];

// Where the text of one page comes from: the file itself, or the vision model.
export const PAGE_TEXT_METHODS = ['native', 'vision'] as const;
export type PageTextMethod = (typeof PAGE_TEXT_METHODS)[number];

// For a whole document, `mixed` when its pages do not all share one method.
export const TEXT_EXTRACTION_METHODS = [...PAGE_TEXT_METHODS, 'mixed'] as const;
export type TextExtractionMethod = (typeof TEXT_EXTRACTION_METHODS)[number];

// The part of the processing an event of the log of a document is about. A
// re-indexing is an `indexing`; a re-extraction has its own stage, since it runs on a
// document already indexed.
export const PROCESSING_STAGES = [
  'text',
  'classification',
  'extraction',
  'reextraction',
  'indexing',
] as const;
export type ProcessingStage = (typeof PROCESSING_STAGES)[number];

// `retrying`: the attempt failed and its job runs again. `failed`: it will not.
export const PROCESSING_OUTCOMES = ['succeeded', 'retrying', 'failed'] as const;
export type ProcessingOutcome = (typeof PROCESSING_OUTCOMES)[number];

// `connector`: an ingestion source configured in the web UI; `document_origins` says which.
export const DOCUMENT_SOURCES = ['watch', 'api', 'mcp', 'connector'] as const;
export type DocumentSource = (typeof DOCUMENT_SOURCES)[number];

// The protocols an ingestion source reads from. A `gdrive` source keeps its files by
// reference: Drive holds the bytes, Liasse their text and knowledge.
export const SOURCE_KINDS = ['imap', 'gdrive'] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

// How a consent at Google ended, as the browser comes back to the web UI: the source got
// its authorization, the person declined, the answer did not belong to this session or
// came too late, Google refused the code, or the person unticked the read access to Drive.
export const GOOGLE_CONSENT_OUTCOMES = [
  'connected',
  'denied',
  'invalid',
  'refused',
  'missing_scope',
] as const;
export type GoogleConsentOutcome = (typeof GOOGLE_CONSENT_OUTCOMES)[number];

// How the IMAP connection is secured: TLS from the first byte, STARTTLS required on a plain
// connection, or none (the password crosses the network in clear).
export const IMAP_SECURITY_MODES = ['tls', 'starttls', 'none'] as const;
export type ImapSecurity = (typeof IMAP_SECURITY_MODES)[number];

// What ended the last run of a source early: its credentials were refused (polling stops
// until a person acts), or a failure that the next attempt may not meet.
export const SOURCE_ERROR_KINDS = ['credentials', 'transient'] as const;
export type SourceErrorKind = (typeof SOURCE_ERROR_KINDS)[number];

export const DOCUMENT_STATES = ['current', 'superseded', 'terminated'] as const;
export type DocumentState = (typeof DOCUMENT_STATES)[number];

export const TYPE_STATUSES = ['provisional', 'stable', 'merged'] as const;
export type TypeStatus = (typeof TYPE_STATUSES)[number];

export const CHANGE_KINDS = [
  'merge',
  'promote_field',
  'stabilize',
  'split',
  'rename',
  'merge_entity',
  'merge_subject',
  'remove_field',
] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number];

export const CHANGE_STATUSES = ['pending', 'applied', 'rejected'] as const;
export type ChangeStatus = (typeof CHANGE_STATUSES)[number];

export const JOB_STATUSES = ['queued', 'running', 'succeeded', 'failed'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

// The statuses of a job that has not finished: a document whose job is in one of them is
// still on its way.
export const UNFINISHED_JOB_STATUSES = [
  'queued',
  'running',
] as const satisfies readonly JobStatus[];
export type UnfinishedJobStatus = (typeof UNFINISHED_JOB_STATUSES)[number];

// The statuses the job listing shows: a job that succeeded is done with, and only its
// count is kept in the stats.
export const LISTED_JOB_STATUSES = [
  ...UNFINISHED_JOB_STATUSES,
  'failed',
] as const satisfies readonly JobStatus[];
export type ListedJobStatus = (typeof LISTED_JOB_STATUSES)[number];

// What a queued job waits for. `worker`: it is due, and waits for a worker to be free.
// `delay`: it is not due before its `run_after`, the backoff after an attempt that failed
// or the deferral of a worker whose settings are older than the job.
export const JOB_WAITS = ['worker', 'delay'] as const;
export type JobWait = (typeof JOB_WAITS)[number];

export const CONSOLIDATION_TRIGGERS = ['nightly', 'batch', 'manual'] as const;
export type ConsolidationTrigger = (typeof CONSOLIDATION_TRIGGERS)[number];

export const ENTITY_KINDS = ['org', 'person'] as const;
export type EntityKind = (typeof ENTITY_KINDS)[number];

// The rule of entity resolution that attached a mention, in the order they are tried.
export const ENTITY_MATCH_RULES = [
  'identifier',
  'name',
  'alias',
  'similarity',
  'arbitration',
  'created',
] as const;
export type EntityMatchRule = (typeof ENTITY_MATCH_RULES)[number];

export const ENTITY_IDENTIFIER_TYPES = [
  'company_id',
  'vat_number',
  'customer_number',
  'iban',
  'card_number',
  'other',
] as const;
export type EntityIdentifierType = (typeof ENTITY_IDENTIFIER_TYPES)[number];

export const KEY_DATE_KINDS = [
  'due',
  'expiry',
  'renewal',
  'notice_deadline',
  'effective',
  'event',
] as const;
export type KeyDateKind = (typeof KEY_DATE_KINDS)[number];

export const LINK_KINDS = [
  'supersedes',
  'amends',
  'terminates',
  'pays',
  'replies_to',
  'attachment_of',
] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

export const GRAPH_NODE_KINDS = ['document', 'type', 'subject', 'entity'] as const;
export type GraphNodeKind = (typeof GRAPH_NODE_KINDS)[number];

// An edge of the graph is a link between two documents, or one of these: a document of a
// type, a type under its parent, a document about a subject, a document naming an entity.
export const GRAPH_MEMBERSHIP_KINDS = ['typed_as', 'child_of', 'about', 'names'] as const;
export const GRAPH_EDGE_KINDS = [...LINK_KINDS, ...GRAPH_MEMBERSHIP_KINDS] as const;
export type GraphEdgeKind = (typeof GRAPH_EDGE_KINDS)[number];

export const SUBJECT_KINDS = [
  'property',
  'vehicle',
  'contract',
  'employment',
  'account',
  'dependent',
] as const;
export type SubjectKind = (typeof SUBJECT_KINDS)[number];

// What identifies a subject. A plate, a vehicle identification number, an IBAN and a card
// number name one subject whoever writes them. A contract number is scoped to its issuer,
// and an address is only as precise as the document that writes it.
export const SUBJECT_IDENTIFIER_TYPES = [
  'license_plate',
  'vin',
  'contract_number',
  'address',
  'iban',
  'card_number',
] as const;
export type SubjectIdentifierType = (typeof SUBJECT_IDENTIFIER_TYPES)[number];

export const NOTICE_PERIOD_UNITS = ['days', 'weeks', 'months'] as const;
export type NoticePeriodUnit = (typeof NOTICE_PERIOD_UNITS)[number];

export const STORAGE_DRIVERS = ['fs', 's3'] as const;
export type StorageDriver = (typeof STORAGE_DRIVERS)[number];

export const LLM_PROVIDERS = [
  'anthropic',
  'openai',
  'mistral',
  'gemini',
  'ollama',
  'openai-compatible',
] as const;
export type LlmProvider = (typeof LLM_PROVIDERS)[number];

export const EMBEDDING_PROVIDERS = [
  'local',
  'openai',
  'mistral',
  'gemini',
  'ollama',
  'openai-compatible',
] as const;
export type EmbeddingProvider = (typeof EMBEDDING_PROVIDERS)[number];

// The languages type slugs and field names may be generated in. Each one needs its table
// of date words in the registry naming rules, which the compiler checks.
export const SCHEMA_LANGUAGES = ['en', 'fr', 'de', 'es', 'it'] as const;
export type SchemaLanguage = (typeof SCHEMA_LANGUAGES)[number];

export const AUTO_APPLY_MODES = ['none', 'safe', 'all'] as const;
export type AutoApplyMode = (typeof AUTO_APPLY_MODES)[number];

// What the settings say of a key they never show: stored, absent, or stored under another
// AUTH_SECRET, so that it no longer decrypts and must be replaced or cleared.
export const SECRET_STATES = ['set', 'unset', 'unreadable'] as const;
export type SecretState = (typeof SECRET_STATES)[number];

export const SUPPORTED_MIMES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/heic',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'message/rfc822',
] as const;
export type SupportedMime = (typeof SUPPORTED_MIMES)[number];
