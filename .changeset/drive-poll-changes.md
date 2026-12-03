---
'@liasse/core': patch
'@liasse/server': patch
---

A Google Drive source no longer marks removed a file of a folder leaving its tree when a shortcut it still follows reaches that file: the files of the folder and the targets of its shortcuts are judged against the tree without the folder.

A new version of a Drive file that a run does not take (over `max_file_size`, unsupported, listed without a checksum, refused by Drive, or of a type never taken) now marks the origin of the old version removed: the old document stays, and its download answers 410 `file_unavailable` instead of 409 `file_changed` for good. The origin of the same bytes listed again stays.

A save that changes the configuration of a source while a run reads it no longer lets that run record what it reads with the former one: a Drive source pointed at another folder keeps no live origin of the former folder, and a mailbox does not store the cursor of the former configuration. The run reads again with the saved configuration at once, instead of leaving it to a later run, and queues its next run again when the save removed it.
