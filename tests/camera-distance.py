"""Distant labels must be readable before full OCR loads."""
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
      canvas.width = 1080; canvas.height = 1920;
      const ctx = canvas.getContext('2d');
      function draw(){
        ctx.fillStyle='#827e77'; ctx.fillRect(0,0,1080,1920);
        for(const [price,x,y] of window.labels){
          ctx.fillStyle='#eee'; ctx.fillRect(x-95,y-44,190,88);
          ctx.fillStyle='#f5d73c'; ctx.fillRect(x-95,y-44,190,15);
          ctx.fillStyle='#444'; ctx.font='bold 24px Arial'; ctx.textAlign='center';
          ctx.fillText(price,x,y+9);
        }
      }
      draw(); setInterval(draw,65);
      return canvas.captureStream(15);
    }""")
    page.goto(sys.argv[1], wait_until='domcontentloaded')
    for labels, expected in [
        ([['23.950', 780, 510]], [23950]),
        ([['7.200', 290, 1340], ['15.000', 770, 1340]], [7200, 15000])
    ]:
        page.evaluate('labels => {window.labels=labels; window.start=performance.now(); document.querySelector("#scan").click()}', labels)
        page.wait_for_function("""values => values.every(value =>
          document.querySelector('.price-marker[value="'+value+'"]')?.dataset.conversion)""",
          arg=list(map(str, expected)), timeout=5000)
        print(expected, 'tap to conversion (ms)', page.evaluate('Math.round(performance.now()-start)'), flush=True)
        if len(labels) == 1:
            page.wait_for_function("document.querySelector('#scan-status').textContent === 'Locked · IDR 23,950'", timeout=5000)
        else:
            page.get_by_role('button', name='Convert IDR 7200', exact=True).click()
            assert page.locator('#scan-status').inner_text() == 'Locked · IDR 7,200'
        page.click('#scan-close')
    browser.close()
