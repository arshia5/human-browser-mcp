"""Progressively verify and prepare controlled pointing captures as ZIP downloads.

Each complete inner ZIP is checked against the published SHA. Unused sources
stay sealed. Consumed artifacts and journals/native blocks are independently
validated; upstream Windows semantic export is not claimed. Fresh test subjects
are encoded but are never evaluated or inspected during model selection.
"""
from pathlib import Path
import sys,json,struct,hashlib,zlib,time,zipfile,traceback
ROOT=Path(__file__).resolve().parents[1]; sys.path.insert(0,str(ROOT))
import numpy as np
from human_motion.abcurves_data import *
from scripts.prepare_motion_v2 import encode_bout
RAW=ROOT/'data/raw/abcurves'; OUT=ROOT/'artifacts/pointing_v3'; OUT.mkdir(parents=True,exist_ok=True)
index=json.loads((RAW/'inventory.json').read_text()); by_member={r['member']:r for r in index['sessions']}; by_id={r['session_id']:r for r in index['sessions']}
SPLITS=json.loads((RAW/'subject_splits.json').read_text())
(OUT/'preparation_protocol.json').write_text(json.dumps({'adapter':ADAPTER,'selection':'Successful click acquisition, technical_outcome none, observed movement before click; all target challenge types retained. No ratio or curvature filtering.',
 'duration_s':[.06,5],'distance_px':[20,2000],'samples':64,'native_camera_alignment_tolerance':'max(3 counts, 2% of recorded displacement)',
 'time_domain':'host observation QPC from CRC-verified native HID stream, aligned to event QPC; not firmware time',
 'source':'ABCurves static release v2.0.0, CC BY 4.0, Optima Manent','subject_splits':SPLITS},indent=2))

def recover_available():
 path=RAW/'static-part01.zip'; available=path.stat().st_size; added=[]
 with path.open('rb') as f:
  while f.tell()+30<=available:
   h=f.read(30)
   if h[:4]!=b'PK\x03\x04': break
   v=struct.unpack('<4s5H3I2H',h); name=f.read(v[-2]).decode(); f.read(v[-1]); length=v[7]
   if v[2]&8: raise ValueError('Outer streaming data descriptor unsupported')
   if f.tell()+length>available: break
   item=by_member.get(name)
   if item is None: f.seek(length,1); continue
   p=RAW/(item['session_id']+'.zip')
   if p.exists(): f.seek(length,1); added.append(p); continue
   b=f.read(length)
   if v[3]==8: b=zlib.decompress(b,-15)
   elif v[3]!=0: raise ValueError('Unexpected outer ZIP compression')
   if hashlib.sha256(b).hexdigest()!=item['archive_sha256']: raise ValueError('Recovered session archive hash mismatch')
   temp=p.with_suffix('.part'); temp.write_bytes(b); temp.replace(p); added.append(p)
 return added

def prepare_session(path,item):
 z,read=verified_artifacts(path,item['archive_sha256'])
 try:
  manifest=json.loads(read('manifest.json')); events=journals(read('gameplay/events.jsonl'))
  # Validate accompanying annotations used to establish uninterrupted source episodes.
  journals(read('gameplay/focus.jsonl')); journals(read('gameplay/pauses.jsonl')); journals(read('gameplay/presentation.jsonl'))
  reports,freq=native_reports(read('capture/mouse_reports.abcr2'))
  X=[]; C=[]; radii=[]; challenge=[]; ids=[]; stats={'events':len(events),'accepted':0,'nonclick_or_technical':0,'misalignment':0,'invalid_render':0,'bad_kinematics':0,'timestamp_quality':0}
  for e in events:
   if e['natural_outcome']!='hit_click' or e['technical_outcome']!='none' or e.get('presentation_interrupted'):
    stats['nonclick_or_technical']+=1; continue
   start,end=e['first_presented_qpc'],e['natural_resolution_qpc']; a,b=np.searchsorted(reports[:,1],[start,end])
   if b-a<5: stats['bad_kinematics']+=1; continue
   segment=reports[a:b]; dxdy=segment[:,2:4]
   expected=np.array([e['final_camera']['x_counts']-e['presentation_camera']['x_counts'],-(e['final_camera']['y_counts']-e['presentation_camera']['y_counts'])])
   delta=dxdy.sum(0)
   if np.linalg.norm(delta-expected)>max(3,.02*np.linalg.norm(expected)):
    stats['misalignment']+=1; continue
   if (segment[:,5]&1).any(): stats['timestamp_quality']+=1; continue
   render=e.get('render_evidence',{})
   if render.get('transform_revision')!='linear-countspace-v1': stats['invalid_render']+=1; continue
   sx,sy=render.get('pixels_per_count_x',0),render.get('pixels_per_count_y',0)
   if not (sx>0 and sy>0): stats['invalid_render']+=1; continue
   moving=np.flatnonzero((dxdy!=0).any(axis=1))
   if len(moving)<4: stats['bad_kinematics']+=1; continue
   first=moving[0]
   # Exclude initial reaction latency; retain within-movement pauses.
   segment=segment[first:]; dxdy=dxdy[first:]
   times=(segment[:,1]-segment[0,1])/freq
   # Group same-observation timestamps (multiple native reports per host receipt).
   unique=np.r_[True,np.diff(times)>0]; begins=np.flatnonzero(unique); t=times[begins]; increments=np.add.reduceat(dxdy,begins,axis=0)*np.array([sx,sy])
   positions=np.cumsum(increments,axis=0)
   # Source initial position is before the first decoded nonzero delta.
   # Use a 1 ms pre-delta bin, matching the source interchange convention.
   t=np.r_[0,t+.001]; positions=np.vstack([np.zeros(2),positions])
   bout=encode_bout(t,positions)
   if bout is None:
    stats['bad_kinematics']+=1; continue
   x,c=bout; X.append(x); C.append(c); radii.append(float(e['target_radius_counts']*sx)); challenge.append(e['realized_target']['challenge_id']); ids.append(e['event_id']); stats['accepted']+=1
  out=OUT/(item['session_id']+'.npz')
  np.savez_compressed(out,X=np.asarray(X,np.float32).reshape(-1,125),C=np.asarray(C,np.float32).reshape(-1,3),groups=np.array([item['user_id']]*len(X)),radii=np.array(radii),challenge=np.array(challenge),event_ids=np.array(ids))
  return {'source_archive_sha256':item['archive_sha256'],'user':item['user_id'],'stats':stats,'native_reports':len(reports),'freq':freq,'prepared':str(out),'adapter':ADAPTER}
 finally: z.close()

if __name__=='__main__':
 state_path=OUT/'preparation_state.json'; state=json.loads(state_path.read_text()) if state_path.exists() else {'sessions':{},'quarantined':{}}
 watch='--watch' in sys.argv
 while True:
  paths=recover_available()
  for path in paths:
   sid=path.stem
   if sid in state['sessions'] or sid in state['quarantined']: continue
   started=time.time()
   try:
    result=prepare_session(path,by_id[sid]); state['sessions'][sid]=result
    print('PREPARED',sid,result['stats'],'seconds',round(time.time()-started,2),flush=True)
   except Exception as e:
    state['quarantined'][sid]={'error':repr(e),'archive_sha256':by_id[sid]['archive_sha256']}; print('QUARANTINED',sid,repr(e),flush=True)
   temp=state_path.with_suffix('.part'); temp.write_text(json.dumps(state,indent=2)); temp.replace(state_path)
  done=len(state['sessions'])+len(state['quarantined'])
  print('PROGRESS',done,'/',len(index['sessions']),'download_bytes',(RAW/'static-part01.zip').stat().st_size,flush=True)
  if done==len(index['sessions']) or not watch: break
  time.sleep(20)
