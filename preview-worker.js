import {accelerate, readPixels} from './quick-price.js';
import {inkOnCard} from './tag-region.js';

accelerate().catch(() => {}); // Scalar inference on browsers without WASM SIMD.

self.onmessage = ({data: {image, code, fine, detail, tintScores}}) => {
  const geometry = {wholeView: true, fine, detail, tintScores};
  let preview = readPixels(image, code, true, geometry);
  if (preview?.raised || (!geometry.prices && geometry.sale && !preview && Math.max(image.width, image.height) <= 600)) {
    self.postMessage({preview, sale: geometry.sale});
    return;
  }
  if (geometry.prices) {
    self.postMessage({prices: geometry.prices});
    return;
  }
  const card = !detail && (!preview || preview.red) ? inkOnCard(image) : null;
  if (card && !preview) {
    // Retry on the entire card, keeping currency marks, units and other prices
    // for context while excluding the texture outside its border.
    const {x, y, right, bottom} = card.paper;
    const width = right - x, height = bottom - y;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let row = 0; row < height; row++) {
      const start = ((y + row) * image.width + x) * 4;
      data.set(image.data.subarray(start, start + width * 4), row * width * 4);
    }
    const hit = readPixels({width, height, data}, code);
    if (hit?.red) preview = {...hit, x: x + hit.x, y: y + hit.y,
      right: x + hit.right, bottom: y + hit.bottom};
  }
  self.postMessage({preview, card, ...geometry});
};
