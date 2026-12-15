"""Run against a served Pocket Rates build using Playwright and Chromium.

Pass the app URL as the first argument. The camera fixture is drawn locally.
"""
import os
import sys
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH', '/usr/bin/chromium'),args=['--no-sandbox','--autoplay-policy=no-user-gesture-required'])
 page=browser.new_page(viewport={'width':390,'height':844},ignore_https_errors=True)
 # Keep exchange-rate refreshes from changing the expected conversion mid-scan.
 page.route("https://open.er-api.com/**",lambda route:route.abort())
 page.route("https://cdn.jsdelivr.net/**",lambda route:route.abort())
 errors=[]
 page.on('pageerror',lambda e:errors.append(str(e)))
 page.add_init_script("""navigator.mediaDevices.getUserMedia=async()=>{
 const c=document.createElement('canvas'); c.width=540;c.height=960;
 const ctx=c.getContext('2d');
 window.draws=0;function draw(){ctx.fillStyle='#684e39';ctx.fillRect(0,0,540,960);ctx.save();
 const n=window.draws++;ctx.translate(Math.sin(n)*5,Math.cos(n)*6);ctx.fillStyle='#ffefa3';ctx.fillRect(65,280,405,220);
 for(const [text,x,y,size,font,angle,shape] of window.scene||[]){
 ctx.save();ctx.translate(x,y);ctx.rotate(angle*Math.PI/180);ctx.font=size+'px '+font;
 if(shape){ctx.fillStyle='#ffcf4c';ctx.beginPath();ctx.ellipse(0,0,130,52,0,0,2*Math.PI);ctx.fill()}
 ctx.fillStyle=text.startsWith('4.')?'#bd2532':'#111';ctx.textAlign='center';ctx.textBaseline='middle';if(text==='4.480.') {
 ctx.translate(-100,22);ctx.lineWidth=4.5;ctx.strokeStyle='#bf3040';ctx.lineCap='round';ctx.lineJoin='round';
 const glyphs={'4':['M26 -46 L5 -13 L34 -13 M27 -40 L25 0',37],'.':['M4 -2 l1 1',10],
 '8':['M17 -25 C-5 -39 16 -56 27 -44 C35 -34 18 -26 12 -20 C-7 -5 10 8 25 -2 C41 -13 22 -22 17 -25',35],
 '0':['M17 -44 C-1 -38 -2 -4 12 0 C31 6 38 -42 20 -45 Q18 -46 17 -44',36]};
 for(const c of text){ctx.stroke(new Path2D(glyphs[c][0]));ctx.translate(glyphs[c][1],0);}
 }else ctx.fillText(text,0,0);ctx.restore()}ctx.restore()}
 draw();setInterval(draw,75);return c.captureStream(15)}""")
 page.goto(sys.argv[1], wait_until='domcontentloaded')
 def show(labels): page.evaluate('labels=>window.scene=labels',labels)
 def locked(amount):
  page.wait_for_function("a=>document.querySelector('#scan-status').textContent==='Locked · IDR '+a",arg=amount,timeout=25000)
 labels=[['KENCUR',245,320,34,'cursive',-3,False],['Rp',114,389,31,'serif',1,False],['4.480.',288,392,68,'cursive',-2,False],['92213',142,478,13,'Arial',0,False]]
 show(labels)
 page.evaluate("""document.addEventListener('click', e => {
   if (e.target.id === 'scan') window.scanStart = performance.now();
 }, true);
 window.previews = [];
 new MutationObserver(() => {
   const text = document.querySelector('#scan-results').textContent;
   if (text) window.previews.push({text, ms: Math.round(performance.now() - window.scanStart)});
 }).observe(document.querySelector('#scan-results'), {childList: true});""")
 page.click('#scan')
 locked('4,480')
 original=page.locator('#scan-results').inner_text()
 previews=page.evaluate('window.previews')
 assert previews and all(read['text']==original for read in previews), previews
 print('Tap to first correct conversion / lock (ms)', previews[0]['ms'],
       page.evaluate('Math.round(performance.now()-window.scanStart)'),flush=True)
 video = page.locator('#preview')
 assert original and video.evaluate('v=>!v.paused')
 before = video.evaluate('v=>v.currentTime')
 show([])
 page.wait_for_timeout(650)
 assert video.evaluate('v=>v.currentTime') > before
 assert page.locator('#price-markers.pinned .price-marker:visible').count() == 1
 locked('4,480')
 show([['Rp 15.000',250,389,45,'Arial',0,False]])
 page.wait_for_timeout(1300)
 locked('4,480')
 assert page.locator('#scan-results').inner_text()==original
 page.click('#next-tag'); locked('15,000')
 page.click('#scan-close');page.click('#scan')
 show([['Rp 15.000',230,340,35,'Arial',0,False],['Rp 32.000',230,435,35,'Arial',0,False]])
 page.get_by_role('button',name='Convert IDR 32000',exact=True).click()
 locked('32,000')
 page.click('#scan-close');assert not page.locator('#scanner').is_visible()
 # Verify that a skipped preview is safe and a returned price is correct.
 page.evaluate("""async () => {
   const {quickPrice} = await import('./quick-price.js');
   const cases = [
     ['Rp 4.480.', 'IDR', 4480], ['15.000', 'IDR', 15000], ['23.950', 'IDR', 23950],
     ['$12.50', 'USD', 12.5], ['1,299.90', 'USD', 1299.9], ['12,50', 'EUR', 12.5],
     ['92213', 'IDR', null], ['20%', 'USD', null], ['12.05.2025', 'USD', null],
     ['SKU 4.480', 'IDR', null], ['€12.50', 'USD', null], ['-12.50', 'USD', null],
     ['12.50%', 'USD', null]
   ];
   for (const font of ['Arial', 'Georgia', 'monospace']) {
     for (const [text, code, expected] of cases) {
       const frame = document.createElement('canvas');
       frame.width = 340; frame.height = 240;
       const ctx = frame.getContext('2d');
       ctx.fillStyle = 'white'; ctx.fillRect(0, 0, frame.width, frame.height);
       ctx.fillStyle = 'black'; ctx.font = '36px ' + font; ctx.fillText(text, 25, 125);
       const price = quickPrice(frame, code);
       if (price && price.amount !== expected) throw Error(text + ' read as ' + price.amount);
       if (text === '15.000' && !price) throw Error('Missing clear price preview');
     }
   }
 }""")
 assert not errors,errors
 print('KENCUR layout locked at Rp4,480 with jitter, held through replacement, resumed and locked next tag, and manual multi-price selection passed.')
