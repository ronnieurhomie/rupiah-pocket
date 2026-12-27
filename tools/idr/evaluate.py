"""Compare selected regions on full test images in the actual browser worker."""
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright
from train import DATA, HERE, load

folder = Path(sys.argv[1]).resolve()
url = sys.argv[2]
source = (HERE.parents[1] / "mobile-worker.js").read_text()
marker = "  const boxes = selectLines(candidates, code, image, scale, retry);"
assert marker in source
source = source.replace(marker, """
  const before = selectLines(candidates, code, image, scale, false);
  const start = performance.now();
  const boxes = selectLines(candidates, code, image, scale, retry);
  const ms = performance.now() - start;
  const centers = list => list.map(b => [b.cx/scale/image.width, b.cy/scale/image.height]);
  self.trace = {before: centers(before), after: centers(boxes), all: centers(candidates), ms};
""")


source = source.replace("self.postMessage({prices: await recognize(data.image, data.code, data.retry)});", """
    {
      const first = await recognize(data.image, data.code, false);
      const retry = await recognize(data.image, data.code, true);
      self.postMessage({prices: self.trace, first, retry});
    }
""")


def hits(row, centers):
    width, height = row["size"]
    return sum(any(x <= u*width <= x+w and y <= v*height <= y+h for u, v in centers)
               for x, y, w, h, label in row["boxes"] if label)


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path="/usr/bin/chromium", args=["--no-sandbox"])
    page = browser.new_page(service_workers="block")
    page.route("**/mobile-worker.js", lambda r: r.fulfill(body=source, content_type="application/javascript"))
    page.route("**/fixture/*", lambda r: r.fulfill(path=folder / r.request.url.split("/")[-1]))
    page.goto(url, wait_until="domcontentloaded")
    ready = page.evaluate("""async () => {
      const w = new Worker('/mobile-worker.js',{type:'module'});
      window.send = d => new Promise((resolve,reject) => {
        w.onmessage = e => resolve(e.data);
        w.onerror = e => reject(Error(e.message));
        w.postMessage(d);
      });
      return send({lowMemory:true});
    }""")
    assert ready.get("ready"), ready
    print("image labeled proposed first retry combined selection_ms")
    for row in DATA:
        if row["split"] != "test":
            continue
        load(row, folder)
        result = page.evaluate("""async id => {
          const img = new Image();
          img.src = '/fixture/'+id+'.jpg';
          await img.decode();
          const c = document.createElement('canvas');
          const s = Math.min(1,860/Math.max(img.width,img.height));
          c.width = Math.round(img.width*s);
          c.height = Math.round(img.height*s);
          const g = c.getContext('2d');
          g.drawImage(img,0,0,c.width,c.height);
          return send({image:g.getImageData(0,0,c.width,c.height),code:'IDR',retry:true});
        }""", row["id"])
        assert "prices" in result, result
        stats = result["prices"]
        assert len(stats["after"]) <= 6
        print(row["id"], sum(b[-1] for b in row["boxes"]),
              *(hits(row, stats[k]) for k in ("all","before","after")), hits(row, stats["before"]+stats["after"]), round(stats["ms"], 2))
        print("  OCR first/retry", *([p["amount"] for p in result[k]] for k in ("first", "retry")))
    browser.close()
