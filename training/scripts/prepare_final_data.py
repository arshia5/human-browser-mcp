"""Prepare only the final models' input corpora; historical experiments are optional."""
from pathlib import Path
import sys,json,subprocess,hashlib
ROOT=Path(__file__).resolve().parents[1]; sys.path.insert(0,str(ROOT))
import numpy as np
from scripts.train_all import get_typing
from human_motion.data import typing_examples
R=ROOT/'artifacts/research_v2'; R.mkdir(parents=True,exist_ok=True)
manifest_path=ROOT/'data/raw/eott/manifest.json'
if not manifest_path.exists(): raise FileNotFoundError('Run scripts/fetch_eott_logs.py first')
manifest=json.loads(manifest_path.read_text())
for item in manifest:
 p=manifest_path.parent/item['local_file']
 if hashlib.sha256(p.read_bytes()).hexdigest()!=item['sha256']: raise ValueError('EOTT cache hash mismatch: '+p.name)
users=np.array(sorted(p.stem for p in (ROOT/'data/raw/eott').glob('1*.json')))
if len(users)!=51: raise ValueError('Expected all 51 EOTT participant logs')
np.random.default_rng(42).shuffle(users); a=int(.7*len(users)); b=int(.85*len(users))
expected={k:['eott_'+u for u in part] for k,part in zip(['train','validation','fresh_test'],[users[:a],users[a:b],users[b:]])}
path=R/'new_corpus_subject_splits.json'; splits=json.loads(path.read_text()) if path.exists() else {}
if 'eott' in splits and splits['eott']!=expected: raise ValueError('Existing participant split does not match the preregistered protocol')
splits['eott']=expected; path.write_text(json.dumps(splits,indent=2))
# Controlled-capture split is fixed from inventory, before model fitting.
index=json.loads((ROOT/'data/raw/abcurves/inventory.json').read_text()); people=np.array(sorted({s['user_id'] for s in index['sessions']})); np.random.default_rng(42).shuffle(people); a=int(.7*len(people)); b=int(.85*len(people))
cp={k:list(v) for k,v in zip(['train','validation','fresh_test'],[people[:a],people[a:b],people[b:]])}; dest=ROOT/'data/raw/abcurves/subject_splits.json'
if dest.exists() and json.loads(dest.read_text())!=cp: raise ValueError('Controlled-capture subject split changed')
dest.write_text(json.dumps(cp,indent=2))
subprocess.run([sys.executable,str(ROOT/'scripts/prepare_abcurves.py')],cwd=ROOT,check=True)
subprocess.run([sys.executable,str(ROOT/'scripts/prepare_eott_scroll.py')],cwd=ROOT,check=True)
files=get_typing(1000); print('Typing participant files ready:',len(files),flush=True)
