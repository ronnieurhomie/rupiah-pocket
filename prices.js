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
  let line = raw.normalize('NFKC').trim()
    .replace(/\s*(?:\/|\bper\s+)\s*(?:kg|g|100\s*g|pcs?|buah|liter|ltr)\s*$/i, '').trim()
    .replace(/(\d[.,]\s*\d{3})\s*[.·]$/, '$1')
    .replace(/(\d)['’](?=\d{3}(?:\D|$))/g, '$1 ');
  if (code === 'IDR') line = line.replace(/^[“”‘’"'`]+\s*(?=\d{1,3}[.,]\s*\d{3}\b)/, '').replace(/(\d)\s*([.,])\s+(?=\d{3}(?:\D|$))/g, '$1$2');
  // Some shelf labels print the currency symbol as the decimal separator.
  if (code === 'EUR') line = line.replace(/^(\d+)\s*€\s*(\d{2})$/, '$1.$2');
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

// Parsing a number is separate from deciding whether a camera reading
// represents money. Product IDs and barcode fragments can be printed large.
export function cameraPrice(raw, code) {
  const text = raw.normalize('NFKC').trim();
  const label = /^(?:price|harga|sale price|harga jual)\b\s*:?\s*/i;
  const token = text.replace(label, '');
  const amount = printedPrice(token, code);
  if (amount === null || amount <= 0) return null;
  // Cropped labels can leave just the currency prefix and one or two digits.
  if (code === 'IDR' && amount < 100) return null;

  // After parsing, letters or symbols can only come from a recognized
  // currency, shorthand (25K), menu price or unit price (5000/kg).
  if (token !== text || /[\p{Sc}\p{L}]/u.test(token)) return amount;

  // An isolated integer or a space-separated barcode has no price context.
  // Rupiah shelf prices use grouped thousands, sometimes followed by ,00.
  if (code === 'IDR') {
    const grouped = token.replace(/^[“”‘’"'`]+\s*/, '').replace(/\s*([.,’'])\s*/g, '$1');
    return /^[1-9]\d{0,2}(?:[.,’']\d{3})+(?:[.,]00|[.·]|,[-–—])?$/i.test(grouped)
      ? amount : null;
  }
  return /\d[.,’']\d/.test(token) ? amount : null;
}

export function pricesOnLine(words, code) {
  if (!words.length) return [];
  const text = words.map(word => word.text).join(' ');
  const value = cameraPrice(text, code);
  function candidate(amount, first, last) {
    return {amount, marked: /[\p{Sc}\p{L}.,]/u.test(text), x: first.bbox.x0, y: Math.min(first.bbox.y0, last.bbox.y0),
      right: last.bbox.x1, bottom: Math.max(first.bbox.y1, last.bbox.y1),
      confidence: Math.min(first.confidence, last.confidence)};
  }
  if (value !== null) return [candidate(value, words[0], words.at(-1))];
  // In mixed text accept marked prices. Bare numbers can be quantities or item codes.
  const prices = [];
  for (let i = 0; i < words.length; i++) {
    for (let end = Math.min(words.length, i + 3); end > i; end--) {
      const token = words.slice(i, end).map(w => w.text).join(' ');
      if (!/[\p{L}\p{Sc}]/u.test(token)) continue;
      const amount = cameraPrice(token, code);
      if (amount === null) continue;
      prices.push(candidate(amount, words[i], words[end - 1]));
      i = end - 1;
      break;
    }
  }
  return prices;
}
