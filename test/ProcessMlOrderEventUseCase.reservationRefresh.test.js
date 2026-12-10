const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

const useCasePath = require.resolve('../src/useCases/ProcessMlOrderEventUseCase');

async function runProcessFlow({
  upsertError = null,
  itemError = null,
  shipmentError = null,
  registerInserted = true,
  publishRefresh = async () => ({ status: 'published', topic: 'topic-inventory-reservation-refresh', messageId: 'm-1' })
} = {}) {
  const sequence = [];
  const records = [];
  const refreshCalls = [];
  const originalLoad = Module._load;

  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'uuid') {
      return { v4: () => 'test-uuid' };
    }
    if (request === '../config/env') {
      return {
        serviceName: 'dys-sub-ml-orders-v2-test',
        nodeEnv: 'test',
        subscriptionName: 'test-subscription',
        processTotalBudgetMs: 30000,
        processingLeaseMs: 1000
      };
    }
    if (request === '../infrastructure/logContext') {
      return {
        createLogContext: (input) => ({ ...input }),
        updateLogContext: (ctx, patch) => Object.assign(ctx, patch),
        createLogger: () => ({
          debug: (record) => records.push({ level: 'debug', ...record }),
          info: (record) => records.push({ level: 'info', ...record }),
          warn: (record) => records.push({ level: 'warn', ...record }),
          error: (record) => records.push({ level: 'error', ...record })
        })
      };
    }
    if (request === '../infrastructure/telegramClient') {
      return { sendTelegramNotification: async () => {} };
    }
    if (request === '../infrastructure/reservationRefreshPublisher') {
      return {
        SOURCE: 'dys-sub-ml-orders-v2',
        publishReservationRefreshRequested: async (input) => {
          sequence.push('publish');
          refreshCalls.push(input);
          return publishRefresh(input);
        }
      };
    }
    if (request === '../repositories/eventOrderLogsRepository') {
      return {
        registerOrderProcessing: async () => ({
          inserted: registerInserted,
          selector: { eventId: 'payload:event-1' }
        }),
        isOrderEventRegistered: async () => false,
        resolveEventId: ({ payload, messageId }) => {
          if (payload && payload._id) {
            return `payload:${payload._id}`;
          }
          return messageId ? `pubsub:${messageId}` : null;
        },
        appendOrderPhase: async () => {},
        updateOrderEventStatus: async () => {},
        claimTelegramSend: async () => true,
        markTelegramSent: async () => {},
        clearTelegramClaim: async () => {}
      };
    }
    if (request === '../repositories/leaseLock') {
      return {
        acquireLease: async () => ({ acquired: true, lock: { leaseUntil: new Date('2026-12-10T02:00:00.000Z') } }),
        releaseLease: async () => {}
      };
    }
    if (request === '../repositories/orderRepository') {
      return {
        upsertOrderDocument: async () => {
          if (upsertError) {
            throw upsertError;
          }
          sequence.push('upsert');
        },
        updateOrderEnrichment: async () => {
          sequence.push('enrichment');
          return { matchedCount: 1, modifiedCount: 1, staleSkipped: false };
        }
      };
    }
    if (request === '../services/mlService') {
      return {
        getMlOrder: async () => ({
          elapsedMs: 1,
          attempts: 1,
          data: {
            id: 2000017470612098,
            pack_id: null,
            status: 'paid',
            status_detail: 'accredited',
            fulfilled: null,
            tags: ['paid'],
            shipping: { id: 'ship-123' },
            payments: [],
            order_items: [
              { item: { id: 'MLC123456789', variation_id: null, title: 'sku item' }, quantity: 1 }
            ]
          }
        }),
        getMlShipment: async () => {
          if (shipmentError) {
            throw shipmentError;
          }
          return { elapsedMs: 1, attempts: 1, data: { logistic_type: 'xd_drop_off', last_updated: '2026-12-10T01:00:00.000Z' } };
        },
        getMlItem: async () => {
          if (itemError) {
            throw itemError;
          }
          return { elapsedMs: 1, attempts: 1, data: { permalink: 'https://articulo.mercadolibre.cl/x' } };
        }
      };
    }
    if (request === '../services/stockService') {
      return {
        getStockBySku: async () => ({ elapsedMs: 1, attempts: 1, rows: [] }),
        getStockCircuitSnapshot: () => ({ state: 'closed' })
      };
    }
    if (request === '../services/telegramMessageBuilder') {
      return {
        buildTelegramHtml: () => '<p>ok</p>',
        buildErrorTelegramHtml: () => '<p>error</p>'
      };
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    delete require.cache[useCasePath];
    const ProcessMlOrderEventUseCase = require('../src/useCases/ProcessMlOrderEventUseCase');
    const payload = Buffer.from(JSON.stringify({ _id: 'event-1', resource: '/orders/2000017470612098' })).toString('base64');
    const result = await ProcessMlOrderEventUseCase.execute({
      message: { data: payload, attributes: { traceId: 'trace-refresh-test' }, messageId: 'msg-1' }
    });
    return { result, records, refreshCalls, sequence };
  } finally {
    Module._load = originalLoad;
    delete require.cache[useCasePath];
  }
}

test('publishes one refresh request for the order after the upsert and enrichment', async () => {
  const { result, refreshCalls, sequence } = await runProcessFlow();

  assert.equal(result.ackStatus, 204);
  assert.equal(refreshCalls.length, 1);
  assert.equal(refreshCalls[0].orderId, '2000017470612098');
  assert.equal(refreshCalls[0].upstreamEventId, 'payload:event-1');
  assert.equal(refreshCalls[0].occurredAt instanceof Date, true);
  assert.deepEqual(sequence, ['upsert', 'enrichment', 'enrichment', 'publish']);
});

test('publishes the refresh even when the post-upsert item enrichment fails', async () => {
  const { result, refreshCalls } = await runProcessFlow({ itemError: new Error('ml item unavailable') });

  assert.equal(result.ackStatus, 204);
  assert.equal(refreshCalls.length, 1);
  assert.equal(refreshCalls[0].orderId, '2000017470612098');
});

test('publishes the refresh when shipment enrichment aborts processing after the upsert', async () => {
  const { result, refreshCalls } = await runProcessFlow({ shipmentError: new Error('ml shipment unavailable') });

  assert.equal(result.ackStatus, 500);
  assert.equal(refreshCalls.length, 1);
});

test('never publishes a refresh when the order upsert fails', async () => {
  const { result, refreshCalls } = await runProcessFlow({ upsertError: new Error('mongo write failed') });

  assert.deepEqual(result, { ackStatus: 204, traceId: 'trace-refresh-test', orderId: '2000017470612098' });
  assert.equal(refreshCalls.length, 0);
});

test('never publishes a refresh for an already registered event', async () => {
  const { result, refreshCalls } = await runProcessFlow({ registerInserted: false });

  assert.equal(result.ackStatus, 204);
  assert.equal(result.duplicate, true);
  assert.equal(refreshCalls.length, 0);
});

test('logs and swallows a rejected refresh publish without changing the ACK', async () => {
  const { result, records } = await runProcessFlow({
    publishRefresh: async () => {
      throw new Error('publisher blew up');
    }
  });

  assert.equal(result.ackStatus, 204);
  const failure = records.find((record) => record.event === 'reservation_refresh_publish_failed');
  assert.ok(failure);
  assert.equal(failure.level, 'error');
  assert.equal(failure.orderId, '2000017470612098');
  assert.equal(failure.source, 'dys-sub-ml-orders-v2');
  assert.match(failure.errorDetails, /publisher blew up/);
});

test('logs and swallows a failed refresh publish result without changing the ACK', async () => {
  const { result, records } = await runProcessFlow({
    publishRefresh: async () => ({ status: 'failed', topic: 'topic-inventory-reservation-refresh', error: new Error('deadline exceeded') })
  });

  assert.equal(result.ackStatus, 204);
  const failure = records.find((record) => record.event === 'reservation_refresh_publish_failed');
  assert.ok(failure);
  assert.equal(failure.level, 'error');
  assert.equal(failure.orderId, '2000017470612098');
  assert.equal(failure.source, 'dys-sub-ml-orders-v2');
  assert.match(failure.errorDetails, /deadline exceeded/);
});
