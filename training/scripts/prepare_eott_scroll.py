from pathlib import Path
import sys,json
ROOT=Path(__file__).resolve().parents[1]; sys.path.insert(0,str(ROOT))
import numpy as np
from collections import defaultdict
folder=ROOT/'data/raw/eott'; X=[]; C=[]; G=[]; stats={'scroll_events':0,'bouts':0,'accepted':0}
for file in sorted(folder.glob('1*.json')):
 sessions=defaultdict(list)
 for row in json.loads(file.read_text()):
  if row.get('type')=='scrollEvent' and 'scrollY' in row:
   sessions[row.get('sessionId','unknown')].append((float(row['time'])/1000,float(row['scrollY'])))
   stats['scroll_events']+=1
 for session,records in sessions.items():
  a=np.asarray(records); a=a[np.r_[True,np.diff(a[:,0])>0]]
  if len(a)<5: continue
  signs=np.sign(np.diff(a[:,1])); cuts=np.flatnonzero((np.diff(a[:,0])>.25)|np.r_[False,signs[1:]!=signs[:-1]])+1
  for b in np.split(a,cuts):
   stats['bouts']+=1
   if len(b)<5: continue
   T=b[-1,0]-b[0,0]; delta=b[-1,1]-b[0,1]
   if not .06<=T<=5 or not 10<=abs(delta)<=6000: continue
   u=np.linspace(0,1,64); curve=np.interp(u,(b[:,0]-b[0,0])/T,(b[:,1]-b[0,1])/delta)
   w=np.maximum(np.diff(curve),1e-6); w/=w.sum(); logits=np.log(w); logits-=logits.mean()
   X.append(np.r_[logits,np.log(T)]); C.append([np.log(abs(delta)),np.sign(delta)]); G.append('eott_'+file.stem); stats['accepted']+=1
out=ROOT/'artifacts/research_v2'; np.savez_compressed(out/'eott_scroll.npz',X=np.asarray(X,np.float32),C=np.asarray(C,np.float32),groups=np.array(G)); (out/'eott_scroll_stats.json').write_text(json.dumps(stats,indent=2)); print(stats)
