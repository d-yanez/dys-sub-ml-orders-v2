const test = require('node:test');
const assert = require('node:assert/strict');

const {
  MongoClient,
  MongoNetworkError,
  MongoServerError,
  MongoServerSelectionError
} = require('mongodb');

// Security baseline: GHSA-qmhq-mh7j-xr7c (critical, SRV redirect) and
// GHSA-77w5-j825-v4qm (high, replies leak on timeout) are patched from 7.8.0 only,
// so the 6.x line can never satisfy `pnpm audit --audit-level high`.
const MONGO_DRIVER_MINIMUM_MAJOR = 7;

// Mirrors the option object in src/infrastructure/mongoClient.js. A driver major that
// renames or drops one of these would silently change production pool and timeout
// behaviour, so constructing a client with exactly this object is pinned here.
const PRODUCTION_CLIENT_OPTIONS = {
  maxPoolSize: 20,
  minPoolSize: 1,
  serverSelectionTimeoutMS: 5000,
  socketTimeoutMS: 15000,
  retryWrites: true
};

test('installed mongodb driver major satisfies the patched security baseline', () => {
  const { version } = require('mongodb/package.json');
  const major = Number.parseInt(version.split('.')[0], 10);

  assert.ok(
    major >= MONGO_DRIVER_MINIMUM_MAJOR,
    `mongodb ${version} is below the patched major ${MONGO_DRIVER_MINIMUM_MAJOR}.x`
  );
});

test('mongodb client accepts the production connection options', async () => {
  assert.equal(typeof MongoClient, 'function');

  const client = new MongoClient('mongodb://127.0.0.1:27017/test', PRODUCTION_CLIENT_OPTIONS);
  try {
    assert.equal(client.options.maxPoolSize, 20);
    assert.equal(client.options.minPoolSize, 1);
    assert.equal(client.options.serverSelectionTimeoutMS, 5000);
    assert.equal(client.options.socketTimeoutMS, 15000);
    assert.equal(client.options.retryWrites, true);
  } finally {
    await client.close();
  }
});

test('mongodb client still emits the serverDescriptionChanged event used for logging', async () => {
  const client = new MongoClient('mongodb://127.0.0.1:27017/test', PRODUCTION_CLIENT_OPTIONS);
  const handler = () => {};
  try {
    client.on('serverDescriptionChanged', handler);
    assert.equal(client.listenerCount('serverDescriptionChanged'), 1);
    client.removeListener('serverDescriptionChanged', handler);
    assert.equal(client.listenerCount('serverDescriptionChanged'), 0);
  } finally {
    await client.close();
  }
});

test('mongo server errors keep the code and codeName fields the repositories branch on', () => {
  const duplicateKey = new MongoServerError({
    message: 'E11000 duplicate key error',
    code: 11000,
    codeName: 'DuplicateKey'
  });
  assert.equal(duplicateKey.name, 'MongoServerError');
  assert.equal(duplicateKey.code, 11000);
  assert.equal(duplicateKey.codeName, 'DuplicateKey');

  const indexNotFound = new MongoServerError({
    message: 'index not found with name [ux_order_orderId]',
    code: 27,
    codeName: 'IndexNotFound'
  });
  assert.equal(indexNotFound.codeName, 'IndexNotFound');
});

test('mongodb keeps exporting the connection error classes', () => {
  assert.equal(typeof MongoServerSelectionError, 'function');
  assert.equal(typeof MongoNetworkError, 'function');
  assert.equal(MongoServerSelectionError.name, 'MongoServerSelectionError');
  assert.equal(MongoNetworkError.name, 'MongoNetworkError');
});
