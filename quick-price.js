// A small digit classifier provides a first reading while the full OCR reader starts.
// Only an unambiguous, complete price is eligible. Full OCR verifies every lock.
import {baselineAngle, straighten} from './tilt.js';
import {layers} from './glyph-model.js';
import {cameraPrice} from './prices.js';

const alphabet = '0123456789Rp$€£¥K?';
const weights = layers.map(layer => Float32Array.from(atob(layer.bytes), byte => {
  const signed = (byte.charCodeAt(0) << 24) >> 24;
  return signed * layer.scale;
}));

let hiddenLayer = input => dense(input, weights[0], 64, true);

// Start with scalar inference so downloading or compiling SIMD never blocks a frame.
export async function accelerate() {
  const response = await fetch(new URL('./price-simd.wasm', import.meta.url));
  const {instance} = await WebAssembly.instantiate(await response.arrayBuffer());
  const {memory, hidden} = instance.exports;
  new Float32Array(memory.buffer).set(weights[0]);
  const features = new Float32Array(memory.buffer, 49664, 193);
  const activations = new Float32Array(memory.buffer, 50448, 64);
  hiddenLayer = input => {
    features.set(input);
    hidden();
    return activations;
  };
}

function dense(input, weights, count, relu) {
  const output = weights.slice(input.length * count);
  for (let i = 0; i < input.length; i++) {
    const value = input[i];
    if (!value) continue;
    for (let j = 0; j < count; j++) output[j] += value * weights[i * count + j];
  }
  return relu ? output.map(x => Math.max(0, x)) : output;
}

function glyph(queue, size, stride, box) {
  const width = box.right - box.x, height = box.bottom - box.y;
  const input = new Float32Array(193);
  // Accumulate pixel area into the same normalized grid used during training.
  for (let k = 0; k < size; k++) {
    const i = queue[k], x = i % stride - box.x, y = Math.floor(i / stride) - box.y;
    const x0 = x * 12 / width, x1 = (x + 1) * 12 / width;
    const y0 = y * 16 / height, y1 = (y + 1) * 16 / height;
    for (let row = Math.floor(y0); row < y1 && row < 16; row++) {
      for (let col = Math.floor(x0); col < x1 && col < 12; col++) {
        input[row * 12 + col] += (Math.min(col + 1, x1) - Math.max(col, x0)) *
          (Math.min(row + 1, y1) - Math.max(row, y0));
      }
    }
  }
  input[192] = Math.min(2, width / height);
  const scores = dense(hiddenLayer(input), weights[1], alphabet.length, false);
  const best = Math.max(...scores);
  const probability = 1 / scores.reduce((sum, score) => sum + Math.exp(score - best), 0);
  const symbol = alphabet[scores.indexOf(best)];
  // Two enclosed ink loops independently support an otherwise ambiguous eight.
  if (symbol === '8' && probability > .70 && probability < .90 &&
      twoLoops(queue, size, stride, box)) return symbol;
  return probability >= .90 ? symbol : '?';
}

function twoLoops(points, count, stride, box) {
  const w = box.right - box.x + 2, h = box.bottom - box.y + 2;
  const cells = new Uint8Array(w * h), queue = new Int32Array(cells.length);
  for (let k = 0; k < count; k++) {
    const i = points[k];
    cells[(Math.floor(i / stride) - box.y + 1) * w + i % stride - box.x + 1] = 1;
  }
  let holes = 0;
  for (let i = 0; i < cells.length; i++) {
    if (cells[i]) continue;
    queue[0] = i;
    cells[i] = 1;
    let length = 1;
    for (let head = 0; head < length; head++) {
      const at = queue[head];
      for (const n of [at - w, at + w, at % w ? at - 1 : -1, at % w < w - 1 ? at + 1 : -1]) {
        if (cells[n] === 0) { cells[n] = 1; queue[length++] = n; }
      }
    }
    if (i && length >= w * h * .025) holes++;
  }
  return holes === 2;
}

// The worker processes one frame at a time. Reuse its largest scratch
// buffers instead of allocating several megabytes on every camera frame.
let maskBuffer = new Uint8Array(0);
let queue = new Int32Array(0);
let sums = new Uint32Array(0);

function components(image, red, local = false, fine = false, detail = false, tint = 0) {
  const {width, height, data} = image;
  const pixelCount = width * height;
  if (maskBuffer.length < pixelCount) {
    maskBuffer = new Uint8Array(pixelCount);
    queue = new Int32Array(pixelCount);
  }
  const mask = maskBuffer.subarray(0, pixelCount);
  // Estimate the paper brightness around each pixel for faded and shadowed tags.
  // An integral image keeps the local average a constant-time lookup per pixel.
  // A smaller neighborhood separates blurred adjacent strokes on a retry.
  const radius = fine ? 5 : 15;
  const contrast = fine ? 12 : 16;
  const stride = width + 1;
  if (local) {
    if (sums.length < stride * (height + 1)) sums = new Uint32Array(stride * (height + 1));
    sums.fill(0, 0, stride);
    for (let y = 0; y < height; y++) {
      let sum = 0;
      sums[(y + 1) * stride] = 0;
      for (let x = 0; x < width; x++) {
        const j = (y * width + x) * 4;
        sum += Math.max(data[j], data[j + 1], data[j + 2]);
        sums[(y + 1) * stride + x + 1] = sum + sums[y * stride + x + 1];
      }
    }
  }
  for (let i = 0; i < mask.length; i++) {
    const j = i * 4, r = data[j], g = data[j + 1], b = data[j + 2];
    if (local) {
      const x = i % width, y = Math.floor(i / width);
      const l = Math.max(0, x - radius), t = Math.max(0, y - radius);
      const h = Math.min(height, y + radius + 1), w = Math.min(width, x + radius + 1);
      const total = sums[h * stride + w] - sums[h * stride + l] - sums[t * stride + w] + sums[t * stride + l];
      mask[i] = Math.max(r, g, b) + contrast < total / ((h - t) * (w - l));
    } else {
      // Pink sale ink retains more blue than green, especially on blurred edges.
      mask[i] = red ? r > 80 && g < r * (.70 + tint) && b < r * (.81 + tint) : Math.max(r, g, b) < 115;
    }
  }
  const parts = [];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    let x0 = width, y0 = height, right = 0, bottom = 0, size = 1;
    mask[i] = 0;
    queue[0] = i;
    for (let head = 0; head < size; head++) {
      const at = queue[head], x = at % width, y = Math.floor(at / width);
      x0 = Math.min(x0, x); y0 = Math.min(y0, y);
      right = Math.max(right, x + 1); bottom = Math.max(bottom, y + 1);
      if (x && mask[at - 1]) { mask[at - 1] = 0; queue[size++] = at - 1; }
      if (x + 1 < width && mask[at + 1]) { mask[at + 1] = 0; queue[size++] = at + 1; }
      if (mask[at - width]) { mask[at - width] = 0; queue[size++] = at - width; }
      if (mask[at + width]) { mask[at + width] = 0; queue[size++] = at + width; }
    }
    const h = bottom - y0, w = right - x0;
    if (h < 2 || w < 2 || size < 4 || h > height * .45 || w > width * .25) continue;
    // A full-resolution shelf can have hundreds of small product letters.
    // Skip tiny specks while retaining punctuation beside distant digits.
    if (detail && h < 3 && w < 3) continue;
    if (parts.length >= (detail ? 900 : 180)) return null;
    const box = {x: x0, y: y0, right, bottom, h};
    box.char = h >= 10 && w < h * 1.6 ? glyph(queue, size, width, box) : '?';
    parts.push(box);
  }
  return parts;
}

// Sale tags often put the last three digits at the top of the large
// number. Read across the separator after deskewing, excluding the old
// price and strike above the line.
function raisedRupiah(parts) {
  const ordered = [...parts].sort((a, b) => a.x - b.x);
  const hits = [];
  for (const last of ordered) {
    const h = last.h;
    if (h < 18 || !/\d/.test(last.char)) continue;
    const row = ordered.filter(b => b.bottom > last.y + h * .1 && b.y < last.bottom &&
      b.x >= last.x - 3 * h && b.x < last.right + 2.4 * h);
    const index = row.indexOf(last);
    const dot = row[index + 1];
    if (!dot || dot.h > h * .32 || dot.right - dot.x > h * .32 ||
        Math.abs(dot.bottom - last.bottom) > h * .2 || dot.x - last.right > h * .35) continue;
    const suffix = row.slice(index + 2, index + 5);
    if (suffix.length !== 3 || suffix.some((b, i) =>
      !/\d/.test(b.char) || b.h < h * .34 || b.h > h * .78 ||
      Math.abs(b.y - last.y) > h * .3 || Math.abs(b.bottom - suffix[0].bottom) > h * .2 ||
      b.x - (i ? suffix[i - 1] : dot).right > h * .42)) continue;
    const next = row[index + 5];
    if (next && next.x - suffix[2].right < h * .3 && next.h > h * .3) continue;
    let start = index;
    while (start && row[start - 1].h >= h * .72 &&
           row[start].x - row[start - 1].right < h * .4) start--;
    const prefix = row.slice(start, index + 1).map(b => b.char).join('');
    if (!/^[1-9]\d{0,2}$/.test(prefix)) continue;
    const amount = cameraPrice(prefix + '.' + suffix.map(b => b.char).join(''), 'IDR');
    if (amount) hits.push({amount, red: true, x: row[start].x, right: suffix[2].right,
      y: Math.min(row[start].y, last.y, ...suffix.map(b => b.y)), bottom: last.bottom});
  }
  if (hits.length === 1) return {...hits[0], isolated: true, raised: true};
}

// A strike through the old price can dominate the baseline vote. Use the
// spacing of the three raised digits to estimate the sale price's own slope.
function salePreview(image, parts, geometry) {
  if (parts.length < 5 || parts.length > 60) return;
  const flat = raisedRupiah(parts);
  // A larger label can succeed at thumbnail size while its neighbor still
  // needs more pixels. Group by position, never by the recognized amount.
  const hits = flat ? [flat] : [];
  // Prioritize filters that succeeded on user-selected small labels.
  const tints = [0, .06, -.06, -.025];
  if (geometry.tintScores) {
    tints.sort((a, b) => (geometry.tintScores[b] || 0) - (geometry.tintScores[a] || 0));
  }
  let attempts = 0;
  const digits = parts.filter(b => b.h >= 9 && b.right - b.x < b.h * 1.3)
    .map(b => ({x: (b.x + b.right) / 2, y: (b.y + b.bottom) / 2, h: b.h}))
    .sort((a, b) => a.x - b.x);
  candidates: for (const a of digits) {
    const width = Math.ceil(13 * a.h), height = Math.ceil(7 * a.h);
    if (width * height > image.width * image.height * 1.5) continue;
    if (!digits.some(b => b.h > a.h * 1.35 && b.h < a.h * 3 && b.x < a.x &&
        Math.hypot(b.x - a.x, b.y - a.y) < a.h * 4)) continue;
    const peers = digits.filter(b => Math.abs(b.h - a.h) < a.h * .24);
    for (const c of peers) {
      const dx = c.x - a.x, dy = c.y - a.y;
      if (dx < a.h * .7 || Math.hypot(dx, dy) > a.h * 2.6 ||
          !peers.some(b => Math.hypot(b.x - a.x - dx/2, b.y - a.y - dy/2) < a.h * .23)) continue;
      if (hits.some(p => a.x >= p.x && a.x <= p.right && a.y >= p.y && a.y <= p.bottom)) continue candidates;
      if (++attempts > 5) break candidates;
      const baseline = Math.atan2(dy, dx);
      geometry.sale = true;
      // Rotate only the price strip, centered just left of the raised digits.
      for (const angle of a.h < 20 ? [baseline, baseline - .045, baseline + .045] : [baseline]) {
        const rotated = straighten(image, angle, {
          x: a.x - a.h * Math.cos(angle), y: a.y - a.h * Math.sin(angle),
          width, height
        });
        let hit;
        // Small type loses strokes along blurred pink edges. Retry the strip
        // at different ink thresholds without lowering digit confidence.
        for (const tint of a.h < 25 ? tints : [0]) {
          const ink = components(rotated.image, true, false, false, false, tint);
          hit = ink && raisedRupiah(ink);
          if (hit) {
            if (a.h < 25) hit.tint = tint;
            break;
          }
        }
        if (!hit || hit.x <= 1 || hit.right >= rotated.image.width - 1) continue;
        const result = rotated.restore(hit);
        if (a.x < result.x || a.x > result.right || a.y < result.y || a.y > result.bottom) continue;
        hits.push(result);
        continue candidates;
      }
    }
  }
  if (hits.length > 1) geometry.prices = hits.sort((a, b) => a.x - b.x);
  else return hits[0];
}

function priceRows(parts, code, shelf = false) {
  const rows = [], hits = [];
  for (const box of parts.sort((a, b) => b.h - a.h)) {
    const row = rows.find(r => Math.abs(box.bottom - r.bottom) < r.h * .36 && box.h <= r.h * 1.2);
    if (row) row.boxes.push(box);
    else rows.push({h: box.h, bottom: box.bottom, boxes: [box]});
  }
  for (const {h, boxes} of rows) {
    if (h < 12) continue;
    const groups = [];
    for (const b of boxes.sort((a, b) => a.x - b.x)) {
      const last = groups.at(-1);
      if (!last || b.x - last.at(-1).right > h * .8) groups.push([b]);
      else last.push(b);
    }
    for (const group of groups) {
      const text = group.map(b => b.h < h * .3 && b.right - b.x < h * .28 ? '.' : b.char).join('');
      // A bare integer could be an item number, a weight or a barcode.
      const shorthand = code === 'IDR' && /^\d+(?:\.\d{1,2})?K$/.test(text);
      if (!shorthand && !/^(?:Rp|[$€£¥])?\d+(?:\.\d{2,3})+\.?$|^(?:Rp|[$€£¥])\d+$/.test(text)) continue;
      // A number beside a separate code or unit needs the full text reader.
      const left = group[0].x, right = group.at(-1).right;
      if (shelf && !/^\d{1,3}(?:\.\d{3})+$/.test(text)) continue;
      if (boxes.some(b => (!shelf || b.h >= h * .4) && !group.includes(b) && b.x < right + h * 2 && b.right > left - h * 2)) continue;
      const amount = cameraPrice(text, code);
      if (amount !== null) hits.push({amount, x: group[0].x, right: group.at(-1).right,
        y: Math.min(...group.map(b => b.y)), bottom: Math.max(...group.map(b => b.bottom))});
    }
  }
  return hits;
}

export function quickPrice(frame, code) {
  const context = frame.getContext('2d', {willReadFrequently: true});
  return readPixels(context.getImageData(0, 0, frame.width, frame.height), code);
}

export function readPixels(image, code, detectTilt = true, geometry = null) {
  let enhanced, redParts;
  if (geometry?.wholeView && code === 'IDR' && !geometry.detail) {
    redParts = components(image, true);
    const hit = redParts && salePreview(image, redParts, geometry);
    if (geometry.prices) return null;
    if (hit) return hit;
    // Fetch sharper pixels for the small suffix before doing a full-frame
    // contrast pass and a second rotation at thumbnail resolution.
    if (geometry.sale && Math.max(image.width, image.height) <= 600) return null;
  }
  if (geometry?.wholeView) {
    // Detached currency marks can share a baseline with much larger digits.
    // Relax the small-print exclusion only for multiple complete grouped prices.
    enhanced = components(image, false, true, geometry.fine, geometry.detail);
    if (!enhanced && !geometry.detail) geometry.small = true;
    const prices = enhanced && code === 'IDR' ? priceRows(enhanced, code, true) : [];
    if (prices.length > 1) {
      geometry.prices = prices;
      return null;
    }
    if (enhanced) {
      if (!geometry.detail) {
        // At thumbnail scale several neighboring digits may merge.
        geometry.small = enhanced.some(b => b.h >= 4 && b.h < 12 && b.right - b.x < b.h * 8);
      }
      const hits = priceRows(enhanced, code);
      // Stacked shelf prices need separate targets. Slanted text can split
      // into several fragments, so require distinct, non-overlapping lines.
      if (hits.length > 1) {
        hits.sort((a, b) => a.y - b.y);
        if (hits.every((hit, i) => !i || hit.y > hits[i - 1].bottom)) {
          geometry.prices = hits;
          return null;
        }
      }
      if (hits.length === 1) {
        const hit = hits[0];
        // Only auto-confirm isolated lettering. Other prominent lines may
        // contain a second price, so leave those scenes to the full reader.
        const height = hit.bottom - hit.y;
        const isolated = enhanced.every(box => box.h < height * .55 ||
          (box.x < hit.x && box.right > hit.right && box.y < hit.y && box.bottom > hit.bottom) ||
          (box.x >= hit.x && box.right <= hit.right && box.y >= hit.y && box.bottom <= hit.bottom));
        if (isolated || geometry.detail) return {...hit, isolated};
      }
    }
  }
  // Avoid running several full-resolution passes on the same camera frame.
  if (geometry?.detail) return null;
  if (redParts === undefined) redParts = components(image, true);
  const darkParts = components(image, false);
  if (!redParts && !darkParts) return null;
  if (detectTilt) {
    const redAngle = baselineAngle(redParts || []);
    const angle = redAngle || baselineAngle(darkParts || []);
    if (geometry) { geometry.angle = angle; geometry.redInk = Boolean(redAngle); }
    if (geometry && angle && darkParts && redParts) {
      // A single isolated line can be read at higher resolution. Keep the
      // entire view when additional lettering could indicate other prices.
      const parts = [...darkParts, ...redParts];
      const size = Math.max(...parts.map(b => Math.max(b.h, b.right - b.x)));
      const sin = Math.sin(angle), cos = Math.cos(angle);
      const offsets = parts.map(b => ((b.y + b.bottom) * cos - (b.x + b.right) * sin) / 2);
      if (parts.length >= 3 && Math.max(...offsets) - Math.min(...offsets) < size &&
          size < Math.min(image.width, image.height) * .25) {
        const left = Math.min(...parts.map(b => b.x)), right = Math.max(...parts.map(b => b.right));
        const top = Math.min(...parts.map(b => b.y)), bottom = Math.max(...parts.map(b => b.bottom));
        geometry.line = {x: (left + right) / (2 * image.width), y: (top + bottom) / (2 * image.height),
          w: Math.min(1, (right - left + size) / image.width),
          h: Math.min(1, (bottom - top + size) / image.height)};
      }
    }
    if (angle) {
      const rotated = straighten(image, angle);
      const hit = readPixels(rotated.image, code, false);
      if (hit) return rotated.restore(hit);
    }
  }
  if (code === 'IDR' && redParts) {
    const sale = raisedRupiah(redParts);
    if (sale) return sale;
  }
  if (!redParts || !darkParts) return null;
  const red = priceRows(redParts, code);
  const dark = priceRows(darkParts, code);
  const hits = red.concat(dark);
  if (!hits.length) {
    if (enhanced === undefined) enhanced = components(image, false, true);
    if (enhanced) hits.push(...priceRows(enhanced, code));
  }
  return hits.length === 1 ? {...hits[0], red: red.length === 1} : null;
}
