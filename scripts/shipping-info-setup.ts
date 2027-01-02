/**
 * Setup and checks for holding international orders with incomplete shipping info.
 *
 * Read-only:
 *   npm run shipping-info -- --step statuses
 *       List Salla order statuses (finds the hold status if it already exists).
 *   npm run shipping-info -- --step scan [--days 30]
 *       How many recent international orders would be held, and why.
 *
 * Write (add --confirm):
 *   npm run shipping-info -- --step name --order <id> --first A --middle B --last C [--confirm]
 *       Write the receiver name the way the form does and print the shipping fee
 *       before and after. Without --confirm it only prints the body.
 *   npm run shipping-info -- --step create-status --confirm
 *       Create the "بانتظار استكمال بيانات الشحن" sub-status under "طلب جديد".
 */
import { loadEnvConfig } from '@next/env';
import process from 'process';

loadEnvConfig(process.cwd());

const HOLD_STATUS_NAME = 'بانتظار استكمال بيانات الشحن';
const NEW_ORDER_PARENT_ID = 449146439;

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}
const has = (name: string) => process.argv.includes(`--${name}`);
const merchantId = () => process.env.NEXT_PUBLIC_MERCHANT_ID || '1696031053';

async function main() {
  const { sallaMakeRequest } = await import('@/app/lib/salla-oauth');
  const step = arg('step');

  if (step === 'statuses') {
    const result = await sallaMakeRequest<{ data: any[] }>(merchantId(), '/orders/statuses', { throwOnError: true });
    for (const status of result?.data ?? []) {
      console.log(`${status.id}\t${status.type}\t${status.slug}\tparent=${status.parent?.id ?? '-'}\t${status.name}`);
    }
    return;
  }

  if (step === 'create-status') {
    const existing = await sallaMakeRequest<{ data: any[] }>(merchantId(), '/orders/statuses', { throwOnError: true });
    const found = (existing?.data ?? []).find((s) => s.name === HOLD_STATUS_NAME);
    if (found) {
      console.log(`Already exists: ${found.id}`);
      return;
    }
    if (!has('confirm')) {
      console.log(`Would create "${HOLD_STATUS_NAME}" under ${NEW_ORDER_PARENT_ID}. Add --confirm.`);
      return;
    }
    const created = await sallaMakeRequest<{ data: any }>(merchantId(), '/orders/statuses', {
      method: 'POST',
      throwOnError: true,
      body: JSON.stringify({
        parent_id: NEW_ORDER_PARENT_ID,
        name: HOLD_STATUS_NAME,
        message: 'نحتاج استكمال الاسم الثلاثي وعنوان الشحن لطلبك، أرسلنا لك رابطًا عبر واتساب.',
        icon: 'sicon-location',
        is_active: true,
      }),
    });
    console.log(JSON.stringify(created?.data, null, 2));
    console.log(`\nHold status id: ${created?.data?.id}. Save it at /admin/order-prep/shipping-info.`);
    return;
  }

  if (step === 'name') {
    const orderId = arg('order');
    if (!orderId) throw new Error('Missing --order');
    const { fetchLiveOrder } = await import('@/app/lib/order-prep/salla-live');
    const { addressDiffers, buildReceiverUpdatePayload, extractShippingInfo, feeDropped, parseSubmission, shippingFeeOf } =
      await import('@/app/lib/shipping-info/rules');
    const read = async () => {
      const [live, shipments] = await Promise.all([
        fetchLiveOrder(merchantId(), orderId),
        sallaMakeRequest<{ data: any[] }>(merchantId(), `/orders/${orderId}/shipments`, { throwOnError: true }),
      ]);
      if (live.kind !== 'ok') throw new Error(`Salla read failed: ${live.kind}`);
      const outbound = (shipments?.data ?? []).filter((s) => s?.type !== 'return' && s?.ship_to);
      return { ...live.detail, shipments: outbound } as Record<string, any>;
    };
    const report = (label: string, order: Record<string, any>) =>
      console.log(label, { ...extractShippingInfo(order), fee: shippingFeeOf(order), total: order.amounts?.total, courier: order.shipments[0]?.courier_name });
    const before = await read();
    report('Before:', before);
    const info = extractShippingInfo(before);
    const parsed = parseSubmission({ ...info, firstName: arg('first'), middleName: arg('middle'), lastName: arg('last') });
    if (!parsed.ok) throw new Error(`Incomplete: ${parsed.errors.join(', ')}`);
    if (addressDiffers(before, parsed.value)) throw new Error('Address would differ; this step only changes the name');
    const body = buildReceiverUpdatePayload(before, parsed.value);
    console.log('PUT body:', JSON.stringify(body));
    if (!has('confirm')) {
      console.log('Dry run. Add --confirm to write.');
      return;
    }
    await sallaMakeRequest(merchantId(), `/orders/${orderId}`, { method: 'PUT', body: JSON.stringify(body), throwOnError: true });
    const after = await read();
    report('After:', after);
    console.log(feeDropped(shippingFeeOf(before), shippingFeeOf(after)) ? 'FEE DROPPED' : 'Fee kept');
    return;
  }

  if (step === 'scan') {
    const { prisma } = await import('@/lib/prisma');
    const { detectInternationalOrder } = await import('@/app/lib/order-destination');
    const { extractShippingInfo, findMissingFields } = await import('@/app/lib/shipping-info/rules');
    const days = Number(arg('days') ?? 30);
    const rows = await prisma.sallaOrder.findMany({
      where: { merchantId: merchantId(), placedAt: { gte: new Date(Date.now() - days * 86_400_000) } },
      select: { rawOrder: true, customerCountry: true },
    });
    const counts: Record<string, number> = { international: 0, held: 0, name: 0, district: 0, street: 0 };
    for (const row of rows) {
      if (!detectInternationalOrder(row.rawOrder).isInternational) continue;
      counts.international += 1;
      const missing = findMissingFields(extractShippingInfo(row.rawOrder));
      if (missing.length > 0) counts.held += 1;
      for (const field of missing) counts[field] += 1;
    }
    console.log(`Last ${days} days:`, counts);
    await prisma.$disconnect();
    return;
  }

  console.log('Usage: see the header of scripts/shipping-info-setup.ts');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
