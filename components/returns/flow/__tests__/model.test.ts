import assert from 'node:assert/strict';
import test from 'node:test';
import { buildReturnFeeQuote } from '@/lib/returns/fees';
import { buildBarCalc, cartFromStates, computeMoney, type PieceState, type PieceView, type ReturnsOrder } from '../model';

const order = (overrides: Partial<ReturnsOrder> = {}): ReturnsOrder => ({
  id: 1,
  reference_id: '251263484',
  status: 'delivered',
  amounts: { total: { amount: 319, currency: 'SAR' } },
  items: [],
  returnFeeQuotes: { return: buildReturnFeeQuote('return', 'SAR', 1, 'sar'), exchange: buildReturnFeeQuote('exchange', 'SAR', 1, 'sar') },
  ...overrides,
});

const view = (key: string, price: number): PieceView => ({
  key,
  piece: { orderItemId: key, unitIndex: 0, lineQuantity: 1, productId: `p-${key}`, allowedTypes: ['return', 'exchange'], alreadyRequested: false },
  name: `فستان ${key}`,
  imageUrl: null,
  details: '',
  price,
  listPrice: price,
});

const sku = (id: string, price: number) => ({ id, sku: null, optionValueIds: [id], price, regularPrice: price, stock: 3, inStock: true });

const piece = (state: Partial<PieceState>): PieceState => ({ selected: true, type: 'exchange', reason: 'size_issue', other: '', ribbonRemoved: false, ...state });

function calcFor(chosen: Array<{ view: PieceView; state: PieceState }>, extra: Partial<ReturnsOrder> = {}) {
  const cart = cartFromStates(chosen);
  const money = computeMoney(order(extra), chosen, cart.length ? 'order' : 'coupon', cart);
  return { cart, money, calc: buildBarCalc(money) };
}

test('coupon exchange: credit after the 40 fee, 60 struck through over two shipments', () => {
  const { cart, calc } = calcFor([{ view: view('a', 319), state: piece({ how: 'coupon' }) }]);
  assert.equal(cart.length, 0);
  assert.equal(calc.label, 'رصيد الكوبون');
  assert.equal(calc.amount, 279);
  assert.equal(calc.pay, 0);
  const fee = calc.rows.find((row) => row.label === 'رسوم الشحن');
  assert.equal(fee?.value, 40);
  assert.equal(fee?.was, 60);
  assert.equal(fee?.breakdown?.length, 2);
});

test('same dress in another size: one cart line, nothing to pay, no leftover', () => {
  const { cart, calc } = calcFor([
    { view: view('a', 319), state: piece({ how: 'size', pick: { productId: 'p-a', name: 'فستان a', imageUrl: null, sku: sku('s1', 279), variantName: 'M' } }) },
  ]);
  assert.deepEqual(cart.map((line) => [line.productId, line.skuId, line.quantity]), [['p-a', 's1', 1]]);
  assert.equal(calc.label, 'لا مبلغ مستحق');
  assert.equal(calc.pay, 0);
  assert.equal(calc.rows.find((row) => row.label === 'رسوم الشحن')?.was, 90);
});

test('a pricier other dress: the customer pays the difference', () => {
  const { calc } = calcFor([
    { view: view('a', 319), state: piece({ how: 'alt', pick: { productId: 'p-x', name: 'فستان x', imageUrl: null, sku: sku('s9', 359), variantName: 'L' } }) },
  ]);
  assert.equal(calc.label, 'ستدفعين');
  assert.equal(calc.pay, 80);
  assert.equal(calc.amount, 80);
});

test('the same variant for two pieces is one line with quantity 2', () => {
  const pick = { productId: 'p-a', name: 'فستان a', imageUrl: null, sku: sku('s1', 100), variantName: 'M' };
  const { cart } = calcFor([
    { view: view('a', 319), state: piece({ how: 'size', pick }) },
    { view: view('b', 319), state: piece({ how: 'size', pick }) },
  ]);
  assert.equal(cart.length, 1);
  assert.equal(cart[0].quantity, 2);
});

test('return only: refund after the 60 fee, no struck-through amount', () => {
  const { calc } = calcFor([{ view: view('a', 319), state: piece({ type: 'return', reason: 'changed_mind' }) }]);
  assert.equal(calc.label, 'المبلغ المسترد');
  assert.equal(calc.amount, 259);
  const fee = calc.rows.find((row) => row.label === 'رسوم الشحن');
  assert.equal(fee?.value, 60);
  assert.equal(fee?.was, undefined);
});

test('mixed return and coupon exchange: refund headline, coupon in the sub line', () => {
  const { calc } = calcFor([
    { view: view('a', 300), state: piece({ type: 'return', reason: 'changed_mind' }) },
    { view: view('b', 200), state: piece({ how: 'coupon' }) },
  ]);
  assert.equal(calc.label, 'المبلغ المسترد');
  assert.equal(calc.amount, 240);
  assert.match(calc.sub ?? '', /كوبون 200\.00/);
});

test('repeat exchange: 60 fee is the full price of two shipments, nothing struck through', () => {
  const repeatQuote = buildReturnFeeQuote('repeat_exchange', 'SAR', 1, 'sar');
  const { calc } = calcFor([{ view: view('a', 319), state: piece({ how: 'coupon' }) }], {
    returnFeeQuotes: { return: buildReturnFeeQuote('return', 'SAR', 1, 'sar'), exchange: repeatQuote },
  });
  const fee = calc.rows.find((row) => row.label === 'رسوم الشحن');
  assert.equal(fee?.value, 60);
  assert.equal(fee?.was, undefined);
  assert.equal(calc.amount, 259);
});

test('paid original shipping: the first leg names the shipment that reached her', () => {
  const paid = calcFor([{ view: view('a', 319), state: piece({ how: 'coupon' }) }], {
    amounts: { total: { amount: 349, currency: 'SAR' }, shipping_cost: { amount: 30, currency: 'SAR' } } as ReturnsOrder['amounts'],
  });
  const fee = paid.calc.rows.find((row) => row.label === 'رسوم الشحن');
  assert.ok(paid.money.split.originalShipping > 0);
  assert.match(fee?.breakdown?.[0] ?? '', /رسوم الشحنة المدفوعة التي وصلت إليكِ$/);

  const free = calcFor([{ view: view('a', 319), state: piece({ how: 'coupon' }) }]);
  const freeFee = free.calc.rows.find((row) => row.label === 'رسوم الشحن');
  assert.match(freeFee?.breakdown?.[0] ?? '', /للشحنة الأولى$/);
});
