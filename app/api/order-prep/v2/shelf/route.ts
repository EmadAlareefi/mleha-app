import { NextResponse, after } from 'next/server';
import { processSyncJobsNow } from '@/app/lib/order-prep/salla-sync';
import { requirePrepUser } from '@/app/lib/order-prep/route-auth';
import { readJson, serverError } from '@/app/lib/order-prep/route-responses';
import { finishShelfTask, nextShelfTask } from '@/app/lib/shortages/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Incomplete-orders shelf: put the found pieces away, or return them after a cancel. */
export async function POST(request: Request) {
  const auth = await requirePrepUser();
  if ('response' in auth) return auth.response;
  try {
    const body = await readJson(request);
    if (body.action === 'done') {
      const result = await finishShelfTask(String(body.id ?? '').slice(0, 64), auth.user);
      if (!result.ok) return NextResponse.json({ success: false, message: result.message, stale: Boolean(result.stale) }, { status: 409 });
      const { jobIds } = result;
      if (jobIds.length > 0) after(() => processSyncJobsNow(jobIds));
    }
    // After finishing one, only the packer's own next task: a free one waits for the next turn.
    return NextResponse.json({ success: true, task: await nextShelfTask(auth.user, body.action === 'poll' && body.claim === true) });
  } catch (error) {
    return serverError('incomplete shelf', error);
  }
}
