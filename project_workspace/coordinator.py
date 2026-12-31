"""Independent durable work coordinator for authorized coding agents/humans.

Not imported by, nor exposed through, the Gemini Connected App. It does not
send messages to any model provider, use subscription credentials, or execute code.
"""
from __future__ import annotations
import sqlite3, json, time, uuid, re
from contextlib import closing

def ident(x):
    if not isinstance(x,str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,79}",x):
        raise ValueError("bad id")
    return x

def j(x): return json.dumps(x,sort_keys=True)

class Coordinator:
    def __init__(self,path):
        self.path=str(path)
        with closing(self.db()) as c,c:
            c.execute("PRAGMA journal_mode=WAL")
            c.executescript("""
            CREATE TABLE IF NOT EXISTS goals(project TEXT, goal TEXT, objective TEXT NOT NULL, state TEXT DEFAULT 'active', PRIMARY KEY(project,goal));
            CREATE TABLE IF NOT EXISTS tasks(project TEXT, goal TEXT, task TEXT, description TEXT, criteria TEXT, deps TEXT, files TEXT,
                state TEXT DEFAULT 'pending', worker TEXT, lease TEXT, lease_until REAL, attempts INTEGER DEFAULT 0,
                artifact TEXT, evidence TEXT, reviewer TEXT, review TEXT,
                PRIMARY KEY(project,goal,task), FOREIGN KEY(project,goal) REFERENCES goals(project,goal));
            CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY, project TEXT, goal TEXT, task TEXT, action TEXT, actor TEXT, ts REAL, detail TEXT);
            """)
    def db(self):
        c=sqlite3.connect(self.path,timeout=10);c.row_factory=sqlite3.Row;c.execute("PRAGMA foreign_keys=ON");return c
    def event(self,c,p,g,t,action,actor,detail):
        c.execute("INSERT INTO events(project,goal,task,action,actor,ts,detail) VALUES(?,?,?,?,?,?,?)",(p,g,t,action,actor,time.time(),j(detail)))
    def create(self,p,g,objective,tasks):
        ident(p);ident(g)
        if not objective or not tasks: raise ValueError("goal and tasks required")
        names=[ident(t["id"]) for t in tasks]
        if len(set(names))!=len(names): raise ValueError("duplicate tasks")
        deps={t["id"]:set(t.get("deps",[])) for t in tasks}
        if any(not d.issubset(names) for d in deps.values()): raise ValueError("unresolved prerequisite")
        remaining=dict(deps);seen=set()
        while remaining:
            ready={k for k,v in remaining.items() if v.issubset(seen)}
            if not ready: raise ValueError("dependency cycle")
            seen.update(ready)
            remaining={k:v for k,v in remaining.items() if k not in ready}
        with closing(self.db()) as c,c:
            c.execute("BEGIN IMMEDIATE")
            c.execute("INSERT INTO goals(project,goal,objective) VALUES(?,?,?)",(p,g,objective))
            for t in tasks:
                criteria=t.get("criteria")
                if not t.get("description") or not isinstance(criteria,list) or not criteria or not all(isinstance(x,str) and x.strip() for x in criteria):
                    raise ValueError("each task needs description and acceptance checks")
                files=t.get("files",[])
                if not isinstance(files,list) or any(not isinstance(f,str) or not f or f.startswith("/") or ".." in f.split("/") or "\\" in f or "*" in f for f in files):
                    raise ValueError("file claims must be explicit repo-relative paths")
                c.execute("INSERT INTO tasks(project,goal,task,description,criteria,deps,files) VALUES(?,?,?,?,?,?,?)",
                    (p,g,t["id"],t["description"],j(criteria),j(t.get("deps",[])),j(files)))
            self.event(c,p,g,None,"goal_created","owner",{"task_count":len(tasks)})

    def _expire(self,c,p,now):
        rows=c.execute("SELECT * FROM tasks WHERE project=? AND state='leased' AND lease_until<=?",(p,now)).fetchall()
        for r in rows:
            c.execute("UPDATE tasks SET state=?,worker=NULL,lease=NULL,lease_until=NULL WHERE project=? AND goal=? AND task=?",("blocked" if r["attempts"]>=3 else "pending",p,r["goal"],r["task"]))
            self.event(c,p,r["goal"],r["task"],"lease_expired","coordinator",{"previous_worker":r["worker"]})
    def claim(self,p,g,worker,ttl=300):
        ident(p);ident(g);ident(worker)
        ttl=max(1,min(3600,int(ttl)))
        now=time.time()
        with closing(self.db()) as c,c:
            c.execute("BEGIN IMMEDIATE")
            self._expire(c,p,now)
            goal=c.execute("SELECT state FROM goals WHERE project=? AND goal=?",(p,g)).fetchone()
            if not goal or goal["state"]!="active": return None
            active=c.execute("SELECT files FROM tasks WHERE project=? AND state IN ('leased','review')",(p,)).fetchall()
            locked={f for r in active for f in json.loads(r["files"])}
            done={r[0] for r in c.execute("SELECT task FROM tasks WHERE project=? AND goal=? AND state='done'",(p,g))}
            rows=c.execute("SELECT * FROM tasks WHERE project=? AND goal=? AND state='pending' ORDER BY task",(p,g)).fetchall()
            for r in rows:
                if not set(json.loads(r["deps"])).issubset(done):continue
                if set(json.loads(r["files"])) & locked:continue
                token=uuid.uuid4().hex
                c.execute("UPDATE tasks SET state='leased',worker=?,lease=?,lease_until=?,attempts=attempts+1 WHERE project=? AND goal=? AND task=?",(worker,token,now+ttl,p,g,r["task"]))
                self.event(c,p,g,r["task"],"leased",worker,{"ttl":ttl})
                return {"project":p,"goal":g,"task":r["task"],"description":r["description"],"criteria":json.loads(r["criteria"]),"lease":token,"files":json.loads(r["files"])}
            return None
    def submit(self,p,g,t,worker,lease,artifact,evidence):
        if not artifact or not isinstance(evidence,dict): raise ValueError("artifact and evidence required")
        with closing(self.db()) as c,c:
            c.execute("BEGIN IMMEDIATE")
            r=c.execute("SELECT * FROM tasks WHERE project=? AND goal=? AND task=?",(p,g,t)).fetchone()
            if not r or r["state"]!="leased" or r["worker"]!=worker or r["lease"]!=lease or r["lease_until"]<=time.time():
                raise ValueError("invalid or stale lease")
            c.execute("UPDATE tasks SET state='review',artifact=?,evidence=?,lease=NULL,lease_until=NULL WHERE project=? AND goal=? AND task=?",(artifact,j(evidence),p,g,t))
            self.event(c,p,g,t,"submitted",worker,{"artifact":artifact})
    def review(self,p,g,t,reviewer,checks,receipt):
        ident(reviewer)
        if not isinstance(checks,dict) or not isinstance(receipt,str) or not receipt.strip():
            raise ValueError("actual reviewed evidence receipt required")
        with closing(self.db()) as c,c:
            c.execute("BEGIN IMMEDIATE")
            r=c.execute("SELECT * FROM tasks WHERE project=? AND goal=? AND task=?",(p,g,t)).fetchone()
            if not r or r["state"]!="review" or r["worker"]==reviewer: raise ValueError("requires independent review")
            criteria=json.loads(r["criteria"])
            if set(checks)!=set(criteria) or any(type(v) is not bool for v in checks.values()):
                raise ValueError("every acceptance check must have a boolean result")
            passed=all(checks.values())
            c.execute("UPDATE tasks SET state=?,reviewer=?,review=? WHERE project=? AND goal=? AND task=?",("done" if passed else ("blocked" if r["attempts"]>=3 else "pending"),reviewer,j({"checks":checks,"receipt":receipt}),p,g,t))
            self.event(c,p,g,t,"passed" if passed else "returned",reviewer,{"checks":checks,"receipt":receipt})
            remaining=c.execute("SELECT COUNT(*) FROM tasks WHERE project=? AND goal=? AND state!='done'",(p,g)).fetchone()[0]
            if remaining==0:
                c.execute("UPDATE goals SET state='complete' WHERE project=? AND goal=?",(p,g))
                self.event(c,p,g,None,"goal_complete","coordinator",{})
            return passed
    def status(self,p,g):
        with closing(self.db()) as c:
            r=c.execute("SELECT * FROM goals WHERE project=? AND goal=?",(p,g)).fetchone()
            if not r: raise KeyError("goal")
            tasks=c.execute("SELECT task,description,state,worker,reviewer,attempts,artifact,review FROM tasks WHERE project=? AND goal=? ORDER BY task",(p,g)).fetchall()
            return {"goal":dict(r),"tasks":[dict(t) for t in tasks],"verified":sum(t["state"]=="done" for t in tasks),"total":len(tasks)}
