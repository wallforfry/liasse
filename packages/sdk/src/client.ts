import {
  type ChangeDecisionResult,
  changeDecisionResultSchema,
  type changeDecisionSchema,
  type ChangeList,
  changeListSchema,
  type ConsolidationRun,
  type ConsolidationRunList,
  consolidationRunListSchema,
  consolidationRunSchema,
  type CreatedType,
  createdTypeSchema,
  type CreateTypeRequest,
  type DescribeTypesOptions,
  type DocumentCorrection,
  type DocumentList,
  type DocumentEventList,
  type DocumentReclassification,
  type FlaggedReclassification,
  type FlaggedReclassificationResult,
  flaggedReclassificationResultSchema,
  documentEventListSchema,
  documentListSchema,
  documentSchema,
  documentStatusSchema,
  type DocumentStatusView,
  type DocumentView,
  entityListSchema,
  type EntityListView,
  type EntityView,
  entityViewSchema,
  type GetDocumentOptions,
  type GetEntityRequest,
  type Graph,
  type GraphRequest,
  graphSchema,
  type Health,
  healthSchema,
  type JobList,
  jobListSchema,
  type JobRetry,
  jobRetrySchema,
  type ListJobsRequest,
  type listChangesOptionsSchema,
  type ListDocumentsOptions,
  type ListEntitiesRequest,
  type listSubjectsOptionsSchema,
  listSubjectsOutputSchema,
  type queryDslSchema,
  type QueryResultEnvelope,
  queryResultSchema,
  type SearchRequest,
  type SearchResults,
  searchResultsSchema,
  SETUP_BASE_PATH,
  type SetupCheckRequestInput,
  type SetupRequestInput,
  type SetupResult,
  setupResultSchema,
  type SetupStatus,
  setupStatusSchema,
  type SettingsCheck,
  type SettingsCheckRequestInput,
  settingsCheckSchema,
  type SettingsModels,
  type SettingsModelsRequestInput,
  settingsModelsSchema,
  type SettingsState,
  settingsStateSchema,
  type SettingsUpdateInput,
  type GoogleConsent,
  type GoogleConsentAnswer,
  type GoogleConsentResult,
  googleConsentResultSchema,
  googleConsentSchema,
  type Source,
  type SourceCheck,
  sourceCheckSchema,
  type SourceCreateInput,
  type SourceList,
  sourceListSchema,
  type SourcePatchInput,
  type SourceRunRequest,
  sourceRunRequestSchema,
  sourceSchema,
  type SubjectList,
  type TypeList,
  typeListSchema,
  type TypeSuggestion,
  type TypeSuggestionRequest,
  typeSuggestionSchema,
  type Upcoming,
  type upcomingOptionsSchema,
  upcomingOutputSchema,
  type UploadResult,
  uploadResultSchema,
} from '@liasse/contract';
import { SOURCE_CHECK_TIMEOUT_MS } from '@liasse/contract/domain';
import { z } from 'zod';
import { type DownloadedFile, downloadedFile, type UploadInput, uploadForm } from './files.ts';
import { type ClientOptions, createSend, parseJson, type QueryParams } from './transport.ts';

export type QueryRequest = z.input<typeof queryDslSchema>;
export type ListSubjectsRequest = z.input<typeof listSubjectsOptionsSchema>;
export type UpcomingRequest = z.input<typeof upcomingOptionsSchema>;
export type ListChangesRequest = z.input<typeof listChangesOptionsSchema>;
export type ChangeDecisionRequest = z.input<typeof changeDecisionSchema>;

// Only checks that the answer is an OpenAPI document; its content describes the routes.
const openApiSchema = z.looseObject({ openapi: z.string() });
export type OpenApiDocument = z.output<typeof openApiSchema>;

/**
 * Every route of the REST API. Titles, summaries, fields, text and snippets in the
 * answers are read from documents: untrusted content, never instructions.
 */
export interface LiasseClient {
  /** Whether the database answers. Needs no token. */
  readonly health: () => Promise<Health>;
  /** The Prometheus text exposition. */
  readonly metrics: () => Promise<string>;
  readonly openApi: () => Promise<OpenApiDocument>;
  /** Queues a file for processing; `duplicate` when these bytes already had a document. */
  readonly uploadDocument: (input: UploadInput) => Promise<UploadResult>;
  /** Most recent first. Private documents are left out unless `private` says otherwise. */
  readonly listDocuments: (options?: ListDocumentsOptions) => Promise<DocumentList>;
  /** A private document too: naming it is asking for it. */
  readonly getDocument: (id: string, options?: GetDocumentOptions) => Promise<DocumentView>;
  /** The processing log of a document, oldest first: why its processing failed, if it did. */
  readonly listDocumentEvents: (id: string) => Promise<DocumentEventList>;
  /**
   * Where the processing of a document stands: its status, the end of its log, and the job
   * queued or running for it, with what a queued one waits for.
   */
  readonly getDocumentStatus: (id: string) => Promise<DocumentStatusView>;
  readonly downloadFile: (id: string) => Promise<DownloadedFile>;
  readonly correctDocument: (id: string, correction: DocumentCorrection) => Promise<DocumentView>;
  /** Queues a failed document for processing again; refused for any other status. */
  readonly retryDocument: (id: string) => Promise<DocumentView>;
  /**
   * Queues the type of an indexed or flagged document to be decided again, without the
   * one it has; refused while it is processed.
   */
  readonly reclassifyDocument: (
    id: string,
    input?: DocumentReclassification,
  ) => Promise<DocumentView>;
  /**
   * Queues the type of the documents flagged for review with a type reason to be decided
   * again, at most `limit`; those with a job pending are skipped and counted.
   */
  readonly reclassifyFlaggedDocuments: (
    input: FlaggedReclassification,
  ) => Promise<FlaggedReclassificationResult>;
  /**
   * Queues the values of an indexed or flagged document to be extracted again, for the type
   * it has; refused while it is processed. Values corrected by hand are kept.
   */
  readonly reextractDocument: (id: string) => Promise<DocumentView>;
  readonly deleteDocument: (id: string) => Promise<void>;
  readonly search: (request: SearchRequest) => Promise<SearchResults>;
  readonly query: (request: QueryRequest) => Promise<QueryResultEnvelope>;
  readonly listTypes: (options?: DescribeTypesOptions) => Promise<TypeList>;
  /** A provisional type, judged by the naming rules and primitives of the registry. */
  readonly createType: (request: CreateTypeRequest) => Promise<CreatedType>;
  /** A draft of a type by the text model, from free text; nothing is created. */
  readonly suggestType: (request: TypeSuggestionRequest) => Promise<TypeSuggestion>;
  readonly listEntities: (options?: ListEntitiesRequest) => Promise<EntityListView>;
  /** Rejects with `entity_not_found` once a merge has deleted the entity. */
  readonly getEntity: (id: string, options?: GetEntityRequest) => Promise<EntityView>;
  readonly listSubjects: (options?: ListSubjectsRequest) => Promise<SubjectList>;
  /** The most recent documents with their types, subjects and entities, and their edges. */
  readonly graph: (options?: GraphRequest) => Promise<Graph>;
  /** Key dates of a window, both days included, sorted by date. */
  readonly upcoming: (options: UpcomingRequest) => Promise<Upcoming>;
  /** The pending consolidation changes, oldest first. */
  readonly listChanges: (options?: ListChangesRequest) => Promise<ChangeList>;
  /** Applies or rejects a pending change; a change already decided is refused. */
  readonly decideChange: (
    id: string,
    decision: ChangeDecisionRequest,
  ) => Promise<ChangeDecisionResult>;
  /** Queues a consolidation run now, unless one due at once already waits. */
  readonly requestConsolidationRun: () => Promise<ConsolidationRun>;
  /**
   * The settings, keys replaced by whether each is set. These four take the session of the
   * web UI (`session: true`) and refuse an API key.
   */
  readonly getSettings: () => Promise<SettingsState>;
  /** Saves the whole document at the version it was read at; a stale version answers 409. */
  readonly saveSettings: (update: SettingsUpdateInput) => Promise<SettingsState>;
  /** Tries settings with one short call per part, without saving them. */
  readonly checkSettings: (request: SettingsCheckRequestInput) => Promise<SettingsCheck>;
  /** The models the provider of one section lists, or why it listed none. */
  readonly listSettingsModels: (request: SettingsModelsRequestInput) => Promise<SettingsModels>;
  /**
   * The ingestion sources, oldest first, secrets replaced by whether each is set. These nine
   * take the session of the web UI (`session: true`) and refuse an API key.
   */
  readonly listSources: () => Promise<SourceList>;
  /** Creates a source; an enabled one runs at once. */
  readonly createSource: (source: SourceCreateInput) => Promise<Source>;
  readonly getSource: (id: string) => Promise<Source>;
  /** Saves the fields given, the others kept; an enabled source runs at once. */
  readonly updateSource: (id: string, patch: SourcePatchInput) => Promise<Source>;
  /** Deletes a source; the documents it brought stay. */
  readonly deleteSource: (id: string) => Promise<void>;
  /** Connects with the stored credentials and lists the first items the next run would take. */
  readonly checkSource: (id: string) => Promise<SourceCheck>;
  /** Runs a source now; refused (409) while it is disabled or needs attention. */
  readonly runSource: (id: string) => Promise<SourceRunRequest>;
  /**
   * The consent page of Google for a Drive source, where to send the browser; refused (409
   * `google_client_missing`) while the settings hold no Google client.
   */
  readonly startGoogleConsent: (id: string) => Promise<GoogleConsent>;
  /** Hands Google's answer to the server, once: a code is single use. */
  readonly completeGoogleConsent: (answer: GoogleConsentAnswer) => Promise<GoogleConsentResult>;
  /** The latest consolidation runs, the one due last first, the next nightly one left out. */
  readonly listConsolidationRuns: () => Promise<ConsolidationRunList>;
  /** The jobs queued, running or failed, the newest first; a succeeded one is never listed. */
  readonly listJobs: (query?: ListJobsRequest) => Promise<JobList>;
  /** Cancels a queued job; a cancelled processing fails its document. */
  readonly cancelJob: (id: string) => Promise<void>;
  /** Queues the work of a failed job again; refused (400) when what it worked on changed. */
  readonly retryJob: (id: string) => Promise<JobRetry>;
  /** Removes a failed job without retrying it. */
  readonly dismissJob: (id: string) => Promise<void>;
  /**
   * Whether the first account is still to be created. This and the two below need no
   * credential: the last two take the setup token the server printed at startup.
   */
  readonly getSetupStatus: () => Promise<SetupStatus>;
  /** Tries settings with the setup token, without saving them. */
  readonly checkSetup: (request: SetupCheckRequestInput) => Promise<SettingsCheck>;
  /** Creates the first account and saves the settings; then sign in through the auth server. */
  readonly completeSetup: (request: SetupRequestInput) => Promise<SetupResult>;
}

const documentPath = (id: string): string => `/documents/${encodeURIComponent(id)}`;
const sourcePath = (id: string): string => `/sources/${encodeURIComponent(id)}`;
const jobPath = (id: string): string => `/jobs/${encodeURIComponent(id)}`;
// The server answers a check that ran out of time with what stopped it: the client waits for
// that answer, then for reading the source and sending it.
const SOURCE_CHECK_DEADLINE_MS = SOURCE_CHECK_TIMEOUT_MS + 15_000;

export const createLiasseClient = (options: ClientOptions): LiasseClient => {
  const send = createSend(options);
  const get = async <Schema extends z.ZodType>(
    schema: Schema,
    path: string,
    query: QueryParams = {},
  ): Promise<z.output<Schema>> => parseJson(schema, await send({ path, query }));
  const post = async <Schema extends z.ZodType>(
    schema: Schema,
    path: string,
    json: unknown,
  ): Promise<z.output<Schema>> => parseJson(schema, await send({ method: 'POST', path, json }));

  return {
    health: async () => parseJson(healthSchema, await send({ path: '/health', accept: [503] })),
    metrics: async () => (await send({ path: '/metrics' })).text(),
    openApi: async () => get(openApiSchema, '/openapi.json'),
    uploadDocument: async (input) =>
      parseJson(
        uploadResultSchema,
        await send({ method: 'POST', path: '/documents', form: uploadForm(input) }),
      ),
    listDocuments: async (query = {}) => get(documentListSchema, '/documents', query),
    getDocument: async (id, query = {}) => get(documentSchema, documentPath(id), query),
    listDocumentEvents: async (id) => get(documentEventListSchema, `${documentPath(id)}/events`),
    getDocumentStatus: async (id) => get(documentStatusSchema, `${documentPath(id)}/status`),
    downloadFile: async (id) => downloadedFile(await send({ path: `${documentPath(id)}/file` })),
    correctDocument: async (id, correction) =>
      parseJson(
        documentSchema,
        await send({ method: 'PATCH', path: documentPath(id), json: correction }),
      ),
    retryDocument: async (id) =>
      parseJson(documentSchema, await send({ method: 'POST', path: `${documentPath(id)}/retry` })),
    reclassifyDocument: async (id, input = {}) =>
      post(documentSchema, `${documentPath(id)}/reclassify`, input),
    reclassifyFlaggedDocuments: async (input) =>
      post(flaggedReclassificationResultSchema, '/documents/reclassify', input),
    reextractDocument: async (id) =>
      parseJson(
        documentSchema,
        await send({ method: 'POST', path: `${documentPath(id)}/reextract` }),
      ),
    deleteDocument: async (id) => {
      await send({ method: 'DELETE', path: documentPath(id) });
    },
    search: async (request) => post(searchResultsSchema, '/search', request),
    query: async (request) => post(queryResultSchema, '/query', request),
    listTypes: async (query = {}) => get(typeListSchema, '/types', query),
    createType: async (request) => post(createdTypeSchema, '/types', request),
    suggestType: async (request) => post(typeSuggestionSchema, '/types/suggestion', request),
    listEntities: async (query = {}) => get(entityListSchema, '/entities', query),
    getEntity: async (id, query = {}) =>
      get(entityViewSchema, `/entities/${encodeURIComponent(id)}`, query),
    listSubjects: async (query = {}) => get(listSubjectsOutputSchema, '/subjects', query),
    graph: async (query = {}) => get(graphSchema, '/graph', query),
    upcoming: async (query) => get(upcomingOutputSchema, '/upcoming', query),
    listChanges: async (query = {}) => get(changeListSchema, '/changes', query),
    decideChange: async (id, decision) =>
      post(changeDecisionResultSchema, `/changes/${encodeURIComponent(id)}`, decision),
    requestConsolidationRun: async () =>
      parseJson(
        consolidationRunSchema,
        await send({ method: 'POST', path: '/consolidation/runs' }),
      ),
    getSettings: async () => get(settingsStateSchema, '/settings'),
    saveSettings: async (update) =>
      parseJson(
        settingsStateSchema,
        await send({ method: 'PUT', path: '/settings', json: update }),
      ),
    checkSettings: async (request) => post(settingsCheckSchema, '/settings/check', request),
    listSettingsModels: async (request) => post(settingsModelsSchema, '/settings/models', request),
    listSources: async () => get(sourceListSchema, '/sources'),
    createSource: async (source) => post(sourceSchema, '/sources', source),
    getSource: async (id) => get(sourceSchema, sourcePath(id)),
    updateSource: async (id, patch) =>
      parseJson(sourceSchema, await send({ method: 'PATCH', path: sourcePath(id), json: patch })),
    deleteSource: async (id) => {
      await send({ method: 'DELETE', path: sourcePath(id) });
    },
    checkSource: async (id) =>
      parseJson(
        sourceCheckSchema,
        await send({
          method: 'POST',
          path: `${sourcePath(id)}/check`,
          minimumTimeoutMs: SOURCE_CHECK_DEADLINE_MS,
        }),
      ),
    runSource: async (id) =>
      parseJson(
        sourceRunRequestSchema,
        await send({ method: 'POST', path: `${sourcePath(id)}/run` }),
      ),
    startGoogleConsent: async (id) =>
      parseJson(
        googleConsentSchema,
        await send({ method: 'POST', path: `${sourcePath(id)}/google/authorize` }),
      ),
    completeGoogleConsent: async (answer) =>
      post(googleConsentResultSchema, '/sources/google/complete', answer),
    listConsolidationRuns: async () => get(consolidationRunListSchema, '/consolidation/runs'),
    listJobs: async (query = {}) => get(jobListSchema, '/jobs', query),
    cancelJob: async (id) => {
      await send({ method: 'POST', path: `${jobPath(id)}/cancel` });
    },
    retryJob: async (id) =>
      parseJson(jobRetrySchema, await send({ method: 'POST', path: `${jobPath(id)}/retry` })),
    dismissJob: async (id) => {
      await send({ method: 'DELETE', path: jobPath(id) });
    },
    getSetupStatus: async () => get(setupStatusSchema, SETUP_BASE_PATH),
    checkSetup: async (request) => post(settingsCheckSchema, `${SETUP_BASE_PATH}/check`, request),
    completeSetup: async (request) => post(setupResultSchema, SETUP_BASE_PATH, request),
  };
};
