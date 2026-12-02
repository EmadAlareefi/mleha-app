export const dynamic = 'force-dynamic';
export const revalidate = 0;

import { AppPageShell } from '@/components/dashboard/app-page-shell';
import InternationalOrdersClient from './InternationalOrdersClient';

export default function InternationalOrdersPage() {
  return (
    <AppPageShell
      title="مراجعة الطلبات الدولية"
      subtitle="مراجعة اختيارية لبيانات الشحن. الطلب الذي لا يُوقف يكمل طريقه في المستودع كالمعتاد."
    >
      <div className="mx-auto w-full max-w-5xl">
        <InternationalOrdersClient />
      </div>
    </AppPageShell>
  );
}
