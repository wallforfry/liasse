---
'@liasse/core': minor
'@liasse/server': patch
---

A save of the settings that changes `confidence_threshold` queues `resettle_flagged_documents`, which moves to `indexed` the documents of the review queue the new threshold no longer flags, each with an `indexing` event in its processing log. A document whose confidence is owed by an extraction, or whose re-extraction failed, stays flagged. A raised threshold flags nothing: the documents settled under the old one stay as they are. The settlement of a document, by the pipeline or by this job, reads the threshold of the saved settings in its own transaction, holding their row shared, so a document whose extraction was running during the save is settled by the new threshold or settled again by the job. `@liasse/core/pipeline` exports `resettleFlaggedDocuments` and `resettleFlaggedJob`, and `@liasse/core/settings` exports `readConfidenceThreshold`.
