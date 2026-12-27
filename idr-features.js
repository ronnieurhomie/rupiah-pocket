// Shared by the worker and the offline trainer. Input is a deskewed
// 64 x 24 luminance patch. Absolute gradients ignore ink polarity.
export function features(gray, aspect) {
  const cells = new Float64Array(24);
  const columns = new Float64Array(64);
  let total = 0, horizontal = 0, vertical = 0;
  for (let y = 1; y < 23; y++) {
    for (let x = 1; x < 63; x++) {
      const i = 64*y+x;
      const dx = Math.abs(gray[i+1]-gray[i-1]);
      const dy = Math.abs(gray[i+64]-gray[i-64]);
      const cell = (y >> 3)*8 + (x >> 4)*2;
      cells[cell] += dx;
      cells[cell+1] += dy;
      columns[x] += dx;
      horizontal += dx;
      vertical += dy;
      total += dx+dy;
    }
  }
  let peaks = 0, gaps = 0;
  for (let x = 1; x < 63; x++) {
    if (columns[x] > horizontal/64 && columns[x] > columns[x-1] &&
        columns[x] >= columns[x+1]) peaks++;
    if (columns[x] < horizontal/256) gaps++;
  }
  return [Math.min(aspect, 10), peaks, gaps, horizontal/(vertical+1),
    ...cells.map(n => n/(total+1))];
}
