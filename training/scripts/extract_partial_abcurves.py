"""Recover complete inner ZIP members from a still-downloading STORED outer ZIP.

Every saved session is independently matched to its published SHA-256. This does
not claim the incomplete outer collection itself has passed its checksum yet.
"""
from pathlib import Path
import json,struct,hashlib,zlib,zipfile
ROOT=Path(__file__).resolve().parents[1]; folder=ROOT/'data/raw/abcurves'; index=json.loads((folder/'inventory.json').read_text()); by_member={r['member']:r for r in index['sessions']}
splits=json.loads((folder/'subject_splits.json').read_text()); train=set(splits['train']); count=0
with (folder/'static-part01.zip').open('rb') as f:
 limit=(folder/'static-part01.zip').stat().st_size
 while f.tell()+30<=limit:
  h=f.read(30)
  if h[:4]!=b'PK\x03\x04': break
  v=struct.unpack('<4s5H3I2H',h); name=f.read(v[-2]).decode(); extra=f.read(v[-1]); length=v[7]
  if v[2]&8: raise ValueError('Streaming descriptor unsupported; wait for full ZIP')
  if f.tell()+length>limit: break
  r=by_member.get(name)
  if r is None or r['user_id'] not in train: f.seek(length,1); continue
  p=folder/(r['session_id']+'.zip')
  if p.exists(): f.seek(length,1); continue
  b=f.read(length)
  if v[3]==8: b=zlib.decompress(b,-15)
  elif v[3]!=0: raise ValueError('Unsupported compression')
  assert hashlib.sha256(b).hexdigest()==r['archive_sha256']; p.write_bytes(b); count+=1; print('Verified',p.name,len(b),flush=True)
  with zipfile.ZipFile(p) as z:
   print('members',[(i.filename,i.file_size) for i in z.infolist()],flush=True)
   for n in z.namelist():
    if n.endswith('manifest.json'): print('MANIFEST',z.read(n).decode()[:9000],flush=True)
  if count>=1: break
print('new sessions',count,flush=True)
