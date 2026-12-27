import {features} from './idr-features.js';
import weights from './idr-weights.js';

const gray = new Uint8Array(64*24);

// Sample oriented patches directly from the worker's existing RGBA buffer.
// Drawing the full frame for every candidate costs multiple canvas readbacks.
function score({width, height, data}, scale, {cx, cy, angle, w, h}) {
  const cos = Math.cos(angle)/scale, sin = Math.sin(angle)/scale;
  const dx = w*cos/64, dy = w*sin/64;
  for (let y = 0; y < 24; y++) {
    const v = (y-11.5)*h/24;
    let px = cx/scale - 31.5*dx - v*sin;
    let py = cy/scale - 31.5*dy + v*cos;
    for (let x = 0; x < 64; x++, px += dx, py += dy) {
      const i = 4*(Math.min(height-1, Math.max(0, Math.floor(py)))*width +
        Math.min(width-1, Math.max(0, Math.floor(px))));
      gray[y*64+x] = (77*data[i]+150*data[i+1]+29*data[i+2]+128) >> 8;
    }
  }
  return features(gray, w/h).reduce((sum,x,i) => sum + x*weights[i+1], weights[0]);
}

// On a miss, try up to three alternatives. Keep the first pass untouched.
export function selectLines(candidates, code, image, scale, retry) {
  const first = candidates.slice(0,6);
  const prominent = Math.max(...first.map(box => box.h));
  const regular = first.filter(box => box.column || box.h >= .45*prominent);
  if (!retry || code !== 'IDR' || regular[5]?.column || regular.length === candidates.length) return regular;
  const ranked = candidates.slice(0,18)
    .filter(box => !regular.includes(box) && box.w >= 1.2*box.h && box.h >= .2*prominent)
    .map(box => ({box, value:score(image,scale,box)}))
    .filter(item => item.value > 0)
    .sort((a,b) => b.value-a.value);
  const count = Math.min(3, ranked.length, 6-regular.filter(box => box.column).length);
  return regular.slice(0,6-count).concat(ranked.slice(0,count).map(item => item.box));
}
