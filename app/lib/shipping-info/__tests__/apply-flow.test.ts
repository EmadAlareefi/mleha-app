import assert from 'node:assert/strict';
import tls from 'node:tls';
import test, { beforeEach } from 'node:test';
import { MockAgent, setGlobalDispatcher } from 'undici';

/**
 * The submit → hold → staff confirm flow against an in-memory Salla that, like
 * the real one, makes shipping free whenever ship_to is written.
 */
const HOLD = '75345945';
const NEW = '449146439';

let salla: { status: string; fee: number; name: string; block: string; street: string; puts: any[]; wipesOnName: boolean };
let row: Record<string, any>;

const detail = () => ({
  id: 1,
  status: { id: Number(salla.status), slug: 'under_review', customized: { id: Number(salla.status), name: 's' } },
  amounts: { shipping_cost: { amount: salla.fee, currency: 'SAR' }, total: { amount: 100 + salla.fee, currency: 'SAR' } },
  payment_actions: {},
});
const shipments = () => [
  { type: 'shipment', courier_id: 9, ship_to: { name: salla.name, phone: '971501234567', country_code: 'AE', block: salla.block, street_number: salla.street } },
];

function handle(method: string, path: string, body: any): { status: number; body: unknown } {
  if (method === 'PUT') {
    salla.puts.push(body);
    if (body.receiver?.name) salla.name = body.receiver.name;
    if (body.ship_to || salla.wipesOnName) salla.fee = 0;
    return { status: 200, body: { data: {} } };
  }
  if (method === 'POST' && path.endsWith('/status')) {
    salla.status = String(body.status_id ?? body.sub_status_id);
    return { status: 200, body: { data: {} } };
  }
  return { status: 200, body: { data: path.endsWith('/shipments') ? shipments() : detail() } };
}

// Nothing here may reach the real Salla, whichever client a helper uses.
tls.connect = (() => {
  throw new Error('network is blocked in this test');
}) as typeof tls.connect;

const agent = new MockAgent();
agent.disableNetConnect();
for (const method of ['GET', 'PUT', 'POST']) {
  agent
    .get('https://api.salla.dev')
    .intercept({ path: () => true, method })
    .reply((options) => {
      const out = handle(method, options.path, options.body ? JSON.parse(String(options.body)) : null);
      return { statusCode: out.status, data: JSON.stringify(out.body) };
    })
    .persist();
}
globalThis.fetch = (async (url: string, init?: RequestInit) => {
  const out = handle(init?.method ?? 'GET', new URL(String(url)).pathname, init?.body ? JSON.parse(String(init.body)) : null);
  return new Response(JSON.stringify(out.body), { status: out.status });
}) as typeof fetch;

(globalThis as any).prisma = {
  sallaAuth: { findUnique: async () => ({ accessToken: 't', expiresAt: new Date(Date.now() + 30 * 86_400_000) }) },
  settings: { findMany: async () => [{ key: 'shipping_info.hold_status_id', value: HOLD }] },
  shippingInfoRequest: {
    findUnique: async () => ({ ...row }),
    findUniqueOrThrow: async () => ({ ...row }),
    updateMany: async ({ data }: any) => {
      if (!['pending', 'failed'].includes(row.status)) return { count: 0 };
      row = { ...row, ...data, attempts: 1 };
      return { count: 1 };
    },
    update: async ({ data }: any) => (row = { ...row, ...data }),
  },
};

const answers = { firstName: 'Sara', middleName: 'Ahmad', lastName: 'Saleh', district: 'Al Nakheel', street: 'Street 5' };

// Node's built-in fetch installs its own global dispatcher when first touched, so touch it now.
new Response('');

beforeEach(() => {
  setGlobalDispatcher(agent);
  salla = { status: HOLD, fee: 89.98, name: 'Sara Saleh', block: 'Al Nakheel', street: 'Street 5', puts: [], wipesOnName: false };
  row = {
    id: 'r', merchantId: 'm', orderId: '1', orderNumber: '1', status: 'pending', holdActive: true, holdStatusSet: true,
    originalStatusId: NEW, submittedAt: new Date(), submittedData: answers, appliedAt: null, attempts: 0,
  };
});

const service = import('../service');

test('name only: written without ship_to, fee kept, order released', async () => {
  const { applyShippingInfo } = await service;
  assert.deepEqual(await applyShippingInfo('r'), { ok: true });
  assert.equal(salla.puts.length, 1);
  assert.deepEqual(Object.keys(salla.puts[0]), ['receiver']);
  assert.equal(salla.name, 'Sara Ahmad Saleh');
  assert.equal(salla.fee, 89.98);
  assert.equal(salla.status, NEW);
  assert.equal(row.status, 'applied');
  assert.equal(row.holdActive, false);
});

test('new address: held for staff, and confirm waits until Salla has it', async () => {
  const { applyShippingInfo, confirmStaffUpdate } = await service;
  salla.block = '';
  assert.deepEqual(await applyShippingInfo('r'), { ok: true });
  assert.equal(row.status, 'needs_address');
  assert.equal(row.holdActive, true);
  assert.equal(salla.status, HOLD);
  assert.equal(salla.fee, 89.98);

  assert.equal((await confirmStaffUpdate('r', 'staff')).ok, false);
  assert.equal(row.status, 'needs_address');

  salla.block = 'Al Nakheel';
  assert.deepEqual(await confirmStaffUpdate('r', 'staff'), { ok: true });
  assert.equal(row.status, 'applied');
  assert.equal(row.resolvedByName, 'staff');
  assert.equal(salla.status, NEW);
});

test('staff edit that loses the fee is caught on confirm', async () => {
  const { applyShippingInfo, confirmStaffUpdate } = await service;
  salla.block = '';
  await applyShippingInfo('r');
  Object.assign(salla, { block: 'Al Nakheel', fee: 0 });
  assert.equal((await confirmStaffUpdate('r', 'staff')).ok, false);
  assert.equal(row.status, 'fee_dropped');
  assert.equal(row.holdActive, true);
  assert.deepEqual(row.submittedData.shippingFee, { before: 89.98, after: 0, currency: 'SAR' });
});

test('a fee lost on the name update holds the order; staff can still release it', async () => {
  const { applyShippingInfo, releaseShippingInfoHold } = await service;
  salla.wipesOnName = true;
  await applyShippingInfo('r');
  assert.equal(row.status, 'fee_dropped');
  assert.equal(salla.status, HOLD);
  assert.deepEqual(await releaseShippingInfoHold('r', 'staff'), { ok: true });
  assert.equal(row.status, 'released');
  assert.equal(salla.status, NEW);
});
