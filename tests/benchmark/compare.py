"""Compare two complete one-pass runs, rejecting incomplete datasets."""
import json, statistics, sys
from pathlib import Path

tags = json.loads(Path(__file__).with_name('tags.json').read_text())
def load(path):
    rows = [json.loads(line) for line in Path(path).read_text().splitlines()]
    by_id = {r['id']:r for r in rows}
    if len(rows)!=len(tags) or set(by_id)!={t['id'] for t in tags}:
        sys.exit('Need one result per fixture')
    return by_id

before, after = map(load,sys.argv[1:])
def outcome(t, rows):
    row = rows[t['id']]
    if row['code']!=t['code']:
        raise ValueError(t['id'])
    if row['amounts'] is None:
        return 'timeout'
    if not row['amounts']:
        return 'miss'
    return 'exact' if set(row['amounts'])=={t['amount']} else 'wrong'

for group in ['dev','test','fresh','IDR','all']:
    items=[t for t in tags if group in (t['split'],t['code'],'all')]
    print(group,len(items))
    for name,rows in [('before',before),('after',after)]:
        times=sorted(rows[t['id']]['ms'] for t in items)
        scores=[outcome(t,rows) for t in items]
        print(name,{k:scores.count(k) for k in ['exact','wrong','miss','timeout']},
              'median ms',statistics.median(times),'p90',times[(9*len(times)-1)//10])
    print('regressions', [t['id'] for t in items if outcome(t,before)=='exact' and outcome(t,after)!='exact'])
