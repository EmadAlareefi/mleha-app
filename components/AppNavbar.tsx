'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import { useSession, signOut } from 'next-auth/react';
import Link from 'next/link';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import {
  ChevronDown,
  ChevronUp,
  Download,
  Home,
  IdCard,
  LogOut,
  PackageSearch,
  Printer,
  Search,
  Sparkles,
  Users,
} from 'lucide-react';
import { serviceDefinitions } from '@/app/lib/service-definitions';
import type { ServiceKey } from '@/app/lib/service-definitions';
import { usePwaInstallPrompt } from '@/components/hooks/usePwaInstallPrompt';
import NavNotificationsBell from '@/components/NavNotificationsBell';
import { useNavBadges } from '@/components/hooks/useNavBadges';

interface AppNavbarProps {
  title?: string;
  subtitle?: string;
  collapseOnMobile?: boolean;
}

export default function AppNavbar({ title, subtitle, collapseOnMobile = true }: AppNavbarProps) {
  const { data: session } = useSession();
  const { showInstallButton, requestInstall } = usePwaInstallPrompt();
  const { total: badgeTotal } = useNavBadges();
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(!collapseOnMobile);
  const sectionId = useId();
  const userName = session?.user?.name || 'المستخدم';
  const userRole = (session?.user as any)?.role;
  const userRoles: string[] = (session?.user as any)?.roles || [];
  const isAdmin = userRole === 'admin' || userRoles.includes('admin');
  const assignedServiceKeys = ((session?.user as any)?.serviceKeys || []) as ServiceKey[];
  const hasOrderInvoiceAccess = isAdmin || assignedServiceKeys.includes('order-invoice-search');
  const hasProductSearchAccess = isAdmin || assignedServiceKeys.includes('salla-product-search');

  type Role =
    | 'admin'
    | 'orders'
    | 'store_manager'
    | 'warehouse'
    | 'accountant'
    | 'delivery_agent';

  const roleLabelMap: Record<Role, string> = {
    admin: 'مسؤول النظام',
    orders: 'فريق الطلبات',
    store_manager: 'مدير المتجر',
    warehouse: 'فريق المستودع',
    accountant: 'المحاسبة',
    delivery_agent: 'مندوب التوصيل',
  };

  const primaryRoleKey = (userRole || userRoles[0]) as Role | undefined;
  const primaryRoleLabel = primaryRoleKey ? roleLabelMap[primaryRoleKey] : 'مستخدم';

  const dashboardServiceCount = serviceDefinitions.filter(
    (service) => !service.hideFromDashboard
  ).length;
  const availableServicesCount = isAdmin ? dashboardServiceCount : assignedServiceKeys.length;

  const initials = userName
    .split(' ')
    .map((part) => part.trim()[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase();

  const heading = title || 'نظام إدارة المتجر';
  const subheading = subtitle || `مرحباً، ${userName}`;

  const navLinks = [
    {
      key: 'home',
      label: 'الرئيسية',
      href: '/',
      icon: Home,
      iconOnly: false,
    },
    {
      key: 'profile',
      label: 'ملفي الشخصي',
      href: '/my-profile',
      icon: IdCard,
      iconOnly: false,
    },
    ...(hasOrderInvoiceAccess
      ? [
          {
            key: 'order-search',
            label: 'بحث الطلبات',
            href: '/order-invoice-search',
            icon: Search,
            iconOnly: true,
          },
        ]
      : []),
    ...(hasProductSearchAccess
      ? [
          {
            key: 'product-search',
            label: 'بحث المنتجات',
            href: '/salla/product-search',
            icon: PackageSearch,
            iconOnly: true,
          },
        ]
      : []),
    ...(isAdmin
      ? [
          {
            key: 'manage-users',
            label: 'إدارة المستخدمين',
            href: '/order-users-management',
            icon: Users,
            iconOnly: true,
          },
          {
            key: 'printer-settings',
            label: 'إعدادات الطابعات',
            href: '/printer-settings',
            icon: Printer,
            iconOnly: true,
          },
        ]
      : []),
  ];

  const metaPills = [
    {
      label: 'الدور الرئيسي',
      value: primaryRoleLabel,
    },
    {
      label: 'الخدمات المتاحة',
      value:
        availableServicesCount > 0 ? `${availableServicesCount} خدمة` : 'لم يتم تعيين خدمات بعد',
    },
    {
      label: 'البريد الإلكتروني',
      value: session?.user?.email || 'غير متوفر',
    },
  ];

  const handleInstallClick = useCallback(() => {
    requestInstall();
  }, [requestInstall]);
  const toggleMobileNav = useCallback(() => {
    setIsMobileNavOpen((prev) => !prev);
  }, []);

  useEffect(() => {
    setIsMobileNavOpen(!collapseOnMobile);
  }, [collapseOnMobile]);

  const topSectionPaddingClasses = collapseOnMobile ? 'px-4 py-4 sm:px-6 sm:py-6' : 'px-6 py-6';
  const metaSectionPaddingClasses = collapseOnMobile ? 'px-4 py-3 sm:px-6 sm:py-4' : 'px-6 py-4';
  const topSectionVisibilityClasses =
    collapseOnMobile && !isMobileNavOpen ? 'hidden sm:flex' : 'flex';
  const metaSectionVisibilityClasses =
    collapseOnMobile && !isMobileNavOpen ? 'hidden sm:flex sm:flex-wrap' : 'flex flex-wrap';
  const mobileToggleLabel = isMobileNavOpen ? 'تصغير القائمة' : 'عرض القائمة الكاملة';
  const mobileSummaryClasses = collapseOnMobile ? 'border-b border-slate-100 sm:hidden' : 'hidden';

  return (
    <header className="sticky top-0 z-50 border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/75">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="bg-background">
          {collapseOnMobile && (
            <div className={`${mobileSummaryClasses} flex items-center justify-between gap-4 px-4 py-3`}>
              <div className="flex flex-1 items-center gap-3">
                <Avatar size="lg">
                  <AvatarFallback>{initials || 'م'}</AvatarFallback>
                </Avatar>
                <div className="min-w-0">
                  <Badge variant="outline" className="mb-1">لوحة التحكم</Badge>
                  <p className="text-base font-semibold text-slate-900">{heading}</p>
                  <p className="text-xs text-slate-500">{subheading}</p>
                </div>
              </div>
              {session?.user && badgeTotal > 0 && !isMobileNavOpen && <NavNotificationsBell />}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={toggleMobileNav}
                className="shrink-0"
                aria-expanded={isMobileNavOpen}
                aria-controls={sectionId}
              >
                {mobileToggleLabel}
                {isMobileNavOpen ? (
                  <ChevronUp className="ms-2 h-4 w-4" />
                ) : (
                  <ChevronDown className="ms-2 h-4 w-4" />
                )}
              </Button>
            </div>
          )}
          <div
            id={sectionId}
            className={`${topSectionVisibilityClasses} flex-wrap items-center justify-between gap-6 ${topSectionPaddingClasses}`}
          >
            <div className="flex flex-1 items-center gap-4">
              <Avatar size="lg">
                <AvatarFallback>{initials || 'م'}</AvatarFallback>
              </Avatar>
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Sparkles className="h-3.5 w-3.5 text-indigo-500" />
                  <span>مركز التحكم</span>
                </div>
                <h1 className="text-2xl font-semibold text-slate-900">{heading}</h1>
                <p className="text-sm text-slate-500">{subheading}</p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              {showInstallButton && (
                <Button
                  type="button"
                  onClick={handleInstallClick}
                  className="rounded-2xl border border-emerald-100 bg-emerald-50/80 text-emerald-700 hover:bg-emerald-100"
                  aria-label="تثبيت التطبيق"
                  title="تثبيت التطبيق على جهازك"
                  variant="ghost"
                >
                  <Download className="h-4 w-4" />
                  <span className="hidden sm:inline">تثبيت التطبيق</span>
                </Button>
              )}
              {session?.user && <NavNotificationsBell />}
              {navLinks.map((link) => {
                const Icon = link.icon;
                return (
                  <Link key={link.key} href={link.href}>
                    <Button
                      variant="ghost"
                      size={link.iconOnly ? 'icon' : 'sm'}
                      className={link.iconOnly ? 'border' : 'px-5 text-sm font-semibold'}
                      title={link.label}
                      aria-label={link.label}
                    >
                      <Icon className="h-4 w-4" />
                      {!link.iconOnly && <span className="hidden sm:inline">{link.label}</span>}
                    </Button>
                  </Link>
                );
              })}
              <Button
                variant="ghost"
                onClick={() => signOut({ callbackUrl: '/login' })}
                className="border text-destructive hover:text-destructive"
              >
                <LogOut className="h-4 w-4" />
                <span className="hidden sm:inline">تسجيل الخروج</span>
              </Button>
            </div>
          </div>

          <Separator />
          <div className={`${metaSectionVisibilityClasses} gap-3 ${metaSectionPaddingClasses}`}>
            {metaPills.map((pill) => (
              <div
                key={pill.label}
                className="flex min-w-[160px] flex-1 items-center justify-between gap-3 rounded-lg border bg-card px-4 py-2 text-xs text-muted-foreground"
              >
                <span className="font-semibold">{pill.label}</span>
                <Badge variant="secondary" className="max-w-[180px] truncate">
                  {pill.value}
                </Badge>
              </div>
            ))}
          </div>
        </div>
      </div>
    </header>
  );
}
