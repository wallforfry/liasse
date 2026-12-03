---
'@liasse/core': patch
'@liasse/server': patch
---

A Google Drive source no longer marks removed a file of a folder leaving its tree when a shortcut it still follows reaches that file: the files of the folder and the targets of its shortcuts are judged against the tree without the folder.
