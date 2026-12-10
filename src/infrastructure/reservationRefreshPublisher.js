const env = require('../config/env');

const SOURCE = 'dys-sub-ml-orders-v2';
const CHANNEL = 'mercadolibre';
const MESSAGE_TYPE = 'reservation.refresh.requested';
const SPEC_VERSION = '1';

let pubSubClient = null;

function getPubSubClient() {
  if (!pubSubClient) {
    const { PubSub } = require('@google-cloud/pubsub');
    pubSubClient = new PubSub();
  }
  return pubSubClient;
}

function resolveOccurredAt(occurredAt) {
  const value = occurredAt instanceof Date ? occurredAt : new Date(occurredAt || Date.now());
  return Number.isNaN(value.getTime()) ? new Date().toISOString() : value.toISOString();
}

function hasValue(value) {
  return value !== null && value !== undefined && String(value).trim() !== '';
}

function buildReservationRefreshMessage({ orderId, upstreamEventId, occurredAt }) {
  const normalizedOrderId = String(orderId);
  return {
    specVersion: SPEC_VERSION,
    type: MESSAGE_TYPE,
    channel: CHANNEL,
    orderId: normalizedOrderId,
    source: SOURCE,
    eventId: `${SOURCE}:${upstreamEventId}:${normalizedOrderId}`,
    occurredAt: resolveOccurredAt(occurredAt)
  };
}

function withTimeout(promise, timeoutMs) {
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`reservation refresh publish timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });

  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function publishReservationRefreshRequested({ orderId, upstreamEventId, occurredAt }) {
  const topic = env.reservationRefreshTopic;
  if (!topic) {
    return { status: 'skipped', reason: 'topic_not_configured' };
  }

  if (!hasValue(orderId) || !hasValue(upstreamEventId)) {
    return { status: 'skipped', reason: 'missing_identity' };
  }

  const message = buildReservationRefreshMessage({ orderId, upstreamEventId, occurredAt });

  try {
    const messageId = await withTimeout(
      getPubSubClient()
        .topic(topic)
        .publishMessage({
          data: Buffer.from(JSON.stringify(message), 'utf8'),
          attributes: {
            type: MESSAGE_TYPE,
            channel: CHANNEL,
            specVersion: SPEC_VERSION
          }
        }),
      env.reservationRefreshPublishTimeoutMs
    );

    return { status: 'published', topic, messageId: messageId || null };
  } catch (error) {
    return { status: 'failed', topic, error };
  }
}

module.exports = {
  SOURCE,
  publishReservationRefreshRequested
};
