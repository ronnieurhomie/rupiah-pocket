import assert from 'node:assert/strict';
import {parseSourceAmount, printedPrice, pricesOnLine, convertAmount} from './prices.js';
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
assert.equal(pricesOnLine(words('Coffee $ 12.50'), 'USD')[0].x, 40);
console.log('Price scanning and cross-currency checks passed');
