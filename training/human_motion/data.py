"""Dataset adapters. Times are seconds; coordinates are CSS pixels."""
from pathlib import Path
import hashlib, json, zipfile, urllib.request, csv, io
import numpy as np
import pandas as pd

AD_URL = 'https://zenodo.org/records/15236546/files/mouse-movement-data.zip?download=1'
AALTO_URL = 'https://userinterfaces.aalto.fi/136Mkeystrokes/data/Keystrokes.zip'

def download(url, path, md5=None):
    path = Path(path); path.parent.mkdir(parents=True, exist_ok=True)
    if not path.exists():
        tmp = path.with_suffix('.part')
        urllib.request.urlretrieve(url, tmp)
        tmp.replace(path)
    if md5:
        h = hashlib.md5()
        with path.open('rb') as f:
            for b in iter(lambda: f.read(1024*1024), b''): h.update(b)
        if h.hexdigest() != md5: raise ValueError(f'Checksum mismatch: {path}; remove and download again')
    return path

def adserp(path):
    path = download(AD_URL, path, '7863fea010f4c43162ee2af6d0a89456')
    with zipfile.ZipFile(path) as z:
        for name in sorted(z.namelist()):
            if not name.endswith('.csv') or '__MACOSX' in name: continue
            with z.open(name) as f: df = pd.read_csv(f)
            df = df.sort_values('timestamp', kind='stable')
            yield Path(name).stem, df

def split_groups(groups, seed=42):
    unique = np.unique(groups); np.random.default_rng(seed).shuffle(unique)
    if len(unique) < 5: raise ValueError('Need at least 5 participants for train/validation/test')
    n = len(unique); a, b = int(.8*n), int(.9*n)
    return [np.flatnonzero(np.isin(groups, u)) for u in (unique[:a], unique[a:b], unique[b:])]

def motion_examples(path, kind='mouse', points=64):
    """Heuristic movement bouts, not verified intended targets. No fixed-time slicing."""
    X, C, G = [], [], []
    stats = {'trials':0, 'candidate_bouts':0, 'accepted':0}
    u = np.linspace(0,1,points)
    for trial, df in adserp(path):
        stats['trials'] += 1
        if kind == 'mouse':
            # xpos/ypos for mouse events are document coordinates: subtract last scroll offset.
            offsets = df[['xpos','ypos']].where(df.event.eq('scroll'), np.nan).ffill().fillna(0)
            d = df.loc[df.event.eq('mousemove')].copy()
            d[['xpos','ypos']] = d[['xpos','ypos']] - offsets.loc[d.index]
        else:
            d = df.loc[df.event.eq('scroll')].copy()
        d = d.dropna(subset=['timestamp','xpos','ypos']).drop_duplicates('timestamp', keep='last')
        t = d.timestamp.to_numpy(float)/1000
        xy = d[['xpos','ypos']].to_numpy(float)
        if len(t)<5: continue
        if kind == 'mouse':
            # Split on inactivity; speed is intentionally not used as a filter.
            cuts = np.flatnonzero(np.diff(t)>.18)+1
        else:
            # Separate direction changes and pauses; keep each bout monotone.
            dy = np.diff(xy[:,1]); signs = np.sign(dy)
            cuts = np.flatnonzero((np.diff(t)>.25) | (np.r_[False, signs[1:]!=signs[:-1]]))+1
        for inds in np.split(np.arange(len(t)), cuts):
            stats['candidate_bouts'] += 1
            if len(inds)<5: continue
            tt, p = t[inds], xy[inds]; duration=tt[-1]-tt[0]
            if not .06 <= duration <= 5: continue
            if kind=='mouse':
                delta=p[-1]-p[0]; distance=np.linalg.norm(delta)
                if not 20<=distance<=2000: continue
                along=delta/distance; across=np.array([-along[1],along[0]])
                local=(p-p[0])@np.stack([along,across],axis=1)/distance
                curve=np.stack([np.interp(u,(tt-tt[0])/duration,local[:,j]) for j in range(2)],1)
                residual=curve-np.stack([u,u*0],1)
                x=np.r_[residual[1:-1].ravel(),np.log(duration)]
                c=[np.log(distance),along[0],along[1]]
            else:
                delta=p[-1,1]-p[0,1]
                if not 10<=abs(delta)<=6000: continue
                curve=np.interp(u,(tt-tt[0])/duration,(p[:,1]-p[0,1])/delta)
                inc=np.maximum(np.diff(curve),1e-6); inc/=inc.sum()
                logits=np.log(inc); logits-=logits.mean()
                x=np.r_[logits,np.log(duration)]
                c=[np.log(abs(delta)),np.sign(delta)]
            if not np.isfinite(x).all(): continue
            X.append(x); C.append(c); G.append(trial.split('-')[0]); stats['accepted']+=1
    if not X: raise ValueError('No usable bouts; inspect raw schema and filters')
    return np.asarray(X,np.float32),np.asarray(C,np.float32),np.asarray(G),stats

def aalto_subset(folder, users=1000):
    """HTTP range reads avoid downloading/unpacking all 16 GB. Fail explicitly if unsupported."""
    from remotezip import RemoteZip
    folder=Path(folder); folder.mkdir(parents=True,exist_ok=True)
    existing=sorted(folder.glob('*_keystrokes.txt'))
    if len(existing)>=users: return existing[:users]
    with RemoteZip(AALTO_URL) as z:
        names=sorted(n for n in z.namelist() if n.lower().endswith('_keystrokes.txt') and '__MACOSX' not in n)
        if not names: raise ValueError('Archive schema changed; inspect z.namelist()')
        # Sample participants, rather than selecting a contiguous archive prefix.
        rng=np.random.default_rng(42); rng.shuffle(names)
        for name in names[:users]:
            out=folder/Path(name).name
            if not out.exists(): out.write_bytes(z.read(name))
        for n in z.namelist():
            if Path(n).name.lower().startswith('readme'):
                (folder/'source_readme.txt').write_bytes(z.read(n)); break
    return [folder/Path(n).name for n in names[:users]]

def typing_examples(files, max_length=96):
    """Use consecutive printable event pairs; do not bridge over corrections/control keys."""
    rows=[]; stats={'sessions':0,'windows':0,'rejected_intervals':0,'source_replacement_characters':0,'malformed_source_lines':0}
    for file in files:
        # The source TSV stores literal quote characters without CSV quote escaping.
        # Some source text contains invalid UTF-8 bytes. Replacement preserves ASCII
        # event fields; any replacement in LETTER is rejected by the ASCII filter.
        text=Path(file).read_text(encoding='utf-8',errors='replace')
        stats['source_replacement_characters']+=text.count('\ufffd')
        # SENTENCE/USER_INPUT can also contain unescaped tabs. Read IDs from the
        # left and the five event fields from the right, avoiding free-text columns.
        records=[]; last_section=None
        header=text.splitlines()[0].split('\t')
        if header[-5:]!=['KEYSTROKE_ID','PRESS_TIME','RELEASE_TIME','LETTER','KEYCODE']:
            raise ValueError(f'{file}: unexpected event-column layout')
        for line in text.splitlines()[1:]:
            left=line.split('\t',2); tail=line.rsplit('\t',5)
            if len(left)<3 or not left[0].isdigit() or not left[1].isdigit() or len(tail)!=6:
                stats['malformed_source_lines']+=1
                if last_section is not None:
                    records.append((last_section,np.nan,'',np.nan))
                continue
            last_section=left[1]
            records.append((last_section,tail[2],tail[4],tail[5]))
        df=pd.DataFrame(records,columns=['TEST_SECTION_ID','PRESS_TIME','LETTER','KEYCODE'])
        needed={'TEST_SECTION_ID','PRESS_TIME','KEYCODE','LETTER'}
        if not needed.issubset(df.columns): raise ValueError(f'{file}: missing {needed-set(df.columns)}')
        for session,d in df.groupby('TEST_SECTION_ID',sort=False):
            stats['sessions']+=1
            # Keep source order: sorting invalid timestamps could conceal capture errors.
            letters=d.LETTER.fillna('').astype(str).tolist()
            keys=pd.to_numeric(d.KEYCODE,errors='coerce').to_numpy()
            times=pd.to_numeric(d.PRESS_TIME,errors='coerce').to_numpy(float)/1000
            tokens=[]; intervals=[]
            def flush():
                if len(tokens)>=5:
                    for k in range(0,len(tokens),max_length):
                        if len(tokens[k:k+max_length])>=5:
                            rows.append((str(file.stem),tokens[k:k+max_length].copy(),intervals[k:k+max_length].copy()))
                            stats['windows']+=1
                tokens.clear(); intervals.clear()
            for i in range(1,len(times)):
                prev,cur=letters[i-1],letters[i]
                # Dataset represents space as <SPACE>; other named keys are excluded.
                prev=' ' if prev=='<SPACE>' else prev; cur=' ' if cur=='<SPACE>' else cur
                dt=times[i]-times[i-1]
                valid=(len(prev)==1 and len(cur)==1 and 32<=ord(prev)<=126 and 32<=ord(cur)<=126
                       and keys[i] not in (8,9,13,16,17,18,20,46) and 0.005<=dt<=10)
                if not valid: stats['rejected_intervals']+=1; flush(); continue
                tokens.append((ord(prev)-31,ord(cur)-31)); intervals.append(np.log(dt))
            flush()
    if not rows: raise ValueError('No typing examples; inspect LETTER encoding in source readme')
    return rows,stats
