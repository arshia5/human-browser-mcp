"""Format regression tests: CRCs, identity, chronology and signed native deltas."""
import unittest,hashlib,struct,zlib,json,sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from human_motion.abcurves_data import native_reports,journals

def u(v):
 out=bytearray()
 while v>=128: out.append((v&127)|128); v>>=7
 out.append(v); return bytes(out)
def s(v): return u((v<<1) if v>=0 else ((-v<<1)-1))
def stream():
 descriptor=b'fixture descriptor'; spec=b'fixture decoder'
 h=b'ABCRPT2\0'+struct.pack('<HHHBBIIQ',2,2,1,129,0,len(descriptor),len(spec),10000000)+hashlib.sha256(descriptor).hexdigest().encode()+descriptor+spec
 block=b''
 for i,(dx,dy) in enumerate([(5,-2),(-3,4)]):
  block+=u(i if i==0 else 1)+u(i if i==0 else 1)+u(0)+u(1)+s(1780000000000000000 if i==0 else 1000000)+s(100000 if i==0 else 10000)
  block+=struct.pack('<QIHHHBBBB',0,0,9,2,1,129,1,1,0)+s(dx)+s(dy)+s(0)+s(0)+u(0)+u(0)+u(1)+b'\0'
 return h+b'RBLK'+struct.pack('<III',len(block),2,zlib.crc32(block))+block

class NativeDataTests(unittest.TestCase):
 def test_known_signed_displacements_and_clock(self):
  reports,freq=native_reports(stream()); self.assertEqual(freq,10000000); self.assertEqual(reports[:,2:4].tolist(),[[5,-2],[-3,4]]); self.assertEqual(reports[:,1].tolist(),[100000,110000]); self.assertEqual(reports[1,0]-reports[0,0],1000000)
 def test_bad_block_crc_is_rejected(self):
  b=bytearray(stream()); b[-1]^=1
  with self.assertRaisesRegex(ValueError,'CRC'): native_reports(bytes(b))
 def test_truncation_is_rejected(self):
  with self.assertRaises(ValueError): native_reports(stream()[:-3])
 def test_bad_descriptor_is_rejected(self):
  b=bytearray(stream()); b[96]^=1
  with self.assertRaisesRegex(ValueError,'descriptor'): native_reports(bytes(b))
 def test_journal_crc_checks_exact_bytes(self):
  raw=b'{"sequence":0,"value":1.25}'; crc=format(zlib.crc32(raw),'08x').encode(); line=b'{"_crc32":"'+crc+b'",'+raw[1:]
  self.assertEqual(journals(line)[0]['value'],1.25)
  with self.assertRaisesRegex(ValueError,'CRC'): journals(line.replace(b'1.25',b'1.26'))

if __name__=='__main__': unittest.main()
