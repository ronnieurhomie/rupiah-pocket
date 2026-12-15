import {printedPrice} from './prices.js';

const asset = name => new URL('./vendor/ocr/' + name, import.meta.url).href;

function capture(video, canvas) {
  // Map the visible guide through the video's centered object-fit: cover crop.
  const scale = Math.max(video.clientWidth / video.videoWidth, video.clientHeight / video.videoHeight);
  const width = video.clientWidth * .84 / scale;
  const height = video.clientHeight * .36 / scale;
  canvas.width = Math.min(1200, Math.round(width * 2));
  canvas.height = Math.round(canvas.width * height / width);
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
    const {stream, worker, timer} = session;
    session = null;
    clearTimeout(timer);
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
    status.textContent = 'Loading price reader…';
    const readerError = () => fail(run, 'Price reader unavailable. Open the scanner online and try again.');
    try {
      const {default: OCR} = await import('./vendor/ocr/tesseract.js');
      if (session !== run) return;
      const worker = await OCR.createWorker('eng', 1, {workerPath: asset('worker.min.js'),
        corePath: asset('tesseract-core-lstm.wasm.js'), langPath: asset(''), workerBlobURL: false, errorHandler: readerError});
      if (session !== run) { worker.terminate(); return; }
      run.worker = worker;
      await worker.setParameters({tessedit_pageseg_mode: OCR.PSM.SINGLE_LINE});
      const canvas = document.createElement('canvas');
      let previous;
      async function read() {
        if (session !== run) return;
        try {
          capture(video, canvas);
          const {data} = await worker.recognize(canvas);
          if (session !== run) return;
          const found = data.confidence >= 55 ? printedPrice(data.text, code) : null;
          amount = found === previous ? found : null;
          previous = found;
          const message = amount === null ? 'Looking for a ' + code + ' price…' : 'Read ' + code + ' ' + amount.toLocaleString('en-US');
          if (status.textContent !== message) status.textContent = message;
          display();
          run.timer = setTimeout(read, 200);
        } catch { readerError(); }
      }
      await read();
    } catch { readerError(); }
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
