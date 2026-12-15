import {printedPrice} from './prices.js';

const asset = name => new URL('./vendor/ocr/' + name, import.meta.url).href;

function capture(video, canvas, guide) {
  // Map the visible guide through the video's centered object-fit: cover crop.
  const scale = Math.max(video.clientWidth / video.videoWidth, video.clientHeight / video.videoHeight);
  const width = guide.offsetWidth / scale;
  const height = guide.offsetHeight / scale;
  const pixels = Math.min(720, Math.round(width));
  const rows = Math.max(1, Math.round(pixels * height / width));
  if (canvas.width !== pixels || canvas.height !== rows) {
    canvas.width = pixels;
    canvas.height = rows;
  }
  canvas.getContext('2d').drawImage(video, (video.videoWidth - width) / 2,
    (video.videoHeight - height) / 2, width, height, 0, 0, canvas.width, canvas.height);
}

export function setupScanner({onOpen, sourceCode, conversions}) {
  const dialog = document.getElementById('scanner'), video = document.getElementById('preview');
  const status = document.getElementById('scan-status'), results = document.getElementById('scan-results');
  let session, amount = null;

  function display() {
    const lines = amount === null ? [] : conversions(amount);
    const text = lines.join(' · ');
    if (results.textContent !== text) results.textContent = text;
  }
  function stop() {
    if (!session) return;
    const {stream, worker, timer, frame} = session;
    session = null;
    clearTimeout(timer);
    if (frame !== undefined) video.cancelVideoFrameCallback(frame);
    stream?.getTracks().forEach(track => track.stop());
    video.srcObject = null;
    worker?.terminate();
    amount = null;
    display();
  }
  function fail(run, message) {
    if (session !== run) return;
    stop();
    status.textContent = message;
  }
  async function prepareReader(run) {
    const {default: OCR} = await import('./vendor/ocr/tesseract.js');
    if (session !== run) return;
    const worker = await OCR.createWorker('eng', 1, {workerPath: asset('worker.min.js'),
      corePath: asset('tesseract-core-lstm.wasm.js'), langPath: asset(''), workerBlobURL: false,
      errorHandler: () => fail(run, 'Price reader unavailable. Open the scanner online and try again.')});
    if (session !== run) { worker.terminate(); return; }
    run.worker = worker;
    await worker.setParameters({tessedit_pageseg_mode: OCR.PSM.SINGLE_LINE});
    return worker;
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
    let reader;
    const fallback = () => reader ||= prepareReader(run).catch(readerError);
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
    status.textContent = detector ? 'Looking for a ' + code + ' price…' : 'Starting price reader…';
    const canvas = document.createElement('canvas');
    const guide = dialog.querySelector('.scan-frame');
    let previous, lastSeen = 0;
    async function read() {
      if (session !== run) return;
      try {
        const worker = detector ? null : await fallback();
        if (session !== run || (!detector && !worker)) return;
        capture(video, canvas, guide);
        let found = null, confident = false;
        if (detector) {
          try {
            const lines = await detector.detect(canvas);
            const prices = lines.map(line => printedPrice(line.rawValue, code)).filter(value => value !== null);
            if (prices.length === 1) { found = prices[0]; confident = true; }
          } catch {
            detector = null;
            if (session === run) run.timer = setTimeout(read, 0);
            return;
          }
        } else {
          const {data} = await worker.recognize(canvas);
          if (data.confidence >= 55) found = printedPrice(data.text, code);
          confident = data.confidence >= 80;
        }
        if (session !== run) return;
        const now = performance.now();
        if (found !== null && (confident || found === previous)) {
          amount = found;
          lastSeen = now;
        } else if (now - lastSeen > 450 || (found !== null && found !== amount)) {
          amount = null;
        }
        previous = found;
        const message = amount === null ? 'Looking for a ' + code + ' price…' : 'Read ' + code + ' ' + amount.toLocaleString('en-US');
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
