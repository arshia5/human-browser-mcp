"""Real-data integration checks; short training does not establish quality."""
from pathlib import Path
import sys,json
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import numpy as np
import torch
from human_motion.data import motion_examples,split_groups,typing_examples
from human_motion.models import *
root=Path(__file__).resolve().parents[1]
seed_all(); torch.set_num_threads(4)
summary={}
for kind in ['mouse','scroll']:
    X,C,g,stats=motion_examples(root/'data/raw/adserp-mouse.zip',kind)
    sp=split_groups(g)
    assert all(len(s)>0 for s in sp)
    for a,b in [(0,1),(0,2),(1,2)]: assert not set(g[sp[a]])&set(g[sp[b]])
    sp=[s[:128] for s in sp]
    gen,h=fit_motion(X,C,sp,root/f'artifacts/smoke_{kind}.pt',epochs=2,dev=torch.device('cpu'))
    loaded=MotionGenerator.load(root/f'artifacts/smoke_{kind}.pt')
    if kind=='mouse':
        samples=loaded.mouse((20,30),(400,500),3)
        for p in samples:
            np.testing.assert_allclose(p[0,1:],[20,30]); np.testing.assert_allclose(p[-1,1:],[400,500])
    else:
        samples=loaded.scroll(-750,3)
        for p in samples:
            assert p[-1,1]==-750 and (np.diff(p[:,1])<=0).all()
    assert all(np.isfinite(p).all() and (np.diff(p[:,0])>0).all() for p in samples)
    assert not np.allclose(samples[0],samples[1])
    summary[kind]={'stats':stats,'examples':len(X),'participants':len(set(g)),'parameters':sum(p.numel() for p in gen.net.parameters())}
files=sorted((root/'data/raw/aalto').glob('*_keystrokes.txt'))
rows,stats=typing_examples(files); sp=split_groups(np.array([r[0] for r in rows])); sp=[s[:64] for s in sp]
net,h=fit_typing(rows,sp,root/'artifacts/smoke_typing.pt',epochs=2,dev=torch.device('cpu'))
y=generate_typing(net,'Hello, world!'); assert len(y)==13 and y[0]==0 and (y[1:]>0).all()
assert generate_typing(net,'').size==0
score=evaluate_typing(net,[rows[i] for i in sp[2]]); assert np.isfinite(score)
summary['typing']={'stats':stats,'participants':len(files),'parameters':sum(p.numel() for p in net.parameters()),'smoke_test_nll':score}
summary['device_available']=str(device())
(root/'artifacts/validation.json').write_text(json.dumps(summary,indent=2)); print(json.dumps(summary,indent=2))
