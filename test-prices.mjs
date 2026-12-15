import {inkOnCard} from './tag-region.js';
import assert from 'node:assert/strict';
import {parseSourceAmount, cameraPrice, printedPrice, pricesOnLine, convertAmount} from './prices.js';
for (const [price, code, value] of [
  ['Rp 4.480.','IDR',4480], ['Ｒｐ ４．４８０．','IDR',4480], ["4’480",'IDR',4480],
  ['Rp 23.950 / kg','IDR',23950], ['25K per buah','IDR',25000], ['15.000 / 12','IDR',null],
  ['“18. 520','IDR',18520], ['18. 52 0','IDR',null],
  ['Rp 18. 520','IDR',18520], ['18 . 520','IDR',18520], ['23.950','IDR',23950],
  ['Kopi Rp25.000','IDR',25000], ['25.000,-','IDR',25000], ['25K','IDR',25000],
  ['Rp 12,5 rb','IDR',12500], ['2 kopi Rp25.000','IDR',null], ['20K 25K','IDR',null],
  ['Rp 50.000','IDR',50000], ['50','IDR',50], ['$12.50','USD',12.5],
  ['1.234,56 €','EUR',1234.56], ['EUR 1 234,56','EUR',1234.56],
  ['1,234.56','USD',1234.56], ['1.250','KWD',1.25],
  ['12.00 13.00','USD',null], ['12.3.4','USD',null], ['20%','EUR',null],
  ['EUR 10','GBP',null], ['','JPY',null]
]) assert.equal(printedPrice(price, code), value, price);
assert.equal(parseSourceAmount('50', 'IDR'), 50000);
assert.equal(parseSourceAmount('50', 'EUR'), 50);
const rates = {USD: 1/16000, EUR: .9/16000};
assert.equal(convertAmount(10, 'USD', 'IDR', rates), 160000);
assert.equal(convertAmount(10, 'USD', 'EUR', rates), 9);
assert.equal(convertAmount(10, 'JPY', 'EUR', rates), null);
assert.equal(convertAmount(null, 'USD', 'USD', rates), null);
function words(text) {
  return text.split(' ').map((text, i) => ({text, confidence: 90,
    bbox: {x0: i * 40, x1: (i + 1) * 40, y0: 0, y1: 25}}));
}
assert.deepEqual(pricesOnLine(words('2 cups Rp15.000 Rp32.000'), 'IDR').map(p => p.amount), [15000, 32000]);
assert.deepEqual(pricesOnLine(words('Item 42'), 'IDR'), []);
const clothingTag = ['417971.05', '0000', '1 77498 50000 5', 'XS / TP',
  '417971', 'EG ARCH TNY', 'PRICE', 'Rp 299.000,00'];
assert.deepEqual(clothingTag.flatMap(line => pricesOnLine(words(line), 'IDR')).map(p => p.amount), [299000]);
for (const line of ['417971059', '0003', '417971-05', '77498', '50000', '0000', 'Rp 0', '1 774 985 000 005']) {
  assert.equal(cameraPrice(line, 'IDR'), null, line);
}
for (const [line, code, amount] of [
  ['Rp299000', 'IDR', 299000], ['Harga 299000', 'IDR', 299000],
  ['PRICE: 299000', 'IDR', 299000], ['299.000,00', 'IDR', 299000],
  ['18. 520', 'IDR', 18520], ['25K', 'IDR', 25000], ['4.480.', 'IDR', 4480],
  ['7.200', 'IDR', 7200], ['15.000', 'IDR', 15000], ['12.50', 'USD', 12.5],
  ['¥500', 'JPY', 500], ['0000', 'USD', null]
]) assert.equal(cameraPrice(line, code), amount, line);
assert.equal(pricesOnLine(words('Coffee $ 12.50'), 'USD')[0].x, 40);
console.log('Price scanning and cross-currency checks passed');

const frame = {width: 360, height: 240, data: new Uint8ClampedArray(360 * 240 * 4)};
function paint(x, y, width, height, color) {
  for (let row = y; row < y + height; row++) {
    for (let col = x; col < x + width; col++) frame.data.set(color, (row * frame.width + col) * 4);
  }
}
function tag(x, y) {
  paint(x, y, 145, 76, [232, 215, 153, 255]);
  for (let i = 0; i < 5; i++) paint(x + 22 + 16 * i, y + 32, 7, 22, [195, 64, 58, 255]);
}
paint(0, 0, 360, 240, [68, 48, 43, 255]);
assert.equal(inkOnCard(frame), null);
tag(16, 12);
const region = inkOnCard(frame);
assert(region && region.x * frame.width <= 38 && region.right * frame.width >= 109);
tag(184, 140);
assert.equal(inkOnCard(frame), null);
