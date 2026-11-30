import type { Metadata, Viewport } from 'next';
import { Zain } from 'next/font/google';
import './track.css';

// The storefront (mleha.com) is set in Zain; the customer pages match it.
const zain = Zain({ subsets: ['arabic', 'latin'], weight: ['300', '400', '700', '800'], variable: '--font-zain', display: 'swap' });

export const metadata: Metadata = {
  title: 'تتبّع طلبك · مليحة',
  description: 'تتبّعي طلبك من مليحة برقم الطلب أو رقم الشحنة أو رقم الجوال.',
};

export const viewport: Viewport = { themeColor: '#9d3d38' };

export default function TrackLayout({ children }: { children: React.ReactNode }) {
  return <div className={zain.variable}>{children}</div>;
}
