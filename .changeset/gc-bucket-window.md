---
"@cloudhal/core-ts": patch
---

The retention sweep's daily pass no longer reads every snapshot's manifest to check a day's new records (#968). It first reads only the snapshots taken since its last pass, and is done if they hold every new record. On D1, a daily pass on a site of 1,000 nodes with 60 new snapshots reads 42,000 rows instead of 2.0 million at 4,000 snapshots, and 36,000 instead of 509,000 at 1,000. It deletes no more than before. After an import, a squash, or more than a week without a pass, it reads every manifest as it did.
