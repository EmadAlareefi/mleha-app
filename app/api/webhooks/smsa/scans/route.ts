import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { log } from '@/app/lib/logger';
import { ingestSmsaPayload } from '@/app/lib/smsa-webhook-ingest';

export const runtime = 'nodejs';

const getClientIp = (req: NextRequest): string | undefined => {
  return (
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip') ||
    undefined
  );
};

export async function POST(request: NextRequest) {
  const rawBody = await request.text();
  let payload: any | null = null;
  let parseError: string | undefined;
  if (rawBody.trim().length > 0) {
    try {
      payload = JSON.parse(rawBody);
    } catch (error: any) {
      parseError = error?.message || 'Failed to parse JSON body';
    }
  }

  try {
    await prisma.webhookLog.create({
      data: {
        method: 'POST',
        url: request.url,
        ip: getClientIp(request),
        headers: Object.fromEntries(request.headers.entries()),
        signature: null,
        signatureHeader: null,
        verified: false,
        event: 'smsa.webhook',
        orderId: null,
        status: null,
        rawText: rawBody,
        json: payload,
        parseError,
      },
    });
  } catch (error) {
    log.warn('Failed to persist SMSA webhook log entry', { error });
  }

  if (parseError) {
    log.warn('SMSA webhook payload could not be parsed', { parseError });
    return NextResponse.json({ ok: false, error: 'invalid json' }, { status: 400 });
  }

  const processed = await ingestSmsaPayload(payload);
  if (processed.length === 0) {
    log.info('SMSA webhook received but no shipments detected', { hasPayload: Boolean(payload) });
  }
  return NextResponse.json({ ok: true, ingested: processed.length, shipments: processed });
}
