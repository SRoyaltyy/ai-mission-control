import tempfile, time, unittest, concurrent.futures, sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from vault import Vault
from coordinator import Coordinator

class VaultTests(unittest.TestCase):
    def setUp(self):
        self.t=tempfile.TemporaryDirectory();self.v=Vault(Path(self.t.name)/"vault.sqlite")
    def tearDown(self):self.t.cleanup()
    def test_versions_project_isolation_revocation(self):
        for p in ("alpha","beta"):
            self.v.publish(p,"spec","Specification","requirements","owner-approved fixture","first "+p,owner_confirmed=True)
        self.assertEqual(self.v.publish("alpha","spec","Specification","requirements","owner-approved fixture","first alpha",owner_confirmed=True),1)
        self.assertEqual(self.v.publish("alpha","spec","Specification","requirements","owner-approved fixture","second alpha",owner_confirmed=True),2)
        self.assertEqual(self.v.read("alpha","spec",1)["text"],"first alpha")
        self.assertEqual(self.v.list("alpha")[0]["revision"],2)
        self.assertEqual(self.v.read("beta","spec")["text"],"first beta")
        self.v.revoke("alpha","spec",2)
        self.assertEqual(self.v.list("alpha"),[])
        with self.assertRaises(KeyError): self.v.read("alpha","spec")
    def test_review_and_data_rules(self):
        with self.assertRaises(PermissionError):
            self.v.publish("alpha","spec","x","requirements","owner","no",owner_confirmed=False)
        with self.assertRaises(ValueError):
            self.v.publish("alpha","spec","x","conversation","owner","not allowed",owner_confirmed=True)
        with self.assertRaises(ValueError):
            self.v.publish("alpha","spec","x","reference","owner","-----BEGIN PRIVATE KEY-----",owner_confirmed=True)
        with self.assertRaises(ValueError):
            self.v.publish("alpha","spec","x","reference","owner","user: hello\nassistant: hi",owner_confirmed=True)
    def test_pagination(self):
        self.v.publish("alpha","spec","x","reference","owner","abcdef",owner_confirmed=True)
        self.assertEqual(self.v.read("alpha","spec",limit=3)["next_offset"],3)
        self.assertEqual(self.v.read("alpha","spec",offset=3,limit=3)["text"],"def")

class CoordinatorTests(unittest.TestCase):
    def setUp(self):
        self.t=tempfile.TemporaryDirectory();self.c=Coordinator(Path(self.t.name)/"work.sqlite")
    def tearDown(self):self.t.cleanup()
    def task(self,t,deps=[],files=[]): return {"id":t,"description":"task "+t,"criteria":["regression passed"],"deps":deps,"files":files}
    def test_goal_requires_all_verified_and_retries(self):
        self.c.create("alpha","g","Fix test", [self.task("a",files=["parser.py"]),self.task("b",files=["docs.md"]),self.task("c",deps=["a","b"])])
        a=self.c.claim("alpha","g","workerA");b=self.c.claim("alpha","g","workerB")
        self.assertEqual({a["task"],b["task"]},{"a","b"})
        self.assertIsNone(self.c.claim("alpha","g","workerC"))
        self.c.submit("alpha","g",a["task"],"workerA",a["lease"],"sha:worktree",{"test":"receipt"})
        with self.assertRaises(ValueError):self.c.review("alpha","g",a["task"],"workerA",{"regression passed":True},"self")
        with self.assertRaises(ValueError):self.c.review("alpha","g",a["task"],"reviewer",{},"missing")
        self.assertFalse(self.c.review("alpha","g",a["task"],"reviewer",{"regression passed":False},"test failed"))
        a2=self.c.claim("alpha","g","workerA")
        self.assertEqual(a2["task"],a["task"])
        self.c.submit("alpha","g",a2["task"],"workerA",a2["lease"],"sha:new",{"test":"receipt"})
        self.c.review("alpha","g",a2["task"],"reviewer",{"regression passed":True},"verified test")
        self.c.submit("alpha","g",b["task"],"workerB",b["lease"],"sha:doc",{})
        self.c.review("alpha","g",b["task"],"reviewer",{"regression passed":True},"verified doc")
        self.assertEqual(self.c.status("alpha","g")["verified"],2)
        c=self.c.claim("alpha","g","workerC")
        self.assertEqual(c["task"],"c")
        self.c.submit("alpha","g","c","workerC",c["lease"],"sha:final",{})
        self.c.review("alpha","g","c","reviewer",{"regression passed":True},"verified final")
        self.assertEqual(self.c.status("alpha","g")["goal"]["state"],"complete")
    def test_parallel_claim_file_conflict_and_expired_lease(self):
        self.c.create("alpha","g","files",[self.task("a",files=["parser.py"]),self.task("b",files=["parser.py"])])
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
            claims=list(ex.map(lambda i:self.c.claim("alpha","g","worker"+str(i),ttl=1),range(4)))
        active=[x for x in claims if x]
        self.assertEqual(len(active),1)
        a=active[0]
        time.sleep(1.05)
        new=self.c.claim("alpha","g","new_worker")
        self.assertEqual(a["task"],new["task"])
        with self.assertRaises(ValueError):self.c.submit("alpha","g",a["task"],"worker0",a["lease"],"old",{})
    def test_three_failed_reviews_block_goal(self):
        self.c.create("alpha","g","bounded retries",[self.task("a")])
        for i in range(3):
            a=self.c.claim("alpha","g","worker")
            self.c.submit("alpha","g","a","worker",a["lease"],"test artifact",{})
            self.assertFalse(self.c.review("alpha","g","a","reviewer",{"regression passed":False},"failed fixture"))
        self.assertIsNone(self.c.claim("alpha","g","worker"))
        self.assertEqual(self.c.status("alpha","g")["tasks"][0]["state"],"blocked")
        self.assertEqual(self.c.status("alpha","g")["goal"]["state"],"active")
    def test_reject_cycle_and_missing_criteria(self):
        with self.assertRaises(ValueError):
            self.c.create("alpha","g","cyclic",[self.task("a",["b"]),self.task("b",["a"])])
        with self.assertRaises(ValueError):
            self.c.create("alpha","g","bad",[{"id":"a","description":"missing criteria"}])

if __name__=="__main__":unittest.main()
