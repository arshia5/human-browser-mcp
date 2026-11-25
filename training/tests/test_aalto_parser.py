"""Check real source-format hazards without silently dropping timing events."""
import sys,tempfile,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import numpy as np
from human_motion.data import typing_examples

class AaltoParsingTest(unittest.TestCase):
    def test_free_text_tabs_quotes_and_bad_encoding_preserve_ascii_events(self):
        header='PARTICIPANT_ID\tTEST_SECTION_ID\tSENTENCE\tUSER_INPUT\tKEYSTROKE_ID\tPRESS_TIME\tRELEASE_TIME\tLETTER\tKEYCODE\n'
        chars='ab"cd efgh'
        lines=[f'123\t456\tAn "unclosed quote\tText\twith tab\t{i}\t{1000+100*i}\t{1040+100*i}\t{c}\t{32 if c==" " else 65}\n' for i,c in enumerate(chars)]
        payload=(header+''.join(lines)).encode().replace(b'with tab',b'with tab\xbb')
        with tempfile.TemporaryDirectory() as folder:
            file=Path(folder)/'123_keystrokes.txt'; file.write_bytes(payload)
            rows,stats=typing_examples([file])
        self.assertEqual(len(rows),1)
        self.assertEqual(len(rows[0][1]),len(chars)-1)
        self.assertEqual(rows[0][1][1][1],ord('"')-31)
        np.testing.assert_allclose(np.exp(rows[0][2]),.1)
        self.assertEqual(stats['source_replacement_characters'],len(chars))
        self.assertEqual(stats['rejected_intervals'],0)

if __name__=='__main__': unittest.main()
