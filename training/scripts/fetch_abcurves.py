"""Verified, resumable access to CC BY 4.0 pointing sessions."""
from pathlib import Path
import sys,json,hashlib,zipfile
import numpy as np
from remotezip import RemoteZip
ROOT=Path(__file__).resolve().parents[1]; out=ROOT/'data/raw/abcurves'; out.mkdir(exist_ok=True,parents=True)
index=json.loads((out/'inventory.json').read_text()); sessions=index['sessions']; users=np.array(sorted({r['user_id'] for r in sessions})); np.random.default_rng(42).shuffle(users); a=int(.7*len(users)); b=int(.85*len(users))
splits={k:list(v) for k,v in zip(['train','validation','fresh_test'],[users[:a],users[a:b],users[b:]])}
(out/'subject_splits.json').write_text(json.dumps(splits,indent=2))
selected=[r for r in sessions if r['user_id'] in splits['train']]
if '--all' in sys.argv: selected=sessions
else: selected=sorted(selected,key=lambda r:r['bytes'])[:1]
url='https://github.com/optima-manent/ABCurves/releases/download/v2.0.0/abcurves-static-captures-2.0.0-part01.zip'
with RemoteZip(url,timeout=90,support_suffix_range=False) as z:
 for i,r in enumerate(selected):
  p=out/(r['session_id']+'.zip')
  if not p.exists():
   data=z.read(r['member']); assert hashlib.sha256(data).hexdigest()==r['archive_sha256']
   p.write_bytes(data)
  else: assert hashlib.sha256(p.read_bytes()).hexdigest()==r['archive_sha256']
  print(i+1,len(selected),p.name,p.stat().st_size,flush=True)
  if len(selected)==1:
   with zipfile.ZipFile(p) as inner:
    print([(n.filename,n.file_size) for n in inner.infolist()],flush=True)
    for n in inner.namelist():
     if n.endswith('manifest.json'): print(inner.read(n).decode()[:7000],flush=True)
print('DONE',flush=True)
