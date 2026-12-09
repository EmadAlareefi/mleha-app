/**
 * Relabels warehouse scans saved with the wrong carrier (DHL/Aramex/Naqel saved as "unknown"
 * or "aramex") using the courier Salla made the waybill with.
 * Dry run by default; pass --apply to write.
 *   npx tsx --env-file=.env.local scripts/backfill-shipment-companies.ts [--apply]
 */
import { PrismaClient } from '@prisma/client';
import { companyFromCourierName } from '../lib/shipment-detector';

const prisma = new PrismaClient();
const apply = process.argv.includes('--apply');

async function main() {
  const shipments = await prisma.shipment.findMany({
    where: { company: { in: ['unknown', 'aramex', 'messenger'] } },
    select: { id: true, trackingNumber: true, company: true },
  });
  const sallaShipments = await prisma.sallaShipment.findMany({
    where: { trackingNumber: { in: shipments.map((s) => s.trackingNumber) } },
    select: { trackingNumber: true, courierName: true },
  });
  const courierByTracking = new Map(sallaShipments.map((s) => [s.trackingNumber, s.courierName]));

  const changes: Record<string, number> = {};
  for (const shipment of shipments) {
    const courierName = courierByTracking.get(shipment.trackingNumber);
    const company = companyFromCourierName(courierName, shipment.trackingNumber);
    if (!company || company.id === shipment.company) continue;
    const key = `${shipment.company} -> ${company.id}`;
    changes[key] = (changes[key] ?? 0) + 1;
    if (apply) {
      await prisma.shipment.update({ where: { id: shipment.id }, data: { company: company.id } });
    }
  }
  console.log(apply ? 'Applied:' : 'Dry run (pass --apply to write):', changes);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
