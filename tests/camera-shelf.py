"""Two blurred shelf labels with small currency marks and surrounding product text."""
from playwright.sync_api import sync_playwright
import sys
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox','--autoplay-policy=no-user-gesture-required'])
    page = browser.new_page(viewport={'width':390,'height':844},service_workers='block',ignore_https_errors=True)
    page.add_init_script("""navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 540; canvas.height = 960;
      const ctx = canvas.getContext('2d');
      function draw(){
        ctx.fillStyle='#888'; ctx.fillRect(0,0,540,960);
        ctx.save(); ctx.translate(40,350); ctx.scale(1.3,1.3);
        ctx.filter='blur(1.4px)';
        for(const [x,price] of [[0,'7.200'],[172,'15.000']]){
          ctx.fillStyle='#ddd';ctx.fillRect(x,50,161,96);
          ctx.fillStyle='#ebca28';ctx.fillRect(x,50,161,18);ctx.fillRect(x,136,158,5);
          ctx.fillStyle='#94394a';ctx.fillRect(x,126,156,5);
          ctx.fillStyle='#777';ctx.font='9px Arial';ctx.fillText('PRODUCT NAME 100 ML',x+5,63);
          ctx.fillText('Rp',x+6,109);ctx.fillText('12345',x+7,124);
          ctx.font='32px Arial';ctx.fillText(price,x+139-ctx.measureText(price).width,109);
        }
        ctx.restore();
      }
      draw();
      setInterval(() => ctx.drawImage(canvas,0,0), 65);
      return canvas.captureStream(15);
    }""")
    # Leave full OCR pending so the fast reader must handle both labels.
    page.route('**/vendor/ocr/tesseract.js', lambda route: route.fulfill(
        content_type='application/javascript', body='export default {createWorker: () => new Promise(() => {})}'))
    page.goto(sys.argv[1],wait_until='domcontentloaded')
    page.evaluate("window.start = performance.now(); document.querySelector('#scan').click()")
    page.wait_for_function("""() => {
      const buttons = [...document.querySelectorAll('.price-marker')];
      return buttons.length === 2 && buttons[0].value === '7200' && buttons[1].value === '15000'
        && buttons.every(b => b.dataset.conversion && !b.dataset.conversion.includes('—'));
    }""", timeout=5000)
    print('Tap to both conversions (ms)', page.evaluate('Math.round(performance.now()-start)'), flush=True)
    page.get_by_role('button', name='Convert IDR 15000', exact=True).click()
    assert page.locator('#scan-status').inner_text() == 'Locked · IDR 15,000'
    assert page.locator('#scan-results').inner_text()
    page.click('#next-tag')
    page.get_by_role('button', name='Convert IDR 7200', exact=True).click(timeout=5000)
    assert page.locator('#scan-status').inner_text() == 'Locked · IDR 7,200'
    browser.close()
