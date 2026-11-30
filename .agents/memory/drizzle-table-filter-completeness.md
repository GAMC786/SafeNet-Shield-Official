---
name: Drizzle table-filter completeness
description: Keep Drizzle schema push scoped to all app-owned tables without duplicate-table errors.
---

Every table declared in `shared/schema.ts` must be present in `drizzle.config.ts`'s `tablesFilter`.

**Why:** During a development schema sync, excluding existing authentication tables caused Drizzle Kit to attempt to create them again and fail before applying an additive change.

**How to apply:** When a new table is added or a `db:push` reports that an existing relation already exists, compare every `pgTable()` declaration with the configured filter before trying another sync.
