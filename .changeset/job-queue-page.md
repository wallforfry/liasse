---
'@liasse/contract': minor
'@liasse/core': minor
'@liasse/server': minor
'@liasse/sdk': minor
'@liasse/web': minor
---

The job queue can be followed and managed. `GET /jobs` lists the jobs queued, running or failed, newest first, with what each can be done with; `POST /jobs/:id/cancel` cancels a queued job, and a cancelled processing marks its document failed with `processing_cancelled`; `POST /jobs/:id/retry` queues the work of a failed job again, refused with `job_not_retryable` when what it worked on changed since; `DELETE /jobs/:id` dismisses a failed job. A Jobs page in the web UI lists them by status and offers these actions, and the SDK gains `listJobs`, `cancelJob`, `retryJob` and `dismissJob`. A migration adds an index for the listing.
