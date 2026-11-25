"""Fetch only EOTT event logs and participant metadata; no face/video data."""
from pathlib import Path
import json,hashlib
from remotezip import RemoteZip
ROOT=Path(__file__).resolve().parents[1]; out=ROOT/'data/raw/eott'; out.mkdir(parents=True,exist_ok=True)
url='https://webgazer.cs.brown.edu/data/WebGazerETRA2018Dataset_Release20180420.zip'
manifest=[]
with RemoteZip(url,timeout=90) as z:
 names=[n for n in z.namelist() if (n.endswith('.json') and '/P_' in n and Path(n).stem.isdigit()) or n.endswith('participant_characteristics.csv')]
 print('Event log/metadata members:',len(names),flush=True)
 for i,n in enumerate(names):
  p=out/Path(n).name
  if not p.exists():
   data=z.read(n); p.write_bytes(data)
  manifest.append({'archive_path':n,'local_file':p.name,'size':p.stat().st_size,'sha256':hashlib.sha256(p.read_bytes()).hexdigest()})
  print(i+1,p.name,p.stat().st_size,flush=True)
(out/'manifest.json').write_text(json.dumps(manifest,indent=2))
print('DONE',flush=True)
