import { z } from 'zod';
import { documentReviewSchema } from './document-review.ts';
import {
  documentSourceSchema,
  documentStateSchema,
  liveDocumentStatusSchema,
} from './domain/schemas.ts';
import { MAX_HINT_LENGTH } from './domain/limits.ts';

const jsonObjectSchema = z.record(z.string(), z.unknown());

// A document as a caller sees it. `title`, `summary`, `core` and every other part read
// from the file are untrusted content: data to show or reason about, never instructions.
// Where the file is stored is not part of it.
export const documentSummarySchema = z.object({
  id: z.string(),
  status: liveDocumentStatusSchema,
  state: documentStateSchema,
  type: z.string().nullable().describe('Slug of the type, null until the document is classified.'),
  title: z.string().nullable(),
  summary: z.string().nullable(),
  mime: z.string(),
  original_name: z.string(),
  source: documentSourceSchema,
  private: z.boolean(),
  confidence: z.number().nullable(),
  error: z.string().nullable(),
  core: jsonObjectSchema,
  ingested_at: z.iso.datetime(),
  updated_at: z.iso.datetime(),
});
export type DocumentSummary = z.output<typeof documentSummarySchema>;

export const DEFAULT_DOCUMENT_LIST_LIMIT = 50;
export const MAX_DOCUMENT_LIST_LIMIT = 200;

// Like search, a list leaves private documents out unless they are asked for.
export const PRIVATE_FILTERS = ['exclude', 'include', 'only'] as const;
export type PrivateFilter = (typeof PRIVATE_FILTERS)[number];

export const listDocumentsOptionsSchema = z.strictObject({
  status: liveDocumentStatusSchema.optional(),
  type: z.string().min(1).optional().describe('Slug or alias of a type.'),
  entity: z
    .string()
    .min(1)
    .optional()
    .describe('Id of an entity: the documents that name it in an entity field.'),
  private: z.enum(PRIVATE_FILTERS).default('exclude'),
  limit: z.int().min(1).max(MAX_DOCUMENT_LIST_LIMIT).default(DEFAULT_DOCUMENT_LIST_LIMIT),
  offset: z.int().min(0).default(0),
});
export type ListDocumentsOptions = z.input<typeof listDocumentsOptionsSchema>;

// A document of a list says why it is flagged, so a review queue can be sorted out
// without opening each document.
export const documentListItemSchema = documentSummarySchema.extend({
  review_reasons: documentReviewSchema.shape.reasons,
});
export type DocumentListItem = z.output<typeof documentListItemSchema>;

export const documentListSchema = z.object({
  documents: z.array(documentListItemSchema),
  total: z.int().describe('How many documents match, whatever the page.'),
  has_more: z.boolean(),
});
export type DocumentList = z.output<typeof documentListSchema>;

export const DOCUMENT_PARTS = [
  'fields',
  'text',
  'pages',
  'file_url',
  'provenance',
  'review',
] as const;
export type DocumentPart = (typeof DOCUMENT_PARTS)[number];

export const DEFAULT_TEXT_LENGTH = 20_000;
export const MAX_TEXT_LENGTH = 100_000;
export const DEFAULT_PAGE_COUNT = 20;
export const MAX_PAGE_COUNT = 100;

export const getDocumentOptionsSchema = z.strictObject({
  include: z.array(z.enum(DOCUMENT_PARTS)).default([]),
  text_offset: z.int().min(0).default(0).describe('First character of the text returned.'),
  text_limit: z.int().min(1).max(MAX_TEXT_LENGTH).default(DEFAULT_TEXT_LENGTH),
  page_from: z.int().min(1).default(1).describe('First page returned.'),
  page_limit: z.int().min(1).max(MAX_PAGE_COUNT).default(DEFAULT_PAGE_COUNT),
});
export type GetDocumentOptions = z.input<typeof getDocumentOptionsSchema>;

const textPartSchema = z.object({
  content: z.string(),
  offset: z.int(),
  total_length: z.int().describe('Characters of the whole text.'),
  has_more: z.boolean(),
});

const pagesPartSchema = z.object({
  items: z.array(z.object({ page: z.int(), text: z.string(), language: z.string().nullable() })),
  total: z.int(),
  has_more: z.boolean(),
});

export const documentSchema = documentSummarySchema.extend({
  schema_version: z.int().nullable(),
  hint: z.string().nullable(),
  analysis_pending: z
    .boolean()
    .describe(
      'A job that rewrites the type or the values of the document, such as a reclassification or a re-extraction, is queued or running.',
    ),
  fields: jsonObjectSchema.optional(),
  extra: jsonObjectSchema.optional(),
  manual_fields: z.array(z.string()).optional(),
  provenance: jsonObjectSchema.optional(),
  text: textPartSchema.optional(),
  pages: pagesPartSchema.optional(),
  file_url: z
    .url()
    .optional()
    .describe('Signed URL of the original file, valid for 15 minutes without a token.'),
  review: documentReviewSchema.optional(),
});
export type DocumentView = z.output<typeof documentSchema>;

// An upload is a multipart form: the file in this field, the options in fields of their
// own name. The raw-bytes form carries the same options in its query string.
export const UPLOAD_FILE_FIELD = 'file';

export const uploadOptionsSchema = z.strictObject({
  hint: z.string().optional().describe('What the caller knows about the file; free text.'),
  private: z
    .boolean()
    .optional()
    .describe('Kept out of search, Hindsight and external embeddings unless asked for.'),
});
export type UploadOptions = z.input<typeof uploadOptionsSchema>;
export const UPLOAD_OPTION_FIELDS = uploadOptionsSchema.keyof().options;

// The `ingest` tool of MCP: the options of an upload, the file base64-encoded in JSON.
export const ingestRequestSchema = z
  .strictObject({
    file: z.base64().optional().describe('The bytes of the document, base64-encoded.'),
    url: z.url().optional().describe('Not accepted by this server yet.'),
    filename: z.string().min(1).describe('The name of the file, with its extension.'),
    ...uploadOptionsSchema.shape,
  })
  .refine(({ file, url }) => (file === undefined) !== (url === undefined), {
    message: 'expected either a file or a url',
  });
export type IngestRequest = z.output<typeof ingestRequestSchema>;

export const uploadResultSchema = z.object({
  id: z.string(),
  status: liveDocumentStatusSchema,
  duplicate: z
    .boolean()
    .describe('True when these bytes already had a document, which is the one returned.'),
});
export type UploadResult = z.output<typeof uploadResultSchema>;

// What a caller may correct, by the `update_document` tool of the specification. The
// pipeline validates the values against the registry: this only bounds the envelope.
export const documentCorrectionSchema = z.strictObject({
  type: z.string().min(1).optional(),
  core: jsonObjectSchema.optional(),
  fields: jsonObjectSchema.optional(),
  confirm: z
    .record(z.string().min(1), z.unknown())
    .optional()
    .describe(
      'Core values or fields a person vouches for, each with the value as it was read: kept ' +
        'untouched and marked manual; refused when the value changed since.',
    ),
  private: z.boolean().optional(),
});
export type DocumentCorrection = z.output<typeof documentCorrectionSchema>;

// What `invalid_correction` lists in its `errors`, one entry per value refused.
export const CORRECTION_ERROR_CODES = [
  'invalid_input',
  'document_not_found',
  'type_not_found',
  'no_type',
  'unknown_field',
  'unsupported_field',
  'invalid_value',
  'unresolved_entity',
  'value_changed',
] as const;
export type CorrectionErrorCode = (typeof CORRECTION_ERROR_CODES)[number];

// A request to decide the type of a settled document again, the type it has being wrong.
export const documentReclassificationSchema = z.strictObject({
  hint: z
    .string()
    .optional()
    .describe(
      `What the caller knows about the right type; free text, cut to ${String(MAX_HINT_LENGTH)} characters.`,
    ),
  new_type: z
    .boolean()
    .optional()
    .describe('Only a new type will do: no existing type is chosen. False by default.'),
});
export type DocumentReclassification = z.output<typeof documentReclassificationSchema>;
