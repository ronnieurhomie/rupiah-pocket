"""Run with the app URL and the original 5952px Juwiran menu JPEG.
Photo by Dani Safa Adi Nugraha via Wikimedia Commons (CC BY-SA):
https://commons.wikimedia.org/wiki/File:Kedai_jajanan_Burger_%26_Kebab_Donald_pada_saat_acara_Turnamen_sepak_bola_Satria_Muda_Cup-1_di_Lapangan_Juwiran.jpg
Times exclude model startup and UI tracking. No image leaves the browser.
"""
import os
import sys
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH', '/usr/bin/chromium'),
                                 args=['--no-sandbox'])
    page = browser.new_page(service_workers='block')
    page.route('**/sign.jpg', lambda route: route.fulfill(path=sys.argv[2]))
    page.goto(sys.argv[1], wait_until='domcontentloaded')
    page.evaluate("""async () => {
      window.reader = await import('./mobile-reader.js');
      reader.startMobileReader(true);
      window.photo = new Image();
      photo.src = '/sign.jpg';
      await photo.decode();
      if (photo.width !== 5952) throw Error('Expected original photo');
    }""")
    page.wait_for_function('reader.mobileAvailable()', timeout=60000)
    for scale, retry in [(1, False), (1, False), (1.45, True), (1.8, True), (2.2, True)]:
        result = page.evaluate("""async ([s,retry]) => {
          const canvas = document.createElement('canvas');
          canvas.width = 454;
          canvas.height = 860;
          canvas.getContext('2d').drawImage(photo,2490-484*s,2880-917*s,
            968*s,1834*s,0,0,454,860);
          const start = performance.now();
          const prices = await reader.readMobile(canvas, 'IDR', null, retry);
          return {ms: Math.round(performance.now()-start),
            rows: prices?.sort((a,b)=>a.y-b.y).map(p=>[p.amount, Math.round((p.y+p.bottom)/2)])};
        }""", [scale, retry])
        print(scale, retry, result, flush=True)
        assert [row[0] for row in result['rows']] == [10000, 13000, 16000]
        assert all(380 < row[1] < 510 for row in result['rows'])
    browser.close()
