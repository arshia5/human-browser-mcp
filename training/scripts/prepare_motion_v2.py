"""Prepare genuine new recorded mouse corpora and preregister fresh subject splits."""
from pathlib import Path
import sys,json
ROOT=Path(__file__).resolve().parents[1]; sys.path.insert(0,str(ROOT))
import numpy as np
import pandas as pd
from human_motion.data import split_groups
OUT=ROOT/'artifacts/research_v2'

def encode_bout(t,p):
 if len(t)<5: return None
 t,p=np.asarray(t,float),np.asarray(p,float)
 keep=np.r_[True,np.diff(t)>0]; t,p=t[keep],p[keep]
 if len(t)<5: return None
 duration=t[-1]-t[0]; delta=p[-1]-p[0]; distance=np.linalg.norm(delta)
 if not (.06<=duration<=5 and 20<=distance<=2000): return None
 along=delta/distance; across=np.array([-along[1],along[0]]); local=(p-p[0])@np.stack([along,across],axis=1)/distance
 u=np.linspace(0,1,64); curve=np.stack([np.interp(u,(t-t[0])/duration,local[:,j]) for j in range(2)],axis=1); curve[:,0]-=u
 return np.r_[curve[1:-1].ravel(),np.log(duration)].astype(np.float32),np.array([np.log(distance),*along],np.float32)

def shen():
 X=[]; C=[]; G=[]; stats={'sessions':0,'records':0,'drag_moves_excluded':0,'candidate_bouts':0,'accepted':0}
 dtype=[('x','<i4'),('y','<i4'),('code','<i4'),('t','<u4'),('pid','<u4')]
 for file in sorted((ROOT/'data/raw/shen').glob('*/*.ef')):
  a=np.frombuffer(file.read_bytes(),dtype=dtype); stats['sessions']+=1; stats['records']+=len(a); t=[]; p=[]; held=False
  def flush():
   stats['candidate_bouts']+=1; bout=encode_bout(t,p)
   if bout:
    x,c=bout; X.append(x); C.append(c); G.append('shen_'+file.parent.name); stats['accepted']+=1
   t.clear(); p.clear()
  for row in a:
   code=int(row['code']); tt=float(row['t'])/1000
   if code in [513,516,519]:
    if t and tt>t[-1] and tt-t[-1]<=.18:
     t.append(tt); p.append([row['x'],row['y']])
    flush(); held=True
   elif code in [514,517,520]: held=False
   elif code==512:
    if held: stats['drag_moves_excluded']+=1; continue
    if t and (tt<=t[-1] or tt-t[-1]>.18): flush()
    t.append(tt); p.append([row['x'],row['y']])
  flush()
 return np.asarray(X),np.asarray(C),np.asarray(G),stats

def eott():
 X=[]; C=[]; G=[]; stats={'participants':0,'selected_pointing_events':0,'candidate_bouts':0,'accepted':0}
 meta=pd.read_csv(ROOT/'data/raw/eott/participant_characteristics.csv'); device=dict(zip(meta['Participant Log ID'].astype(str),meta['Pointing Device']))
 devices=[]
 for file in sorted((ROOT/'data/raw/eott').glob('1*.json')):
  events=json.loads(file.read_text()); stats['participants']+=1; t=[]; p=[]; session=None
  def flush():
   stats['candidate_bouts']+=1; bout=encode_bout(t,p)
   if bout:
    x,c=bout; X.append(x); C.append(c); G.append('eott_'+file.stem); devices.append(device.get(file.stem,'unknown')); stats['accepted']+=1
   t.clear(); p.clear()
  for row in events:
   # Controlled pointing/calibration pages only; no reading, typing or instructions.
   if row.get('webpage') not in ['/study/fitts_law.htm','/study/dot_test.htm','/study/dot_test_final.htm']: continue
   if row.get('type') not in ['mousemove','mouseclick']: continue
   if 'clientX' not in row or 'clientY' not in row: continue
   stats['selected_pointing_events']+=1; tt=float(row['time'])/1000; this_session=row.get('sessionId')
   if t and (session!=this_session or tt<=t[-1] or tt-t[-1]>.18): flush()
   session=this_session; t.append(tt); p.append([row['clientX'],row['clientY']])
   if row.get('type')=='mouseclick': flush()
  flush()
 return np.asarray(X),np.asarray(C),np.asarray(G),np.asarray(devices),stats

if __name__=='__main__':
 # Fix participant assignments before processing trajectories/candidate fitting.
 manifests={}
 for source,users in [('shen',sorted(p.name for p in (ROOT/'data/raw/shen').iterdir() if p.is_dir())),('eott',sorted(p.stem for p in (ROOT/'data/raw/eott').glob('1*.json')))]:
  rng=np.random.default_rng(42); users=np.array(users); rng.shuffle(users); a=int(.7*len(users)); b=int(.85*len(users))
  manifests[source]={k:[source+'_'+u for u in part] for k,part in zip(['train','validation','fresh_test'],[users[:a],users[a:b],users[b:]])}
 (OUT/'new_corpus_subject_splits.json').write_text(json.dumps(manifests,indent=2))
 X,C,G,stats=shen(); np.savez_compressed(OUT/'shen_mouse.npz',X=X,C=C,groups=G); print('Shen',X.shape,stats,flush=True)
 X,C,G,devices,stats2=eott(); np.savez_compressed(OUT/'eott_mouse.npz',X=X,C=C,groups=G,devices=devices); print('EOTT',X.shape,stats2,flush=True)
 (OUT/'new_corpus_stats.json').write_text(json.dumps({'shen':stats,'eott':stats2},indent=2))
