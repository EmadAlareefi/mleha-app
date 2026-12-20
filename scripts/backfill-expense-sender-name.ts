/**
 * Moves the sender name that the maleha integration wrote into Expense.notes
 * into Expense.senderName. Dry run by default; pass --apply to write.
 *
 *   "من مجموعة المصاريف، أرسلها: محمد البارعي [wa:…]" → senderName set, notes kept (wa id)
 *   "عبدالرزاق" (notes is only a name)                  → senderName set, notes cleared
 */
import { PrismaClient } from '@prisma/client';

const apply = process.argv.includes('--apply');
const prisma = new PrismaClient();
const SENT_BY = /أرسلها:\s*(.+?)\s*\[wa:/;
const NAME_ONLY = /^[\p{L} ]{2,40}$/u;

async function main() {
  const rows = await prisma.expense.findMany({
    where: { createdBy: 'maleha', senderName: null, notes: { not: null } },
    select: { id: true, notes: true },
  });
  const updates: { id: string; senderName: string; notes: string | null }[] = [];
  const skipped: { id: string; notes: string | null }[] = [];
  for (const row of rows) {
    const notes = row.notes!.trim();
    const sent = notes.match(SENT_BY);
    if (sent) updates.push({ id: row.id, senderName: sent[1].trim(), notes: row.notes });
    else if (NAME_ONLY.test(notes) && notes.split(' ').length <= 3) updates.push({ id: row.id, senderName: notes, notes: null });
    else skipped.push(row);
  }
  const counts = updates.reduce<Record<string, number>>((acc, u) => ({ ...acc, [u.senderName]: (acc[u.senderName] || 0) + 1 }), {});
  console.log(`maleha rows without senderName: ${rows.length}; to update: ${updates.length}; skipped: ${skipped.length}`);
  console.log('by sender:', counts);
  for (const s of skipped) console.log('skip', s.id, JSON.stringify(s.notes));
  if (!apply) return console.log('dry run — pass --apply to write');
  for (const u of updates) {
    await prisma.expense.update({ where: { id: u.id }, data: { senderName: u.senderName, notes: u.notes } });
  }
  console.log(`updated ${updates.length}`);
}

main().finally(() => prisma.$disconnect());
