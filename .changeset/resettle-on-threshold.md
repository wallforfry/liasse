---
'@liasse/core': minor
'@liasse/server': patch
---

A save of the settings that changes `confidence_threshold` queues `resettle_flagged_documents`, which moves to `indexed` the documents of the review queue the new threshold no longer flags, each with an `indexing` event in its processing log. A document whose confidence is owed by an extraction, or whose re-extraction failed, stays flagged. A raised threshold flags nothing: the documents settled under the old one stay as they are. `@liasse/core/pipeline` exports `resettleFlaggedDocuments` and `resettleFlaggedJob`.
