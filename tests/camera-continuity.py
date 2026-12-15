"""Keep the camera live across a stalled reader, repeated locks and a PWA update."""
import os
import sys
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH', '/usr/bin/chromium'),
                                 args=['--no-sandbox', '--autoplay-policy=no-user-gesture-required'])
    page = browser.new_page(viewport={'width':390,'height':844}, ignore_https_errors=True)
    page.add_init_script("""
      window.updates = new EventTarget();
      updates.controller = {};
      updates.register = async () => ({update: async () => {}});
      Object.defineProperty(navigator, 'serviceWorker', {value: updates});
      window.opens = window.readers = 0;
      navigator.mediaDevices.getUserMedia = async () => {
        opens++;
        const canvas = document.createElement('canvas');
        canvas.width = 540; canvas.height = 960;
        const ctx = canvas.getContext('2d');
        setInterval(() => ctx.fillRect(0,0,540,960), 40);
        return canvas.captureStream(25);
      };
      window.TextDetector = class { async detect() { return []; } };
      window.Worker = class {
        constructor(url) {
          if (!url.pathname.endsWith('/preview-worker.js')) throw Error('Worker unavailable');
          this.id = ++readers;
        }
        postMessage({image}) {
          if (this.id === 1) return;
          const preview = {amount:window.price, x:image.width*.3, right:image.width*.7,
                           y:image.height*.4, bottom:image.height*.5, isolated:true};
          setTimeout(() => this.onmessage?.({data:{preview}}), 20);
        }
        terminate() {}
      };
      window.price=18520;
    """)
    page.goto(sys.argv[1], wait_until='domcontentloaded')
    page.click('#scan')
    page.wait_for_function('readers === 2', timeout=6500)
    for n in range(10):
        price = 18520 + 1000*n
        if n:
            page.evaluate('value => window.price=value', price)
            page.click('#next-tag')
        page.wait_for_function("s => document.querySelector('#scan-status').textContent === s",
                               arg=f'Locked · IDR {price:,}', timeout=4000)
        if not n:
            page.evaluate("updates.dispatchEvent(new Event('controllerchange'))")
        before = page.locator('#preview').evaluate('v=>v.currentTime')
        page.wait_for_function("""t => {
          const v = document.querySelector('#preview');
          return !v.paused && v.currentTime > t && opens === 1 && document.querySelector('#scanner').open;
        }""",arg=before,timeout=2000)
    with page.expect_navigation(wait_until='domcontentloaded',timeout=8000):
        page.click('#scan-close')
    print('Recovered a stalled worker, kept one camera live for ten locks and deferred reload until close.')
    browser.close()
