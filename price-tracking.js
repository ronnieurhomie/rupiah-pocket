// Match the lettering in the recognized frame against a fresh camera frame.
// Never count a motion estimate as a second independent price reading.
export function trackPrices(prices, previous, current) {
  const {width, height} = previous;
  if (width !== current.width || height !== current.height) return [];
  const before = previous.getContext('2d').getImageData(0, 0, width, height).data;
  const after = current.getContext('2d').getImageData(0, 0, width, height).data;
  const tracked = [];
  for (const price of prices) {
    const x = Math.max(0, Math.floor(price.x)), y = Math.max(0, Math.floor(price.y));
    const right = Math.min(width, Math.ceil(price.right)), bottom = Math.min(height, Math.ceil(price.bottom));
    const samples = [];
    const dx = Math.max(1, Math.floor((right-x)/24));
    const dy = Math.max(1, Math.floor((bottom-y)/10));
    let mean = 0;
    for (let row = y; row < bottom; row += dy) {
      for (let col = x; col < right; col += dx) {
        const index = (row*width + col)*4 + 1;
        samples.push(index);
        mean += before[index];
      }
    }
    if (!samples.length) continue;
    mean /= samples.length;
    const contrast = samples.reduce((sum, i) => sum + Math.abs(before[i]-mean), 0);
    let best = Infinity, moveX = 0, moveY = 0;
    function search(cx, cy, radius, step) {
      for (let v = cy-radius; v <= cy+radius; v += step) {
        if (y+v < 0 || bottom+v > height) continue;
        for (let u = cx-radius; u <= cx+radius; u += step) {
          if (x+u < 0 || right+u > width) continue;
          const offset = (v*width+u)*4;
          let error = 0;
          for (const i of samples) {
            error += Math.abs(before[i]-after[i+offset]);
            if (error >= best) break;
          }
          if (error < best) {
            best = error;
            moveX = u;
            moveY = v;
          }
        }
      }
    }
    // Start at zero so a stationary label wins ties.
    search(0, 0, 0, 1);
    if (best > samples.length*4) {
      search(0, 0, 36, 3);
      search(moveX, moveY, 2, 1);
    }
    if (best > Math.max(samples.length*12, contrast*.8)) continue;
    tracked.push({...price, x: x+moveX, y: y+moveY, right: right+moveX, bottom: bottom+moveY});
  }
  return tracked;
}
