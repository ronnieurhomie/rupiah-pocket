"""Verify the on-device PP-OCR path in isolation, with no legacy reader."""
import os
import sys
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH', '/usr/bin/chromium'),
                                 args=['--no-sandbox', '--autoplay-policy=no-user-gesture-required'])
    page = browser.new_page(viewport={'width': 390, 'height': 844}, ignore_https_errors=True,
                            service_workers='block', user_agent=pw.devices['iPhone 13']['user_agent'])
    page.route('**/preview-worker.js', lambda route: route.fulfill(content_type='application/javascript', body=''))
    fallback = []
    def block_fallback(route):
        fallback.append(route.request.url)
        route.abort()
    page.route("**/vendor/ocr/**", block_fallback)
    page.add_init_script("""navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement('canvas');
      canvas.width=540; canvas.height=960;
      const ctx=canvas.getContext('2d');
      function draw() {
        ctx.fillStyle='#eee'; ctx.fillRect(0,0,540,960);
        if (!window.showTag) return;
        ctx.fillStyle='#222'; ctx.font='bold 32px Arial';
        ctx.fillText('417971.05',180,170);
        ctx.fillText('Rp 399.000',130,315);
        ctx.fillStyle='#c12f45'; ctx.fillRect(125,300,190,5);
        ctx.fillStyle='#222'; ctx.font='bold 45px Arial';
        ctx.fillText('Rp 299.000',130,485);
      }
      draw();setInterval(draw,65);
      return canvas.captureStream(15);
    }""")
    page.goto(sys.argv[1], wait_until='domcontentloaded')
    page.evaluate("""window.offers = new Set();
      new MutationObserver(() => {
        for (const marker of document.querySelectorAll('.price-marker')) offers.add(marker.value);
      }).observe(document.querySelector('#price-markers'),{subtree:true,childList:true,attributes:true})""")
    page.click('#scan')
    # Leave the live camera searching on a blank scene before presenting a tag.
    page.wait_for_timeout(4000)
    assert page.locator('#preview').evaluate('v=>!v.paused && v.currentTime > 0')
    page.evaluate('window.showTag=true')
    try:
        page.wait_for_function("document.querySelector('#scan-status').textContent==='Locked · IDR 299,000'",
                               timeout=25000)
    finally:
        print('PP-OCR offers',page.evaluate('[...offers]'),flush=True)
    assert page.evaluate('[...offers]') == ['299000']
    assert not fallback, fallback
    browser.close()
