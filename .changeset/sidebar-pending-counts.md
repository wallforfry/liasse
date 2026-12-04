---
'@liasse/web': patch
---

The sidebar shows the number of documents waiting for a review beside "Review", and the number of pending changes beside "Changes" (`100+` past the 100 a list answers). Both are read again after each decision and every 30 seconds; once the list of changes answers `not_implemented`, the 501 of a server without consolidation, its count is no longer shown nor read on the timer; another error hides it until a later read succeeds.
