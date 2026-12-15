// Estimate a text baseline from similarly sized ink components. Tall strokes
// and punctuation have different centers, so only compare pairs of similar height.
export function baselineAngle(parts) {
  const votes = new Float32Array(61);
  const chars = parts.filter(b => b.h >= 8 && b.right - b.x < b.h * 1.7);
  for (let i = 0; i < chars.length; i++) {
    const a = chars[i];
    for (let j = i + 1; j < chars.length; j++) {
      const b = chars[j], h = Math.max(a.h, b.h);
      if (Math.min(a.h, b.h) < h * .72) continue;
      const dx = (a.x + a.right - b.x - b.right) / 2;
      if (Math.abs(dx) < h * .65 || Math.abs(dx) > h * 5) continue;
      const dy = (a.y + a.bottom - b.y - b.bottom) / 2;
      const degree = Math.round(Math.atan(dy / dx) * 180 / Math.PI);
      if (Math.abs(degree) <= 30) votes[degree + 30] += h;
    }
  }
  let peak = 0, best = 0;
  for (let i = 2; i < votes.length - 2; i++) {
    const weight = votes[i - 2] + votes[i - 1] + votes[i] + votes[i + 1] + votes[i + 2];
    if (weight > peak) {
      peak = weight;
      best = i - 30 + (-2 * votes[i - 2] - votes[i - 1] + votes[i + 1] + 2 * votes[i + 2]) / weight;
    }
  }
  return peak >= 22 && Math.abs(best) >= 3 ? best * Math.PI / 180 : 0;
}

// Counter-rotate the pixels before recognition, then map the four corners of a
// detected price back into the original camera coordinates.
export function straighten(image, angle) {
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const w = image.width, h = image.height;
  const width = Math.ceil(w * Math.abs(cos) + h * Math.abs(sin));
  const height = Math.ceil(w * Math.abs(sin) + h * Math.abs(cos));
  const data = new Uint8ClampedArray(width * height * 4);
  data.fill(255);
  for (let y = 0; y < height; y++) {
    const dy = y + .5 - height / 2;
    let sx = (.5 - width / 2) * cos - dy * sin + w / 2;
    let sy = (.5 - width / 2) * sin + dy * cos + h / 2;
    for (let x = 0; x < width; x++, sx += cos, sy += sin) {
      if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue;
      const from = (Math.floor(sy) * w + Math.floor(sx)) * 4, to = (y * width + x) * 4;
      data[to] = image.data[from]; data[to + 1] = image.data[from + 1]; data[to + 2] = image.data[from + 2];
    }
  }
  function restore(hit) {
    const cx = (hit.x + hit.right - width) / 2, cy = (hit.y + hit.bottom - height) / 2;
    const x = w / 2 + cx * cos - cy * sin, y = h / 2 + cx * sin + cy * cos;
    const hw = ((hit.right - hit.x) * Math.abs(cos) + (hit.bottom - hit.y) * Math.abs(sin)) / 2;
    const hh = ((hit.right - hit.x) * Math.abs(sin) + (hit.bottom - hit.y) * Math.abs(cos)) / 2;
    return {...hit, x: x - hw, right: x + hw, y: y - hh, bottom: y + hh, angle};
  }
  return {image: {width, height, data}, restore};
}
