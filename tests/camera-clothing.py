"""A clothing tag with stock codes, a barcode, a size and one actual price."""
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
      function draw(){
        ctx.fillStyle='#29272a'; ctx.fillRect(0,0,540,960);
        ctx.fillStyle='#efece5'; ctx.fillRect(118,85,304,770);
        ctx.fillStyle='#171717'; ctx.textAlign='center';
        for (const [text,y,size] of [
          ['417971.05',220,32],['0000',258,28],['1 77498 50000 5',386,24],
          ['XS / TP',460,36],['417971',558,31],['EG ARCH TNY',595,20],
          ['PRICE',677,18],['Rp 299.000,00',720,32]
        ]) {
          ctx.font='bold '+size+'px Arial';
          ctx.fillText(text,270,y);
        }
        for(let x=151;x<390;x+=7) ctx.fillRect(x,280,2+x%4,80);
      }
      draw(); setInterval(draw,65);
      return canvas.captureStream(15);
    }""")
    page.goto(sys.argv[1], wait_until='domcontentloaded')
    page.evaluate("""window.offers = [];
      new MutationObserver(() => {
        for (const marker of document.querySelectorAll('.price-marker')) {
          if (!offers.includes(marker.value)) offers.push(marker.value);
        }
      }).observe(document.querySelector('#price-markers'),{subtree:true,childList:true,attributes:true})""")
    page.click('#scan')
    try:
        page.wait_for_function("document.querySelector('#scan-status').textContent==='Locked · IDR 299,000'",timeout=15000)
    finally:
        print('Amounts offered', page.evaluate('offers'), flush=True)
    assert page.evaluate('offers') == ['299000']
    browser.close()
