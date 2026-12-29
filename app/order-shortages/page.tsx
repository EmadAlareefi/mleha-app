export const dynamic = 'force-dynamic';
export const revalidate = 0;

import { getServerSession } from 'next-auth';
import { AppPageShell } from '@/components/dashboard/app-page-shell';
import { authOptions } from '@/app/lib/auth';
import { hasServiceAccess } from '@/app/lib/service-access';
import MissingItemsClient from './MissingItemsClient';
import SourcingClient from './SourcingClient';

/** Whoever supplies missing pieces gets the work tabs; packers only the log they had before. */
export default async function OrderShortagesPage() {
  const session = await getServerSession(authOptions);
  const canSource = hasServiceAccess(session, ['shortage-sourcing']);
  return (
    <AppPageShell title="نواقص الطلبات" subtitle="متابعة المنتجات غير المتوفرة أثناء تجهيز الطلبات">
      <div className="mx-auto w-full max-w-6xl">{canSource ? <SourcingClient /> : <MissingItemsClient />}</div>
    </AppPageShell>
  );
}
