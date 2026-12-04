import type { ApiFeatures } from '@liasse/core/api';
import type { Config } from '@liasse/core/config';
import {
  applyChange,
  CONSOLIDATION_CONCURRENCY,
  createConsolidationHandlers,
  listChanges,
  listConsolidationRuns,
  queueBatchRunIfDue,
  requestConsolidationRun,
  scheduleNightlyRun,
} from '@liasse/core/consolidation';
import type { Database } from '@liasse/core/db';
import { ENTITY_ARBITRATION_CANDIDATES } from '@liasse/contract/domain';
import { deriveIdentifierKey, findSensitiveIdentifiers } from '@liasse/core/entities';
import {
  createHindsightIntegration,
  describeHindsight,
  type HindsightIntegration,
} from '@liasse/core/hindsight';
import { createDeleteFileHandler, requeueFileDeletions } from '@liasse/core/ingest';
import type { RegisteredHandler } from '@liasse/core/jobs';
import {
  createKnowledgeHandlers,
  getSubject,
  listSubjects,
  recall,
  timeline,
  upcoming,
} from '@liasse/core/knowledge';
import type { Embedder, TextModel, VisionModel } from '@liasse/core/models';
import {
  correctDocument,
  createPipelineHandlers,
  failAbandonedDocuments,
  type PipelineDeps,
  type PipelineSettings,
  suggestType,
} from '@liasse/core/pipeline';
import { createSecretBox, type PipelineConfig, type ResolvedSettings } from '@liasse/core/settings';
import {
  createSourceHandlers,
  SOURCE_CONCURRENCY,
  type SourceConnectors,
  seedSourcePolls,
} from '@liasse/core/sources';
import type { SourceFiles } from '@liasse/core/ingest';
import type { Storage } from '@liasse/core/storage';
import type { Logger } from '../log.ts';

/** What the runtime built from its configuration and its settings before it binds the features. */
export interface RuntimeParts {
  readonly config: Config;
  readonly settings: ResolvedSettings;
  readonly db: Database;
  readonly storage: Storage;
  readonly embedder: Embedder;
  readonly textModel: TextModel;
  readonly visionModel: VisionModel;
  readonly sourceConnectors: SourceConnectors;
  readonly sourceFiles: SourceFiles;
  readonly logger: Logger;
}

export interface StartupTask {
  readonly name: string;
  readonly run: () => Promise<unknown>;
}

export interface Bindings {
  readonly handlers: readonly RegisteredHandler[];
  /** Kinds that must not run in parallel with themselves, whatever `WORKERS` says. */
  readonly perKindConcurrency: Readonly<Record<string, number>>;
  /** The use cases of the API that live in a module of their own. */
  readonly features: ApiFeatures;
  /** Run in order each time settings are put in force, before the workers start. */
  readonly startupTasks: readonly StartupTask[];
  /** One line each, for the operator, each time settings are put in force. */
  readonly notices: readonly string[];
}

export type Bind = (parts: RuntimeParts) => Bindings;

export const pipelineSettingsOf = ({
  confidenceThreshold,
  schemaLanguage,
  maxFileSize,
  maxVisionPages,
  entitySimilarity,
}: PipelineConfig): PipelineSettings => ({
  confidenceThreshold,
  schemaLanguage,
  maxFileSize,
  maxVisionPages,
  entitySimilarity: { ...entitySimilarity, candidates: ENTITY_ARBITRATION_CANDIDATES },
});

const pipelineDepsOf = (
  { config, settings, db, storage, sourceFiles, embedder, textModel, visionModel }: RuntimeParts,
  hindsight: HindsightIntegration,
): PipelineDeps => {
  const identifierKey = deriveIdentifierKey(config.auth.fileUrlSecret);
  return {
    db,
    storage,
    sourceFiles,
    embedder,
    textModel,
    visionModel,
    identifierKey,
    settings: pipelineSettingsOf(settings.pipeline),
    // Consolidation counts the documents settled since its last run, and runs again
    // after every batch of them.
    afterIndexed: async (id: string) => {
      if (hindsight.enabled) await hindsight.enqueueSync(db, id);
      await queueBatchRunIfDue(db);
    },
    ...(hindsight.enabled ? { onPrivacyChanged: (tx, id) => hindsight.enqueueSync(tx, id) } : {}),
  };
};

const featuresOf = (deps: PipelineDeps, hindsight: HindsightIntegration): ApiFeatures => ({
  correctDocument: (input) => correctDocument(deps, input),
  suggestType: (request) => suggestType(deps, request),
  listSubjects: (options) => listSubjects({ db: deps.db }, options),
  upcoming: ({ current_only: currentOnly, include_private: includePrivate, ...window }) =>
    upcoming({ db: deps.db }, { ...window, currentOnly, includePrivate }),
  timeline: (input) => timeline({ db: deps.db }, input),
  recall: (input) => recall({ db: deps.db, embedder: deps.embedder }, input),
  getSubject: (input) => getSubject({ db: deps.db }, input),
  listChanges: (options) => listChanges({ db: deps.db }, options),
  applyChange: (id, decision) => applyChange({ db: deps.db }, id, decision),
  requestConsolidationRun: () => requestConsolidationRun({ db: deps.db }),
  listConsolidationRuns: () => listConsolidationRuns({ db: deps.db }),
  ...(hindsight.enabled
    ? {
        onDocumentDeleted: (tx, { id }) => hindsight.enqueueSync(tx, id),
        queueHindsightSync: (executor, id) => hindsight.enqueueSync(executor, id),
      }
    : {}),
});

/**
 * The one module that binds the features to the runtime. A feature that merges adds
 * its lines here and nowhere else.
 */
export const bindFeatures: Bind = (parts) => {
  const { settings, db, storage, logger } = parts;
  const hindsight = createHindsightIntegration(settings.hindsight, {
    db,
    isSensitive: (text) => findSensitiveIdentifiers(text).length > 0,
    // A count only: the id of the document would tell which one holds an account or a
    // card number.
    onFactsWithheld: ({ count }) => {
      logger.event('hindsight_facts_withheld', { count });
    },
  });
  const hindsightNotice = describeHindsight(settings);
  const pipeline = pipelineDepsOf(parts, hindsight);
  const features = featuresOf(pipeline, hindsight);
  return {
    handlers: [
      createDeleteFileHandler({ db, storage }),
      ...createPipelineHandlers(pipeline),
      ...createKnowledgeHandlers({ db, textModel: parts.textModel }),
      ...createConsolidationHandlers({
        db,
        textModel: parts.textModel,
        autoApply: settings.pipeline.autoApply,
        schemaLanguage: settings.pipeline.schemaLanguage,
      }),
      ...hindsight.handlers,
      ...createSourceHandlers({
        db,
        storage,
        maxFileSize: settings.pipeline.maxFileSize,
        secrets: createSecretBox(parts.config.auth.secret),
        connectors: parts.sourceConnectors,
        ...(features.onDocumentDeleted === undefined
          ? {}
          : { onDocumentDeleted: features.onDocumentDeleted }),
      }),
    ],
    perKindConcurrency: {
      ...hindsight.perKindConcurrency,
      ...CONSOLIDATION_CONCURRENCY,
      ...SOURCE_CONCURRENCY,
    },
    features,
    startupTasks: [
      { name: 'queueing the file removals still owed', run: () => requeueFileDeletions({ db }) },
      { name: 'failing the documents no job will process', run: () => failAbandonedDocuments(db) },
      { name: 'queueing the nightly consolidation', run: () => scheduleNightlyRun(db) },
      { name: 'queueing the runs of the ingestion sources', run: () => seedSourcePolls(db) },
      ...(hindsight.enabled
        ? [{ name: 'queueing the Hindsight forgets still owed', run: hindsight.requeueForgets }]
        : []),
    ],
    notices: hindsightNotice === undefined ? [] : [hindsightNotice],
  };
};
