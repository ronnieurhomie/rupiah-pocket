"""Independently read adjacent sale tags at two sizes, including identical prices."""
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
        for (const [x,y,scale,angle,large,small] of window.labels) {
          ctx.save(); ctx.translate(x,y); ctx.scale(scale,scale); ctx.rotate(angle*Math.PI/180);
          ctx.fillStyle='#fafafa';ctx.fillRect(-240,-155,480,310);
          ctx.filter='blur(1px)';
          ctx.fillStyle='#444';ctx.font='bold 38px Arial';
          ctx.fillText('23.960',-110,-70);
          ctx.fillStyle='#c33f58';ctx.fillRect(-115,-87,140,4);
          ctx.font='bold 32px Arial';ctx.fillText('Rp',-158,0);
          ctx.fillStyle='#ed405b';ctx.font='bold 92px Arial';ctx.fillText(large,-110,45);
          ctx.fillStyle='#de5679';ctx.font='bold 48px Arial';ctx.fillText(small,22,13);
          ctx.fillStyle='#cf3040';ctx.fillRect(-240,132,480,8);
          ctx.restore();
        }
      }
      draw();
      const stream = canvas.captureStream(15);
      const timer = setInterval(() => {
        if (!stream.active) clearInterval(timer);
        else ctx.drawImage(canvas,0,0);
      },65);
      return stream;
    }""")
    page.add_init_script("""window.Worker = class extends Worker {
      postMessage(job, transfer) {
        if (job.tintScores) window.filters = job.tintScores;
        super.postMessage(job, transfer);
      }
    }""")
    page.goto(sys.argv[1], wait_until='domcontentloaded')
    for left, right in [('18.', '520'), ('32.', '750')]:
        page.evaluate("""([large,small])=>{
          window.labels = [[112,380,.50,22,large,small],[400,555,.76,25,'18.','520']];
          window.start=performance.now();
          document.querySelector('#scan').click();
        }""", [left,right])
        try:
            page.wait_for_function("""a=>{
              const buttons=[...document.querySelectorAll('.price-marker')];
              return buttons.some(b=>parseFloat(b.style.left)<30 && b.value===a) &&
                     buttons.some(b=>parseFloat(b.style.left)>45 && b.value==='18520');
            }""",arg=left[:-1]+right,timeout=5000)
        finally:
            print(page.evaluate("""[performance.now()-start,...Array.from(document.querySelectorAll('.price-marker'),b=>[b.value,b.style.left])]"""),flush=True)
        if left == '18.':
            page.wait_for_function("document.querySelector('#scan-status').textContent === 'Locked · IDR 18,520'",timeout=4000)
            assert page.locator('.price-marker:visible').count() == 1
            assert page.evaluate("localStorage.getItem('pocket-sale-contrast')") is None
        else:
            page.get_by_role('button',name='Convert IDR 32750').click()
            assert page.locator('#scan-status').inner_text() == 'Locked · IDR 32,750'
            scores = page.evaluate("JSON.parse(localStorage.getItem('pocket-sale-contrast'))")
            assert scores and sum(scores.values()) == 1
        page.click('#scan-close')
    page.reload(wait_until='domcontentloaded')
    page.evaluate("window.labels=[[112,380,.50,22,'18.','520']];document.querySelector('#scan').click()")
    page.wait_for_function("window.filters && document.querySelector('.price-marker')?.value==='18520'", timeout=5000)
    assert page.evaluate('window.filters') == scores
    browser.close()
