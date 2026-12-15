import {parseAmount} from './amount.js';

export function parseSourceAmount(raw, source) {
  if (source === 'IDR') return parseAmount(raw);
  const text = raw.trim();
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)) return null;
  const value = Number(text);
  return value <= 1e15 ? value : null;
}

export function convertAmount(amount, source, target, rates) {
  if (amount === null) return null;
  if (source === target) return amount;
  const from = source === 'IDR' ? 1 : rates[source];
  const to = target === 'IDR' ? 1 : rates[target];
  return from > 0 && to > 0 ? amount * (to / from) : null;
}

// Read one complete price. A single separator before three digits usually groups
// thousands, except for currencies with three decimal places.
export function printedPrice(raw, code) {
  let line = raw.trim();
  let multiplier = 1;
  if (code === 'IDR') {
    // Accept a menu label before an explicitly marked price, but never pick
    // one number out of a line containing several prices or quantities.
    line = line.replace(/^[\p{L}][\p{L} '&()-]*?\s+(?=(?:Rp\.?|IDR)\s*\d)/iu, '')
      .replace(/,\s*[-–—]\s*$/, '').trim();
    if (/\d\s*(?:k|rb|ribu)$/i.test(line)) {
      multiplier = 1000;
      line = line.replace(/\s*(?:k|rb|ribu)$/i, '');
    }
  }
  const text = line.replace(new RegExp('^' + code + '\\s*|\\s*' + code + '$', 'gi'), '').trim();
  const marks = {IDR: 'Rp\\.?', EUR: '€', GBP: '£', JPY: '¥', CNY: '[¥￥]', INR: '₹', MYR: 'RM', TWD: 'NT\\$|\\$'};
  const symbol = marks[code] || new Intl.NumberFormat('en', {style: 'currency', currency: code, currencyDisplay: 'narrowSymbol'}).formatToParts(1).find(p => p.type === 'currency').value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let digits = text.replace(new RegExp('^(?:' + symbol + ')\\s*|\\s*(?:' + symbol + ')$', 'gi'), '').trim();
  if (/^\d{1,3}(?:[ \u00a0]\d{3})+(?:[.,]\d{1,3})?$/.test(digits)) digits = digits.replace(/[ \u00a0]/g, '');
  if (!/^\d+(?:[.,]\d+)*$/.test(digits)) return null;
  const pieces = digits.split(/[.,]/);
  const fraction = pieces.at(-1);
  const precision = new Intl.NumberFormat('en', {style: 'currency', currency: code}).resolvedOptions().maximumFractionDigits;
  const decimal = pieces.length > 1 && (fraction.length <= 2 || (precision === 3 && fraction.length === 3 && pieces.length === 2));
  const whole = decimal ? digits.slice(0, -fraction.length - 1) : digits;
  if (!/^\d+$|^\d{1,3}([.,])\d{3}(?:\1\d{3})*$/.test(whole)) return null;
  if (decimal && whole.includes(digits[whole.length])) return null;
  const amount = Number(whole.replace(/[.,]/g, '') + (decimal ? '.' + fraction : '')) * multiplier;
  return amount <= 1e15 ? amount : null;
}
