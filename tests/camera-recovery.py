"""Exercise camera failures, interruptions and foreground recovery."""
import os
import sys
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH', '/usr/bin/chromium'),
                                 args=['--no-sandbox', '--autoplay-policy=no-user-gesture-required'])
    page = browser.new_page(viewport={'width': 390, 'height': 844}, ignore_https_errors=True,
                            service_workers='block')
    page.add_init_script("""window.calls = 0;
    window.visibility = hidden => {
      Object.defineProperty(document,'hidden',{configurable:true,value:hidden});
      document.dispatchEvent(new Event('visibilitychange'));
    };
    navigator.mediaDevices.getUserMedia = async () => {
      window.calls++;
      if (calls === 1) throw new DOMException('busy','NotReadableError');
      if (window.deny) throw new DOMException('denied','NotAllowedError');
      const canvas = document.createElement('canvas');
      canvas.width=540; canvas.height=960;
      const ctx=canvas.getContext('2d');
      const timer=setInterval(()=>{
        ctx.fillStyle='#eee';ctx.fillRect(0,0,540,960);
        ctx.font='bold 48px Arial';ctx.fillStyle='black';
        if(window.tag)ctx.fillText(tag,170,470);
        if(track.readyState==='ended')clearInterval(timer);
      },50);
      const stream=canvas.captureStream(15);
      const track=stream.getVideoTracks()[0];
      track.getCapabilities=()=>{throw Error('Unsupported autofocus')};
      window.track=track;
      return stream;
    }""")
    page.goto(sys.argv[1],wait_until='domcontentloaded')
    def live(count):
        page.wait_for_function("""n => {
          const v=document.querySelector('#preview');
          return calls===n && v.srcObject && v.readyState>=2 && !v.paused;
        }""",arg=count,timeout=9000)
    page.click('#scan')
    live(2)
    page.evaluate("track.stop();track.dispatchEvent(new Event('ended'))")
    live(3)
    for count in range(4, 7):
        page.evaluate("track.stop();track.dispatchEvent(new Event('ended'))")
        live(count)
    page.evaluate('visibility(true)')
    assert page.evaluate("track.readyState==='ended' && document.querySelector('#scanner').open")
    page.evaluate('visibility(false)')
    live(7)
    page.evaluate("window.tag='23.950'")
    page.wait_for_function("document.querySelector('#scan-status').textContent==='Locked · IDR 23,950'",timeout=10000)
    page.evaluate("track.stop();track.dispatchEvent(new Event('ended'))")
    live(8)
    page.evaluate('visibility(true);visibility(false)')
    live(9)
    assert page.locator('#scan-status').inner_text() == 'Locked · IDR 23,950'
    page.evaluate("window.tag=''")
    page.click('#next-tag')
    live(9)
    page.click('#scan-close')
    page.evaluate('window.deny=true')
    page.click('#scan')
    page.locator('#retry-camera').wait_for(timeout=4000)
    assert page.evaluate('calls===10')
    page.evaluate('window.deny=false')
    page.click('#retry-camera')
    live(11)
    page.evaluate("track.stop();track.dispatchEvent(new Event('ended'));document.querySelector('#scan-close').click()")
    page.wait_for_timeout(650)
    assert page.evaluate('calls===11')
    assert page.evaluate("track.readyState==='ended'")
    print('Busy camera, ended stream, background, locked return, denial and retry passed.')
    browser.close()
