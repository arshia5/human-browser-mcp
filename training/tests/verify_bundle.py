"""Operational checks of generated schedules, including edge cases and real latency."""
from pathlib import Path
import sys,json,time,resource,platform,hashlib
ROOT=Path(__file__).resolve().parents[1]; sys.path.insert(0,str(ROOT))
import numpy as np
from human_motion.runtime import InteractionModels
bundle=ROOT/'artifacts/usable_models'; start=time.perf_counter(); models=InteractionModels(bundle,_allow_candidate=True); load_ms=(time.perf_counter()-start)*1000
rng=np.random.default_rng(123); latencies=[]; constrained=0; minimum_scale=1.; mouse_count=0
cases=[((0,0),(1919,1079)),((1919,1079),(0,0)),((0,500),(1919,500)),((500,0),(500,1079)),((1,1),(2,2)),((1918,1078),(1919,1079)),((20,30),(20,30))]
cases.extend([(tuple(rng.uniform([0,0],[1919,1079])),tuple(rng.uniform([0,0],[1919,1079]))) for _ in range(500)])
for i,(a,b) in enumerate(cases):
 start=time.perf_counter(); p,m=models.mouse(a,b,seed=i,screen_size=(1920,1080),return_metadata=True); latencies.append((time.perf_counter()-start)*1000); mouse_count+=1
 assert np.isfinite(p).all(); np.testing.assert_allclose(p[0,1:],a,atol=1e-9); np.testing.assert_allclose(p[-1,1:],b,atol=1e-9)
 assert ((p[:,1]>=-1e-9)&(p[:,1]<=1919+1e-9)&(p[:,2]>=-1e-9)&(p[:,2]<=1079+1e-9)).all()
 assert len(p)==1 or (np.diff(p[:,0])>0).all()
 constrained+=m['bounds_constrained']; minimum_scale=min(minimum_scale,m.get('residual_scale',1.))
a=models.mouse((200,300),(900,650),seed=42); b=models.mouse((200,300),(900,650),seed=42); np.testing.assert_array_equal(a,b)
c=models.mouse((200,300),(900,650),seed=43); assert a.shape!=c.shape or not np.array_equal(a,c)
scroll_count=0; long_scroll_bouts={}
for amount in [0,1,-1,10,-10,800,-800,5000,-5000,12000,-12000,100000]:
 p,m=models.scroll(amount,seed=42,return_metadata=True); scroll_count+=1
 assert np.isfinite(p).all(); np.testing.assert_allclose(p[-1,1],amount,rtol=1e-12,atol=1e-9)
 if len(p)>1:
  assert (np.diff(p[:,0])>0).all()
  assert (np.diff(p[:,1])*np.sign(amount)>=-1e-8).all()
  np.testing.assert_allclose(p[:,2],np.gradient(p[:,1],p[:,0]),rtol=1e-12,atol=1e-9)
  np.testing.assert_allclose(p[:,3],np.gradient(p[:,2],p[:,0]),rtol=1e-12,atol=1e-9)
 long_scroll_bouts[str(amount)]=m['bout_count']
for direction in ['up','down','left','right']:
 p,m=models.scroll(800,direction=direction,seed=100,return_metadata=True)
 np.testing.assert_allclose(p[-1,1],-800 if direction in ['up','left'] else 800)
 if direction in ['left','right']: assert m['horizontal_transfer_unvalidated']
for text in ['', 'A', 'Hello, world!', ''.join(chr(i) for i in range(32,127)),('This is a long typing schedule, with spaces and punctuation. ')*200]:
 d=models.typing(text,seed=42); assert len(d)==len(text) and np.isfinite(d).all()
 if len(d): assert d[0]==0 and (d[1:]>=.005-1e-12).all() and (d[1:]<=10+1e-12).all()
 np.testing.assert_array_equal(d,models.typing(text,seed=42))
try: models.typing('Unsupported \u4e2d\u6587',seed=42)
except ValueError: pass
else: raise AssertionError('Unsupported Unicode must be explicit')
for callback in [lambda:models.mouse((np.nan,0),(20,20)),lambda:models.mouse((-1,0),(20,20),screen_size=(1920,1080)),lambda:models.scroll(float('inf')),lambda:models.scroll(-5,direction='up')]:
 try: callback()
 except ValueError: pass
 else: raise AssertionError('Invalid parameters did not fail clearly')
maxrss=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss; peak_mib=maxrss/(1024**2 if platform.system()=='Darwin' else 1024)
report={'mouse_cases':mouse_count,'scroll_cases':scroll_count,'checks_passed':True,'mouse_latency_ms':{'p50':float(np.quantile(latencies,.5)),'p95':float(np.quantile(latencies,.95)),'max':max(latencies)},'mouse_latency_p95_under_50ms':bool(np.quantile(latencies,.95)<50),
'load_ms':load_ms,'peak_process_memory_MiB':peak_mib,'bounded_projection_count':constrained,'minimum_bound_residual_scale':minimum_scale,'long_scroll_bouts':long_scroll_bouts,
'reproducibility':'Identical seed produces identical schedules; different seeds produce different schedules','typing_scope':'Printable ASCII, including every supported character and a >10000-character stress sequence','clock':'time.perf_counter, actual CPU runtime'}
assert report['mouse_latency_p95_under_50ms']
(bundle/'runtime_checks.json').write_text(json.dumps(report,indent=2))
reg=json.loads((bundle/'registry.json').read_text()); reg['status']='verified'; reg['runtime_checks_sha256']=hashlib.sha256((bundle/'runtime_checks.json').read_bytes()).hexdigest(); (bundle/'registry.json').write_text(json.dumps(reg,indent=2))
print(json.dumps(report,indent=2))
