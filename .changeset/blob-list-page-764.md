---
"@cloudhal/storage": minor
---

`BlobStore` gains two optional methods for RFC-0059's retention sweep (#764): `listPage(prefix, { cursor, limit })` pages the objects under a prefix (sorted keys, at most 1000 a page, an opaque cursor) with each object's `size` and, where the store records it, `uploaded`; `deleteMany(keys)` deletes many keys, a missing one being no error. R2 reports `R2Object.uploaded` and deletes in batches of 1000, the filesystem store the file's `mtime`, the memory store the put time; `SqlBlobStore` reports sizes only (`_blobs` keeps no write time). `LayeredBlobStore` pages and deletes its upper layer only, as the base is shared and never swept, and `FetcherBlobStore` has neither method. `describeBlobStoreConformance` covers both, and its factory takes `reportsUploaded`.
