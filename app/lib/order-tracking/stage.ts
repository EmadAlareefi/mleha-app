/**
 * Customer-facing progress of an order for the public tracking page (/track).
 * Pure: derives one stage from the Salla status, the carrier's latest movement
 * and the local-delivery status, whichever is furthest along.
 */

export type TrackingStage =
  | 'received'
  | 'preparing'
  | 'ready'
  | 'shipped'
  | 'out_for_delivery'
  | 'delivered'
  | 'cancelled'
  | 'returning'
  | 'returned';

/** The forward path; cancelled / returning / returned sit outside it. */
const FORWARD: TrackingStage[] = ['received', 'preparing', 'ready', 'shipped', 'out_for_delivery', 'delivered'];

export const STAGE_LABELS: Record<TrackingStage, string> = {
  received: 'تم استلام الطلب',
  preparing: 'جاري تجهيز الطلب',
  ready: 'تم تجهيز الطلب',
  shipped: 'تم الشحن',
  out_for_delivery: 'جاري التوصيل',
  delivered: 'تم التوصيل',
  cancelled: 'تم إلغاء الطلب',
  returning: 'قيد الإرجاع',
  returned: 'تم إرجاع الطلب',
};

export const STAGE_HINTS: Record<TrackingStage, string> = {
  received: 'استلمنا طلبك وسيبدأ تجهيزه قريباً.',
  preparing: 'فريقنا يجهّز قطعك الآن بكل عناية.',
  ready: 'طلبك جاهز وبانتظار استلامه من شركة الشحن.',
  shipped: 'طلبك في الطريق إليك مع شركة الشحن.',
  out_for_delivery: 'المندوب في طريقه إليك، يرجى إبقاء جوالك متاحاً.',
  delivered: 'وصل طلبك، نتمنى أن ينال إعجابك.',
  cancelled: 'تم إلغاء هذا الطلب. لأي استفسار تواصلي معنا.',
  returning: 'الطلب في طريق العودة إلينا.',
  returned: 'تم استلام الطلب المرتجع.',
};

/** Salla status slug → stage. Unknown slugs (custom review states) read as received. */
export function stageFromSallaStatus(slug: string | null | undefined): TrackingStage {
  switch ((slug ?? '').trim()) {
    case 'in_progress':
      return 'preparing';
    case 'completed':
      return 'ready';
    case 'shipped':
      return 'shipped';
    case 'delivering':
      return 'out_for_delivery';
    case 'delivered':
      return 'delivered';
    case 'canceled':
    case 'cancelled':
      return 'cancelled';
    case 'restoring':
      return 'returning';
    case 'restored':
      return 'returned';
    default:
      return 'received';
  }
}

/** Shared SMSA/AJEX movement label (see app/lib/carrier-movements.ts) → stage. */
export function stageFromCarrierLabel(label: string | null | undefined): TrackingStage | null {
  const value = (label ?? '').trim();
  if (!value) return null;
  if (value === 'تم التسليم') return 'delivered';
  if (value === 'خارج للتسليم' || value === 'تعذر التسليم' || value.includes('العنوان') || value === 'تم التواصل مع العميل') {
    return 'out_for_delivery';
  }
  if (value.includes('للمرسل')) return 'returning';
  if (value === 'تم استلام الشحنة' || value === 'قيد النقل' || value === 'وصلت مركز الوجهة' || value === 'مرتجعة لمركز الوجهة') {
    return 'shipped';
  }
  // «تم إنشاء الشحنة», «بانتظار الاستلام»: the label exists, the carrier has not picked it up.
  if (value === 'تم إنشاء الشحنة' || value === 'بانتظار الاستلام') return 'ready';
  return null;
}

/** LocalShipment.status (own delivery agents) → stage. */
export function stageFromLocalStatus(status: string | null | undefined): TrackingStage | null {
  switch ((status ?? '').trim()) {
    case 'pending':
      return 'ready';
    case 'assigned':
    case 'picked_up':
      return 'shipped';
    case 'in_transit':
    // A failed attempt is retried; the customer is still waiting for delivery.
    case 'failed':
      return 'out_for_delivery';
    case 'delivered':
      return 'delivered';
    default:
      return null;
  }
}

/**
 * Furthest stage among the sources. Salla's cancelled / returned states win
 * outright; a carrier's return-to-sender wins over forward progress.
 */
export function combineStages(sallaStage: TrackingStage, others: Array<TrackingStage | null>): TrackingStage {
  if (sallaStage === 'cancelled' || sallaStage === 'returned' || sallaStage === 'returning') return sallaStage;
  const known = others.filter((stage): stage is TrackingStage => Boolean(stage));
  if (known.includes('returning')) return 'returning';
  let best = FORWARD.indexOf(sallaStage);
  for (const stage of known) {
    const index = FORWARD.indexOf(stage);
    if (index > best) best = index;
  }
  return FORWARD[Math.max(best, 0)];
}

export interface TrackingStep {
  key: TrackingStage;
  label: string;
  state: 'done' | 'current' | 'todo';
}

/** The five customer steps («ready» folds into «preparing» to keep the bar short). */
const STEP_KEYS: TrackingStage[] = ['received', 'preparing', 'shipped', 'out_for_delivery', 'delivered'];

export function buildSteps(stage: TrackingStage): TrackingStep[] | null {
  if (!FORWARD.includes(stage)) return null;
  const position = stage === 'ready' ? STEP_KEYS.indexOf('preparing') : STEP_KEYS.indexOf(stage);
  return STEP_KEYS.map((key, index) => ({
    key,
    label: key === 'preparing' && stage === 'ready' ? STAGE_LABELS.ready : STAGE_LABELS[key],
    state: index < position || (stage === 'delivered' && index === position) ? 'done' : index === position ? 'current' : 'todo',
  }));
}
