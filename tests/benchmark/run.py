"""Benchmark one pass through the browser's mobile OCR worker on local photos."""
import argparse, hashlib, json, os, statistics, subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser()
parser.add_argument('photos', type=Path)
parser.add_argument('results', type=Path)
parser.add_argument('--split', choices=['dev','test','fresh','all'], default='dev')
parser.add_argument('--url', default='http://localhost:4322/')
parser.add_argument('--revision', help='Load reader scripts from a local Git revision')
args = parser.parse_args()
tags = json.loads(Path(__file__).with_name('tags.json').read_text())
tags = [t for t in tags if args.split in ('all',t['split'])]
with sync_playwright() as pw, args.results.open('w') as out:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    page = browser.new_page(service_workers='block')
    page.route('https://**', lambda route: route.abort())
    page.route('**/fixture/*', lambda route: route.fulfill(path=args.photos / route.request.url.split('/')[-1]))
    for name in ('mobile-worker.js','price-context.js','prices.js','mobile-reader.js'):
        src = subprocess.check_output(['git','show',args.revision+':'+name],text=True) if args.revision else Path(name).read_text()
        if name=='mobile-worker.js':
            src=src.replace('output.dispose();','output.dispose(); console.log(JSON.stringify([line.text,Math.round(line.confidence),...[line.x,line.y,line.right,line.bottom].map(Math.round)]));')
        page.route('**/'+name, lambda route,*,src=src:route.fulfill(body=src,content_type='application/javascript'))
    page.goto(args.url,wait_until='domcontentloaded')
    page.evaluate("""async()=>{window.reader=await import('./mobile-reader.js');reader.startMobileReader(true)}""")
    page.wait_for_function('reader.mobileAvailable()',timeout=90000)
    logs=[]
    page.on('console',lambda m:logs.append(json.loads(m.text)) if m.text.startswith('["') else None)
    results=[]
    for t in tags:
        assert hashlib.sha256((args.photos/t['file']).read_bytes()).hexdigest()==t['sha256']
        logs.clear()
        result=page.evaluate("""async ({file,code})=>{
          const im=new Image(); im.src='/fixture/'+file; await im.decode();
          const c=document.createElement('canvas'), scale=Math.min(1,860/Math.max(im.width,im.height));
          c.width=Math.round(im.width*scale);c.height=Math.round(im.height*scale);
          c.getContext('2d').drawImage(im,0,0,c.width,c.height);
          const start=performance.now(), prices=await reader.readMobile(c,code);
          return {ms:Math.round(performance.now()-start),amounts:prices?.map(p=>p.amount)??null};
        }""",t)
        if result['amounts'] is None:
            page.evaluate('reader.startMobileReader(true)')
            page.wait_for_function('reader.mobileAvailable()',timeout=90000)
        amounts=set(result['amounts'] or [])
        row=dict(id=t['id'],code=t['code'],expected=t['amount'],lines=logs.copy(),**result,
                 exact=amounts=={t['amount']},extra=bool(amounts-{t['amount']}))
        print(json.dumps(row),file=out,flush=True)
        results.append(row)
    print(len(results),'exact',sum(r['exact'] for r in results),'wrong or extra',sum(r['extra'] for r in results),
          'median ms',statistics.median(r['ms'] for r in results))
    browser.close()
