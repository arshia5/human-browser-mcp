"""Stream the public static collection and verify its published SHA-256."""
from pathlib import Path
import hashlib,urllib.request,json,time
ROOT=Path(__file__).resolve().parents[1]; OUT=ROOT/'data/raw/abcurves'; OUT.mkdir(parents=True,exist_ok=True)
BASE='https://github.com/optima-manent/ABCurves/releases/download/v2.0.0/'
FILES={'static-part01.zip':('abcurves-static-captures-2.0.0-part01.zip','a5a4b5214f82503bbd1dedf250e1983d6b6dbf9a07ca10d20c7985f0603dbfa0'),
       'inventory.json':('abcurves-static-captures-2.0.0-inventory.json','bb545ef4edf64dc9e4c2cf711d8d643a2dcf312c6d3ad7ac99968665759af45d')}
for local,(remote,sha) in FILES.items():
 p=OUT/local
 if p.exists():
  with p.open('rb') as f: good=hashlib.file_digest(f,'sha256').hexdigest()==sha
  if good: print('Verified cache',p,flush=True); continue
 tmp=p.with_suffix('.download'); print('Downloading',remote,'(GitHub asset server did not support the tested range requests)',flush=True)
 with urllib.request.urlopen(BASE+remote,timeout=120) as response,tmp.open('wb') as f:
  total=0; last=0
  while chunk:=response.read(1024*1024):
   f.write(chunk); total+=len(chunk)
   if total-last>=100*1024*1024: print(round(total/1024**2),'MiB',flush=True); last=total
 with tmp.open('rb') as f: actual=hashlib.file_digest(f,'sha256').hexdigest()
 if actual!=sha: raise ValueError('Published collection checksum mismatch; verified original is not replaced')
 tmp.replace(p); print('Verified',p,flush=True)
