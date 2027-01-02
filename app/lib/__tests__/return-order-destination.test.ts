import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveOrderDestination, type DestinationDeps } from '../returns/order-destination';

const liveOrder = { id: 1283796155 };
const deps = (
  shipments: Awaited<ReturnType<DestinationDeps['fetchShipments']>>,
  stored: unknown = null,
): DestinationDeps => ({ fetchShipments: async () => shipments, loadStoredOrder: async () => stored });
const sentTo = (code: string) => ({ ok: true as const, shipments: [{ type: 'shipment', ship_to: { country_code: code } }] });
const failed = { ok: false as const, error: 'salla_request_failed' };

test('the outbound shipment decides when the live order has no address', async () => {
  assert.equal((await resolveOrderDestination('m', liveOrder, deps(sentTo('AE')))).destination, 'international');
  assert.equal((await resolveOrderDestination('m', liveOrder, deps(sentTo('SA')))).destination, 'domestic');
});

test('falls back to the stored order when Salla has no shipment or fails', async () => {
  const stored = { shipping: { address: { country_code: 'KW' } } };
  assert.equal((await resolveOrderDestination('m', liveOrder, deps({ ok: true, shipments: [] }, stored))).destination, 'international');
  assert.equal((await resolveOrderDestination('m', liveOrder, deps(failed, stored))).destination, 'international');
});

test('tells a failed lookup apart from an order without an address', async () => {
  assert.deepEqual(await resolveOrderDestination('m', liveOrder, deps(failed)), { destination: 'unknown', lookupFailed: true });
  assert.deepEqual(await resolveOrderDestination('m', liveOrder, deps({ ok: true, shipments: [] })), {
    destination: 'unknown',
    lookupFailed: false,
  });
});
