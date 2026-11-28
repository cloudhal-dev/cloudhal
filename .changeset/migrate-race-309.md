---
"@cloudhal/storage": patch
"@cloudhal/cloudflare": patch
---

`migrate()` is safe when several instances start together on one store (#309). A run that loses the race for a migration now sees the peer's `_migrations` row and moves on, instead of throwing `StorageError: migration "…" failed` from the losing instance's first request. Each migration still applies at most once: its statements and its primary-key row stay in one atomic `batch()`. A migration that is still not applied after its batch fails throws as before. The admin Worker's retry-once wrappers around `migrate()` are gone.
