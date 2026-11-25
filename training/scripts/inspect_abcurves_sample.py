from pathlib import Path
import sys,json,time
ROOT=Path(__file__).resolve().parents[1]; sys.path.insert(0,str(ROOT))
from human_motion.abcurves_data import *
from collections import Counter
folder=ROOT/'data/raw/abcurves'; index=json.loads((folder/'inventory.json').read_text()); by_id={r['session_id']:r for r in index['sessions']}
p=sorted(folder.glob('s-*.zip'))[0]; start=time.time(); z,read=verified_artifacts(p,by_id[p.stem]['archive_sha256'])
reports,freq=native_reports(read('capture/mouse_reports.abcr2')); print('Reports',reports.shape,'freq',freq,'seconds',time.time()-start,flush=True)
events=journals(read('gameplay/events.jsonl')); print('Events',len(events),'outcomes',Counter(r['natural_outcome'] for r in events),'tech',Counter(r['technical_outcome'] for r in events),flush=True)
print('QPC/time span',reports[0,:2],reports[-1,:2],flush=True)
for e in events[:8]:
 start=e['first_presented_qpc']; end=e['natural_resolution_qpc']; a,b=np.searchsorted(reports[:,1],[start,end]); delta=reports[a:b,2:4].sum(0); camera=np.array([e['final_camera']['x_counts']-e['presentation_camera']['x_counts'],-(e['final_camera']['y_counts']-e['presentation_camera']['y_counts'])]); print('event',e['event_id'],'seconds',(end-start)/freq,'count',b-a,'native',delta,'camera',camera,'diff',np.linalg.norm(delta-camera),flush=True)
z.close()
