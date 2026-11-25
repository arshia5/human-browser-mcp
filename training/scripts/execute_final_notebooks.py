"""Execute the delivered training notebooks in their actual Jupyter kernel."""
from pathlib import Path
import os,sys,time
ROOT=Path(__file__).resolve().parents[1]
os.environ['JUPYTER_PATH']=str(Path(sys.prefix)/'share/jupyter'); os.environ['JUPYTER_RUNTIME_DIR']=str(ROOT/'tmp/jupyter_runtime'); os.environ['IPYTHONDIR']=str(ROOT/'tmp/ipython'); os.environ['MPLCONFIGDIR']=str(ROOT/'tmp/mpl'); os.environ['MPLBACKEND']='Agg'
for key in ['JUPYTER_RUNTIME_DIR','IPYTHONDIR','MPLCONFIGDIR']: Path(os.environ[key]).mkdir(parents=True,exist_ok=True)
import nbformat
from nbclient import NotebookClient
for name in ['01_mouse.ipynb','02_scroll.ipynb','03_typing.ipynb']:
 path=ROOT/'notebooks'/name; book=nbformat.read(path,as_version=4); started=time.time(); print('EXECUTING',name,flush=True)
 NotebookClient(book,timeout=600,kernel_name='human-motion',resources={'metadata':{'path':str(ROOT)}}).execute()
 nbformat.validate(book); nbformat.write(book,path); print('PASSED',name,round(time.time()-started,2),'seconds',flush=True)
