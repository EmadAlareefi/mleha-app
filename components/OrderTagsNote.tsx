import { StickyNote } from 'lucide-react';

/**
 * The order's Salla tags. Staff use tags as free-text notes ("لا تشحنوه",
 * "لا يوجد رقم تواصل"), so they are shown as a large note, not small chips.
 */
export function OrderTagsNote({ tags }: { tags: string[] }) {
  if (tags.length === 0) return null;
  return (
    <div className="rounded-2xl border-4 border-yellow-500 bg-yellow-100 px-4 py-3 text-yellow-950">
      <p className="mb-1 flex items-center gap-1.5 text-sm font-extrabold">
        <StickyNote className="h-5 w-5" /> ملاحظة على الطلب
      </p>
      <ul className="space-y-1">
        {tags.map((tag, index) => (
          <li key={index} className="whitespace-pre-line break-words text-2xl font-black leading-snug">
            {tag}
          </li>
        ))}
      </ul>
    </div>
  );
}
