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
for (const line of ['417971059', '0003', '417971-05', '77498', '50000', '0000', 'Rp 0', 'Rp 3', 'Rp 32', '1 774 985 000 005']) {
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

// PP-OCR may read captions and prices as separate lines.
function label(text, y, strike = false) {
  const pixels = new Uint8ClampedArray(96*48*4).fill(255);
  if (strike) pixels.fill(0, 22*96*4, 25*96*4);
  return {text, confidence: 95, x: 10, right: 106, y, bottom: y+20, pixels, cols: 96};
}
const {classifyPrices} = await import('./price-context.js');
const offers = classifyPrices([label('SKU',0), label('23.950',22), label('Rp 399.000',65,true),
  label('PRICE',100), label('299000',122), label('0000',178)], 'IDR');
assert.deepEqual(offers.map(p => p.amount), [299000]);

const {trackPrices} = await import('./price-tracking.js');
function trackingFrame(shift) {
  const data = new Uint8ClampedArray(180*120*4).fill(255);
  if (shift !== null) {
    for (let y=34; y<64; y++) {
      for (let x=40; x<130; x++) {
        if ((x*y)%17 < 8) data[(y*180+x+shift)*4+1] = 0;
      }
    }
  }
  return {width: 180, height: 120, getContext: () => ({getImageData: () => ({data})})};
}
const original = [{amount: 25000, x: 40, y: 34, right: 130, bottom: 64}];
assert.equal(trackPrices(original, trackingFrame(0), trackingFrame(9))[0].x, 49);
assert.deepEqual(trackPrices(original, trackingFrame(0), trackingFrame(null)), []);

// Pale letters on a dark red sign form long red runs between glyphs.
const menu = label('Rp 16.000', 0);
for (let i = 0; i < menu.pixels.length; i += 4) {
  if (i/4 % 96 < 70 || (i/4 % 5)) menu.pixels.set([180, 30, 48], i);
}
assert.deepEqual(classifyPrices([menu], 'IDR').map(p => p.amount), [16000]);

assert.equal(cameraPrice('2€50', 'EUR'), 2.5);
assert.equal(cameraPrice('2€50', 'USD'), null);
assert.equal(cameraPrice('2€500', 'EUR'), null);
assert.equal(cameraPrice('R 3500', 'IDR'), null);
const unitLabel = label('Unit Price', 0);
const perOunce = label('5.46', 20);
const selling = {...label('$6.99', 12), x: 125, right: 300, bottom: 56};
assert.deepEqual(classifyPrices([unitLabel, perOunce, selling], 'USD').map(p => p.amount), [6.99]);
assert.deepEqual(classifyPrices([unitLabel, perOunce], 'USD').map(p => p.amount), [5.46]);
assert.equal(classifyPrices([perOunce, selling], 'USD').length, 2);

// IDR retry must preserve the first pass, other currencies, and the OCR cap.
import {selectLines} from './idr-detector.js';
{
  const boxes = Array.from({length:10}, (_,i) => ({
    cx:32, cy:12, w:64, h:24, angle:0, column:i<3
  }));
  const image = {width:64, height:24, data:new Uint8ClampedArray(64*24*4)};
  for (let y=3; y<21; y++) {
    for (let x=6; x<60; x+=10) {
      for (let j=0; j<7; j++) {
        if (j>1 && j<5 && y>4 && y<19) continue;
        const offset = 4*(y*64+x+j);
        image.data.fill(255,offset,offset+4);
      }
    }
  }
  assert.deepEqual(selectLines(boxes,'IDR',null,1,false),boxes.slice(0,6));
  assert.deepEqual(selectLines(boxes,'USD',null,1,true),boxes.slice(0,6));
  const retry = selectLines(boxes,'IDR',image,1,true);
  assert.equal(retry.length,6);
  assert.ok(retry.includes(boxes[6]));
  assert.ok(boxes.slice(0,3).every(box => retry.includes(box)));
  assert.equal(new Set(retry).size,6);
}
console.log('Price scanning and cross-currency checks passed');
