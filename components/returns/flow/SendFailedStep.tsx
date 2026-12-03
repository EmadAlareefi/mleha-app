'use client';

import { Eyebrow } from './ui';

/** The create request may or may not have reached the server: check before resending. */
export function SendFailedStep({
  orderNumber,
  flowLabel,
  checking,
  onCheck,
  onBack,
  onHelp,
}: {
  orderNumber: string;
  flowLabel: string;
  checking: boolean;
  onCheck: () => void;
  onBack: () => void;
  onHelp: () => void;
}) {
  return (
    <div className="pad">
      <Eyebrow orderNumber={orderNumber} />
      <div className="ok-ic bad">!</div>
      <h1>لم يتأكد إرسال الطلب</h1>
      <p className="lead">حدث انقطاع أثناء إرسال طلب {flowLabel || 'الإرجاع'}. تحققي أولًا من وجوده لتجنّب إنشائه مرتين.</p>
      <button type="button" className="btn" disabled={checking} onClick={onCheck}>
        {checking && <span className="spin" />}
        التحقق من حالة الطلب
      </button>
      <button type="button" className="btn ghost" onClick={onBack}>
        العودة إلى الطلب
      </button>
      <div className="center">
        <button type="button" className="link" onClick={onHelp}>
          التواصل مع خدمة العملاء
        </button>
      </div>
    </div>
  );
}
