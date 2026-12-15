// Estimate the tilt of printed edges. Horizontal shelf lines and vertical digit
// strokes vote for the same angle, modulo a quarter turn.
export function shelfAngle(image) {
  const {width, height, data} = image;
  const votes = new Float64Array(91);
  function intensity(i) { return data[i] + data[i + 1] * 2 + data[i + 2]; }
  for (let y = 2; y < height - 2; y += 3) {
    for (let x = 2; x < width - 2; x += 3) {
      const i = (y * width + x) * 4;
      const dx = intensity(i + 4) - intensity(i - 4);
      const dy = intensity(i + width * 4) - intensity(i - width * 4);
      const weight = Math.abs(dx) + Math.abs(dy);
      if (weight < 160) continue;
      const angle = (Math.atan2(dy, dx) * 180 / Math.PI + 225) % 90 - 45;
      votes[Math.round(angle) + 45] += weight;
    }
  }
  let best = 0, peak = 0;
  const total = votes.reduce((a, b) => a + b, 0);
  for (let degree = -35; degree <= 35; degree++) {
    const i = degree + 45;
    const sum = votes[i - 1] + votes[i] + votes[i + 1];
    if (sum > peak) { peak = sum; best = degree; }
  }
  return peak > total * .14 && Math.abs(best) >= 4 ? best * Math.PI / 180 : 0;
}

// A tight crop may contain only curved digits. Vote for long lines in the
// crop (tag borders, baselines or crossed-out text) when local strokes disagree.
function labelTilt({width, height, data}, fallback) {
  const points = [];
  const step = Math.max(2, Math.floor(width / 140));
  for (let y = step; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * 4, prev = i - width * step * 4;
      const contrast = Math.abs(data[i + 1] - data[prev + 1]);
      if (contrast > 35) points.push([x, y]);
    }
  }
  if (points.length < 20) return fallback;
  let best = fallback, maximum = 0;
  for (let degree = -34; degree <= 34; degree += 2) {
    const angle = degree * Math.PI / 180, slope = Math.tan(angle);
    const bins = new Uint32Array(Math.ceil((height + 2 * width) / step) + 1);
    let score = 0;
    for (const [x, y] of points) {
      const row = Math.floor((y - x * slope + width) / step);
      score += bins[row]++;
    }
    if (score > maximum) { maximum = score; best = angle; }
  }
  return best;
}

export function prepareShelf(frame, patch, focus, redInk, retryTilt, lineTilt) {
  const cx = (focus?.x ?? .5) * frame.width, cy = (focus?.y ?? .5) * frame.height;
  const width = focus?.w ? frame.width * focus.w : focus ? Math.min(frame.width * .72, frame.height * .85) : frame.width;
  const height = focus?.h ? frame.height * focus.h : focus ? Math.min(frame.height, width * .54) : frame.height;
  const x = Math.max(0, Math.min(frame.width - width, cx - width / 2));
  const y = Math.max(0, Math.min(frame.height - height, cy - height / 2));
  const image = frame.getContext('2d').getImageData(x, y, Math.max(1, width), Math.max(1, height));
  let angle = shelfAngle(image);
  if (redInk) {
    const pixels = image.data;
    for (let i = 0; i < pixels.length; i += 4) {
      const red = pixels[i] - Math.max(pixels[i + 1], pixels[i + 2]);
      // Normalize against the red channel so warm paper and brown shelf
      // backgrounds fade while saturated marker strokes stay legible.
      const dominance = red / Math.max(1, pixels[i]);
      const value = 255 * (1 - Math.min(1, Math.max(0, (dominance - .27) / .24)));
      pixels[i] = pixels[i + 1] = pixels[i + 2] = value;
    }
  }
  if (focus?.angle || lineTilt) angle = focus?.angle || lineTilt;
  else if (focus || retryTilt) angle = labelTilt(image, angle);
  const centerX = x + width / 2, centerY = y + height / 2;
  const scale = focus ? Math.min(2, 850 / width) : 1;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  patch.width = Math.ceil(scale * (Math.abs(cos) * width + Math.abs(sin) * height));
  patch.height = Math.ceil(scale * (Math.abs(sin) * width + Math.abs(cos) * height));
  const context = patch.getContext('2d');
  context.fillStyle = 'white';
  context.fillRect(0, 0, patch.width, patch.height);
  context.translate(patch.width / 2, patch.height / 2);
  context.scale(scale, scale);
  context.rotate(-angle);
  if (redInk) frame.getContext('2d').putImageData(image, x, y);
  context.drawImage(frame, x, y, width, height, -width / 2, -height / 2, width, height);
  return price => {
    const corners = [[price.x, price.y], [price.right, price.y], [price.x, price.bottom], [price.right, price.bottom]];
    const points = corners.map(([px, py]) => {
      const dx = (px - patch.width / 2) / scale, dy = (py - patch.height / 2) / scale;
      return [centerX + dx * cos - dy * sin, centerY + dx * sin + dy * cos];
    });
    const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
    return {...price, x: Math.min(...xs), y: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys)};
  };
}

// Hand lettering can make the right edge of an eight look like a three to OCR.
// Verify both enclosed counters in the isolated ink before accepting that change.
function hasTwoCounters(canvas, {x0, y0, x1, y1}) {
  const width = x1 - x0, height = y1 - y0;
  if (height < 14 || width < 6 || width > height || width * height > 80000) return false;
  const {data} = canvas.getContext('2d').getImageData(x0, y0, width, height);
  const seen = new Uint8Array(width * height);
  const queue = new Int32Array(seen.length);
  const centers = [];
  for (let i = 0; i < seen.length; i++) {
    if (seen[i] || data[i * 4] < 160) continue;
    let count = 1, sum = 0, edge = false;
    seen[i] = 1;
    queue[0] = i;
    for (let head = 0; head < count; head++) {
      const at = queue[head], x = at % width, y = Math.floor(at / width);
      sum += y;
      if (!x || x === width - 1 || !y || y === height - 1) edge = true;
      for (const n of [x > 0 ? at - 1 : -1, x + 1 < width ? at + 1 : -1, at - width, at + width]) {
        if (n >= 0 && n < seen.length && !seen[n] && data[n * 4] >= 160) {
          seen[n] = 1;
          queue[count++] = n;
        }
      }
    }
    if (!edge && count >= seen.length * .025) centers.push(sum / count / height);
  }
  return centers.length === 2 && centers[0] < .48 && centers[1] > .52;
}

export function checkInkDigits(words, canvas) {
  return words.map(word => {
    if (!/^[\d.,]+$/.test(word.text) || !word.text.includes('3') || !word.symbols?.length) return word;
    const text = word.symbols.map(s => s.text === '3' && hasTwoCounters(canvas, s.bbox) ? '8' : s.text).join('');
    return {...word, text};
  });
}
