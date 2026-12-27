// PP-OCR line detection and recognition run off the UI thread. Only model
// assets are fetched. Camera pixels stay inside the browser.
import {classifyPrices} from './price-context.js';
import {selectLines} from './idr-detector.js';

const asset = name => new URL('./vendor/mobile/' + name, import.meta.url).href;
let ort, detector, recognizer, alphabet;
async function initialize(lowMemory) {
  const gpu = !lowMemory && await navigator.gpu?.requestAdapter().catch(() => null);
  ort = gpu ? await import('./vendor/mobile/ort.webgpu.min.mjs')
            : await import('./vendor/mobile/ort.wasm.min.mjs');
  ort.env.wasm.numThreads = 1;
  const session = async name => {
    const response = await fetch(asset(name));
    if (!response.ok) throw new Error('Could not load ' + name);
    const data = await response.arrayBuffer();
    if (gpu) {
      try {
        return await ort.InferenceSession.create(data, {executionProviders: ['webgpu', 'wasm']});
      } catch { /* Some GPUs lack operators required by this model. */ }
    }
    return ort.InferenceSession.create(data, {executionProviders: ['wasm']});
  };
  const [det, rec, chars] = await Promise.all([
    session('det.onnx'), session('rec.onnx'), fetch(asset('en.txt')).then(response => response.text())
  ]);
  if (chars.trimEnd().split(/\r?\n/).length !== 94) throw new Error('Invalid OCR dictionary');
  detector = det;
  recognizer = rec;
  alphabet = ['', ...chars.trimEnd().split(/\r?\n/), ' ', ' '];
}

const surface = new OffscreenCanvas(1, 1);
const context = surface.getContext('2d', {willReadFrequently: true});
async function run(session, pixels, width, height) {
  const size = width * height;
  const values = new Float32Array(3 * size);
  const detect = session === detector;
  for (let c = 0; c < 3; c++) {
    const mean = detect ? [.485, .456, .406][c] : .5;
    const deviation = detect ? [.229, .224, .225][c] : .5;
    const offset = c * size;
    for (let i = 0; i < size; i++) {
      values[offset + i] = (pixels[4 * i + 2 - c] / 255 - mean) / deviation;
    }
  }
  const input = new ort.Tensor('float32', values, [1, 3, height, width]);
  try {
    const output = await session.run({[session.inputNames[0]]: input});
    return output[session.outputNames[0]];
  } finally {
    input.dispose();
  }
}

// Reuse scratch buffers across frames. Both region passes run synchronously.
let queue = new Int32Array(0);
let scratch = new Float32Array(0);

// Fit an oriented rectangle around each connected island of text probability.
// PP-OCR predicts the interior of a line, so restore its margins before reading.
function regions(mask, width, height, detail) {
  const threshold = detail ? .2 : .3;
  if (queue.length < mask.length) queue = new Int32Array(mask.length);
  const boxes = [];
  for (let start = 0; start < mask.length; start++) {
    if (mask[start] < threshold) continue;
    let count = 1, sx = 0, sy = 0, xx = 0, yy = 0, xy = 0;
    queue[0] = start;
    mask[start] = 0;
    for (let head = 0; head < count; head++) {
      const i = queue[head], x = i % width, y = Math.floor(i / width);
      sx += x; sy += y; xx += x*x; yy += y*y; xy += x*y;
      for (const n of [x ? i-1 : -1, x+1 < width ? i+1 : -1, i-width, i+width]) {
        if (mask[n] >= threshold) {
          mask[n] = 0;
          queue[count++] = n;
        }
      }
    }
    if (count < (detail ? 10 : 24)) continue;
    const angle = .5 * Math.atan2(2 * (xy - sx*sy/count), xx - yy - (sx*sx - sy*sy)/count);
    const cos = Math.cos(angle), sin = Math.sin(angle);
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    for (let j = 0; j < count; j++) {
      const x = queue[j] % width, y = Math.floor(queue[j] / width);
      const u = x*cos + y*sin, v = y*cos - x*sin;
      left = Math.min(left, u); right = Math.max(right, u);
      top = Math.min(top, v); bottom = Math.max(bottom, v);
    }
    const w = right-left+1, h = bottom-top+1;
    if (w < 9 || h < 2 || count < .28*w*h) continue;
    const margin = .85*w*h/(w+h);
    const u = (left+right)/2, v = (top+bottom)/2;
    boxes.push({cx: u*cos-v*sin, cy: u*sin+v*cos, angle, fragment: w < h * 1.4,
      w: w+2*margin, h: h+2*margin, count});
  }
  // A lone leading digit is often detected as a vertical text line.
  // When a smaller suffix sits beside it, read one upright crop including
  // the separator. Never infer missing punctuation by joining OCR strings.
  const parts = boxes.map(box => {
    const c = Math.abs(Math.cos(box.angle)), s = Math.abs(Math.sin(box.angle));
    const dx = (box.w*c+box.h*s)/2, dy = (box.w*s+box.h*c)/2;
    return {box, left: box.cx-dx, right: box.cx+dx, top: box.cy-dy,
      bottom: box.cy+dy, height: 2*dy, width: 2*dx};
  }).sort((a,b) => b.height-a.height).slice(0, 32);
  for (const a of parts) {
    if (a.box.used || a.width > 1.3*a.height || a.height < .12*height) continue;
    const b = parts.find(p => !p.box.used && p !== a &&
      p.height >= .45*a.height && p.height <= a.height &&
      p.width >= .75*p.height && p.width <= 2.8*p.height &&
      Math.abs(p.top-a.top) < .3*a.height &&
      Math.abs(p.left-a.right) < .32*a.height && p.right > a.right);
    if (!b) continue;
    a.box.used = b.box.used = true;
    const top = Math.min(a.top,b.top), bottom = Math.max(a.bottom,b.bottom);
    boxes.push({cx:(a.left+b.right)/2, cy:(top+bottom)/2, angle:0,
      w:b.right-a.left, h:bottom-top, count:a.box.count+b.box.count});
  }
  // Repeated, similarly sized rows often form a price column. Find them
  // before the six-line budget is spent on headings and item descriptions.
  const candidates = boxes.filter(b => !b.used && !b.fragment).sort((a,b) => b.count-a.count).slice(0, detail ? 128 : 48);
  for (const box of candidates) {
    if (box.w < (detail ? 1.3 : 2)*box.h || box.w > 6*box.h) continue;
    const peers = candidates.filter(other => other !== box &&
      Math.abs(other.cx-box.cx) < .45*box.h &&
      Math.abs(other.w-box.w) < .18*box.w &&
      Math.abs(other.h-box.h) < .3*box.h &&
      Math.abs(other.cy-box.cy) < 2.5*box.h &&
      Math.abs(other.angle-box.angle) < .2);
    if (peers.length < 2) continue;
    box.column = true;
    // Short repeated entries with longer text to the left are likely
    // menu amounts. Item names can themselves form aligned columns.
    if (detail && box.w <= 3*box.h && candidates.some(other =>
        other.w > 1.4*box.w && other.cx < box.cx &&
        box.cx-other.cx < other.w/2 + 6*box.h &&
        Math.abs(other.cy-box.cy) < .45*box.h)) {
      box.alignment = candidates.filter(other =>
        Math.abs(other.cx-box.cx) < .25*box.h &&
        Math.abs(other.w-box.w) < .2*box.w &&
        Math.abs(other.h-box.h) < .3*box.h &&
        Math.abs(other.angle-box.angle) < .2).length;
    }
    const spacing = Math.min(...peers.map(other => Math.abs(other.cy-box.cy)));
    box.readHeight = Math.max(.65*box.h, Math.min(box.h, spacing*1.15));
  }
  return candidates.sort((a,b) =>
    (b.alignment || 0)-(a.alignment || 0) || (b.column || 0)-(a.column || 0));
}

// Reuse a single inference. On dense IDR menus the normal cutoff drops
// short prices and retains headings. Only prefer the more sensitive map
// when enough entries line up to distinguish a column from background noise.
function detectLines(mask, width, height, code, retry) {
  if (code !== 'IDR') return regions(mask, width, height, false);
  if (scratch.length < mask.length) scratch = new Float32Array(mask.length);
  scratch.set(mask);
  const normal = regions(scratch.subarray(0, mask.length), width, height, false);
  if (normal.length < 24) return normal;
  const dense = regions(mask, width, height, true);
  if (!(dense[0]?.alignment >= 5)) return normal;
  // A missed frame may contain another set of rows in the same column.
  const aligned = dense.filter(box => box.alignment >= 5);
  if (retry && aligned.length >= 12) return dense.slice(6).concat(dense.slice(0,6));
  return dense;
}

// Look for short text repeated in a menu grid. Require both row and
// column neighbors so a single line of inventory codes cannot qualify.
function menuGrid(boxes, scale, retry) {
  const small = boxes.filter(b => b.h/scale <= 22 && b.w >= 1.2*b.h &&
    b.w <= 2.4*b.h && Math.abs(b.angle) < .18);
  const grid = small.filter(b => {
    const peers = small.filter(p => Math.abs(p.h-b.h) <= .45*b.h &&
      Math.abs(p.w-b.w) <= .4*b.w);
    return peers.filter(p => Math.abs(p.cy-b.cy) < .35*b.h).length >= 3 &&
      peers.filter(p => Math.abs(p.cx-b.cx) < .55*b.h).length >= 3;
  });
  if (grid.length < 6) return null;
  grid.sort((a,b) => a.cy-b.cy || a.cx-b.cx);
  return (retry ? grid.slice(-6) : grid.slice(0,6)).map(b => ({...b, grid:true}));
}

// Bring a separated superscript down to the digit baseline before OCR.
// Only resize existing ink. The reader must still see a currency marker.
function expandRaisedSuffix(pixels, cols) {
  const ink = new Uint8Array(cols);
  let background = 0;
  for (let x = 0; x < cols; x++) background += pixels[4*(44*cols+x)+1];
  background /= cols;
  for (let y = 2; y < 46; y++) {
    for (let x = 0; x < cols; x++) {
      if (pixels[4*(y*cols+x)+1] < background-55) ink[x] = y;
    }
  }
  let right = cols-1;
  while (right && !ink[right]) right--;
  let left = right, bottom = ink[right];
  while (left && ink[left-1]) bottom = Math.max(bottom,ink[--left]);
  if (left < .55*cols || right-left < 5 || right-left > 24 || bottom > 29 || bottom < 12) return;
  let baseline = 0;
  for (let x = 0; x < left; x++) baseline = Math.max(baseline, ink[x]);
  if (baseline-bottom < 7) return;
  for (let y = 47; y > 0; y--) {
    const src = Math.round(y*bottom/baseline);
    pixels.copyWithin(4*(y*cols+left), 4*(src*cols+left), 4*(src*cols+right+1));
  }
}

function decode(output) {
  const classes = output.dims[2];
  let text = '', confidence = 0, previous = 0;
  for (let i = 0; i < output.data.length; i += classes) {
    let best = 0;
    for (let j = 1; j < classes; j++) {
      if (output.data[i+j] > output.data[i+best]) best = j;
    }
    if (best && best !== previous) {
      text += alphabet[best];
      confidence += output.data[i+best];
    }
    previous = best;
  }
  return {text: text.trim(), confidence: 100 * confidence / Math.max(1, text.length)};
}

const frame = new OffscreenCanvas(1, 1);
async function recognize(image, code, retry) {
  if (frame.width !== image.width) frame.width = image.width;
  if (frame.height !== image.height) frame.height = image.height;
  frame.getContext('2d').putImageData(image, 0, 0);
  const scale = Math.min(1, 352 / Math.max(image.width, image.height));
  const width = surface.width = Math.ceil(image.width * scale / 32) * 32;
  const height = surface.height = Math.ceil(image.height * scale / 32) * 32;
  context.drawImage(frame, 0, 0, image.width*scale, image.height*scale);
  const map = await run(detector, context.getImageData(0,0,width,height).data, width, height);
  const lines = [];
  const candidates = detectLines(map.data, width, height, code, retry);
  map.dispose();
  const gridRows = code === 'IDR' && !candidates[0]?.alignment && menuGrid(candidates, scale, retry);
  const boxes = gridRows || selectLines(candidates, code, image, scale, retry);
  if (!boxes.length) return [];
  for (const {cx, cy, w, h, angle, column, grid, readHeight = h} of boxes) {
    // Broad, isolated signs can include a caption just below thin digits.
    // Trim vertical padding but retain the full width for leading strokes.
    const sign = !grid && code === 'IDR' && (!column || h >= 28) && h >= 20 && w >= 2*h && w <= 4*h;
    const cropHeight = sign || grid ? .8*h : readHeight;
    const readWidth = grid ? w*1.18 : column && !sign ? w * 1.10 : w;
    const cols = surface.width = Math.min(320, Math.ceil(readWidth/cropHeight * 6) * 8);
    surface.height = 48;
    context.translate(cols/2, 24);
    context.scale(cols*scale/readWidth, 48*scale/cropHeight);
    context.rotate(-angle);
    context.drawImage(frame, -cx/scale, -cy/scale);
    const pixels = context.getImageData(0,0,cols,48).data;

    if (sign || grid) {
      for (let i = 0; i < pixels.length; i += 4) {
        for (let c = i; c < i+3; c++) pixels[c] = (pixels[c]-150)*1.7+150;
      }
    }
    if (grid) expandRaisedSuffix(pixels, cols);
    const cos = Math.abs(Math.cos(angle)), sin = Math.abs(Math.sin(angle));
    const dx = (w*cos+h*sin)/2, dy = (h*cos+w*sin)/2;
    lines.push({x: (cx-dx)/scale, y: (cy-dy)/scale,
      right: (cx+dx)/scale, bottom: (cy+dy)/scale, pixels, cols, column});
  }
  for (const [index, line] of lines.entries()) {
    // A full column of explicit currency amounts is selectable immediately.
    // Bare numbers still need captions to distinguish prices from stock codes.
    if (!line.column && index >= 3 && lines[index-1].column) {
      const group = lines.slice(0, index);
      if (group.every(row => /^(?:rp|idr|[\p{Sc}])/iu.test(row.text))) {
        const prices = classifyPrices(group, code);
        if (prices.length === group.length) return prices;
      }
    }
    const output = await run(recognizer, line.pixels, line.cols, 48);
    Object.assign(line, decode(output));
    output.dispose();
  }
  return classifyPrices(lines, code);
}

self.onmessage = async ({data}) => {
  try {
    if (data.image) self.postMessage({prices: await recognize(data.image, data.code, data.retry)});
    else {
      await initialize(data.lowMemory);
      self.postMessage({ready: true});
    }
  } catch (error) {
    self.postMessage({error: String(error)});
  }
};
