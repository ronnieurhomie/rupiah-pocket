// Locate a light price card with contrasting red writing. Work on a coarse grid
// so leaves, produce, basket weave and isolated highlights cost little to reject.
export function inkOnCard({data, width, height}) {
  const step = 4, cols = Math.ceil(width / step), rows = Math.ceil(height / step);
  const paper = new Uint8Array(rows * cols), ink = new Uint8Array(paper.length);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = y * cols + x, p = (y * step * width + x * step) * 4;
      const r = data[p], g = data[p + 1], b = data[p + 2];
      paper[i] = r >= 155 && g >= 145 && b >= 70 && Math.max(r, g, b) - Math.min(r, g, b) < 155;
      ink[i] = r >= 95 && g < .72 * r && b < .72 * r;
    }
  }
  const queue = new Int32Array(paper.length);
  let region = null;
  for (let i = 0; i < paper.length; i++) {
    if (!paper[i]) continue;
    queue[0] = i;
    paper[i] = 0;
    let count = 1, left = cols, top = rows, right = 0, bottom = 0;
    for (let head = 0; head < count; head++) {
      const at = queue[head], x = at % cols, y = Math.floor(at / cols);
      left = Math.min(left, x); top = Math.min(top, y);
      right = Math.max(right, x + 1); bottom = Math.max(bottom, y + 1);
      if (x && paper[at - 1]) { queue[count++] = at - 1; paper[at - 1] = 0; }
      if (x + 1 < cols && paper[at + 1]) { queue[count++] = at + 1; paper[at + 1] = 0; }
      if (paper[at - cols]) { queue[count++] = at - cols; paper[at - cols] = 0; }
      if (paper[at + cols]) { queue[count++] = at + cols; paper[at + cols] = 0; }
    }
    const w = right - left, h = bottom - top;
    if (w < 12 || h < 6 || w < h || w > h * 8 || w * h > paper.length * .8 || count < w * h * .33) continue;
    // Measure the card in its own axes. An angled rectangle occupies only a
    // fraction of its screen-aligned bounding box, even with no occlusion.
    let xx = 0, xy = 0, yy = 0, sumX = 0, sumY = 0;
    for (let n = 0; n < count; n++) {
      const x = queue[n] % cols - left, y = Math.floor(queue[n] / cols) - top;
      sumX += x; sumY += y; xx += x*x; yy += y*y; xy += x*y;
    }
    const angle = .5 * Math.atan2(2 * (xy - sumX * sumY / count),
      xx - yy - (sumX * sumX - sumY * sumY) / count);
    if (Math.abs(angle) > Math.PI / 5) continue;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (let n = 0; n < count; n++) {
      const x = queue[n] % cols, y = Math.floor(queue[n] / cols);
      const u = cos*x + sin*y, v = cos*y - sin*x;
      u0 = Math.min(u0,u); u1 = Math.max(u1,u);
      v0 = Math.min(v0,v); v1 = Math.max(v1,v);
    }
    if (count < (u1-u0+1) * (v1-v0+1) * .57) continue;
    let x0 = right, y0 = bottom, x1 = left, y1 = top, pixels = 0;
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) {
        if (!ink[y * cols + x]) continue;
        const u = cos*x + sin*y, v = cos*y - sin*x;
        if (u < u0 || u > u1 || v < v0 || v > v1) continue;
        pixels++;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x + 1);
        y0 = Math.min(y0, y); y1 = Math.max(y1, y + 1);
      }
    }
    const inkWidth = x1 - x0, inkHeight = y1 - y0;
    if (pixels < 8 || inkWidth < inkHeight * 1.3 || inkWidth > inkHeight * 16 ||
        pixels > inkWidth * inkHeight * .75 || inkHeight > h * .85) continue;
    if (region) return null; // Multiple cards remain in the whole-view picker.
    const pad = Math.max(2, Math.ceil(inkHeight * .65));
    region = {angle, x: Math.max(left, x0 - pad) * step / width, y: Math.max(top, y0 - pad) * step / height,
      right: Math.min(width, Math.min(right, x1 + pad) * step) / width,
      bottom: Math.min(height, Math.min(bottom, y1 + pad) * step) / height,
      inkWidth: inkWidth * step / width, inkHeight: inkHeight * step / height,
      paper: {x: left * step, y: top * step, right: Math.min(width, right * step), bottom: Math.min(height, bottom * step)}};
  }
  return region;
}
