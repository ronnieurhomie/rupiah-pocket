import {printedPrice, pricesOnLine} from './prices.js';

import {quickPrice} from './quick-price.js';
import {prepareShelf, checkInkDigits} from './shelf.js';

const asset = name => new URL('./vendor/ocr/' + name, import.meta.url).href;

function capture(video, canvas, maxSide = 960) {
  // Map the entire visible preview through the video's centered object-fit: cover crop.
  const scale = Math.max(video.clientWidth / video.videoWidth, video.clientHeight / video.videoHeight);
  const width = video.clientWidth / scale;
  const height = video.clientHeight / scale;
  const pixels = Math.max(1, Math.round(width * Math.min(maxSide >= 1280 ? 1.5 : 1, maxSide / Math.max(width, height))));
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
  const still = document.getElementById('locked-frame');
  const nextTag = document.getElementById('next-tag');
  function lock(price) {
    const run = session;
    if (!run || run.locked) return;
    run.locked = true;
    clearTimeout(run.quickTimer);
    run.version++;
    clearTimeout(run.timer);
    if (run.frame !== undefined) video.cancelVideoFrameCallback(run.frame);
    video.pause();
    amount = price;
    // Keep only the selected target on the exact image used for recognition.
    still.hidden = false;
    for (const button of markers.children) {
      button.hidden = Number(button.value) !== price;
      button.disabled = true;
      button.setAttribute('aria-pressed', String(!button.hidden));
    }
    if (run.method !== null) {
      run.preferred = run.method;
      try { localStorage.setItem('pocket-reader-' + sourceCode(), String(run.method)); } catch {}
    }
    wholeView.hidden = true;
    nextTag.hidden = false;
    status.textContent = 'Locked · ' + sourceCode() + ' ' + price.toLocaleString('en-US');
    display();
  }
  markers.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (button) lock(Number(button.value));
  });
  nextTag.addEventListener('click', async () => {
    const run = session;
    if (!run?.locked) return;
    run.locked = false;
    run.version++;
    nextTag.hidden = still.hidden = true;
    focusAt(null);
    try {
      // play() can resolve while the frozen tag is still the last painted frame.
      // Wait for the camera to present a new frame before restarting either reader.
      const resume = () => { if (session === run && !run.locked) run.read(); };
      if (video.requestVideoFrameCallback) run.frame = video.requestVideoFrameCallback(resume);
      await video.play();
      if (!video.requestVideoFrameCallback && session === run) run.timer = setTimeout(resume, 80);
    } catch { fail(run, 'Camera unavailable. Close and reopen the scanner.'); }
  });
  const wholeView = document.getElementById('whole-view');
  function focusAt(point) {
    if (!session || session.locked) return;
    session.history = [];
    session.quickRead = false;
    session.preview = null;
    session.fullResult = false;
    session.verifyLarge = false;
    clearTimeout(session.quickTimer);
    session.focus = point;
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
    const {stream, timer, frame, quickTimer: runQuickTimer} = session;
    session = null;
    clearTimeout(timer);
    clearTimeout(runQuickTimer);
    if (frame !== undefined) video.cancelVideoFrameCallback(frame);
    stream?.getTracks().forEach(track => track.stop());
    video.srcObject = null;
    wholeView.hidden = nextTag.hidden = still.hidden = true;
    still.width = still.height = 1;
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
        corePath: asset(''), langPath: asset(''), workerBlobURL: false,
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
    const run = session = {version: 0, history: [], method: null};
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
    const snapshot = document.createElement('canvas');
    run.preferred = 0;
    try {
      const saved = Number(localStorage.getItem('pocket-reader-' + code));
      if ([0, 1, 2].includes(saved)) run.preferred = saved;
    } catch {}
    let pass = 0, lastFocus;
    let nativeMisses = 0;
    const thumbnail = document.createElement('canvas');
    function previewFrame(version) {
      clearTimeout(run.quickTimer);
      if (session !== run || run.locked || run.version !== version || run.focus || run.fullResult) return;
      capture(video, thumbnail, 600);
      const preview = quickPrice(thumbnail, code);
      if (preview) {
        amount = preview.amount;
        display();
        status.textContent = 'Confirming ' + code + ' ' + amount.toLocaleString('en-US') + '…';
        if (!run.preview) run.preferred = preview.red ? 2 : 0;
        run.preview = {amount, x: preview.x / thumbnail.width, y: preview.y / thumbnail.height,
          time: performance.now(), mediaTime: video.currentTime};
      } else if (run.preview && performance.now() - run.preview.time > 300) {
        run.preview = null;
        amount = null;
        display();
        status.textContent = 'Looking for ' + code + ' prices…';
      }
      run.quickTimer = setTimeout(() => previewFrame(version), 150);
    }
    async function read() {
      if (session !== run || run.locked) return;
      const version = run.version;
      try {
        const focus = run.focus;
        if (focus !== lastFocus) {
          pass = 0;
          run.history = [];
          lastFocus = focus;
        }
        if (!run.quickRead && !focus) {
          run.quickRead = true;
          previewFrame(version);
        }
        const useNative = detector && !focus;
        const engine = useNative ? null : await fallback();
        if (session !== run || version !== run.version || (!useNative && !engine)) return;
        const mediaTime = video.currentTime;
        capture(video, canvas, pass > 0 || focus || run.verifyLarge ? 1280 : 860);
        if (snapshot.width !== canvas.width || snapshot.height !== canvas.height) {
          snapshot.width = canvas.width;
          snapshot.height = canvas.height;
        }
        snapshot.getContext('2d').drawImage(canvas, 0, 0);
        const method = (run.preferred + pass) % 3;
        let prices = [];
        if (useNative) {
          try {
            const lines = await detector.detect(canvas);
            for (const line of lines) {
              const amount = printedPrice(line.rawValue, code);
              const box = line.boundingBox;
              if (amount !== null) prices.push({amount, marked: /[\p{Sc}\p{L}.,]/u.test(line.rawValue), confidence: 95, x: box.x, y: box.y, right: box.right, bottom: box.bottom});
            }
            if (prices.some(p => p.marked || p.bottom - p.y >= canvas.height * .022)) nativeMisses = 0;
            else if (++nativeMisses >= 5) detector = null;
          } catch {
            detector = null;
            if (session === run) run.timer = setTimeout(read, 0);
            return;
          }
        } else {
          const redInk = method === 2;
          const restore = prepareShelf(canvas, patch, focus, redInk);
          if (method === 1) reduceLabelColor(patch);
          const {data} = await engine(patch);
          for (const block of data.blocks || []) {
            for (const paragraph of block.paragraphs) {
              for (const line of paragraph.lines) {
                const words = redInk ? checkInkDigits(line.words, patch) : line.words;
                prices.push(...pricesOnLine(words, code));
              }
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
          if (!prices.some(p => p.marked || p.bottom - p.y >= canvas.height * .022 || focus)) pass++;
        }
        if (session !== run || version !== run.version || run.locked) return;
        if (focus !== run.focus) { run.timer = setTimeout(read, 0); return; }
        // Keep other plausible prices selectable. Small unmarked inventory
        // numbers beneath a much larger marked price are usually shelf metadata.
        const markedHeight = Math.max(0, ...prices.filter(p => p.marked).map(p => p.bottom - p.y));
        prices = prices.filter(p => p.marked || p.bottom - p.y >= markedHeight * .5);
        run.method = useNative ? null : method;
        if (prices.length) {
          if (still.width !== snapshot.width || still.height !== snapshot.height) {
            still.width = snapshot.width;
            still.height = snapshot.height;
          }
          still.getContext('2d').drawImage(snapshot, 0, 0);
        }
        markPrices(prices, canvas);
        const choice = prices.length === 1 ? prices[0] : null;
        run.fullResult = prices.some(p => p.marked || p.bottom - p.y >= canvas.height * .022);
        if (run.fullResult) clearTimeout(run.quickTimer);
        else if (!run.focus && !run.locked) {
          clearTimeout(run.quickTimer);
          run.quickTimer = setTimeout(() => previewFrame(version), 150);
        }
        // Show a strong full-reader result immediately while checking the lock.
        amount = choice && (focus || choice.marked || choice.bottom - choice.y >= canvas.height * .022) &&
          choice.confidence >= 80 ? choice.amount : null;
        display();
        if (choice && run.preview && choice.amount !== run.preview.amount && !run.verifyLarge) {
          run.verifyLarge = true;
          run.history = [];
          run.preview = null;
          amount = null;
          display();
          run.timer = setTimeout(read, 0);
          return;
        }
        if (prices.length > 1) run.history = [];
        run.history.push(choice);
        if (run.history.length > 4) run.history.shift();
        if (choice && (focus || choice.marked || choice.bottom - choice.y >= canvas.height * .022)) {
          const tolerance = Math.max(choice.right - choice.x, canvas.width * .08);
          const matches = run.history.filter(p => p && p.amount === choice.amount &&
            Math.hypot(p.x - choice.x, p.y - choice.y) <= tolerance);
          const independentMatch = choice.confidence >= 80 && run.preview?.amount === choice.amount &&
            Math.abs(mediaTime - run.preview.mediaTime) >= .015 && performance.now() - run.preview.time <= 500 &&
            Math.hypot(choice.x / canvas.width - run.preview.x, choice.y / canvas.height - run.preview.y) < .1;
          if (independentMatch || matches.length >= (choice.confidence >= 80 ? 2 : 3)) {
            lock(choice.amount);
            return;
          }
        }
        const message = prices.length > 1 ? 'Tap the price to lock' :
          choice ? 'Confirming ' + code + ' ' + choice.amount.toLocaleString('en-US') + '…' : 'Looking for ' + code + ' prices…';
        if (status.textContent !== message) status.textContent = message;
        // Align the next read with fresh camera pixels when the browser supports it.
        if (video.requestVideoFrameCallback) run.frame = video.requestVideoFrameCallback(read);
        else run.timer = setTimeout(read, 32);
      } catch { if (version === run.version && !run.locked) readerError(); }
    }
    run.read = read;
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
