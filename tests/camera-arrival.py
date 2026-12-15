"""Check delayed tag arrival and low-contrast IDR prices while full OCR loads."""
import asyncio
import os
import sys

from playwright.async_api import async_playwright


async def main(url):
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(
            executable_path=os.environ.get('CHROMIUM_PATH', '/usr/bin/chromium'),
            args=['--no-sandbox', '--autoplay-policy=no-user-gesture-required'])
        page = await browser.new_page(viewport={'width': 390, 'height': 844}, ignore_https_errors=True,
                                      service_workers='block')
        release = asyncio.Event()

        async def delay_engine(route):
            await release.wait()
            await route.continue_()

        await page.route('**/vendor/ocr/tesseract.js', delay_engine)
        await page.add_init_script("""navigator.mediaDevices.getUserMedia = async () => {
          const canvas = document.createElement('canvas');
          canvas.width = 540; canvas.height = 960;
          const pen = canvas.getContext('2d');
          function draw() {
            pen.fillStyle = '#eee'; pen.fillRect(0, 0, 540, 960);
            pen.fillStyle = '#999'; pen.font = 'bold 44px Arial';
            pen.fillText(window.tag || '', 190, 483);
          }
          draw(); setInterval(draw, 50);
          return canvas.captureStream(20);
        }""")
        await page.goto(url, wait_until='domcontentloaded')
        await page.click('#scan')
        await page.wait_for_function("document.querySelector('video').readyState >= 2")
        await page.wait_for_timeout(750)
        assert not await page.locator('#scan-results').inner_text()
        try:
            await page.evaluate("window.arrived = performance.now(); window.tag = '23.950'")
            await page.wait_for_function("""document.querySelector('#scan-results').textContent &&
                document.querySelector('#scan-status').textContent === 'Confirming IDR 23,950…'""",
                timeout=6000)
            print('Low-contrast tag appearance to preview (ms):',
                  await page.evaluate('Math.round(performance.now() - arrived)'), flush=True)
            await page.wait_for_function("document.querySelector('#scan-status').textContent === 'Locked · IDR 23,950'",
                                         timeout=5000)
            print('Neural lock without full OCR (ms):',
                  await page.evaluate('Math.round(performance.now() - arrived)'), flush=True)
            await page.evaluate("window.tag = ''")
            await page.click('#next-tag')
            await page.click('#preview', position={'x': 180, 'y': 320})
            await page.wait_for_timeout(1800)
            assert await page.locator('#scan-status').inner_text() == 'Reading this label…'
            await page.evaluate("window.tag = '23.950'")
            await page.wait_for_function("document.querySelector('#scan-results').textContent", timeout=6000)
            marker = await page.locator('.price-marker').bounding_box()
            video = await page.locator('#preview').bounding_box()
            scale = max(video['width'] / 540, video['height'] / 960)
            # Center of the rendered text in the original camera frame.
            x = video['x'] + video['width'] / 2 + (257 - 270) * scale
            y = video['y'] + video['height'] / 2 + (467 - 480) * scale
            assert marker['x'] <= x <= marker['x'] + marker['width']
            assert marker['y'] <= y <= marker['y'] + marker['height']
        finally:
            release.set()
        await page.wait_for_function("document.querySelector('#scan-status').textContent === 'Locked · IDR 23,950'",
                                     timeout=20000)
        await browser.close()


asyncio.run(main(sys.argv[1]))
