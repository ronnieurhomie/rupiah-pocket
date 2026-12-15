"""Exercise intermittent readings and verify the conversion survives lock."""
import os
import sys
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH', '/usr/bin/chromium'),
                                 args=['--no-sandbox', '--autoplay-policy=no-user-gesture-required'])
    page = browser.new_page(viewport={'width': 390, 'height': 844}, ignore_https_errors=True,
                            service_workers='block')
    page.route('**/vendor/ocr/tesseract.js', lambda route: route.fulfill(
        content_type='application/javascript', body='export default {createWorker: () => new Promise(() => {})}'))
    page.add_init_script("""navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 540; canvas.height = 960;
      const ctx = canvas.getContext('2d');
      setInterval(() => ctx.fillRect(0,0,540,960), 40);
      return canvas.captureStream(25);
    };
    window.TextDetector = class { async detect() { return []; } };
    window.Worker = class {
      constructor(url) { if (!url.pathname.endsWith('/preview-worker.js')) throw Error('Worker unavailable'); }
      postMessage({image}) {
        const amount = window.readings.shift();
        const preview = amount && {amount, x: image.width*.3, right: image.width*.7,
                                  y: image.height*.4, bottom: image.height*.5};
        setTimeout(() => this.onmessage?.({data: {preview}}), 15);
      }
      terminate() {}
    };
    window.readings = [23950];
    """)
    page.route('https://open.er-api.com/**', lambda route: route.abort())
    page.route('https://cdn.jsdelivr.net/**', lambda route: route.abort())
    page.goto(sys.argv[1], wait_until='domcontentloaded')
    page.click('#scan')
    marker = page.locator('.price-marker')
    marker.wait_for(timeout=5000)
    initial = page.locator('#scan-results').inner_text()
    label = marker.get_attribute('data-conversion')
    assert initial and label
    page.evaluate("""() => {
      const original = document.querySelector('.price-marker');
      const results = document.querySelector('#scan-results');
      const text = results.textContent;
      window.blinked = false;
      new MutationObserver(() => {
        if (!original.isConnected || !original.dataset.conversion || results.textContent !== text)
          window.blinked = true;
      }).observe(document.querySelector('#scanner'), {subtree:true, childList:true, attributes:true});
      window.readings.push(23900);
    }""")
    page.wait_for_timeout(2200)
    assert page.locator("#scan-status").inner_text() == "Tap the price to confirm"
    assert not page.evaluate('window.blinked')
    marker.click()
    assert page.locator('#scan-status').inner_text() == 'Locked · IDR 23,950'
    assert marker.get_attribute('data-conversion') == label
    assert not page.evaluate('window.blinked')
    page.click('#next-tag')
    assert not page.locator('#scan-results').inner_text()
    assert not marker.count()
    page.evaluate("window.readings = Array(15).fill(18520)")
    page.wait_for_function("document.querySelector('#scan-status').textContent === 'Locked · IDR 18,520'", timeout=4000)
    print('Conversion held through misses, one wrong frame and lock, then cleared on Scan next tag.')
    browser.close()
