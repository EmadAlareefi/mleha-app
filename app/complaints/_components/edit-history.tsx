'use client';

import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import { FIELD_LABELS, categoryOf, type ComplaintAttachment, type EditRecord, type FieldChange } from '@/app/lib/complaints/rules';
import { shipTypeOf } from '@/app/lib/complaints/shipping-rules';
import { displayPhone, fmtGregorian, severityLabel } from '../shared';
import { muted } from './ui';

function valueText(field: string, value: unknown): string {
  if (value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length)) return '—';
  if (field === 'category') return categoryOf(String(value)).name;
  if (field === 'severity') return severityLabel(String(value));
  if (field === 'type') return shipTypeOf(String(value)).name;
  if (field === 'customerPhone') return displayPhone(String(value));
  if (field === 'archived') return value ? 'مؤرشفة' : 'ظاهرة';
  if (field === 'attachments') return (value as ComplaintAttachment[]).map((a) => a.name ?? a.url).join('، ');
  return Array.isArray(value) ? value.join('، ') : String(value);
}

const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString('ar-SA-u-nu-latn', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Riyadh' });

export function EditLog({ edits }: { edits: EditRecord[] }) {
  if (!edits.length) return null;
  return (
    <div className="mt-3.5 grid gap-2 border-t border-dashed border-[#E7DCCB] pt-3">
      <div className="text-[13px] font-extrabold">سجل التعديلات</div>
      {edits.map((e) => (
        <div key={e.id} className="rounded-xl bg-[#FBF7F0] px-3 py-2 text-[13px]">
          <div className={muted}>
            {e.editedBy === 'maleha' ? 'مليحة' : e.editedBy}
            {e.viaApi && e.editedBy !== 'maleha' && ' (عبر مليحة)'} · {fmtGregorian(e.createdAt)} {fmtTime(e.createdAt)}
          </div>
          {e.changes.map((c: FieldChange) => (
            <div key={c.field} className="mt-1 break-words">
              <b>{FIELD_LABELS[c.field] ?? c.field}:</b>{' '}
              <span className={cn('line-through', muted)} dir="auto">{valueText(c.field, c.old)}</span> ← <span dir="auto">{valueText(c.field, c.new)}</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/** The complaint's log, loaded when it is opened. `version` changes with every saved edit. */
export function ComplaintHistory({ id, version }: { id: string; version: unknown }) {
  const [edits, setEdits] = useState<EditRecord[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch(`/api/complaints/${id}`, { cache: 'no-store' })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error);
        if (alive) {
          setEdits(d.edits);
          setFailed(false);
        }
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [id, version]);
  if (failed) return <p className={cn('mt-3 text-[13px]', muted)}>تعذر تحميل سجل التعديلات.</p>;
  return <EditLog edits={edits} />;
}
