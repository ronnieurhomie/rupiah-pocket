"""Angled sale labels with a struck previous price and raised smaller digits."""
import os
import sys
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH', '/usr/bin/chromium'),
                                 args=['--no-sandbox', '--autoplay-policy=no-user-gesture-required'])
    page = browser.new_page(viewport={'width': 390, 'height': 844}, ignore_https_errors=True,
                            service_workers='block')
    # Require the lightweight reader to succeed on its own.
    page.route('**/vendor/ocr/**', lambda route: route.abort())
    page.route('**/mobile-worker.js', lambda route: route.abort())
    page.add_init_script("""navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement('canvas');
      canvas.width=540; canvas.height=960;
      const ctx=canvas.getContext('2d');
      function draw() {
        ctx.fillStyle='#ddd'; ctx.fillRect(0,0,540,960);
        ctx.save(); ctx.translate(270,480); ctx.scale(window.scale,window.scale); ctx.rotate(window.angle*Math.PI/180);
        ctx.fillStyle='#fafafa';ctx.fillRect(-240,-155,480,310);
        ctx.filter='blur(1.4px)';
        ctx.fillStyle='#444';ctx.font='bold 38px Arial';
        ctx.fillText('23.960',-110,-70);
        ctx.fillStyle='#c33f58';ctx.fillRect(-115,-87,140,4);
        ctx.font='bold 32px Arial';ctx.fillText('Rp',-158,0);
        ctx.fillStyle='#ed405b';ctx.font='bold 92px Arial';ctx.fillText(window.large,-110,45);
        ctx.fillStyle='#de5679';ctx.font='bold 48px Arial';ctx.fillText(window.small,22,13);
        ctx.fillStyle='#cf3040';ctx.fillRect(-240,132,480,8);
        ctx.restore();
      }
      draw();
      const stream = canvas.captureStream(15);
      const timer = setInterval(() => {
        if (!stream.active) clearInterval(timer);
        else ctx.drawImage(canvas,0,0);
      },65);
      return stream;
    }""")
    page.goto(sys.argv[1], wait_until='domcontentloaded')
    page.evaluate("""new MutationObserver(() => {
        if (!window.first && document.querySelector(".price-marker")) window.first = performance.now();
        for (const marker of document.querySelectorAll('.price-marker')) offers.add(marker.value);
      }).observe(document.querySelector('#price-markers'),{subtree:true,childList:true,attributes:true})""")
    for angle, large, small, scale in [(24,'18.','520',1), (0,'18.','520',1), (-17,'32.','750',1),
                                        (24,'18.','520',.55), (30,'18.','520',.7)]:
        page.evaluate("""([angle,large,small,scale])=>{
          Object.assign(window,{angle,large,small,scale,offers:new Set(),start:performance.now(),first:0});
          document.querySelector('#scan').click();
        }""", [angle,large,small,scale])
        try:
            page.wait_for_function("a=>document.querySelector('#scan-status').textContent==='Locked · IDR '+a",
                                   arg=large[:-1]+','+small, timeout=8000)
        finally:
            print(angle, scale, page.evaluate('[...offers]'), 'first conversion / lock (ms)',
                  page.evaluate('[Math.round(first-start), Math.round(performance.now()-start)]'), flush=True)
        assert page.evaluate('[...offers]') == [large[:-1]+small]
        page.click('#scan-close')
    browser.close()
