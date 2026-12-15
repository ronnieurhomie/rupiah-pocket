import {readPixels} from './quick-price.js';

self.onmessage = ({data: {image, code}}) => {
  self.postMessage(readPixels(image, code));
};
