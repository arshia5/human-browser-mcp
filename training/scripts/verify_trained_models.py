"""Reload selected full-run checkpoints and verify public output contracts."""
from pathlib import Path
import sys,json
ROOT=Path(__file__).resolve().parents[1]; sys.path.insert(0,str(ROOT))
import numpy as np
import torch
from human_motion.models import MotionGenerator,TypingMDN,generate_typing
run=ROOT/'artifacts/full_training'; checks={}
for name in ['mouse','scroll']:
    net=MotionGenerator.load(run/f'{name}_cvae.pt')
    if name=='mouse':
        p=net.mouse((25,75),(600,400),n=2)
        for v in p:
            np.testing.assert_allclose(v[0,1:],[25,75]); np.testing.assert_allclose(v[-1,1:],[600,400])
    else:
        p=net.scroll(-850,n=2)
        for v in p:
            np.testing.assert_allclose(v[-1,1],-850); assert (np.diff(v[:,1])<=0).all()
    assert all(np.isfinite(v).all() and (np.diff(v[:,0])>0).all() for v in p)
    assert not np.allclose(*p)
    checks[name]='Checkpoint reload, finite outputs, positive time, requested endpoints/total and stochasticity passed'
package=torch.load(run/'typing_mdn.pt',map_location='cpu',weights_only=True)
net=TypingMDN(**package['config']); net.load_state_dict(package['state'])
p=generate_typing(net,'Hello, world!'); assert len(p)==13 and p[0]==0 and (p[1:]>0).all() and np.isfinite(p).all()
checks['typing']='Checkpoint reload, character count, first-delay convention and positive finite intervals passed'
(run/'checkpoint_checks.json').write_text(json.dumps(checks,indent=2)); print(json.dumps(checks,indent=2))
