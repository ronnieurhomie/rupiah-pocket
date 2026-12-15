import {printedPrice, pricesOnLine} from './prices.js';

import {prepareShelf} from './shelf.js';

const asset = name => new URL('./vendor/ocr/' + name, import.meta.url).href;

function capture(video, canvas) {
  // Map the entire visible preview through the video's centered object-fit: cover crop.
  const scale = Math.max(video.clientWidth / video.videoWidth, video.clientHeight / video.videoHeight);
  const width = video.clientWidth / scale;
  const height = video.clientHeight / scale;
  const pixels = Math.max(1, Math.round(width * Math.min(1.5, 1280 / Math.max(width, height))));
  const rows = Math.max(1, Math.round(pixels * height / width));
  if (canvas.width !== pixels || canvas.height !== rows) {
    canvas.width = pixels;
    canvas.height = rows;
  }
  canvas.getContext('2d', {willReadFrequently: true}).drawImage(video, (video.videoWidth - width) / 2,
    (video.videoHeight - height) / 2, width, height, 0, 0, canvas.width, canvas.height);
}

// On colored stickers the tag outline can be stronger than its lettering.
// Reading the brightest color channel removes saturated backgrounds behind dark ink.
function reduceLabelColor(canvas) {
  const context = canvas.getContext('2d');
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  const data = pixels.data;
  for (let i = 0; i < data.length; i += 4) {
    const light = Math.max(data[i], data[i + 1], data[i + 2]);
    data[i] = data[i + 1] = data[i + 2] = light;
  }
  context.putImageData(pixels, 0, 0);
}

export function setupScanner({onOpen, sourceCode, conversions}) {
  const dialog = document.getElementById('scanner'), video = document.getElementById('preview');
  const status = document.getElementById('scan-status'), results = document.getElementById('scan-results');
  const markers = document.getElementById('price-markers');
  let session, amount = null;
  markers.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || !session) return;
    session.selected = Number(button.value);
    amount = session.selected;
    status.textContent = 'Read ' + sourceCode() + ' ' + amount.toLocaleString('en-US');
    display();
  });
  const wholeView = document.getElementById('whole-view');
  function focusAt(point) {
    if (!session) return;
    session.focus = point;
    session.selected = null;
    amount = null;
    markers.replaceChildren();
    wholeView.hidden = !point;
    status.textContent = point ? 'Reading this label…' : 'Looking for prices…';
    display();
  }
  video.addEventListener('click', event => {
    const box = video.getBoundingClientRect();
    focusAt({x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height});
  });
  wholeView.addEventListener('click', () => focusAt(null));
  function markPrices(prices, canvas) {
    const existing = new Map(Array.from(markers.children, b => [b.dataset.key, b]));
    prices.forEach((price, index) => {
      const key = price.amount + '/' + index;
      const button = existing.get(key) || document.createElement('button');
      existing.delete(key);
      button.dataset.key = key;
      button.value = price.amount;
      button.setAttribute('aria-label', 'Convert ' + sourceCode() + ' ' + price.amount);
      button.className = 'price-marker';
      button.style.left = (price.x / canvas.width * 100) + '%';
      button.style.top = (price.y / canvas.height * 100) + '%';
      button.style.width = ((price.right - price.x) / canvas.width * 100) + '%';
      button.style.height = ((price.bottom - price.y) / canvas.height * 100) + '%';
      button.setAttribute('aria-pressed', String(amount === price.amount));
      if (!button.parentNode) markers.append(button);
    });
    for (const button of existing.values()) button.remove();
  }

  function display() {
    const lines = amount === null ? [] : conversions(amount);
    const text = lines.join(' · ');
    if (results.textContent !== text) results.textContent = text;
  }
  function stop() {
    if (!session) return;
    const {stream, timer, frame} = session;
    session = null;
    clearTimeout(timer);
    if (frame !== undefined) video.cancelVideoFrameCallback(frame);
    stream?.getTracks().forEach(track => track.stop());
    video.srcObject = null;
    wholeView.hidden = true;
    markers.replaceChildren();
    amount = null;
    display();
  }
  function fail(run, message) {
    if (session !== run) return;
    stop();
    status.textContent = message;
  }
  let reader, activeWorker;
  function discardReader() {
    reader = null;
    activeWorker?.terminate();
    activeWorker = null;
  }
  function prepareReader() {
    if (reader) return reader;
    // The worker can report an error without rejecting its active job.
    let rejectJob;
    const failure = new Promise((_, reject) => { rejectJob = reject; });
    const initialize = async () => {
      const {default: OCR} = await import('./vendor/ocr/tesseract.js');
      const worker = await OCR.createWorker('eng', 1, {workerPath: asset('worker.min.js'),
        corePath: asset('tesseract-core-lstm.wasm.js'), langPath: asset(''), workerBlobURL: false,
        errorHandler: error => {
          rejectJob(error);
          discardReader();
        }});
      activeWorker = worker;
      await worker.setParameters({tessedit_pageseg_mode: OCR.PSM.SPARSE_TEXT});
      // A quick close/reopen can overlap the last frame of the previous scan.
      let lastJob = Promise.resolve();
      return canvas => {
        const job = lastJob.then(() => new Promise((resolve, reject) => {
          rejectJob = reject;
          worker.recognize(canvas, {}, {blocks: true}).then(resolve, reject);
        }));
        lastJob = job.catch(() => {});
        return job;
      };
    };
    reader = Promise.race([initialize(), failure]).catch(error => {
      discardReader();
      throw error;
    });
    return reader;
  }
  // Warm only the OCR engine. Camera access still starts on an explicit tap.
  if (!window.TextDetector && !navigator.connection?.saveData) {
    const warm = () => {
      if (!document.hidden && (!navigator.serviceWorker || navigator.serviceWorker.controller)) prepareReader().catch(() => {});
    };
    navigator.serviceWorker?.addEventListener('controllerchange', warm, {once: true});
    if (window.requestIdleCallback) window.requestIdleCallback(warm, {timeout: 1000});
    else setTimeout(warm, 100);
  }
  async function start() {
    onOpen();
    dialog.showModal();
    const run = session = {};
    const code = sourceCode();
    status.textContent = 'Opening camera for ' + code + ' prices…';
    if (!navigator.mediaDevices?.getUserMedia) {
      fail(run, 'Camera access requires HTTPS and a browser with camera support. You can enter the price with the keypad.');
      return;
    }
    // Start recognition setup while the browser requests permission and opens the camera.
    let detector;
    try { if (window.TextDetector) detector = new TextDetector(); } catch {}
    const readerError = () => fail(run, 'Price reader unavailable. Open the scanner online and try again.');
    const fallback = () => prepareReader().catch(readerError);
    if (!detector) fallback();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({audio: false, video: {facingMode: {ideal: 'environment'}, width: {ideal: 1280}}});
      if (session !== run) { stream.getTracks().forEach(track => track.stop()); return; }
      run.stream = stream;
      stream.getVideoTracks()[0].addEventListener('ended', () => fail(run, 'Camera disconnected. Close and reopen to try again.'));
      video.srcObject = stream;
      await video.play();
    } catch (error) {
      fail(run, error.name === 'NotAllowedError' ? 'Camera access was denied. Allow it in your browser settings or enter the price with the keypad.' : 'Camera unavailable. Check your camera or enter the price with the keypad.');
      return;
    }
    if (session !== run) return;
    status.textContent = detector ? 'Looking for ' + code + ' prices…' : 'Starting price reader…';
    const canvas = document.createElement('canvas');
    const patch = document.createElement('canvas');
    let pass = 0, lastFocus;
    let previous, lastSeen = 0, nativeMisses = 0, reduceColor = false;
    async function read() {
      if (session !== run) return;
      try {
        const focus = run.focus;
        if (focus !== lastFocus) {
          pass = 0;
          reduceColor = false;
          previous = null;
          lastFocus = focus;
        }
        const useNative = detector && !focus;
        const engine = useNative ? null : await fallback();
        if (session !== run || (!useNative && !engine)) return;
        capture(video, canvas);
        let prices = [];
        if (useNative) {
          try {
            const lines = await detector.detect(canvas);
            for (const line of lines) {
              const amount = printedPrice(line.rawValue, code);
              const box = line.boundingBox;
              if (amount !== null) prices.push({amount, confidence: 95, x: box.x, y: box.y, right: box.right, bottom: box.bottom});
            }
            if (prices.length) nativeMisses = 0;
            else if (++nativeMisses >= 5) detector = null;
          } catch {
            detector = null;
            if (session === run) run.timer = setTimeout(read, 0);
            return;
          }
        } else {
          const redInk = code === 'IDR' && pass % 3 === 2;
          const restore = prepareShelf(canvas, patch, focus, redInk);
          if (reduceColor && !redInk) reduceLabelColor(patch);
          const {data} = await engine(patch);
          for (const block of data.blocks || []) {
            for (const paragraph of block.paragraphs) {
              for (const line of paragraph.lines) prices.push(...pricesOnLine(line.words, code));
            }
          }
          prices = prices.filter(price => price.confidence >= 35).map(restore);
          if (focus) {
            // Ignore the old price above the tap, or a neighboring product number.
            const tx = focus.x * canvas.width, ty = focus.y * canvas.height;
            const margin = Math.min(canvas.width, canvas.height) * .06;
            prices = prices.filter(p => tx >= p.x - margin && tx <= p.right + margin &&
              ty >= p.y - margin && ty <= p.bottom + margin);
          }
          if (!prices.length) { reduceColor = !reduceColor; pass++; }
        }
        if (session !== run) return;
        if (focus !== run.focus) { run.timer = setTimeout(read, 0); return; }
        if (!prices.some(p => p.amount === run.selected)) run.selected = null;
        const choice = prices.length === 1 ? prices[0] : prices.find(p => p.amount === run.selected);
        const found = choice?.amount ?? null;
        const confident = choice?.confidence >= 80;
        const now = performance.now();
        if (found !== null && (confident || found === previous)) {
          amount = found;
          lastSeen = now;
        } else if ((prices.length > 1 && !choice) || now - lastSeen > 450 || (found !== null && found !== amount)) {
          amount = null;
        }
        markPrices(prices, canvas);
        previous = found;
        const message = prices.length > 1 && !choice ? 'Tap the price to convert' : amount === null ? 'Looking for ' + code + ' prices…' : 'Read ' + code + ' ' + amount.toLocaleString('en-US');
        if (status.textContent !== message) status.textContent = message;
        display();
        // Align the next read with fresh camera pixels when the browser supports it.
        if (video.requestVideoFrameCallback) run.frame = video.requestVideoFrameCallback(read);
        else run.timer = setTimeout(read, 32);
      } catch { readerError(); }
    }
    await read();
  }
  document.getElementById('scan').addEventListener('click', start);
  function close() { stop(); if (dialog.open) dialog.close(); }
  document.getElementById('scan-close').addEventListener('click', close);
  dialog.addEventListener('cancel', stop);
  dialog.addEventListener('close', () => { if (!dialog.open) stop(); });
  window.addEventListener('pagehide', close);
  document.addEventListener('visibilitychange', () => { if (document.hidden) close(); });
  return display;
}
