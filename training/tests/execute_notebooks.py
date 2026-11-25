from pathlib import Path
import sys,json,os
os.environ['MPLBACKEND']='Agg'; os.environ['MPLCONFIGDIR']='/tmp/human-motion-mpl'
root=Path(__file__).resolve().parents[1]; os.chdir(root)
sys.path.insert(0,str(root))
from IPython.display import display
import torch
import nbformat
torch.set_num_threads(4)
for f in sorted((root/'notebooks').glob('*.ipynb')):
    nb=nbformat.read(f,as_version=4); nbformat.validate(nb)
    ns={'display':display}; print('RUN',f.name,flush=True)
    for j,c in enumerate(nb.cells):
        if c.cell_type!='code': continue
        src=c.source.replace('SMOKE = False','SMOKE = True').replace('FETCH=True','FETCH=False').replace('N_USERS=50 if SMOKE else 1000','N_USERS=12 if SMOKE else 1000')
        # CPU run verifies portable path; separate test exercises MPS below.
        src=src.replace('DEV = device()',"DEV = torch.device('cpu')")
        print('cell',j,flush=True); exec(compile(src,str(f)+f':cell{j}','exec'),ns)
    print('PASSED',f.name,flush=True)
