// One outstanding inference at a time. Reuse the loaded model on subsequent
// scans and drop frames while the previous camera session is finishing.
let worker, pending, ready = false;

export function shutdown() {
  worker?.terminate();
  worker = null;
  ready = false;
  pending?.(null);
}

export function startMobileReader(lowMemory = false) {
  if (worker || typeof OffscreenCanvas === 'undefined') return;
  try {
    worker = new Worker(new URL('./mobile-worker.js', import.meta.url), {type: 'module'});
    worker.onerror = shutdown;
    worker.onmessage = ({data}) => {
      if (data.error) shutdown();
      else if (data.ready) ready = true;
      else pending?.(data.prices);
    };
    worker.postMessage({lowMemory});
  } catch {
    shutdown();
  }
}

export function mobileLoading() {
  // A rapid reopen can arrive before the previous frame finishes.
  return Boolean(worker && (!ready || pending));
}

export function mobileAvailable() {
  return ready && !pending;
}

export function readMobile(canvas, code, focus = null, retry = false) {
  // Change the detector's field of view on a miss instead of shrinking the
  // same frame again. Keep the whole width for peripheral menu columns.
  const width = focus ? Math.ceil(canvas.width * .72) : canvas.width;
  const height = focus || retry ? Math.min(canvas.height, Math.round(width * .84)) : canvas.height;
  const offset = (point, size, span) => Math.max(0, Math.min(size-span, Math.round(point*size-span/2)));
  const x = offset(focus?.x ?? .5, canvas.width, width);
  const y = offset(focus?.y ?? .5, canvas.height, height);
  const image = canvas.getContext('2d').getImageData(x, y, width, height);
  return new Promise(resolve => {
    const timeout = setTimeout(shutdown, 5000);
    pending = prices => {
      clearTimeout(timeout);
      pending = null;
      // Tracking and hit testing operate on the original camera canvas.
      resolve(prices?.map(p => ({...p, x: p.x+x, right: p.right+x,
        y: p.y+y, bottom: p.bottom+y})) ?? null);
    };
    worker.postMessage({image, code, retry}, [image.data.buffer]);
  });
}
