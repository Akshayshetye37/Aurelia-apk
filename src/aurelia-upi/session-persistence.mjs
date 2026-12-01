/**
 * Persist a FIFO UPI session transition as a compensating transaction.
 *
 * The native repository commits one entity at a time. If a later row fails,
 * already-written rows are compensated in reverse order before the caller is
 * allowed to publish the new in-memory queue.
 */
export async function persistSessionChanges(
  previousSessions,
  nextSessions,
  saveSession,
  eventType = "AURELIA_UPI_QUEUE_UPDATED",
  now = () => new Date().toISOString()
) {
  if (!Array.isArray(previousSessions) || !Array.isArray(nextSessions)) {
    throw new TypeError("UPI queue snapshots must be arrays.");
  }
  if (typeof saveSession !== "function") {
    throw new TypeError("UPI queue persistence requires a saveSession function.");
  }

  const previousById = new Map();
  for (const row of previousSessions) {
    if (!row || typeof row.id !== "string" || !row.id || previousById.has(row.id)) {
      throw new Error("The previous UPI queue contains an invalid or duplicate session ID.");
    }
    previousById.set(row.id, row);
  }

  const nextById = new Map();
  for (const row of nextSessions) {
    if (!row || typeof row.id !== "string" || !row.id || nextById.has(row.id)) {
      throw new Error("The next UPI queue contains an invalid or duplicate session ID.");
    }
    nextById.set(row.id, row);
  }

  for (const id of previousById.keys()) {
    if (!nextById.has(id)) {
      throw new Error("UPI queue transitions cannot delete session history.");
    }
  }

  const changed = [];
  for (const row of nextSessions) {
    const previous = previousById.get(row.id) || null;
    if (!previous || JSON.stringify(previous) !== JSON.stringify(row)) {
      changed.push({ next: row, previous });
    }
  }

  const committed = [];
  try {
    for (const change of changed) {
      const result = await saveSession(change.next, eventType);
      if (result === false || result == null) {
        throw new Error("Aurelia UPI session persistence returned no committed record.");
      }
      committed.push(change);
    }
    return changed.length;
  } catch (cause) {
    const rollbackErrors = [];
    for (const change of committed.reverse()) {
      try {
        if (change.previous) {
          const restored = await saveSession(change.previous, "AURELIA_UPI_QUEUE_ROLLBACK");
          if (restored === false || restored == null) {
            throw new Error("Previous UPI session state was not restored.");
          }
        } else {
          // Session history is append-only. Compensate a newly-created row with
          // a terminal tombstone instead of deleting its audit history.
          const cancelled = {
            ...change.next,
            status: "CANCELLED",
            queuePosition: 0,
            cancelledAt: now(),
            cancellationReason: "QUEUE_PERSISTENCE_ROLLBACK"
          };
          const restored = await saveSession(cancelled, "AURELIA_UPI_QUEUE_ROLLBACK");
          if (restored === false || restored == null) {
            throw new Error("New UPI session could not be tombstoned after queue rollback.");
          }
        }
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError);
      }
    }

    if (rollbackErrors.length) {
      const error = new Error(
        "UPI queue persistence failed and compensating rollback could not be verified. Stop new collections until encrypted storage is healthy."
      );
      error.cause = cause;
      error.rollbackErrors = rollbackErrors;
      throw error;
    }
    throw cause;
  }
}
