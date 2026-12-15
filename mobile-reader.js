// One outstanding inference at a time. Reuse the loaded model on subsequent
// scans and drop frames while the previous camera session is finishing.
let worker, pending, ready = false;

export function shutdown() {
  worker?.terminate();
  worker = null;
  ready = false;
  pending?.(null);
}

export function startMobileReader() {
  if (worker || typeof OffscreenCanvas === 'undefined') return;
  try {
    worker = new Worker(new URL('./mobile-worker.js', import.meta.url), {type: 'module'});
    worker.onerror = shutdown;
    worker.onmessage = ({data}) => {
      if (data.error) shutdown();
      else if (data.ready) ready = true;
      else pending?.(data.prices);
    };
    worker.postMessage({});
  } catch {
    shutdown();
  }
}

export function mobileLoading() {
  return Boolean(worker && !ready);
}

export function mobileAvailable() {
  return ready && !pending;
}

export function readMobile(canvas, code) {
  const image = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  return new Promise(resolve => {
    const timeout = setTimeout(shutdown, 5000);
    pending = prices => {
      clearTimeout(timeout);
      pending = null;
      resolve(prices);
    };
    worker.postMessage({image, code}, [image.data.buffer]);
  });
}
