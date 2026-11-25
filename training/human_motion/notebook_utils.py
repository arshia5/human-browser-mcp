"""Small reproducible helpers shared by the training notebooks."""
from pathlib import Path
import json,shutil,hashlib

def candidate_bundle(source,destination,kind,replacement):
 source,destination=Path(source),Path(destination); destination.mkdir(parents=True,exist_ok=True)
 registry=json.loads((source/'registry.json').read_text()); registry['status']='candidate'
 registry['candidate_note']='Notebook refit; recorded verification describes the released training procedure, not a new independent test of these bytes.'
 for key in ['mouse','scroll','typing']:
  spec=registry[key]; incoming=Path(replacement) if key==kind else source/spec['file']; out=destination/spec['file']
  if incoming.resolve()!=out.resolve(): shutil.copy2(incoming,out)
  spec['sha256']=hashlib.sha256(out.read_bytes()).hexdigest()
 (destination/'registry.json').write_text(json.dumps(registry,indent=2)); return destination
