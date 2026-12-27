"""Compare selected regions on full test images in the actual browser worker."""
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright
from train import DATA, HERE, load

# Amounts correspond to the positive regions in labels.json in order.
AMOUNTS = {
    "597": [23900, 47900],
    "919": [15000, 15000],
    "1308": [14500, 14000, 13500, 13000, 12500, 12000],
    "id57318": [19900],
    "id125706": [15000],
    "701": [23000, 27000, 26000, 24000, 24000, 25000, 25000, 25000, 25000,
            13000, 13000, 15000, 17500, 15000, 15000, 15000, 20000, 22000],
    "619": [35000, 58000, 58000, 69000, 62000, 69000, 119000, 158000, 188000],
}

folder = Path(sys.argv[1]).resolve()
url = sys.argv[2]
worker = Path(sys.argv[3]) if len(sys.argv) > 3 else HERE.parents[1] / "mobile-worker.js"
source = worker.read_text()
marker = "  if (!boxes.length) return [];"
assert marker in source
source = source.replace(marker, """
  const centers = list => list.map(b => [b.cx/scale/image.width, b.cy/scale/image.height]);
  self.trace = {selected: centers(boxes), all: centers(candidates)};
  if (!boxes.length) return [];
""")


source = source.replace("self.postMessage({prices: await recognize(data.image, data.code, data.retry)});", """
    {
      const start = performance.now();
      const first = await recognize(data.image, data.code, false);
      const before = self.trace;
      const middle = performance.now();
      const retry = await recognize(data.image, data.code, true);
      self.postMessage({before, after:self.trace, first, retry,
        width:data.image.width, height:data.image.height,
        firstMs:middle-start, retryMs:performance.now()-middle});
    }
""")


def hits(row, centers):
    width, height = row["size"]
    return sum(any(x <= u*width <= x+w and y <= v*height <= y+h for u, v in centers)
               for x, y, w, h, label in row["boxes"] if label)


def exact(row, result, passes):
    # Ignore unlabeled locations. Count a region once across repeated reads.
    boxes = [box for box in row["boxes"] if box[-1]]
    sx = row["size"][0] / result["width"]
    sy = row["size"][1] / result["height"]
    correct, wrong = set(), set()
    for index, (box, amount) in enumerate(zip(boxes, AMOUNTS[row["id"]], strict=True)):
        x, y, w, h, _ = box
        for key in passes:
            for price in result[key]:
                u = sx * (price["x"] + price["right"]) / 2
                v = sy * (price["y"] + price["bottom"]) / 2
                if x <= u <= x+w and y <= v <= y+h:
                    (correct if amount == price["amount"] else wrong).add(index)
    return len(correct), len(wrong)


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
    print("image labeled proposed_first proposed_retry proposed_union selected_first selected_retry selected_union exact_first exact_union wrong_union first_ms retry_ms")
    totals = [0]*10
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
        assert "after" in result, result
        metrics = [sum(b[-1] for b in row["boxes"])]
        for key in ("all", "selected"):
            a, b = result["before"][key], result["after"][key]
            if key == "selected":
                assert max(len(a), len(b)) <= 6
            metrics.extend(hits(row, centers) for centers in (a, b, a+b))
        metrics.append(exact(row, result, ["first"])[0])
        metrics.extend(exact(row, result, ["first", "retry"]))
        totals = [a+b for a,b in zip(totals, metrics)]
        print(row["id"], *metrics, round(result["firstMs"]), round(result["retryMs"]))
        print("  OCR first/retry", *([p["amount"] for p in result[k]] for k in ("first", "retry")))
        if len(sys.argv) == 3:
            if row["id"] == "1308":
                for key in ("first", "retry"):
                    amounts = [price["amount"] for price in result[key]]
                    assert 12000 in amounts and 2000 not in amounts, amounts
            if row["id"] == "619":
                assert metrics[8] >= 2 and metrics[9] == 0, metrics
    print("Total", *totals)
    browser.close()
