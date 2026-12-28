---
"@cloudhal/core-ts": patch
---

The retention sweep's body step reads its live set once a run instead of once per page of listed bodies (#910). A body named after that read is still found by the check inside the statement that marks it for deletion, which reads the whole set again on each page that has a candidate. On D1, an idle run over 4,500 bodies (5 pages) reads 40,706 rows instead of 212,518; with something to collect on every page, 236,038 instead of 399,738. A site with more than 200,000 live bodies is judged page by page, as before.
