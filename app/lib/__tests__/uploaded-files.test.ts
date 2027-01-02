import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_UPLOAD_BYTES, UploadError, detectContentType, readUploads } from '../uploaded-files';

const bytes = (s: string) => Buffer.from(s, 'latin1');

test('the type comes from the bytes, and scriptable files have none', () => {
  assert.equal(detectContentType(bytes('\xff\xd8\xff\xe0')), 'image/jpeg');
  assert.equal(detectContentType(bytes('\x89PNG\r\n\x1a\n')), 'image/png');
  assert.equal(detectContentType(bytes('%PDF-1.7')), 'application/pdf');
  assert.equal(detectContentType(bytes('\0\0\0\x18ftypheic')), 'image/heic');
  assert.equal(detectContentType(bytes('\0\0\0\x18ftypM4A ')), 'audio/mp4');
  assert.equal(detectContentType(bytes('\0\0\0\x18ftypisom')), 'video/mp4');
  assert.equal(detectContentType(bytes('OggS')), 'audio/ogg');
  assert.equal(detectContentType(bytes('\xff\xfb\x90')), 'audio/mpeg');
  for (const s of ['<html>', '<svg xmlns=', '', 'MZ']) assert.equal(detectContentType(bytes(s)), null);
});

const post = (files: File[]) => {
  const form = new FormData();
  for (const f of files) form.append('file', f);
  return new Request('https://example.test/', { method: 'POST', body: form });
};
const read = (files: File[]) => readUploads(post(files), /^image\//, 'صور');
const status = (code: number) => (e: unknown) => e instanceof UploadError && e.status === code;

test('uploads: duplicates in one request are dropped; bad input is refused', async () => {
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 1]);
  const { uploads } = await read([new File([jpg], 'a/b.jpg', { type: 'text/html' }), new File([jpg], 'again.jpg')]);
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].contentType, 'image/jpeg');
  assert.equal(uploads[0].name, 'ab.jpg');
  await assert.rejects(read([new File(['<html>'], 'x.jpg', { type: 'image/jpeg' })]), status(415));
  await assert.rejects(read([]), status(400));
  const big = new Uint8Array(MAX_UPLOAD_BYTES + 1);
  big.set(jpg);
  await assert.rejects(read([new File([big], 'big.jpg')]), status(413));
  await assert.rejects(readUploads(new Request('https://example.test/', { method: 'POST', body: '{}' }), /./, ''), status(400));
});
