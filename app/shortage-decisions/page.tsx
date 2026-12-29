export const dynamic = 'force-dynamic';
export const revalidate = 0;

import { AppPageShell } from '@/components/dashboard/app-page-shell';
import DecisionsClient from './DecisionsClient';

export default function ShortageDecisionsPage() {
  return (
    <AppPageShell title="قرارات الطلبات غير المكتملة" subtitle="تواصل مع العميلة ثم سجّل قرارها. النظام ينفّذ الباقي.">
      <div className="mx-auto w-full max-w-6xl">
        <DecisionsClient />
      </div>
    </AppPageShell>
  );
}
