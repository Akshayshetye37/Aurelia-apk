import test from 'node:test';
import assert from 'node:assert/strict';
import { persistSessionChanges } from '../src/aurelia-upi/session-persistence.mjs';

const session = (id, status = 'QUEUED', extra = {}) => ({
  id,
  status,
  vpa: 'hotel@upi',
  createdAt: '2026-11-30T10:00:00.000Z',
  queuePosition: status === 'ACTIVE' ? 0 : 1,
  ...extra
});

test('persists only changed FIFO session rows and leaves unchanged history untouched', async () => {
  const unchanged = session('unchanged');
  const previous = [unchanged, session('queued')];
  const next = [unchanged, session('queued', 'ACTIVE', { queuePosition: 0 })];
  const calls = [];

  const count = await persistSessionChanges(previous, next, async (row, eventType) => {
    calls.push({ row, eventType });
    return { id: row.id, committed: true };
  }, 'AURELIA_UPI_QUEUE_PROMOTED');

  assert.equal(count, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].row.id, 'queued');
  assert.equal(calls[0].row.status, 'ACTIVE');
  assert.equal(calls[0].eventType, 'AURELIA_UPI_QUEUE_PROMOTED');
});

test('compensates already-committed session rows in reverse order when a later write fails', async () => {
  const previous = [session('a', 'QUEUED'), session('b', 'QUEUED')];
  const next = [session('a', 'ACTIVE'), session('b', 'ACTIVE')];
  const calls = [];

  await assert.rejects(
    persistSessionChanges(previous, next, async (row, eventType) => {
      calls.push({ id: row.id, status: row.status, eventType });
      if (eventType === 'QUEUE_COMMIT' && row.id === 'b') throw new Error('SQLCipher write failed');
      return { id: row.id };
    }, 'QUEUE_COMMIT'),
    /SQLCipher write failed/
  );

  assert.deepEqual(calls, [
    { id: 'a', status: 'ACTIVE', eventType: 'QUEUE_COMMIT' },
    { id: 'b', status: 'ACTIVE', eventType: 'QUEUE_COMMIT' },
    { id: 'a', status: 'QUEUED', eventType: 'AURELIA_UPI_QUEUE_ROLLBACK' }
  ]);
});

test('tombstones a newly created session if a later FIFO row fails to persist', async () => {
  const previous = [session('existing', 'QUEUED')];
  const created = session('new', 'QUEUED');
  const next = [session('existing', 'ACTIVE'), created];
  const calls = [];

  await assert.rejects(
    persistSessionChanges(previous, next, async (row, eventType) => {
      calls.push({ id: row.id, status: row.status, eventType, reason: row.cancellationReason });
      if (eventType === 'QUEUE_COMMIT' && row.id === 'new') throw new Error('storage unavailable');
      return { id: row.id };
    }, 'QUEUE_COMMIT', () => '2026-11-30T10:01:00.000Z'),
    /storage unavailable/
  );

  assert.deepEqual(calls, [
    { id: 'existing', status: 'ACTIVE', eventType: 'QUEUE_COMMIT', reason: undefined },
    { id: 'new', status: 'QUEUED', eventType: 'QUEUE_COMMIT', reason: undefined },
    { id: 'existing', status: 'QUEUED', eventType: 'AURELIA_UPI_QUEUE_ROLLBACK', reason: undefined }
  ]);
});

test('rejects session deletion and duplicate IDs before writing anything', async () => {
  let writes = 0;
  const save = async () => { writes++; return { committed: true }; };

  await assert.rejects(
    persistSessionChanges([session('a')], [], save),
    /cannot delete session history/
  );
  await assert.rejects(
    persistSessionChanges([], [session('a'), session('a')], save),
    /duplicate session ID/
  );
  assert.equal(writes, 0);
});

test('fails closed when compensating rollback cannot be verified', async () => {
  let call = 0;
  await assert.rejects(
    persistSessionChanges(
      [session('a', 'QUEUED')],
      [session('a', 'ACTIVE'), session('b', 'QUEUED')],
      async (row, eventType) => {
        call++;
        if (eventType === 'QUEUE_COMMIT' && row.id === 'b') throw new Error('disk full');
        if (eventType === 'AURELIA_UPI_QUEUE_ROLLBACK') throw new Error('rollback failed');
        return { id: row.id };
      },
      'QUEUE_COMMIT'
    ),
    error => {
      assert.match(error.message, /compensating rollback could not be verified/);
      assert.equal(error.cause?.message, 'disk full');
      assert.equal(error.rollbackErrors.length, 1);
      return true;
    }
  );
  assert.equal(call, 3);
});
