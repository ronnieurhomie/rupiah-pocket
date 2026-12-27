import {trackPrices} from './price-tracking.js';
import {shutdown as stopMobileReader, startMobileReader, mobileAvailable, mobileLoading, readMobile} from './mobile-reader.js';
import {cameraPrice, pricesOnLine} from './prices.js';

import {prepareShelf, checkInkDigits} from './shelf.js';

const holdMs = 1500;
const mobileDevice = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const asset = name => new URL('./vendor/ocr/' + name, import.meta.url).href;

function capture(video, canvas, maxSide = 960, focus = null) {
  // Map the entire visible preview through the video's centered object-fit: cover crop.
  const scale = Math.max(video.clientWidth / video.videoWidth, video.clientHeight / video.videoHeight);
  const visibleW = video.clientWidth / scale, visibleH = video.clientHeight / scale;
  const width = focus ? visibleW * focus.w : visibleW;
  const height = focus ? Math.min(visibleH, width * .7) : visibleH;
  const x = Math.max(0, Math.min(visibleW - width, (focus?.x ?? .5) * visibleW - width / 2));
  const y = Math.max(0, Math.min(visibleH - height, (focus?.y ?? .5) * visibleH - height / 2));
  const maxScale = focus ? 4 : maxSide >= 1600 ? 2.5 : maxSide >= 1280 ? 1.5 : 1;
  const pixels = Math.max(1, Math.round(width * Math.min(maxScale, maxSide / Math.max(width, height))));
  const rows = Math.max(1, Math.round(pixels * height / width));
  if (canvas.width !== pixels || canvas.height !== rows) {
    canvas.width = pixels;
    canvas.height = rows;
  }
  canvas.getContext('2d', {willReadFrequently: true}).drawImage(video, (video.videoWidth - visibleW) / 2 + x,
    (video.videoHeight - visibleH) / 2 + y, width, height, 0, 0, canvas.width, canvas.height);
  return {x: x / visibleW, y: y / visibleH, w: width / visibleW, h: height / visibleH};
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
  let session, idleTimer, amount = null;
  const retry = document.getElementById('retry-camera');
  let resumeOnReturn = false;
  let retries = 0;
  let previousLock;
  const tintScores = {};
  const tintKey = 'pocket-sale-contrast';
  try {
    const saved = JSON.parse(localStorage.getItem(tintKey));
    for (const tint of [0, .06, -.06, -.025]) {
      if (Number.isFinite(saved?.[tint])) tintScores[tint] = saved[tint];
    }
  } catch {}
  function rememberContrast(tint) {
    // Only explicit selections train the filter order. Never store pixels or amounts.
    for (const key in tintScores) tintScores[key] *= .8;
    tintScores[tint] = (tintScores[tint] || 0) + 1;
    try { localStorage.setItem(tintKey, JSON.stringify(tintScores)); } catch {}
  }
  function canAutoLock(run, price) {
    // Reopening can deliver a few frames from the previous scene. The
    // conversion and manual selection stay available while the lens settles.
    return price !== previousLock || performance.now() - run.searchStarted >= 500;
  }
  const nextTag = document.getElementById('next-tag');
  const help = document.getElementById('scan-help');
  const scanHelp = help.textContent;
  // Pin the result independently of the moving camera. Only recognition stops.
  function pinPrices(run) {
    clearTimeout(run.holdTimer);
    clearTimeout(run.quickTimer);
    clearTimeout(run.timer);
    if (run.frame !== undefined) video.cancelVideoFrameCallback(run.frame);
    run.locked = true;
    run.version++;
    markers.classList.add('pinned');
    retry.hidden = true;
    wholeView.hidden = true;
    nextTag.hidden = false;
  }
  function hold(run) {
    if (session !== run || run.locked || !markers.childElementCount) return;
    pinPrices(run);
    run.held = true;
    help.textContent = 'Choose a saved price or tap Scan next tag.';
    status.textContent = markers.childElementCount > 1 ? 'Tap a price to choose' : 'Tap the price to confirm';
  }
  function deferHold(run) {
    clearTimeout(run.holdTimer);
    run.holdTimer = setTimeout(() => hold(run), holdMs);
  }
  function lock(price) {
    const run = session;
    if (!run || (run.locked && !run.held)) return;
    if (!run.held) pinPrices(run);
    run.held = false;
    amount = previousLock = price;
    let selected = false;
    for (const button of markers.children) {
      button.hidden = selected || Number(button.value) !== price;
      if (!button.hidden) selected = true;
      button.disabled = true;
      button.setAttribute('aria-pressed', String(!button.hidden));
    }
    if (run.method !== null) {
      run.preferred = run.method;
      try { localStorage.setItem('pocket-reader-' + sourceCode(), String(run.method)); } catch {}
    }
    help.textContent = 'Price locked. Tap Scan next tag to read another.';
    status.textContent = 'Locked · ' + sourceCode() + ' ' + price.toLocaleString('en-US');
    display();
  }
  markers.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.tint !== undefined) rememberContrast(button.dataset.tint);
    lock(Number(button.value));
  });
  nextTag.addEventListener('click', async () => {
    const run = session;
    if (!run?.locked) return;
    if (!run.stream?.getVideoTracks().some(track => track.readyState === 'live')) {
      restart();
      return;
    }
    run.held = run.locked = false;
    watchCamera(run);
    run.version++;
    nextTag.hidden = true;
    markers.classList.remove('pinned');
    help.textContent = scanHelp;
    // The live preview may still contain the previous price at tap time.
    run.waitingForFrame = true;
    focusAt(null);
    try {
      if (video.paused) await video.play();
      if (session !== run || run.locked) return;
      const resume = () => {
        if (session !== run || !run.waitingForFrame || run.locked) return;
        run.waitingForFrame = false;
        clearTimeout(run.timer);
        if (run.frame !== undefined) video.cancelVideoFrameCallback(run.frame);
        run.kickPreview();
        run.read();
      };
      if (video.requestVideoFrameCallback) run.frame = video.requestVideoFrameCallback(resume);
      run.timer = setTimeout(resume, video.requestVideoFrameCallback ? 250 : 80);
    } catch { reconnect(run); }
  });
  const wholeView = document.getElementById('whole-view');
  function focusAt(point) {
    if (!session?.stream || session.locked) return;
    session.history = [];
    session.preview = null;
    session.multiple = false;
    session.shelfResolution = null;
    clearTimeout(session.holdTimer);
    session.replacement = null;
    session.card = null;
    session.lineTilt = null;
    session.fullUntil = 0;
    session.verifyLarge = false;
    session.searchStarted = performance.now();
    clearTimeout(session.quickTimer);
    session.focus = point;
    session.kickPreview?.();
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
  // Both readers share the same visible result. A missed frame or one
  // conflicting guess must not erase it while confirmation is in progress.
  function acceptReading(run, value, mediaTime) {
    if (amount !== null && value !== amount) {
      if (value === null) return false;
      if (run.replacement?.value !== value) {
        run.replacement = {value, mediaTime};
        return false;
      }
      if (mediaTime <= run.replacement.mediaTime) return false;
    }
    run.replacement = null;
    return true;
  }
  function refreshMarker(button) {
    const conversion = conversions(Number(button.value))[0] || '';
    if (button.dataset.conversion !== conversion) button.dataset.conversion = conversion;
  }
  function markPrices(prices, canvas) {
    if (prices.length) deferHold(session);
    const existing = new Map(Array.from(markers.children, b => [b.dataset.key, b]));
    prices.forEach((price, index) => {
      const key = price.amount + '/' + index;
      const button = existing.get(key) || document.createElement('button');
      existing.delete(key);
      button.dataset.key = key;
      if (price.tint !== undefined) button.dataset.tint = price.tint;
      else delete button.dataset.tint;
      button.value = price.amount;
      button.dataset.price = sourceCode() + ' ' + price.amount.toLocaleString('en-US');
      button.setAttribute('aria-label', 'Convert ' + sourceCode() + ' ' + price.amount);
      button.className = 'price-marker';
      refreshMarker(button);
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
    clearInterval(session.watchdog);
    clearTimeout(session.holdTimer);
    clearTimeout(session.reconnectTimer);
    clearTimeout(session.openTimeout);
    clearTimeout(session.workerTimeout);
    // Safari may defer reclaiming canvas backing stores across camera opens.
    for (const canvas of session.buffers || []) canvas.width = canvas.height = 1;
    const {stream, timer, frame, quickTimer: runQuickTimer} = session;
    if (mobileDevice && activeWorker) discardReader();
    if (session.worker && !session.busy) {
      session.worker.onmessage = session.worker.onmessageerror = null;
      readyWorker = session.worker;
      readyWorker.onerror = clearReadyWorker;
    } else session.worker?.terminate();
    session = null;
    // Keep workers warm across quick reopens but release their WASM heaps
    // when the user has left the scanner.
    idleTimer = setTimeout(() => {
      clearReadyWorker();
      stopMobileReader();
      if (activeWorker) discardReader();
    }, 10000);
    clearTimeout(timer);
    clearTimeout(runQuickTimer);
    if (frame !== undefined) video.cancelVideoFrameCallback(frame);
    stream?.getTracks().forEach(track => track.stop());
    video.srcObject = null;
    wholeView.hidden = nextTag.hidden = true;
    markers.classList.remove('pinned');
    help.textContent = scanHelp;
    markers.replaceChildren();
    amount = null;
    display();
  }
  function fail(run, message) {
    if (session !== run) return;
    stop();
    status.textContent = message;
    retry.hidden = false;
  }
  function restart(recovering = false) {
    stop();
    if (dialog.open && !document.hidden) start(recovering);
  }
  async function openCamera(run, recovering) {
    run.openTimeout = setTimeout(() => {
      if (session === run) retry.hidden = false;
    }, 6000);
    const request = navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {facingMode: {ideal: 'environment'}, frameRate: {ideal: 24}, width: {ideal: recovering ? 1280 : 1920},
        height: {ideal: recovering ? 720 : 1080}}
    });
    const stream = await request;
    if (session !== run || document.hidden) {
      stream.getTracks().forEach(track => track.stop());
      if (session === run) suspend();
      return false;
    }
    run.stream = stream;
    const track = stream.getVideoTracks()[0];
    track.addEventListener('ended', () => {
      if (run.stream === stream) reconnect(run);
    });
    video.muted = true;
    video.srcObject = stream;
    watchCamera(run);
    await video.play();
    if (session !== run || run.stream !== stream) return false;
    clearTimeout(run.openTimeout);
    retry.hidden = true;
    // Optional focus controls are absent on some mobile camera tracks.
    try {
      if (track.getCapabilities?.().focusMode?.includes('continuous')) {
        track.applyConstraints({advanced: [{focusMode: 'continuous'}]}).catch(() => {});
      }
    } catch { /* Keep the camera's default autofocus. */ }
    return true;
  }
  // Replacing a stopped stream must not reset the selected price.
  async function restorePreview(run) {
    if (session !== run || run.restoring || document.hidden) return;
    run.restoring = true;
    clearInterval(run.watchdog);
    clearTimeout(run.reconnectTimer);
    run.reconnectTimer = null;
    run.stream?.getTracks().forEach(track => track.stop());
    try {
      await openCamera(run, true);
    } catch (error) {
      if (session !== run || document.hidden) return;
      if (['NotAllowedError', 'SecurityError', 'NotFoundError'].includes(error.name)) {
        clearInterval(run.watchdog);
        retry.hidden = false;
      } else reconnect(run);
    } finally {
      run.restoring = false;
    }
  }
  function reconnect(run) {
    if (session !== run || document.hidden) return;
    if (markers.childElementCount) hold(run);
    if (run.reconnectTimer) return;
    clearTimeout(run.openTimeout);
    const delay = Math.min(300 * 2 ** retries, 4000);
    retries++;
    if (!run.locked) status.textContent = 'Reconnecting camera…';
    retry.hidden = retries < 2;
    run.reconnectTimer = setTimeout(() => {
      run.reconnectTimer = null;
      if (session !== run || document.hidden) return;
      if (run.locked) restorePreview(run);
      else restart(true);
    }, delay);
  }
  function watchCamera(run) {
    clearInterval(run.watchdog);
    const track = run.stream.getVideoTracks()[0];
    let lastTime = video.currentTime, lastFrame = performance.now();
    const started = lastFrame;
    run.watchdog = setInterval(() => {
      if (session !== run || document.hidden) return;
      if (track.readyState === 'ended') return reconnect(run);
      if (!track.muted && video.currentTime !== lastTime && video.readyState >= 2) {
        lastFrame = performance.now();
        lastTime = video.currentTime;
        if (lastFrame - started > 10000) retries = 0;
        if (run.reconnectTimer) {
          clearTimeout(run.reconnectTimer);
          run.reconnectTimer = null;
          retry.hidden = true;
          if (!run.locked) status.textContent = 'Looking for ' + sourceCode() + ' prices…';
        }
      } else if (performance.now() - lastFrame > 3500) {
        reconnect(run);
      } else if (video.paused) {
        video.play().catch(() => reconnect(run));
      }
    }, 750);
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
      return (canvas, singleLine) => {
        const job = lastJob.then(() => new Promise((resolve, reject) => {
          rejectJob = reject;
          worker.recognize(canvas, singleLine ? {tessedit_pageseg_mode: OCR.PSM.SINGLE_LINE} : {}, {blocks: true}).then(resolve, reject);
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
  function createPreviewWorker() {
    try {
      return new Worker(new URL('./preview-worker.js', import.meta.url), {type: 'module'});
    } catch {
      return null;
    }
  }
  // Load the small network before the first tap, without opening the camera.
  let readyWorker = createPreviewWorker();
  function clearReadyWorker() {
    readyWorker?.terminate();
    readyWorker = null;
  }
  if (readyWorker) readyWorker.onerror = clearReadyWorker;
  async function start(recovering = false) {
    if (session) return;
    clearTimeout(idleTimer);
    if (!dialog.open) {
      onOpen();
      dialog.showModal();
    }
    retry.hidden = true;
    resumeOnReturn = false;
    if (!recovering) retries = 0;
    const run = session = {version: 0, history: [], method: null};
    run.worker = readyWorker || createPreviewWorker();
    readyWorker = null;
    const code = sourceCode();
    status.textContent = recovering ? 'Reconnecting camera…' : 'Opening camera…';
    if (!navigator.mediaDevices?.getUserMedia) {
      fail(run, 'Camera access requires HTTPS and a browser with camera support. You can enter the price with the keypad.');
      return;
    }

    let detector;
    let nativeMisses = 0, mobileMisses = 0;
    try { if (window.TextDetector) detector = new TextDetector(); } catch {}
    const readerError = () => {
      if (session !== run || run.locked) return;
      // A missing fallback download must not close a working local scanner.
      if (mobileAvailable() || mobileLoading()) {
        mobileMisses = 0;
        run.timer = setTimeout(read, 300);
      } else if (!run.worker) {
        status.textContent = 'Price reader unavailable. Open the scanner online and try again.';
        retry.hidden = false;
      }
    };
    let backup, warming = false, mobileStarted = 0;
    let lastInference = -Infinity;
    function warmBackup() {
      if (warming || backup) return;
      warming = true;
      prepareReader().then(engine => { backup = engine; }).catch(() => {
        // Continue polling the independent mobile worker if this download fails.
      });
    }

    try {
      if (!await openCamera(run, recovering)) return;
    } catch (error) {
      if (session !== run) return;
      if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
        fail(run, 'Allow camera access in your browser settings and try again.');
      } else if (error.name === 'NotFoundError') {
        fail(run, 'No camera found. Connect a camera and try again.');
      } else if (document.hidden) {
        resumeOnReturn = true;
        stop();
      } else {
        reconnect(run);
      }
      return;
    }
    status.textContent = detector || run.worker ? 'Looking for ' + code + ' prices…' : 'Starting price reader…';
    const canvas = document.createElement('canvas');
    const patch = document.createElement('canvas');
    const snapshot = document.createElement('canvas');
    run.searchStarted = performance.now();
    run.preferred = 0;
    try {
      const saved = Number(localStorage.getItem('pocket-reader-' + code));
      if ([0, 1, 2].includes(saved)) run.preferred = saved;
    } catch {}
    let pass = 0, lastFocus;
    const thumbnail = document.createElement('canvas');
    // Preview has its own clock: an empty OCR result must never delay the next
    // lightweight read. Transfer one image at a time, dropping stale results.

    let misses = 0, smallText = false, sale = false, lastDetail = -Infinity;
    let lastPreviewTime = -1;
    let readerRestarts = 0;
    function resetPreview(worker) {
      if (session !== run || run.worker !== worker) return;
      clearTimeout(run.workerTimeout);
      worker.terminate();
      run.busy = false;
      run.worker = null;
      if (++readerRestarts <= 2) {
        run.worker = createPreviewWorker();
        if (!run.locked) run.quickTimer = setTimeout(previewFrame, 100);
      }
    }
    function previewFrame() {
      clearTimeout(run.quickTimer);
      if (!run.worker || run.busy || session !== run || run.locked || run.waitingForFrame) return;
      if (lastPreviewTime === video.currentTime || performance.now() < run.fullUntil || video.paused || video.readyState < 2) {
        run.quickTimer = setTimeout(previewFrame, 85);
        return;
      }
      const {version, focus} = run;
      const verifySmall = run.preview?.isolated && run.preview.resolution === 600;
      // Use the full sensor detail for tiny lettering, then check a fresh
      // frame at a second scale. Keep ordinary reads inexpensive.
      let resolution = verifySmall || misses % 3 === 2 ? 820 : 600;
      // Alternate between detail and context without moving the viewfinder.
      if (focus) resolution = run.preview?.resolution === 960 ? 1280 : 960;
      // Keep the small raised digits readable on the confirmation frame.
      else if (run.preview?.raised) resolution = run.preview.resolution === 820 ? 960 : 820;
      else if (sale && misses % 3 !== 0) resolution = misses % 3 === 1 ? 960 : 1280;
      else if (run.multiple && run.shelfResolution) resolution = run.shelfResolution;
      else if (run.preview?.resolution >= 1600 && !run.preview.isolated) resolution = 1920;
      else if (run.preview?.isolated && run.preview.resolution >= 1600) {
        resolution = run.preview.resolution === 1920 ? 1680 : 1920;
      } else if (!run.preview && (misses % 4 === 3 || (smallText && misses % 2 === 1))) {
        resolution = 1920;
      }
      // A busy background used to trigger a full 1920px read every other
      // frame. Keep detail reads available but bound their allocation rate.
      if (resolution >= 1600 && !run.preview && !run.multiple) {
        if (performance.now() - lastDetail < 700) resolution = 820;
        else lastDetail = performance.now();
      }
      const crop = focus && {...focus, w: [.68, .38, .9][misses % 3]};
      let region, image;
      try {
        region = capture(video, thumbnail, resolution, crop);
        image = thumbnail.getContext('2d').getImageData(0, 0, thumbnail.width, thumbnail.height);
      } catch {
        // A camera switch can invalidate a frame between readyState and drawImage.
        run.quickTimer = setTimeout(previewFrame, 120);
        return;
      }
      const {width, height} = image;
      const mediaTime = video.currentTime;
      lastPreviewTime = mediaTime;
      run.busy = true;
      const worker = run.worker;
      worker.onerror = worker.onmessageerror = () => resetPreview(worker);
      run.workerTimeout = setTimeout(() => resetPreview(worker), 3000);
      worker.onmessage = ({data: {preview, card, angle, redInk, line, prices, small, sale: saleHint}}) => {
        if (worker !== run.worker || session !== run) return;
        clearTimeout(run.workerTimeout);
        readerRestarts = 0;
        run.busy = false;
        if (session !== run || run.locked) return;
        if (run.version === version && focus === run.focus && !(performance.now() < run.fullUntil)) {
          sale = Boolean(saleHint);
          if (small !== undefined) smallText = small;
          if (prices && !focus) {
            // Keep tap targets steady through small movements of the same labels.
            const stable = run.multiple && prices.length === markers.children.length &&
              prices.every((price, i) => {
                const button = markers.children[i];
                return Number(button.value) === price.amount &&
                  Math.abs(parseFloat(button.style.left) / 100 - price.x / width) < .025 &&
                  Math.abs(parseFloat(button.style.top) / 100 - price.y / height) < .025;
              });
            const samePrice = prices.every(p => p.amount === prices[0].amount);
            if (stable && samePrice && mediaTime > run.shelfTime &&
                performance.now() - run.searchStarted >= 180 && canAutoLock(run, prices[0].amount)) {
              lock(prices[0].amount);
              return;
            }
            run.shelfTime = mediaTime;
            run.shelfResolution = resolution;
            run.multiple = true;
            if (stable) {
              deferHold(run);
              run.quickTimer = setTimeout(previewFrame, resolution >= 1600 ? 250 : 90);
              return;
            }
            run.replacement = null;
            run.preview = run.card = run.lineTilt = null;
            run.history = [];
            run.method = null;
            amount = samePrice ? prices[0].amount : null;
            display();
            markPrices(prices, thumbnail);
            status.textContent = 'Tap the price to lock';
            run.quickTimer = setTimeout(previewFrame, resolution >= 1600 ? 250 : 90);
            return;
          }
          if (run.multiple) {
            run.quickTimer = setTimeout(previewFrame, resolution >= 1600 ? 250 : 90);
            return;
          }
          if (redInk && run.preferred !== 2 && !run.lineTilt?.redInk) { run.preferred = 2; pass = 0; }
          if (resolution < 1600) {
            run.lineTilt = angle ? {angle, redInk, line, time: performance.now()} : null;
            run.card = card && !focus ? {...card, time: performance.now()} : null;
          }
          // A tightly cropped price can lose its leading digit. Only use
          // complete candidates near the tap and map them to the full view.
          if (focus) {
            const candidates = prices || (preview ? [preview] : []);
            const matches = candidates.filter(price =>
              price.x > 2 && price.right < width - 2 && price.y > 2 && price.bottom < height - 2 &&
              focus.x >= region.x + price.x / width * region.w - .04 &&
              focus.x <= region.x + price.right / width * region.w + .04 &&
              focus.y >= region.y + price.y / height * region.h - .04 &&
              focus.y <= region.y + price.bottom / height * region.h + .04);
            preview = matches.length === 1 ? matches[0] : null;
          }
          if (preview && acceptReading(run, preview.amount, mediaTime)) {
            const x = region.x + preview.x / width * region.w;
            const y = region.y + preview.y / height * region.h;
            const previous = run.preview;
            amount = preview.amount;
            display();
            const message = 'Confirming ' + code + ' ' + amount.toLocaleString('en-US') + '…';
            if (status.textContent !== message) status.textContent = message;
            if (run.preview?.amount !== amount) {
              run.preferred = preview.red ? 2 : 0;
              pass = 0;
            }
            run.preview = {amount, x, y, resolution, raised: preview.raised, isolated: preview.isolated, angle: preview.angle, w: (preview.right - preview.x) / width * region.w,
              h: (preview.bottom - preview.y) / height * region.h, time: performance.now(), mediaTime};
            markPrices([{amount, tint: preview.tint, x, y, right: x + run.preview.w, bottom: y + run.preview.h}],
              {width: 1, height: 1});
            run.method = null;
            // On reopen the camera may present the last tag for a few frames.
            // Show it immediately but allow the live stream to settle before freezing.
            const agrees = previous?.amount === amount && mediaTime - previous.mediaTime >= .015 &&
              performance.now() - previous.time < 600 && Math.hypot(previous.x - x, previous.y - y) < .045;
            run.preview.matches = agrees ? previous.matches + 1 : 1;
            const twoScales = agrees && preview.isolated && previous.isolated && previous.resolution !== resolution;
            if (performance.now() - run.searchStarted >= 180 && canAutoLock(run, amount) && !run.verifyLarge &&
                (twoScales || run.preview.matches >= 3)) {
              lock(amount);
              return;
            }
            misses = 0;
          } else {
            misses++;
          }
        }
        run.quickTimer = setTimeout(previewFrame, misses > 5 ? 100 : 32);
      };
      try {
        worker.postMessage({image, code, tintScores, detail: resolution >= 1600, fine: resolution < 1600 && misses % 3 === 1}, [image.data.buffer]);
      } catch { resetPreview(worker); }
    }
    run.kickPreview = previewFrame;
    previewFrame();
    const sample = document.createElement('canvas');
    run.buffers = [canvas, patch, snapshot, thumbnail, sample];
    sample.width = 48;
    sample.height = 64;
    const sampleContext = sample.getContext('2d', {willReadFrequently: true});
    let previousMiss = null, missAt = 0;
    function sceneSample() {
      sampleContext.drawImage(video, 0, 0, sample.width, sample.height);
      return sampleContext.getImageData(0, 0, sample.width, sample.height).data;
    }
    function changed(a, b) {
      let changedPixels = 0;
      for (let i = 0; i < a.length; i += 4) {
        if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) +
            Math.abs(a[i + 2] - b[i + 2]) > 42 && ++changedPixels >= 8) return true;
      }
      return false;
    }
    async function read() {
      if (session !== run || run.locked) return;
      const version = run.version;
      try {
        const focus = run.focus;
        if (run.multiple) {
          run.timer = setTimeout(read, 100);
          return;
        }
        if (focus !== lastFocus) {
          pass = 0;
          run.history = [];
          mobileMisses = 0;
          lastFocus = focus;
        }
        // Let quick labels finish without allocating either full OCR runtime.
        // A missing or stalled preview worker must never block the fallback.
        const now = performance.now();
        if (run.worker && !focus && now - run.searchStarted < (run.preview || sale ? 650 : 300)) {
          run.timer = setTimeout(read, 40);
          return;
        }
        if (!mobileStarted && !detector) {
          // Keep only one heavyweight OCR engine resident on a phone.
          if (!mobileDevice || !reader) startMobileReader(mobileDevice);
          mobileStarted = now;
        }
        if (mobileDevice && mobileLoading() && now - mobileStarted >= 8000 && !run.hasInferred) stopMobileReader();
        if (mobileDevice && mobileAvailable() && mobileMisses >= 3 && (focus || run.lineTilt || run.card)) {
          stopMobileReader();
        }
        const useMobile = mobileAvailable() && (mobileDevice || mobileMisses < 2);
        const useNative = !useMobile && detector && !focus && !run.card;
        // Do not wait on a slow fallback download if PP-OCR becomes ready.
        if (!useMobile && !useNative && !backup && mobileLoading()) {
          if (!mobileDevice && now - mobileStarted > 1800) warmBackup();
          run.timer = setTimeout(read, 50);
          return;
        }
        if (mobileDevice && now - lastInference < 160) {
          run.timer = setTimeout(read, 160 - (now - lastInference));
          return;
        }
        const engine = useMobile || useNative ? null : backup || await prepareReader().catch(readerError);
        if (session !== run || version !== run.version || (!useMobile && !useNative && !engine)) return;
        const hint = run.preview;
        // A full scene read has already ruled out competing candidates. Verify
        // the next matching preview on fresh pixels around the digits themselves.
        const verifyBox = !useMobile && !detector && !focus && hint && run.history.length && !run.verifyLarge &&
          performance.now() - hint.time < 450 && run.history.every(p => !p || p.amount === hint.amount)
          ? {x: hint.x + hint.w / 2, y: hint.y + hint.h / 2,
             angle: hint.angle, w: Math.min(1, hint.w + .16), h: Math.min(1, hint.h + .09)} : null;
        const card = !useMobile && !focus && !verifyBox && run.card && performance.now() - run.card.time < 600 &&
          (!run.history.some(Boolean) || run.lastCardRead) && pass % 3 !== 2 ? run.card : null;
        const inkBox = card ? {x: (card.x + card.right) / 2, y: (card.y + card.bottom) / 2,
          w: card.right - card.x, h: card.bottom - card.y} : null;
        const scene = sceneSample();
        // After trying the available modes, save the expensive read for new
        // camera content. A periodic retry still catches subpixel changes.
        if (!focus && !inkBox && !run.preview && previousMiss && (pass >= 6 || mobileMisses >= 3) &&
            performance.now() - missAt < 750 && !changed(scene, previousMiss)) {
          run.timer = setTimeout(read, 60);
          return;
        }
        lastInference = performance.now();
        const mediaTime = video.currentTime;
        const size = pass % 3 === 2 || focus || inkBox || run.verifyLarge ? 1280 : 860;
        capture(video, canvas, size);
        const method = inkBox ? 2 : verifyBox ? run.preferred : (run.preferred + pass) % 3;
        let prices = [];
        if (useMobile) {
          run.hasInferred = true;
          prices = await readMobile(canvas, code, focus, mobileMisses % 2 === 1) || [];
          if (session !== run || run.locked || version !== run.version) return;
          if (prices.length) {
            capture(video, snapshot, size);
            prices = trackPrices(prices, canvas, snapshot);
          }
          mobileMisses = prices.length ? 0 : mobileMisses + 1;
        } else if (useNative) {
          try {
            const lines = await detector.detect(canvas);
            for (const line of lines) {
              const amount = cameraPrice(line.rawValue, code);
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
          mobileMisses = 0;
          const redInk = method === 2;
          const orientation = run.lineTilt && performance.now() - run.lineTilt.time < 800 ? run.lineTilt : null;
          let tilt = orientation?.angle || card?.angle || 0;
          const lineBox = !focus && !verifyBox && !inkBox && pass % 3 !== 2 ? orientation?.line : null;
          // Try the opposite reading direction when the price has no clear separator.
          if (pass % 6 >= 3 && !hint) tilt += Math.PI;
          const tapBox = focus && {...focus, w: [.72, .4, .9][pass % 3]};
          const restore = prepareShelf(canvas, patch, tapBox || verifyBox || inkBox || lineBox, redInk, pass % 3 === 1, tilt);
          if (method === 1) reduceLabelColor(patch);
          const {data} = await engine(patch, Boolean(inkBox || lineBox));
          for (const block of data.blocks || []) {
            for (const paragraph of block.paragraphs) {
              for (const line of paragraph.lines) {
                const words = redInk ? checkInkDigits(line.words, patch) : line.words;
                prices.push(...pricesOnLine(words, code));
              }
            }
          }
          prices = prices.filter(price => price.confidence >= 35).map(restore);
          if (inkBox) {
            // A detached suffix or isolated digit is only part of the ink line.
            prices = prices.filter(p => p.right - p.x >= card.inkWidth * canvas.width * .65 &&
              p.bottom - p.y >= card.inkHeight * canvas.height * .4);
          }
        }
        if (session !== run || version !== run.version || run.locked) return;
        if (focus !== run.focus || run.multiple) { run.timer = setTimeout(read, 0); return; }
        if (focus) {
          const tx = focus.x * canvas.width, ty = focus.y * canvas.height;
          const margin = Math.min(canvas.width, canvas.height) * .06;
          prices = prices.filter(p => tx >= p.x - margin && tx <= p.right + margin &&
            ty >= p.y - margin && ty <= p.bottom + margin);
          if (useMobile && !prices.length) mobileMisses = 2;
        }
        if (!useMobile && !useNative && !prices.some(p => p.marked || p.bottom - p.y >= canvas.height * .022 || focus)) pass++;
        if (verifyBox && (!prices.length || prices.some(p => p.amount !== hint.amount))) {
          run.verifyLarge = true;
          run.timer = setTimeout(read, 0);
          return;
        }
        // Keep other plausible prices selectable. Small unmarked inventory
        // numbers beneath a much larger marked price are usually shelf metadata.
        const markedHeight = Math.max(0, ...prices.filter(p => p.marked).map(p => p.bottom - p.y));
        prices = prices.filter(p => p.marked || p.bottom - p.y >= markedHeight * .5);
        const choice = prices.length === 1 ? prices[0] : null;
        run.lastCardRead = Boolean(inkBox);
        const fullResult = prices.some(p => p.marked || p.bottom - p.y >= canvas.height * .022);
        previousMiss = fullResult ? null : scene;
        if (!fullResult) missAt = performance.now();
        run.fullUntil = fullResult ? performance.now() + 350 : 0;
        const confident = choice && (focus || fullResult) && choice.confidence >= 80;
        const matching = choice && choice.amount === amount;
        const nextAmount = confident || matching ? choice.amount : null;
        if ((!prices.length && markers.childElementCount) ||
            (prices.length <= 1 && !acceptReading(run, nextAmount, mediaTime))) {
          if (choice && !matching) run.verifyLarge = true;
          run.timer = setTimeout(read, 60);
          return;
        }
        if (choice && run.preview && choice.amount !== run.preview.amount) {
          run.history = [];
          run.preview = null;
        }
        if (prices.length > 1) {
          run.multiple = true;
          run.shelfResolution = null;
          run.history = [];
          run.replacement = null;
          run.preview = null;
        }
        run.method = useNative || useMobile ? null : method;
        amount = nextAmount;
        markPrices(prices, canvas);
        display();
        run.history.push(choice);
        if (run.history.length > 4) run.history.shift();
        if (choice && (focus || choice.marked || choice.bottom - choice.y >= canvas.height * .022)) {
          const tolerance = Math.max(choice.right - choice.x, canvas.width * .08);
          const matches = run.history.filter(p => p && p.amount === choice.amount &&
            Math.hypot(p.x - choice.x, p.y - choice.y) <= tolerance);
          const independentMatch = choice.confidence >= 80 && run.preview?.amount === choice.amount &&
            Math.abs(mediaTime - run.preview.mediaTime) >= .015 && performance.now() - run.preview.time <= 500 &&
            Math.hypot(choice.x / canvas.width - run.preview.x, choice.y / canvas.height - run.preview.y) < .1;
          if (canAutoLock(run, choice.amount) && (independentMatch || matches.length >= (choice.confidence >= 80 ? 2 : 3))) {
            lock(choice.amount);
            return;
          }
        }
        const searching = focus ? 'Reading this label…' : performance.now() - run.searchStarted < 1600
          ? 'Looking for ' + code + ' prices…' : 'Tap a price to focus';
        const message = prices.length > 1 ? 'Tap the price to lock' :
          choice ? 'Confirming ' + code + ' ' + choice.amount.toLocaleString('en-US') + '…' : searching;
        if (status.textContent !== message) status.textContent = message;
        // Align the next read with fresh camera pixels when the browser supports it.
        if (video.requestVideoFrameCallback) run.frame = video.requestVideoFrameCallback(read);
        else run.timer = setTimeout(read, 32);
      } catch { if (version === run.version && !run.locked) readerError(); }
    }
    run.read = read;
    await read();
  }
  document.getElementById('scan').addEventListener('click', () => start());
  retry.addEventListener('click', () => session?.locked ? restorePreview(session) : restart());
  function close() { resumeOnReturn = false; stop(); if (dialog.open) dialog.close(); }
  document.getElementById('scan-close').addEventListener('click', close);
  dialog.addEventListener('cancel', stop);
  dialog.addEventListener('close', () => { if (!dialog.open) stop(); });
  function suspend() {
    if (dialog.open && session) {
      hold(session);
      if (session.locked) {
        clearInterval(session.watchdog);
        clearTimeout(session.reconnectTimer);
        session.reconnectTimer = null;
        session.stream?.getTracks().forEach(track => track.stop());
        return;
      }
      resumeOnReturn = true;
      stop();
    }
  }
  function resume() {
    if (dialog.open && !document.hidden && session?.locked &&
        session.stream?.getVideoTracks()[0]?.readyState === 'ended') {
      restorePreview(session);
    } else if (dialog.open && !document.hidden && resumeOnReturn) {
      resumeOnReturn = false;
      start();
    }
  }
  window.addEventListener('pagehide', suspend);
  window.addEventListener('pageshow', resume);
  document.addEventListener('visibilitychange', () => document.hidden ? suspend() : resume());
  return function refreshScan() {
    display();
    for (const button of markers.children) refreshMarker(button);
  };
}
