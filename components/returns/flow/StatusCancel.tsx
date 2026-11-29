'use client';

import { useState } from 'react';

/**
 * "Changed your mind?" on the customer status page. The signed link token is
 * the proof; after cancelling, a reload shows the page's cancelled screen.
 */
export function StatusCancel({ requestId, statusToken, type }: { requestId: string; statusToken: string; type: string }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const kind = type === 'exchange' ? 'الاستبدال' : type === 'return' ? 'الاسترجاع' : 'الاستبدال والاسترجاع';

  const cancel = async () => {
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/returns/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ returnRequestId: requestId, statusToken }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'تعذر إلغاء الطلب');
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إلغاء الطلب');
      setBusy(false);
      setConfirming(false);
    }
  };

  return (
    <div style={{ marginTop: 14 }}>
      {error && (
        <div className="warn" role="alert">
          {error}
        </div>
      )}
      {confirming ? (
        <>
          <div className="warn">هل تريدين إلغاء طلب {kind}؟ لا يمكن التراجع عن الإلغاء، ويمكنك تقديم طلب جديد لاحقًا.</div>
          <button type="button" className="btn" disabled={busy} onClick={cancel}>
            {busy && <span className="spin" />}
            تأكيد إلغاء الطلب
          </button>
          <button type="button" className="btn ghost" disabled={busy} onClick={() => setConfirming(false)}>
            تراجع
          </button>
        </>
      ) : (
        <button type="button" className="link" style={{ display: 'block', margin: '0 auto' }} onClick={() => setConfirming(true)}>
          غيّرتِ رأيكِ؟ إلغاء الطلب
        </button>
      )}
    </div>
  );
}
