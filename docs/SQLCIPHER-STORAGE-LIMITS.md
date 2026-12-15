# SQLCipher storage limits and recovery behavior

Aurelia's canonical Android PMS repository is the encrypted SQLCipher database in the app-private database directory. The browser IndexedDB/localStorage adapters are migration and non-native fallbacks; they are not a second Android write authority.

## Write ceilings

| Resource | Limit | Behavior at limit |
|---|---:|---|
| SQLCipher database pages and main database file | 512 MiB | The active write transaction is rolled back. |
| SQLCipher WAL sidecar | 64 MiB | The active write transaction is rolled back. |
| One business entity JSON document | 16 MiB | Reject before the transaction commits. |
| Multi-entity business batch JSON | 32 MiB total | Reject the complete batch atomically. |
| One outbox event payload | 1 MiB | Reject before enqueue. |
| Active outbox rows | 20,000 | Reject new business changes; pending, retry, in-flight and conflict rows are never automatically discarded. |
| Generic metadata/legacy-backup value | 1 MiB | Reject the write. |
| Generic storage transaction | 4 MiB total | Reject the complete transaction atomically. |
| Generic storage list | 5,000 rows and 16 MiB serialized column data | Reject before materializing the result set. |
| Entity list | 5,000 rows and 16 MiB serialized data | Reject before materializing the result set. |

The 512 MiB SQLCipher main-database ceiling matches the encrypted backup database ceiling. The commit-time guard checks allocated pages, the main database file and a separate 64 MiB WAL ceiling. The bounded WAL allowance avoids falsely blocking reuse of free database pages merely because the WAL sidecar is non-empty. This is a fail-closed ceiling, not an automatic database truncation mechanism.

## Outbox retention

Only rows in `ACKNOWLEDGED` state are eligible for pruning. The repository retains up to the newest 5,000 acknowledged events and removes older acknowledged history after 90 days. `PENDING`, `IN_FLIGHT`, `RETRY`, and `CONFLICT` events are not pruned. The active queue is capped at 20,000 rows so a stalled or conflicted queue cannot consume unbounded database space.

## Read bounds

Native storage-list APIs count rows and serialized bytes before reading complete result sets. Oversized reads fail with `PMS_STORAGE_LIST_LIMIT_REACHED` rather than allocating an unbounded JSON array in the Android process.

## Disk-full behavior

SQLCipher disk-full exceptions are normalized to `STORAGE_FULL` whether they originate from the Android framework or SQLCipher's package. The database transaction is not reported as successful when SQLite cannot commit it.

## Interrupted backup scratch cleanup

Backup and restore staging files are written under app-private cache. Before backup capacity is calculated, Aurelia removes only known backup/restore scratch filename families older than 24 hours. Fresh files are left untouched. Cleanup failure aborts the backup preflight instead of pretending capacity is available.

## Restore journal crash recovery

The restore coordinator treats either the AtomicFile base journal or its legacy `.bak` journal as present. Startup recovery, restore finalization and rollback all use the same check; `AtomicFile.openRead()` then restores the last complete journal before the phase is interpreted. This closes the crash window where a process dies while replacing the journal after a database swap.

## Data safety invariants

- The SQLCipher DEK remains protected by Android Keystore and device authentication.
- Database write and corresponding outbox event remain in one SQL transaction.
- Capacity rejection rolls back the entire transaction.
- Unacknowledged or conflicted outbox events are not silently deleted.
- Backup archives are authenticated and verified before publication or restore.
- A database write is rolled back rather than deleting backup data to make room. Separate post-publication backup retention verifies archives and preserves at least two recovery points.
