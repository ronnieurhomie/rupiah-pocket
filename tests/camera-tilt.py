"""Exercise automatic lock and overlay placement while camera labels are tilted."""
import os
import sys
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH', '/usr/bin/chromium'),
                                 args=['--no-sandbox', '--autoplay-policy=no-user-gesture-required'])
    page = browser.new_page(viewport={'width': 390, 'height': 844}, ignore_https_errors=True)
    page.add_init_script("""navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 540; canvas.height = 960;
      const ctx = canvas.getContext('2d');
      function draw() {
        ctx.fillStyle='#eae9e3'; ctx.fillRect(0,0,540,960);
        ctx.fillStyle='#c7c3bb';
        for (let i=0;i<960;i+=100) ctx.fillRect(0,i,540,3);
        ctx.save(); ctx.translate(206,350); ctx.rotate(window.angle*Math.PI/180);
        ctx.transform(.92,0,.08,1,0,0);
        ctx.fillStyle='#fff0ad';ctx.fillRect(-144,-58,288,112);
        ctx.fillStyle=window.ink;ctx.font='bold 45px Arial';ctx.textAlign='center';
        ctx.textBaseline='middle';ctx.fillText(window.price,0,0);ctx.restore();
      }
      draw();setInterval(draw,65);return canvas.captureStream(15);
    }""")
    page.goto(sys.argv[1], wait_until='domcontentloaded')
    for angle, text, ink, amount in [
        (45,'Rp23.950','#222','23,950'), (-65,'Rp12.500','#c73742','12,500'),
        (90,'Rp32.000','#222','32,000'), (-90,'Rp23.950','#222','23,950'),
        (125,'Rp12.500','#c73742','12,500'), (-150,'Rp32.000','#222','32,000'),
        (180,'Rp23.950','#222','23,950'), (180,'45K','#333','45,000'),
        (-18,'Rp23.950','#222','23,950'), (16,'Rp12.500','#c73742','12,500'),
        (-8,'45K','#333','45,000'), (10,'Rp32.000','#222','32,000')]:
        page.evaluate('([a,t,i])=>{window.angle=a;window.price=t;window.ink=i}', [angle,text,ink])
        page.click('#scan')
        page.wait_for_function("a=>document.querySelector('#scan-status').textContent==='Locked · IDR '+a",
                               arg=amount,timeout=18000)
        marker = page.locator('.price-marker:visible').first.bounding_box()
        v = page.locator('#preview').bounding_box()
        scale = max(v['width']/540, v['height']/960)
        x = v['x'] + v['width']/2 + (206-270)*scale
        y = v['y'] + v['height']/2 + (350-480)*scale
        assert marker['x'] <= x <= marker['x']+marker['width']
        assert marker['y'] <= y <= marker['y']+marker['height']
        print(f'{angle:+} degrees: locked IDR {amount}, overlay on label',flush=True)
        page.click('#scan-close')
    browser.close()
