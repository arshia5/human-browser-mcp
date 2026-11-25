"""Independent Aalto evaluation participants, excluded from every earlier cache."""
from pathlib import Path
import sys,json,hashlib,threading,struct,zlib,concurrent.futures
ROOT=Path(__file__).resolve().parents[1]; sys.path.insert(0,str(ROOT))
import numpy as np
import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry
from remotezip import RemoteZip
from human_motion.data import AALTO_URL
OUT=ROOT/'data/raw/aalto_fresh'; OUT.mkdir(parents=True,exist_ok=True)
manifest_path=OUT/'manifest.json'; users=300
excluded={p.name for p in (ROOT/'data/raw/aalto').glob('*_keystrokes.txt')}
with RemoteZip(AALTO_URL,timeout=90) as z:
 names=sorted(n for n in z.namelist() if n.endswith('_keystrokes.txt') and Path(n).name not in excluded); np.random.default_rng(2026).shuffle(names); infos=[z.getinfo(n) for n in names[:users]]
(OUT/'selection.json').write_text(json.dumps({'seed':2026,'excluded_files':sorted(excluded),'selected':[Path(i.filename).name for i in infos],'role':'Fresh evaluation only, never training or selection'},indent=2))
local=threading.local()
def fetch(info):
 p=OUT/Path(info.filename).name
 if p.exists() and p.stat().st_size==info.file_size and zlib.crc32(p.read_bytes())==info.CRC: return p
 if not hasattr(local,'s'):
  local.s=requests.Session(); local.s.mount('https://',HTTPAdapter(max_retries=Retry(total=4,backoff_factor=.5,status_forcelist=[429,500,502,503,504])))
 off=info.header_offset; end=off+30+len(info.filename.encode())+4096+info.compress_size
 r=local.s.get(AALTO_URL,headers={'Range':f'bytes={off}-{end}'},timeout=60); r.raise_for_status()
 if r.status_code!=206 or not r.headers.get('Content-Range','').startswith(f'bytes {off}-'): raise ValueError('Source range request not honored')
 b=r.content; h=struct.unpack_from('<4s5H3I2H',b); start=30+h[-2]+h[-1]; raw=b[start:start+info.compress_size]; data=zlib.decompress(raw,-15) if info.compress_type==8 else raw
 if len(data)!=info.file_size or zlib.crc32(data)!=info.CRC: raise ValueError('Member CRC mismatch')
 tmp=p.with_suffix('.part'); tmp.write_bytes(data); tmp.replace(p); return p
with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
 futures=[pool.submit(fetch,info) for info in infos]
 for i,f in enumerate(concurrent.futures.as_completed(futures),1):
  f.result()
  if i%50==0: print('Fresh typing users',i,'/',users,flush=True)
manifest=[{'file':Path(info.filename).name,'bytes':info.file_size,'CRC':info.CRC,'sha256':hashlib.sha256((OUT/Path(info.filename).name).read_bytes()).hexdigest()} for info in infos]
manifest_path.write_text(json.dumps(manifest,indent=2)); print('FRESH TYPING DATA READY',flush=True)
