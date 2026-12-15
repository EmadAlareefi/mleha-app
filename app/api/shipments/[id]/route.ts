import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/lib/auth';
import { resolveWarehouseIds } from '@/app/api/shipments/utils';
import { hasServiceAccess } from '@/app/lib/service-access';

// DELETE /api/shipments/[id] - Delete a shipment
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session) {
      return NextResponse.json(
        { error: 'يجب تسجيل الدخول لحذف الشحنات' },
        { status: 401 }
      );
    }

    // Same access rule as the warehouse page: legacy role, roles list or service keys.
    const user = session.user as any;
    const roles = new Set<string>(
      [user?.role, ...(Array.isArray(user?.roles) ? user.roles : [])].filter(
        (r): r is string => typeof r === 'string'
      )
    );
    const rawServiceKeys: unknown[] = Array.isArray(user?.serviceKeys) ? user.serviceKeys : [];
    const isAdmin = roles.has('admin') || rawServiceKeys.includes('admin');
    const isWarehouse = roles.has('warehouse') || hasServiceAccess(session, 'warehouse');
    if (!isAdmin && !isWarehouse) {
      return NextResponse.json(
        { error: 'لا تملك صلاحية لحذف الشحنات' },
        { status: 403 }
      );
    }

    const { id } = await params;

    const shipment = await prisma.shipment.findUnique({
      where: { id },
      select: {
        id: true,
        warehouseId: true,
      },
    });

    if (!shipment) {
      return NextResponse.json(
        { error: 'الشحنة غير موجودة' },
        { status: 404 }
      );
    }

    if (!isAdmin) {
      const allowedWarehouseIds = await resolveWarehouseIds(session);
      if (!allowedWarehouseIds || allowedWarehouseIds.length === 0) {
        return NextResponse.json(
          { error: 'لم يتم ربط أي مستودع بحسابك' },
          { status: 403 }
        );
      }
      if (
        !shipment.warehouseId ||
        !allowedWarehouseIds.includes(shipment.warehouseId)
      ) {
        return NextResponse.json(
          { error: 'لا تملك صلاحية لحذف هذه الشحنة' },
          { status: 403 }
        );
      }
    }

    await prisma.shipment.delete({
      where: { id },
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error deleting shipment:', error);
    return NextResponse.json(
      { error: 'فشل في حذف الشحنة' },
      { status: 500 }
    );
  }
}
