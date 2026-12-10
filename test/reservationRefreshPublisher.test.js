const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

const publisherPath = require.resolve('../src/infrastructure/reservationRefreshPublisher');

const publishCalls = [];
let stubEnv = {};
let stubPublish = null;
const originalLoad = Module._load;

Module._load = function patchedLoad(request, parent, isMain) {
  if (request === '../config/env') {
    return {
      reservationRefreshTopic: 'topic-inventory-reservation-refresh',
      reservationRefreshPublishTimeoutMs: 50,
      ...stubEnv
    };
  }
  if (request === '@google-cloud/pubsub') {
    return {
      PubSub: class FakePubSub {
        topic(topicName) {
          return {
            publishMessage: async (payload) => {
              publishCalls.push({ topicName, ...payload });
              if (stubPublish) {
                return stubPublish(payload);
              }
              return 'message-1';
            }
          };
        }
      }
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

test.after(() => {
  Module._load = originalLoad;
  delete require.cache[publisherPath];
});

function loadPublisher({ env = {}, publish = null } = {}) {
  stubEnv = env;
  stubPublish = publish;
  publishCalls.length = 0;
  delete require.cache[publisherPath];
  return { publisher: require(publisherPath), publishCalls };
}

const OCCURRED_AT = new Date('2026-12-10T02:00:00.000Z');

test('publishes the C4 reservation refresh envelope and attributes', async () => {
  const { publisher, publishCalls } = loadPublisher();

  const result = await publisher.publishReservationRefreshRequested({
    orderId: 2000017470612098,
    upstreamEventId: 'payload:event-1',
    occurredAt: OCCURRED_AT
  });

  assert.deepEqual(result, { status: 'published', topic: 'topic-inventory-reservation-refresh', messageId: 'message-1' });
  assert.equal(publishCalls.length, 1);
  assert.equal(publishCalls[0].topicName, 'topic-inventory-reservation-refresh');
  assert.deepEqual(publishCalls[0].attributes, {
    type: 'reservation.refresh.requested',
    channel: 'mercadolibre',
    specVersion: '1'
  });
  assert.deepEqual(JSON.parse(publishCalls[0].data.toString('utf8')), {
    specVersion: '1',
    type: 'reservation.refresh.requested',
    channel: 'mercadolibre',
    orderId: '2000017470612098',
    source: 'dys-sub-ml-orders-v2',
    eventId: 'dys-sub-ml-orders-v2:payload:event-1:2000017470612098',
    occurredAt: '2026-12-10T02:00:00.000Z'
  });
});

test('is a no-op when RESERVATION_REFRESH_TOPIC is unset', async () => {
  const { publisher, publishCalls } = loadPublisher({ env: { reservationRefreshTopic: '' } });

  const result = await publisher.publishReservationRefreshRequested({
    orderId: '2000017470612098',
    upstreamEventId: 'payload:event-1',
    occurredAt: OCCURRED_AT
  });

  assert.deepEqual(result, { status: 'skipped', reason: 'topic_not_configured' });
  assert.equal(publishCalls.length, 0);
});

test('is a no-op when the order or upstream event identity is missing', async () => {
  const { publisher, publishCalls } = loadPublisher();

  assert.deepEqual(
    await publisher.publishReservationRefreshRequested({ orderId: null, upstreamEventId: 'payload:event-1', occurredAt: OCCURRED_AT }),
    { status: 'skipped', reason: 'missing_identity' }
  );
  assert.deepEqual(
    await publisher.publishReservationRefreshRequested({ orderId: '2000017470612098', upstreamEventId: null, occurredAt: OCCURRED_AT }),
    { status: 'skipped', reason: 'missing_identity' }
  );
  assert.equal(publishCalls.length, 0);
});

test('returns a failed result instead of throwing when the publish rejects', async () => {
  const { publisher } = loadPublisher({
    publish: async () => {
      throw new Error('pubsub unavailable');
    }
  });

  const result = await publisher.publishReservationRefreshRequested({
    orderId: '2000017470612098',
    upstreamEventId: 'payload:event-1',
    occurredAt: OCCURRED_AT
  });

  assert.equal(result.status, 'failed');
  assert.equal(result.topic, 'topic-inventory-reservation-refresh');
  assert.equal(result.error.message, 'pubsub unavailable');
});

test('returns a failed result when the publish exceeds the configured timeout', async () => {
  const { publisher } = loadPublisher({
    env: { reservationRefreshPublishTimeoutMs: 25 },
    publish: () => new Promise(() => {})
  });

  const startedAt = Date.now();
  const result = await publisher.publishReservationRefreshRequested({
    orderId: '2000017470612098',
    upstreamEventId: 'payload:event-1',
    occurredAt: OCCURRED_AT
  });

  assert.equal(result.status, 'failed');
  assert.match(result.error.message, /timed out/);
  assert.equal(Date.now() - startedAt < 2000, true);
});
