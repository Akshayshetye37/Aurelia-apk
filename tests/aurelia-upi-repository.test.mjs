import test from 'node:test';
import assert from 'node:assert/strict';
import { createAureliaUPIRepository } from '../src/aurelia-upi/repository.mjs';

function fakePlugin(calls) {
  return {
    getEntity: async () => { calls.push('get'); return { entity: null }; },
    listEntities: async ({ entityType }) => { calls.push('list:' + entityType); return { entities: [] }; },
    getOrCreateLocalIdentity: async () => { calls.push('identity'); return { identity: {
      tenantId: 'tenant_test', propertyId: 'property_test', deviceId: 'device_test'
    }}; },
    transactBusinessChange: async () => { calls.push('write'); return { version: 1 }; }
  };
}

test('native UPI repository blocks reads and writes until the main PMS storage promise resolves true', async () => {
  const previous = globalThis.AureliaPmsStorageReady;
  const calls = [];
  globalThis.AureliaPmsStorageReady = Promise.resolve(false);
  try {
    const repository = createAureliaUPIRepository({ plugin: fakePlugin(calls) });
    await assert.rejects(repository.listSessions(), /Native PMS storage is not ready/);
    await assert.rejects(repository.get('upi_session', 'session_1'), /Native PMS storage is not ready/);
    await assert.rejects(repository.saveSession({
      id: 'session_1', status: 'CREATED', amountPaise: 100
    }), /Native PMS storage is not ready/);
    assert.deepEqual(calls, []);
  } finally {
    if (previous === undefined) delete globalThis.AureliaPmsStorageReady;
    else globalThis.AureliaPmsStorageReady = previous;
  }
});

test('native UPI repository resumes normal encrypted reads and writes after verified PMS readiness', async () => {
  const previous = globalThis.AureliaPmsStorageReady;
  const calls = [];
  globalThis.AureliaPmsStorageReady = Promise.resolve(true);
  try {
    const repository = createAureliaUPIRepository({ plugin: fakePlugin(calls) });
    assert.deepEqual(await repository.listSessions(), []);
    const saved = await repository.saveSession({
      id: 'session_1', status: 'CREATED', amountPaise: 100
    });
    assert.equal(saved.version, 1);
    assert.ok(calls.includes('list:upi_session'));
    assert.ok(calls.includes('identity'));
    assert.ok(calls.includes('write'));
  } finally {
    if (previous === undefined) delete globalThis.AureliaPmsStorageReady;
    else globalThis.AureliaPmsStorageReady = previous;
  }
});
