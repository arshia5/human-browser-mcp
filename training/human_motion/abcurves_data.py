"""Independent, versioned adapter for public ABCurves v2 static capture evidence.

Source format: Optima Manent, ABCurves-Capture e61a58148f81b1b2fcc1b8230819791609578305,
ReportStream.cpp / AppendOnlyJsonl.cpp / DATA_CONTRACT.md. Dataset CC BY 4.0.
This adapter validates archive/artifact hashes and consumed journal/block CRCs.
It is not the upstream Windows semantic validator and does not claim to be it.
"""
import hashlib,json,struct,zlib,re,io,zipfile
from pathlib import Path
import numpy as np

ADAPTER='abcurves.recorded_pointing.python.v1'

def journals(data):
    records=[]
    for number,line in enumerate(data.splitlines()):
        if not line.strip(): continue
        match=re.match(br'^\{"_crc32":"([0-9a-f]{8})",',line)
        if not match: raise ValueError(f'Journal line {number} lacks canonical CRC field')
        body=b'{'+line[match.end():]
        if format(zlib.crc32(body),'08x').encode()!=match.group(1): raise ValueError(f'Journal CRC mismatch line {number}')
        records.append(json.loads(line))
    if any(int(r.get('sequence',-1))!=i for i,r in enumerate(records)): raise ValueError('Journal sequence discontinuity')
    return records

def native_reports(data):
    if data[:8]!=b'ABCRPT2\0': raise ValueError('Unsupported native report version')
    version,bus,device,endpoint,reserved,evidence_size,spec_size,freq=struct.unpack_from('<HHHBBIIQ',data,8)
    if version!=2 or reserved or not 0<evidence_size<=2**20 or not 0<spec_size<=2**20 or freq<=0: raise ValueError('Unsafe native stream header')
    desc_hash=data[32:96].decode(); evidence=data[96:96+evidence_size]
    if hashlib.sha256(evidence).hexdigest()!=desc_hash: raise ValueError('Native descriptor SHA mismatch')
    offset=96+evidence_size+spec_size; last_seq=last_ns=last_qpc=last_pcap=None; out=[]
    while offset<len(data):
        if data[offset:offset+4]!=b'RBLK' or offset+16>len(data): raise ValueError('Bad native block framing')
        size,count,crc=struct.unpack_from('<III',data,offset+4); offset+=16
        if not 0<size<=16*2**20 or not 0<count<=65536 or offset+size>len(data): raise ValueError('Unsafe/truncated native block')
        block=memoryview(data)[offset:offset+size]; offset+=size
        if zlib.crc32(block)!=crc: raise ValueError('Native block CRC mismatch')
        at=0
        def unsigned():
            nonlocal at
            value=0
            for shift in range(0,70,7):
                if at>=len(block): raise ValueError('Truncated native variable integer')
                b=block[at]; at+=1; value|=(b&127)<<shift
                if not b&128:
                    if value>2**64-1: raise ValueError('Native integer overflow')
                    return value
            raise ValueError('Native variable integer too long')
        def signed():
            u=unsigned(); return (u>>1)^-(u&1)
        for _ in range(count):
            seq_delta,pcap_delta,index,batch=unsigned(),unsigned(),unsigned(),unsigned()
            nd,qd=signed(),signed()
            seq=seq_delta+(last_seq if last_seq is not None else 0)
            ns=nd+(last_ns if last_ns is not None else 0); qpc=qd+(last_qpc if last_qpc is not None else 0)
            if last_seq is not None and seq<=last_seq: raise ValueError('Native sequence regression')
            if qpc<=0 or (last_qpc is not None and qpc<last_qpc): raise ValueError('Native observation clock regression')
            if not 0<batch<=65535 or not index<batch: raise ValueError('Native batch identity invalid')
            if at+22>len(block): raise ValueError('Truncated native fixed fields')
            irp,status,function,b,d,ep,transfer,info,report_id=struct.unpack_from('<QIHHHBBBB',block,at); at+=22
            if (b,d,ep)!=(bus,device,endpoint) or status or transfer!=1 or not info&1: raise ValueError('Native physical device/transfer mismatch')
            dx,dy,wheel,hwheel=signed(),signed(),signed(),signed(); buttons,quality,payload=unsigned(),unsigned(),unsigned()
            if max(abs(dx),abs(dy),abs(wheel),abs(hwheel))>2**31-1 or buttons>2**32-1 or quality>2**32-1: raise ValueError('Native decoded field overflow')
            if not 0<payload<=4096 or at+payload>len(block): raise ValueError('Invalid native payload length')
            at+=payload
            out.append((ns,qpc,dx,dy,buttons,quality))
            last_seq,last_ns,last_qpc=seq,ns,qpc
        if at!=len(block): raise ValueError('Trailing native block bytes')
    return np.asarray(out,dtype=np.int64),int(freq)

def verified_artifacts(path,expected_archive_sha):
    if hashlib.sha256(Path(path).read_bytes()).hexdigest()!=expected_archive_sha: raise ValueError('Session ZIP SHA mismatch')
    z=zipfile.ZipFile(path); roots={n.split('/')[0] for n in z.namelist() if '/' in n}
    if len(roots)!=1: raise ValueError('Ambiguous session root')
    root=next(iter(roots))+'/'
    complete=json.loads(z.read(root+'COMPLETE')); sums=z.read(root+'checksums.sha256')
    if hashlib.sha256(sums).hexdigest()!=complete['checksums_sha256']: raise ValueError('Sealed checksum manifest mismatch')
    hashes={line[66:]:line[:64] for line in sums.decode().splitlines() if line.strip()}
    def read(name):
        data=z.read(root+name)
        if hashlib.sha256(data).hexdigest()!=hashes.get(name): raise ValueError('Artifact SHA mismatch: '+name)
        return data
    return z,read
