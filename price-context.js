import {weights} from './price-weights.js';
import {cameraPrice} from './prices.js';

// Evaluate color on the rectified text crop, where a strike runs horizontally.
function inkFeatures(pixels, cols) {
  let red = 0, ink = 0, strike = false;
  for (let y = 0; y < 48; y++) {
    let run = 0;
    for (let x = 0; x < cols; x++) {
      const i = (y * cols + x) * 4;
      const r = pixels[i], g = pixels[i+1], b = pixels[i+2];
      const colored = r > 90 && g < .72*r && b < .82*r;
      if (colored) red++;
      const dark = Math.max(r,g,b) < 145;
      if (colored || dark) ink++;
      run = colored || dark ? run+1 : 0;
      if (y >= 16 && y <= 32 && run > cols*.6) strike = true;
    }
  }
  // A dark or red background also creates long runs through the middle.
  // A strike needs contrast with the surrounding background.
  return {red: red > ink*.38, strike: strike && ink < cols*48*.6};
}

// A nearby caption can distinguish an unformatted selling price from a SKU.
// Limit context to the same column immediately above or just left of the line.
function caption(line, other) {
  const h = line.bottom - line.y;
  const gap = line.y - other.bottom;
  const above = gap >= -.3*h && gap < h && other.right > line.x && other.x < line.right;
  const beside = Math.abs(other.bottom - line.bottom) < h*.5 &&
    other.right <= line.x + .2*h && line.x - other.right < 1.5*h;
  return above || beside;
}

export function classifyPrices(lines, code) {
  const prices = [];
  for (const line of lines) {
    const {text, confidence, x, y, right, bottom, pixels, cols} = line;
    if (confidence < 78 || !/\d/.test(text)) continue;
    const context = lines.filter(other => other !== line && other.confidence >= 75 &&
      !/\d/.test(other.text) && caption(line, other)).map(other => other.text).join(' ');
    const label = context + ' ' + text;
    const price = /\b(price|harga|now|sale)\b/i.test(label);
    const old = /\b(was|before|regular|original|normal|semula)\b/i.test(label);
    const inventory = /\b(sku|item|barcode|size|style|code|kode)\b/i.test(label);
    const currency = /\p{Sc}|\b(?:rp|idr|usd|eur|gbp)|\d\s*(?:k|rb|ribu)\b/iu.test(label);
    const formatted = /\d[.,'’]\s*\d/.test(text);
    const amount = cameraPrice(text, code) ??
      (price && /^\d{1,8}$/.test(text) ? cameraPrice('Price ' + text, code) : null);
    if (!amount) continue;
    const {red, strike} = inkFeatures(pixels, cols);
    const features = [currency, formatted, price, red, old, inventory, strike];
    const score = features.reduce((sum, value, i) => sum + Number(value)*weights[i+1], weights[0]);
    if (score <= 0 || strike || inventory || old) continue;
    const unit = /\bun[i]?t price\b/i.test(context) || lines.some(other =>
      other !== line && other.confidence >= 75 && /^per\s+(ounce|kg|lb|litre|liter)\b/i.test(other.text) &&
      caption(other, line));
    prices.push({amount, x, y, right, bottom, confidence, marked: true, unit});
  }
  // A unit comparison is useful on its own but should not compete with
  // the larger selling price printed beside it.
  return prices.filter(p => !p.unit || !prices.some(other => !other.unit &&
    other.bottom-other.y > 1.3*(p.bottom-p.y) &&
    Math.abs(other.y-p.y) < other.bottom-other.y)).map(({unit, ...price}) => price);
}
