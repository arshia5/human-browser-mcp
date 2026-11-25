"""Deterministic bounded sample: two complete sessions per participant."""
from pathlib import Path
from collections import defaultdict
import json,hashlib
from remotezip import RemoteZip
ROOT=Path(__file__).resolve().parents[1]; out=ROOT/'data/raw/shen'; out.mkdir(parents=True,exist_ok=True)
url='https://ndownloader.figshare.com/files/9782986'
manifest=[]
with RemoteZip(url,timeout=90) as z:
 users=defaultdict(list)
 for n in z.namelist():
  if n.endswith('.ef'): users[Path(n).parent.name].append(n)
 for user in sorted(users):
  for n in sorted(users[user])[:2]:
   p=out/user/Path(n).name; p.parent.mkdir(exist_ok=True)
   if not p.exists(): p.write_bytes(z.read(n))
   manifest.append({'archive_path':n,'file':str(p.relative_to(out)),'bytes':p.stat().st_size,'sha256':hashlib.sha256(p.read_bytes()).hexdigest()})
   print(user,p.name,p.stat().st_size,flush=True)
(out/'manifest.json').write_text(json.dumps(manifest,indent=2)); print('DONE',len(users),'participants',flush=True)
