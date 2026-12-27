# Pocket Rates photo benchmark

One browser pass per real tag, with the source currency already selected. A pass succeeds only if the set of amounts offered is exactly the annotated selling price. An extra unit price or a previous price counts as wrong. No result counts as a miss. A worker timeout is reported separately.

## Reproduce

Run from the project root with Python, Chromium, curl, Playwright and PyArrow installed. Set CHROMIUM_PATH if Chromium isn't in /usr/bin. Serve this checkout on localhost in another terminal with `python -m http.server 4322 --bind 127.0.0.1`.

```sh
python tests/benchmark/fetch.py ../tagdata
python tests/benchmark/run.py ../tagdata ../before.jsonl --split all --revision 73d1015
python tests/benchmark/run.py ../tagdata ../after.jsonl --split all
python tests/benchmark/compare.py ../before.jsonl ../after.jsonl
```

The baseline option substitutes the reader, worker, context classifier and parser from Git. Both versions use the same checked-in models. For development omit --split to run only dev. The sample photos and Parquet download belong outside the site. No camera uploads, training or hosted inference are involved. The diagnostic runner logs OCR lines to help locate failures. This instrumentation is absent from the app.

## Sources and sampling

Open Prices contributors via [Open Food Facts](https://prices.openfoodfacts.org/). Source URLs, IDs, currencies, reference amounts and hashes are in tags.json. Images are fetched separately. Check [source terms](https://prices.openfoodfacts.org/terms) before reusing photographs or annotations.

* 192 crops from the [Open Food Facts validation archive](https://huggingface.co/datasets/openfoodfacts/price-tag-extraction), joined by image ID to the [Open Prices v2 reference cases](https://github.com/openfoodfacts/openfoodfacts-ai/blob/llm-evals-price-tags-ds-v2.0/llm-evals/llm_evals/tasks/prices/price_tag_extraction/dataset.yaml). The archive stores resized PNG data under source WebP identifiers. Hashes cover the archived bytes, not the original full-size links.
* Five real IDR photos from [Open Prices submissions](https://prices.openfoodfacts.org/api/v1/prices?currency=IDR&size=100). Non-price images, web shop screenshots and receipts were excluded. IDR amounts were transcribed from visible labels. Proof 113143 shows Rp 3500 despite a record of 4000. Proof 57318 shows 19.900. Tag 130636 shows the promotional 4.19 instead of the old 4.99.
* The 100 development photos include Italy, Spain, Germany, Norway, the US and three Indonesian photos. The 38 test photos include France, Japan, Sweden and two additional Indonesian examples. This tests unfamiliar layouts including chalkboards and tax-inclusive prices. The 59 fresh cases were drawn after freezing changes from additional German, Italian and Spanish products, excluding known matching barcodes. Similar store templates can recur. All 197 photo hashes are distinct. Both evaluation sets are now observed. Reserve new examples for future blind tests.

The runner scales the longest edge down to at most 860 pixels and measures the mobile WebAssembly reader after loading the model. This excludes camera startup, the fast preview worker, retries, tracking, confirmation and currency conversion. Timings on a shared desktop are noisy. They cannot predict iPhone latency, blinking or camera crashes. The set has no dedicated no-price images, so extra offers measure errors on real tags only. Use the separate camera scenario tests for stock codes, menus and live state changes.

## First comparison with 73d1015

| Photo set | Baseline exact | Updated exact |
|---|---:|---:|
| Development | 53/100 | 68/100 |
| Different layouts | 4/38 | 4/38 |
| Fresh products in similar stores | 32/59 | 44/59 |
| Total | 89/197 | 116/197 |

The two unseen sets together rose from 36/97 to 48/97. All baseline successes remained correct. IDR stayed at 4/5 across both versions. The updated reader returned no amount on 77 photos and a wrong or additional amount on four. Cases 125930 and 125956 include comparison prices, 118735 loses a decimal, and 87593 returns the old price. The baseline timed out on 118735 in the repeat run and read the wrong amount in the first run. Median worker time was 416 ms in the updated run and the 90th percentile was 1,239 ms. The runs overlapped other tests under varying CPU load, so they do not establish a speedup.
