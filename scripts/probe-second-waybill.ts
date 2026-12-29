/**
 * Live probe: does Salla make a second waybill for an order that already has
 * one? Needed to know whether a supplementary shipment (missing pieces sent
 * later) can get its label from Salla or must be entered by hand.
 *
 * Read-only (default): lists the order's shipments.
 *   npm run probe:second-waybill -- --order <id>
 * One write, never repeated (may cost a real waybill; cancel it in Salla after):
 *   npm run probe:second-waybill -- --order <id> --confirm
 *
 * The write is refused unless the order already has a labelled shipment and
 * carries a do-not-ship flag, so only a prepared test order can be used.
 */
import { loadEnvConfig } from '@next/env';
import process from 'process';
import { createShippingPolicy } from '@/app/lib/shipping/salla-policy';
import { callSalla } from '@/app/lib/salla-transactions';
import { prisma } from '@/lib/prisma';

loadEnvConfig(process.cwd());
const MERCHANT_ID = process.env.NEXT_PUBLIC_MERCHANT_ID || '1696031053';
const WAIT_MS = 45_000;

type Row = { id: string; type: string; courier: string; tracking: string; label: boolean };

async function shipments(orderId: string): Promise<Row[]> {
  const body = await callSalla(MERCHANT_ID, 'GET', `/orders/${encodeURIComponent(orderId)}/shipments`);
  return (Array.isArray(body?.data) ? body.data : []).map((entry: any) => ({
    id: String(entry?.id ?? ''),
    type: String(entry?.type ?? ''),
    courier: String(entry?.courier_name ?? ''),
    tracking: String(entry?.tracking_number ?? ''),
    label: Boolean(entry?.label?.url ?? entry?.label),
  }));
}

async function main() {
  const index = process.argv.indexOf('--order');
  const orderId = index >= 0 ? process.argv[index + 1] : '';
  if (!/^\d+$/.test(orderId ?? '')) throw new Error('--order <Salla order id> is required');
  const before = await shipments(orderId);
  console.table(before);
  if (!process.argv.includes('--confirm')) return;

  if (!before.some((row) => row.label && row.type !== 'return')) throw new Error('Refused: the order has no first waybill');
  const flag = await prisma.orderDoNotShipFlag.findUnique({ where: { merchantId_orderId: { merchantId: MERCHANT_ID, orderId } } });
  if (!flag) throw new Error('Refused: put the do-not-ship flag on this test order first');

  console.log('Salla answered:', await createShippingPolicy(MERCHANT_ID, orderId));
  const known = new Set(before.map((row) => row.id));
  const deadline = Date.now() + WAIT_MS;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 5_000));
    const added = (await shipments(orderId)).filter((row) => !known.has(row.id));
    if (added.length > 0) {
      console.log('RESULT: a second shipment was created');
      console.table(added);
      return;
    }
  }
  console.log(`RESULT: no second shipment after ${WAIT_MS / 1000}s`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
