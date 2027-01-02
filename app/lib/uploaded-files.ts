import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';

/** Vercel rejects request bodies over 4.5 MB before they reach the route. */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
const MAX_FILES_PER_REQUEST = 10;

export class UploadError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export type Upload = { name: string; contentType: string; bytes: Buffer; sha256: string };
export type OwnerType = 'complaint' | 'expense';

/**
 * The type from the file's own bytes; the name and declared type are not
 * trusted, because the file is later served from the app's domain.
 */
export function detectContentType(b: Uint8Array): string | null {
  const ascii = (from: number, to: number) => Buffer.from(b.subarray(from, to)).toString('latin1');
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (ascii(0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png';
  if (/^GIF8[79]a$/.test(ascii(0, 6))) return 'image/gif';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE') return 'audio/wav';
  if (ascii(0, 5) === '%PDF-') return 'application/pdf';
  if (ascii(4, 8) === 'ftyp') {
    const brand = ascii(8, 12);
    if (/^(heic|heix|hevc|heim|heis|mif1|msf1)$/.test(brand)) return 'image/heic';
    if (/^M4[AB] $/.test(brand)) return 'audio/mp4';
    if (brand === 'qt  ') return 'video/quicktime';
    if (brand.startsWith('3g')) return 'video/3gpp';
    return 'video/mp4';
  }
  if (ascii(0, 4) === 'OggS') return 'audio/ogg';
  if (ascii(0, 5) === '#!AMR') return 'audio/amr';
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'video/webm';
  if (ascii(0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe6) === 0xe2)) return 'audio/mpeg';
  if (b[0] === 0xff && (b[1] & 0xf6) === 0xf0) return 'audio/aac';
  return null;
}

/** Files of a multipart request, sent as `file` (repeatable) or `files`. */
export async function readUploads(request: Request, allowed: RegExp, allowedText: string) {
  if (Number(request.headers.get('content-length') || 0) > MAX_UPLOAD_BYTES + 200_000) {
    throw new UploadError('الحد الأقصى لحجم الطلب 4 ميجابايت', 413);
  }
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw new UploadError('أرسل الملف كـ multipart/form-data في الحقل file');
  }
  const files = [...form.getAll('file'), ...form.getAll('files')].filter((f): f is File => typeof f !== 'string');
  if (!files.length) throw new UploadError('لا يوجد ملف في الحقل file');
  if (files.length > MAX_FILES_PER_REQUEST) throw new UploadError(`الحد الأقصى ${MAX_FILES_PER_REQUEST} ملفات في الطلب`);
  if (files.reduce((sum, f) => sum + f.size, 0) > MAX_UPLOAD_BYTES) throw new UploadError('الحد الأقصى لحجم الطلب 4 ميجابايت', 413);

  const uploads = await Promise.all(
    files.map(async (file): Promise<Upload> => {
      const bytes = Buffer.from(await file.arrayBuffer());
      const contentType = detectContentType(bytes);
      if (!contentType || !allowed.test(contentType)) throw new UploadError(`نوع الملف غير مدعوم. المسموح: ${allowedText}`, 415);
      const name = file.name.replace(/[\u0000-\u001f"\\/]/g, '').trim().slice(0, 200) || 'file';
      return { name, contentType, bytes, sha256: createHash('sha256').update(bytes).digest('hex') };
    })
  );
  return { form, uploads: uploads.filter((u, i) => uploads.findIndex((x) => x.sha256 === u.sha256) === i) };
}

/** Stores the files for one owner; a file already stored for it is reused. */
export async function storeUploads(
  tx: Prisma.TransactionClient,
  owner: { type: OwnerType; id: string; createdBy: string },
  uploads: Upload[]
) {
  const out: { id: string; name: string; contentType: string; size: number }[] = [];
  for (const u of uploads) {
    out.push(
      await tx.uploadedFile.upsert({
        where: { ownerType_ownerId_sha256: { ownerType: owner.type, ownerId: owner.id, sha256: u.sha256 } },
        create: {
          ownerType: owner.type,
          ownerId: owner.id,
          name: u.name,
          contentType: u.contentType,
          size: u.bytes.length,
          sha256: u.sha256,
          data: new Uint8Array(u.bytes),
          createdBy: owner.createdBy,
        },
        update: {},
        select: { id: true, name: true, contentType: true, size: true },
      })
    );
  }
  return out;
}

/** The stored file as a response. The caller has already checked access. */
export async function uploadedFileResponse(ownerType: OwnerType, id: string): Promise<Response> {
  const file = await prisma.uploadedFile.findFirst({ where: { id, ownerType } });
  if (!file) throw new UploadError('الملف غير موجود', 404);
  return new Response(new Uint8Array(file.data), {
    headers: {
      'Content-Type': file.contentType,
      'Content-Length': String(file.size),
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      'Cache-Control': 'private, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
