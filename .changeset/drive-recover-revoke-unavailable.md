---
'@liasse/contract': minor
'@liasse/core': minor
'@liasse/sdk': patch
'@liasse/server': patch
---

Three fixes of the Google Drive source. A completed consent queues again the documents of the source that refused credentials failed (`source_credentials_refused`): nothing processed them again before. Deleting a Drive source decides on the revocation of its token, and revokes it, in its transaction, under a lock the completion of a consent also holds from the exchange of its code to the sealing of the token: a consent sealed between the count and the revocation could see its token ended with the grant. A Google outage, a 5xx, a rate limit or no answer, at `POST /sources/google/complete` or on a download of a file kept at Drive now answers 503 with the new code `source_unavailable` instead of 500 `internal_error`; another origin of the document still serves the file, and the file is never told gone (410) while an origin only failed to answer. A proxied download is aborted when its client disconnects, and waits at most 30 seconds for Drive to start answering. `SourceUnavailableError` is exported by `@liasse/core/sources`.
