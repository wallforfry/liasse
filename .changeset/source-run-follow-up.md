---
'@liasse/web': patch
---

The last run of a source says how many documents lost their file at the source (they stay in Liasse) and how many a new version of their file replaced, when there are any: a trashed Drive folder used to read "0 ingested, 0 duplicates, 0 skipped". After "Run now", the card reads the source again until the run finishes, and the message says so; when a run was already due, it says that run is waiting for a free worker instead of "A run was already due.".
