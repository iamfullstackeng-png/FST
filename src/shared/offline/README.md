# shared/offline

Dexie schema, outbox, sync worker. SYSTEM_DESIGN §7, §9.

**Belongs here:** the cached master data, the write outbox keyed on
`client_uuid`, the background sync worker and the online-status hook.

**Notes:** the server upserts on `client_uuid`, so duplicate pushes are no-ops
and retries are idempotent by construction. Conflicts are rare by design — job
cards are create-mostly, written once, by one operator at one machine. Do not
add a sync framework for this.
