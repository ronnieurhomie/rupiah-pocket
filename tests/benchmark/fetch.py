"""Recreate the photo cache outside the site. Requires pyarrow."""
import hashlib, json, subprocess, sys
from pathlib import Path
import pyarrow.parquet as pq

folder = Path(sys.argv[1]).resolve()
if folder.is_relative_to(Path(__file__).resolve().parents[2]):
    sys.exit('Use a directory outside the published site')
folder.mkdir(parents=True, exist_ok=True)
tags = json.loads(Path(__file__).with_name('tags.json').read_text())

def download(url, path, digest):
    if not path.exists():
        temp = path.with_suffix('.part')
        subprocess.run(['curl','-fLsS','--retry','3',url,'-o',str(temp)],check=True)
        if hashlib.sha256(temp.read_bytes()).hexdigest() != digest:
            sys.exit('Unexpected response for '+url)
        temp.replace(path)
    if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
        sys.exit('Checksum mismatch for '+str(path))

archive = folder / 'validation.parquet'
download('https://huggingface.co/datasets/openfoodfacts/price-tag-extraction/resolve/main/data/val-00000-of-00001.parquet',
         archive, 'a4515da9ce6afbfd3522aabf81f2afb4cb43a879efc38e9a3e54ee06aee8d935')
images = {r['image_id']:r['image']['bytes'] for r in pq.read_table(archive,columns=['image_id','image']).to_pylist()}
for t in tags:
    path = folder/t['file']
    if t['code']=='IDR':
        download(t['url'],path,t['sha256'])
    else:
        data = images[t['id']]
        if hashlib.sha256(data).hexdigest()!=t['sha256']:
            sys.exit('Unexpected image '+t['id'])
        path.write_bytes(data)
print('Verified',len(tags),'photos')
