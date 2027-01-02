import { test } from 'node:test';
import assert from 'node:assert/strict';
import { complaintsApiKeyAuth } from '../auth';
import {
  COMPLAINT_CATEGORIES,
  ComplaintError,
  ageInDays,
  categoryOf,
  cleanOrderNumber,
  countText,
  customerKeyOf,
  diffFields,
  guessAttachmentType,
  levelOf,
  parseComplaintInput,
  parseComplaintPatch,
  percentChange,
  productKeyOf,
  productStats,
  riyadhDay,
  shouldSendAlert,
  splitEditedBy,
  type ComplaintRecord,
} from '../rules';

const req = (authorization?: string) => new Request('https://example.test/api/complaints', authorization ? { headers: { authorization } } : {});

test('complaints API key: none without bearer, invalid when wrong or unset, valid on exact match', () => {
  const previous = process.env.COMPLAINTS_API_KEY;
  try {
    delete process.env.COMPLAINTS_API_KEY;
    assert.equal(complaintsApiKeyAuth(req()), 'none');
    assert.equal(complaintsApiKeyAuth(req('Basic abc')), 'none');
    assert.equal(complaintsApiKeyAuth(req('Bearer anything')), 'invalid');
    process.env.COMPLAINTS_API_KEY = 'test-complaints-key';
    for (const v of ['Bearer ', 'Bearer wrong', 'Bearer test-complaints-key-x', 'Bearer test-complaints-ke']) assert.equal(complaintsApiKeyAuth(req(v)), 'invalid');
    assert.equal(complaintsApiKeyAuth(req('Bearer test-complaints-key')), 'valid');
    assert.equal(complaintsApiKeyAuth(req('bearer test-complaints-key')), 'valid');
  } finally {
    if (previous === undefined) delete process.env.COMPLAINTS_API_KEY;
    else process.env.COMPLAINTS_API_KEY = previous;
  }
});

test('complaints API key: the expenses key of the same integration also works', () => {
  const previous = [process.env.COMPLAINTS_API_KEY, process.env.EXPENSES_API_KEY];
  try {
    delete process.env.COMPLAINTS_API_KEY;
    process.env.EXPENSES_API_KEY = 'test-expenses-key';
    assert.equal(complaintsApiKeyAuth(req('Bearer test-expenses-key')), 'valid');
    assert.equal(complaintsApiKeyAuth(req('Bearer test-expenses-kex')), 'invalid');
    assert.equal(complaintsApiKeyAuth(req('Bearer ')), 'invalid');
  } finally {
    for (const [i, name] of ['COMPLAINTS_API_KEY', 'EXPENSES_API_KEY'].entries()) {
      if (previous[i] === undefined) delete process.env[name];
      else process.env[name] = previous[i];
    }
  }
});

const fieldOf = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error instanceof ComplaintError ? [error.status, error.field] : error;
  }
  return 'no error';
};

test('edit: only sent fields come back, null clears, bad field is named', () => {
  assert.deepEqual(parseComplaintPatch({ description: ' جديد ', size: null, sku: 'ab-1' }), { description: 'جديد', size: null, sku: 'AB-1' });
  assert.deepEqual(parseComplaintPatch({ tags: null, attachments: null, severity: null, orderNumber: '#١٢' }), { tags: [], attachments: [], severity: 'normal', orderNumber: '12' });
  assert.deepEqual(fieldOf(() => parseComplaintPatch({ description: null })), [400, 'description']);
  assert.deepEqual(fieldOf(() => parseComplaintPatch({ category: null })), [400, 'category']);
  assert.deepEqual(fieldOf(() => parseComplaintPatch({ category: 'ship' })), [400, 'category']);
  assert.deepEqual(fieldOf(() => parseComplaintPatch({ size: 'x'.repeat(31) })), [400, 'size']);
  for (const f of ['resolution', 'status', 'reviewNote', 'archived']) assert.deepEqual(fieldOf(() => parseComplaintPatch({ [f]: 'x' })), [400, f]);
  assert.throws(() => parseComplaintPatch({}), ComplaintError);
});

test('editedBy: from the API key only', () => {
  assert.deepEqual(splitEditedBy({ size: 'L', editedBy: ' سارة ' }, true), { data: { size: 'L' }, editedBy: 'سارة' });
  assert.deepEqual(fieldOf(() => splitEditedBy({ size: 'L', editedBy: 'x' }, false)), [400, 'editedBy']);
  assert.throws(() => splitEditedBy(null, true), ComplaintError);
});

test('edit log: only real changes, whatever the JSON key order', () => {
  const before = { size: 'L', tags: ['a'], attachments: [{ url: 'u', type: 'image' }] };
  assert.deepEqual(diffFields(before, { size: 'XL', tags: ['a'], attachments: [{ type: 'image', url: 'u' }], request: undefined }), [{ field: 'size', old: 'L', new: 'XL' }]);
  assert.deepEqual(diffFields({ attachments: null }, { attachments: [] }).length, 1);
});

test('shipping complaints go to the shipping tab; old rows keep their label', () => {
  assert.throws(() => parseComplaintInput({ orderNumber: '1', category: 'ship', description: 'x' }), /shipments/);
  assert.equal(categoryOf('ship').name, 'تأخر أو مشكلة في الشحن');
  assert.ok(!COMPLAINT_CATEGORIES.some((c) => (c.id as string) === 'ship'));
});

test('attachments: an uploaded file path is accepted, other relative paths are not', () => {
  const parse = (url: string) => parseComplaintPatch({ attachments: [{ url, type: 'image' }] });
  assert.equal(parse('/api/complaints/files/cabc123').attachments![0].url, '/api/complaints/files/cabc123');
  for (const bad of ['/api/complaints/files/../x', '/api/complaints/files/', '/login', 'javascript:alert(1)']) assert.deepEqual(fieldOf(() => parse(bad)), [400, 'attachments']);
});

test('input: minimal valid body, defaults and cleaning', () => {
  const input = parseComplaintInput({ orderNumber: '#٢٠٤٣ ٣٨١', category: 'size', description: '  ضيق  ', sku: '7771-07' });
  assert.equal(input.orderNumber, '2043381');
  assert.equal(input.category, 'size');
  assert.equal(input.severity, 'normal');
  assert.equal(input.description, 'ضيق');
  assert.equal(input.sku, '7771-07');
  assert.deepEqual(input.attachments, []);
  assert.equal(input.complaintDate, null);
});

test('input: Arabic category and severity labels are accepted', () => {
  const input = parseComplaintInput({ customerPhone: '٠٥٥٥١٢٣٤٥٦', category: 'عيب في المنتج', severity: 'عاجلة', description: 'x' });
  assert.equal(input.category, 'defect');
  assert.equal(input.severity, 'urgent');
  assert.equal(input.customerPhone, '0555123456');
});

test('input: rejects missing fields, unknown fields and bad values', () => {
  const ok = { orderNumber: '1', category: 'size', description: 'x' };
  assert.throws(() => parseComplaintInput(null), ComplaintError);
  assert.throws(() => parseComplaintInput({ ...ok, description: ' ' }), /description/);
  assert.throws(() => parseComplaintInput({ category: 'size', description: 'x' }), /رقم الطلب أو جوال/);
  assert.throws(() => parseComplaintInput({ ...ok, category: 'nope' }), /فئة غير معروفة/);
  assert.throws(() => parseComplaintInput({ ...ok, severity: 'high' }), /urgent/);
  assert.throws(() => parseComplaintInput({ ...ok, foo: 1 }), /حقول غير معروفة: foo/);
  assert.throws(() => parseComplaintInput({ ...ok, attachments: ['http://x.test/a.jpg'] }), /https/);
  assert.throws(() => parseComplaintInput({ ...ok, complaintDate: 'yesterday' }), /تاريخ/);
  assert.throws(() => parseComplaintInput({ ...ok, complaintDate: new Date(Date.now() + 86_400_000).toISOString() }), /المستقبل/);
});

test('attachments: strings get a type from the extension; explicit type wins', () => {
  const input = parseComplaintInput({
    orderNumber: '1',
    category: 'defect',
    description: 'x',
    attachments: ['https://cdn.test/a.JPG?x=1', 'https://cdn.test/v.ogg', { url: 'https://cdn.test/media/123', type: 'video' }, 'https://cdn.test/doc'],
  });
  assert.deepEqual(input.attachments.map((a) => a.type), ['image', 'audio', 'video', 'file']);
  assert.equal(guessAttachmentType('https://x.test/clip.mp4'), 'video');
});

test('order number cleaning', () => {
  assert.equal(cleanOrderNumber(null), null);
  assert.equal(cleanOrderNumber(' # '), null);
  assert.equal(cleanOrderNumber('۲۰۴'), '204');
});

test('dates: Riyadh day boundaries', () => {
  // 21:30 UTC is 00:30 the next day in Riyadh.
  assert.equal(riyadhDay('2026-12-14T21:30:00Z'), '2026-12-15');
  const now = new Date('2026-12-15T09:00:00Z');
  assert.equal(ageInDays('2026-12-14T21:30:00Z', now), 0);
  assert.equal(ageInDays('2026-12-14T20:30:00Z', now), 1);
  assert.equal(ageInDays('2026-11-15T09:00:00Z', now), 30);
});

const rec = (over: Partial<ComplaintRecord>): ComplaintRecord => ({
  id: Math.random().toString(36).slice(2),
  externalId: null,
  orderNumber: null,
  customerName: null,
  customerPhone: null,
  customerCity: null,
  archivedAt: null,
  archivedBy: null,
  sku: null,
  sallaProductId: null,
  productName: null,
  productImageUrl: null,
  size: null,
  category: 'size',
  severity: 'normal',
  request: null,
  description: 'x',
  shipmentRef: null,
  attachments: [],
  reportedBy: null,
  createdBy: 'maleha',
  source: 'api',
  status: 'new',
  reviewedBy: null,
  reviewedAt: null,
  reviewNote: null,
  tags: [],
  resolution: null,
  resolutionGiven: null,
  complaintDate: '2026-12-15T09:00:00Z',
  createdAt: '2026-12-15T09:00:00Z',
  ...over,
});

test('grouping keys: product id beats SKU; phone digits beat order number', () => {
  assert.equal(productKeyOf({ sallaProductId: '42', sku: 'A' }), 'p:42');
  assert.equal(productKeyOf({ sallaProductId: null, sku: 'a-1' }), 's:A-1');
  assert.equal(productKeyOf({ sallaProductId: null, sku: null }), null);
  assert.equal(
    customerKeyOf({ id: '1', customerPhone: '+966555123456', orderNumber: '9' }),
    customerKeyOf({ id: '2', customerPhone: '0555123456', orderNumber: '8' })
  );
  assert.equal(customerKeyOf({ id: '1', customerPhone: null, orderNumber: '9' }), 'o:9');
  assert.equal(customerKeyOf({ id: '1', customerPhone: null, orderNumber: null }), 'c:1');
});

test('product stats count only the last 30 days and sort by count', () => {
  const now = new Date('2026-12-15T09:00:00Z');
  const list = [
    rec({ sallaProductId: '1', sku: 'A', productName: 'فستان', complaintDate: '2026-12-14T09:00:00Z' }),
    rec({ sallaProductId: '1', sku: 'A-L', complaintDate: '2026-12-01T09:00:00Z' }),
    rec({ sallaProductId: '1', sku: 'A', complaintDate: '2026-11-01T09:00:00Z' }), // older than 30 days
    rec({ sku: 'B', complaintDate: '2026-12-10T09:00:00Z' }),
    rec({ complaintDate: '2026-12-10T09:00:00Z' }), // no product
  ];
  const stats = productStats(list, now);
  assert.deepEqual(stats.map((s) => [s.key, s.n]), [['p:1', 2], ['s:B', 1]]);
  assert.equal(stats[0].name, 'فستان');
});

test('levels, counts and percent change', () => {
  assert.equal(levelOf(5, 5), 'over');
  assert.equal(levelOf(3, 5), 'near');
  assert.equal(levelOf(2, 5), 'ok');
  assert.deepEqual([0, 1, 2, 3, 11].map(countText), ['لا شكاوى', 'شكوى واحدة', 'شكويان', '3 شكاوى', '11 شكوى']);
  assert.equal(percentChange(5, 0), null);
  assert.equal(percentChange(6, 4), 50);
});

test('alert fires once per 30 days after reaching the limit', () => {
  const now = new Date('2026-12-15T09:00:00Z');
  assert.equal(shouldSendAlert({ count: 4, threshold: 5, lastSentAt: null, now }), false);
  assert.equal(shouldSendAlert({ count: 5, threshold: 5, lastSentAt: null, now }), true);
  assert.equal(shouldSendAlert({ count: 6, threshold: 5, lastSentAt: new Date('2026-12-01T09:00:00Z'), now }), false);
  assert.equal(shouldSendAlert({ count: 6, threshold: 5, lastSentAt: new Date('2026-11-14T09:00:00Z'), now }), true);
  assert.equal(shouldSendAlert({ count: 9, threshold: 0, lastSentAt: null, now }), false);
});

test('tags: strips #, dedupes, limits; tag counts sort by use', async () => {
  const { parseTags, tagCounts } = await import('../rules');
  assert.deepEqual(parseTags(['#مقاس صغير', 'مقاس صغير', '  لون  ']), ['مقاس صغير', 'لون']);
  assert.deepEqual(parseTags(undefined), []);
  assert.throws(() => parseTags('x'), ComplaintError);
  assert.throws(() => parseTags(Array.from({ length: 11 }, (_, i) => `t${i}`)), ComplaintError);
  assert.deepEqual(tagCounts([{ tags: ['a', 'b'] }, { tags: ['b'] }]), [['b', 2], ['a', 1]]);
  assert.equal(parseComplaintInput({ orderNumber: '1', category: 'size', description: 'x', tags: ['#ضيق'] }).tags[0], 'ضيق');
});

test('size concentration needs 3+ complaints and half of them', async () => {
  const { sizeHot } = await import('../rules');
  const s = (size: string | null) => ({ size });
  assert.equal(sizeHot([s('M'), s('M'), s('L')]), null);
  assert.deepEqual(sizeHot([s('M'), s('M'), s('M'), s('L'), s(null)]), { size: 'M', n: 3, total: 5 });
});

test('fix comparison: before = 30 days before the fix, after = since; needs 7 days', async () => {
  const { compareFix } = await import('../rules');
  const now = new Date('2026-12-15T09:00:00Z');
  const ago = (d: number) => ({ complaintDate: new Date(now.getTime() - d * 86400000).toISOString() });
  const fixedAt = ago(14).complaintDate;
  const items = [ago(1), ago(20), ago(25), ago(30), ago(50)];
  const r = compareFix(items, fixedAt, now);
  assert.equal(r.daysSince, 14);
  assert.equal(r.before, 3);
  assert.equal(r.after, 1);
  assert.equal(r.change, -29); // 0.7/week before → 0.5/week after
  assert.equal(compareFix(items, ago(3).complaintDate, now).weeklyBefore, null);
});
