---
'@liasse/contract': minor
'@liasse/core': minor
'@liasse/sdk': minor
'@liasse/mcp': patch
'@liasse/server': patch
'@liasse/web': patch
---

Each document of `GET /documents` and of the `list_documents` tool says why it is flagged, in `review_reasons`: the reasons of its review by the current threshold, empty unless it is `needs_review`. The contract exports `documentListItemSchema` and `DocumentListItem`, which the SDK re-exports. The review queue of the web UI shows them in a "Flagged for" column, so the documents can be sorted out without opening each one.
