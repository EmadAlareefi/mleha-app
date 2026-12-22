export const dynamic = 'force-dynamic';
export const revalidate = 0;

import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AppPageShell } from '@/components/dashboard/app-page-shell';
import InternationalAnalyticsClient from './InternationalAnalyticsClient';

export const metadata: Metadata = { title: 'تحليلات الطلبات الدولية' };

export default function InternationalAnalyticsPage() {
  return (
    <AppPageShell title="تحليلات الطلبات الدولية" subtitle="الطلبات التي عنوان توصيلها خارج السعودية. كل المبالغ بالريال.">
      <div className="mx-auto w-full max-w-7xl">
        <Suspense>
          <InternationalAnalyticsClient />
        </Suspense>
      </div>
    </AppPageShell>
  );
}
