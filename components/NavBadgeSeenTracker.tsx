'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { serviceDefinitions, type ServiceKey } from '@/app/lib/service-definitions';
import { markNavBadgesSeen } from '@/components/hooks/useNavBadges';

/** The services whose page is open: the longest matching href wins. */
function servicesForPath(path: string): ServiceKey[] {
  let best = '';
  for (const service of serviceDefinitions) {
    const href = service.href;
    if (href === '/') continue;
    if ((path === href || path.startsWith(`${href}/`)) && href.length > best.length) best = href;
  }
  if (!best) return [];
  return serviceDefinitions.filter((service) => service.href === best).map((service) => service.key);
}

/** Clears a page's "new" badge once the user opens it, wherever they came from. */
export default function NavBadgeSeenTracker() {
  const pathname = usePathname();
  const { data: session } = useSession();
  const userId = ((session?.user as any)?.id as string | undefined) ?? null;

  useEffect(() => {
    if (!pathname || !userId) return;
    markNavBadgesSeen(userId, servicesForPath(pathname));
  }, [pathname, userId]);

  return null;
}
