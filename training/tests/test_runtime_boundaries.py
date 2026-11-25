import sys,tempfile,json
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
import numpy as np
from human_motion.runtime import InteractionModels
root=ROOT; models=InteractionModels(root/'artifacts/usable_models')
original=models.mouse_model
class Bad:
 C=original.C
 def sample(self,C,seed=None):
  n=len(C); X=np.zeros((n,125),np.float32); r=np.zeros((62,2)); r[:,1]=1000*np.sin(np.linspace(0,np.pi,62)); X[:,:-1]=r.ravel(); X[:,-1]=np.log(.5); return X
models.mouse_model=Bad(); p,meta=models.mouse((10,50),(90,50),screen_size=(100,100),return_metadata=True); assert meta['bounds_constrained']; assert (p[:,1:]>=-1e-9).all() and (p[:,1:]<=99+1e-9).all(); models.mouse_model=original
for hz in [20,60,120,240,1000]:
 p=models.mouse((100,100),(600,400),sample_rate_hz=hz,seed=42); assert (np.diff(p[:,0])>0).all()
 p=models.scroll(800,sample_rate_hz=hz,seed=42); assert np.isfinite(p).all() and abs(p[-1,1]-800)<1e-9
with tempfile.TemporaryDirectory() as folder:
 f=Path(folder); reg=json.loads((root/'artifacts/usable_models/registry.json').read_text()); (f/'registry.json').write_text(json.dumps(reg)); (f/'mouse_model.npz').write_bytes(b'corrupted')
 try: InteractionModels(f)
 except ValueError as e: assert 'checksum' in str(e)
 else: raise AssertionError('Corrupt weights accepted')
(root/'artifacts/usable_models/boundary_checks.json').write_text(json.dumps({'forced_bounds_fallback':True,'render_rates_hz':[20,60,120,240,1000],'corrupt_weights_rejected':True,'checks_passed':True},indent=2))
print('Forced bounds fallback, all render rates and corrupt-weight rejection passed')
