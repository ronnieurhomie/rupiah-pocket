// Estimate a text baseline from similarly sized ink components. Tall strokes
// and punctuation have different centers, so only compare pairs of similar height.
export function baselineAngle(parts) {
  // A line has two possible reading directions. Vote modulo 180 degrees
  // so nearly vertical pairs agree even when they lean to opposite sides.
  const votes = new Float32Array(180);
  const chars = parts.map(box => ({
    x: (box.x + box.right) / 2, y: (box.y + box.bottom) / 2,
    size: Math.max(box.h, box.right - box.x)
  }));
  for (let i = 0; i < chars.length; i++) {
    const a = chars[i];
    for (let j = i + 1; j < chars.length; j++) {
      const b = chars[j], size = Math.max(a.size, b.size);
      if (size < 8 || Math.min(a.size, b.size) < size * .72) continue;
      const dx = b.x - a.x, dy = b.y - a.y;
      const distance = Math.hypot(dx, dy);
      if (distance < size * .65 || distance > size * 5) continue;
      const degree = Math.round(Math.atan2(dy, dx) * 180 / Math.PI);
      votes[(degree + 180) % 180] += size;
    }
  }
  let peak = 0, best = 0;
  for (let i = 0; i < votes.length; i++) {
    let weight = 0, offset = 0;
    for (let delta = -2; delta <= 2; delta++) {
      const vote = votes[(i + delta + 180) % 180];
      weight += vote;
      offset += delta * vote;
    }
    if (weight > peak) {
      peak = weight;
      best = i + offset / weight;
    }
  }
  if (peak < 22) return 0;
  let angle = (best > 90 ? best - 180 : best) * Math.PI / 180;
  if (Math.abs(angle) < Math.PI / 60) angle = 0;

  // Decimal and thousands separators sit below the centers of nearby digits.
  const cos = Math.cos(angle), sin = Math.sin(angle);
  let direction = 0;
  for (const dot of chars) {
    for (const digit of chars) {
      if (digit.size < 10 || dot.size > digit.size * .34) continue;
      const dx = (dot.x - digit.x) / digit.size, dy = (dot.y - digit.y) / digit.size;
      const along = Math.abs(dx * cos + dy * sin), below = dy * cos - dx * sin;
      if (along < .85 && Math.abs(below) > .23 && Math.abs(below) < .65) direction += Math.sign(below);
    }
  }
  return direction <= -2 ? angle + Math.PI : angle;
}

// Counter-rotate the pixels before recognition, then map the four corners of a
// detected price back into the original camera coordinates.
export function straighten(image, angle, crop) {
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const w = image.width, h = image.height;
  const centerX = crop?.x ?? w / 2, centerY = crop?.y ?? h / 2;
  const width = crop?.width ?? Math.ceil(w * Math.abs(cos) + h * Math.abs(sin));
  const height = crop?.height ?? Math.ceil(w * Math.abs(sin) + h * Math.abs(cos));
  const data = new Uint8ClampedArray(width * height * 4);
  data.fill(255);
  for (let y = 0; y < height; y++) {
    const dy = y + .5 - height / 2;
    let sx = (.5 - width / 2) * cos - dy * sin + centerX;
    let sy = (.5 - width / 2) * sin + dy * cos + centerY;
    for (let x = 0; x < width; x++, sx += cos, sy += sin) {
      if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue;
      const from = (Math.floor(sy) * w + Math.floor(sx)) * 4, to = (y * width + x) * 4;
      data[to] = image.data[from]; data[to + 1] = image.data[from + 1]; data[to + 2] = image.data[from + 2];
    }
  }
  function restore(hit) {
    const cx = (hit.x + hit.right - width) / 2, cy = (hit.y + hit.bottom - height) / 2;
    const x = centerX + cx * cos - cy * sin, y = centerY + cx * sin + cy * cos;
    const hw = ((hit.right - hit.x) * Math.abs(cos) + (hit.bottom - hit.y) * Math.abs(sin)) / 2;
    const hh = ((hit.right - hit.x) * Math.abs(sin) + (hit.bottom - hit.y) * Math.abs(cos)) / 2;
    return {...hit, x: x - hw, right: x + hw, y: y - hh, bottom: y + hh, angle};
  }
  return {image: {width, height, data}, restore};
}
