import sys, tempfile, unittest, datetime
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from status_tracker import Tracker,Work,render
class TestTracker(unittest.TestCase):
    def setUp(self):
        self.t=tempfile.TemporaryDirectory();self.s=Tracker(Path(self.t.name)/"status.sqlite")
    def tearDown(self):self.t.cleanup()
    def test_unknown_external_blocks_writes_not_readonly(self):
        self.s.observe("demo",Work("a","external","External work","working","unknown",[]))
        with self.assertRaisesRegex(ValueError,"unknown external scope"):
            self.s.reserve("demo",Work("b","internal","Write","reserved","write",["web/app.js"]))
        self.s.reserve("demo",Work("review","independent","Review","reserved","read_only",[]))
        self.assertEqual(len(self.s.snapshot("demo")["workers"]),2)
    def test_case_and_parent_conflicts(self):
        self.s.reserve("demo",Work("a","worker","Write","reserved","write",["Web"]))
        with self.assertRaisesRegex(ValueError,"overlapping"):
            self.s.reserve("demo",Work("b","worker2","Write","reserved","write",["web/app.js"]))
        self.s.reserve("demo",Work("b","worker2","Write","reserved","write",["docs/README.md"]))
    def test_quota_requires_observed_capacity_not_elapsed_timer(self):
        self.s.provider("demo","provider","quota_paused",0,"yesterday")
        self.assertFalse(self.s.eligible("demo","provider"))
        self.s.provider("demo","provider","available",10,observed_at="2000-01-01T00:00:00+00:00")
        self.assertFalse(self.s.eligible("demo","provider"))
        self.s.provider("demo","provider","available",20)
        self.assertTrue(self.s.eligible("demo","provider"))
    def test_html_escapes_and_keeps_projects_separate(self):
        self.s.observe("demo",Work("a","A","<script>alert(1)</script>","working","read_only",[],source="javascript:alert(1)"))
        self.s.observe("other",Work("b","B","other private","working","read_only",[]))
        page=render(self.s.snapshot("demo"))
        self.assertIn("&lt;script&gt;",page);self.assertNotIn("<script>alert",page);self.assertNotIn("other private",page);self.assertNotIn("javascript:",page)
if __name__=="__main__":unittest.main()
