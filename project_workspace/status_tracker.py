"""Owner-managed status board and reservation rules for external work.

This is deliberately NOT a Gemini Connected App or agent communication
endpoint. Observations are human/imported receipts, not commands for agents.
An external worker is never assumed to obey this tracker.
"""
from __future__ import annotations
import dataclasses,datetime,html,json,re,sqlite3
from contextlib import closing
from pathlib import Path
from urllib.parse import urlparse
from coordinator import ident

ACTIVE = {"reserved","working","awaiting_review"}
STATES = ACTIVE | {"listed_unknown","quota_paused","blocked","verified","finished_unverified","released"}
MODE = {"read_only","write","unknown"}

def now(): return datetime.datetime.now(datetime.timezone.utc).isoformat()
def norm(path):
    if not isinstance(path,str):raise ValueError("file must be text")
    path=path.replace("\\","/")
    if not path or path.startswith("/") or re.match(r"^[A-Za-z]:",path) or any(x in ("","..",".") for x in path.split("/")) or any(x in path for x in "*?[]"):
        raise ValueError("use exact repository-relative paths")
    return path.casefold() # conservative on case-insensitive workspaces

def collides(a,b):
    return a==b or a.startswith(b+"/") or b.startswith(a+"/")

def quote(x):return html.escape(str(x or ""),quote=True)

def source_link(url,label):
    u=urlparse(url or "")
    return f'<a href="{quote(url)}" rel="noopener noreferrer">{quote(label)}</a>' if u.scheme=="https" and u.netloc and not u.username and not u.password else quote(label)

@dataclasses.dataclass
class Work:
    task: str
    worker: str
    title: str
    state: str
    mode: str
    files: list
    branch: str = ""
    revision: str = ""
    source: str = ""
    observed_at: str = ""
    note: str = ""

class Tracker:
    def __init__(self,path):
        self.path=str(path)
        with closing(self.db()) as c,c:
            c.execute("PRAGMA journal_mode=WAL")
            c.executescript("""
            CREATE TABLE IF NOT EXISTS work(
                project TEXT, task TEXT, worker TEXT, title TEXT, state TEXT, mode TEXT,
                files TEXT, branch TEXT, revision TEXT, source TEXT,
                observed_at TEXT, note TEXT, PRIMARY KEY(project,task));
            CREATE TABLE IF NOT EXISTS provider_state(
                project TEXT, provider TEXT, state TEXT, remaining REAL, next_reset TEXT,
                observed_at TEXT, source TEXT, paid_allowed INTEGER DEFAULT 0,
                PRIMARY KEY(project,provider));
            CREATE TABLE IF NOT EXISTS audit(project TEXT,action TEXT,task TEXT,at TEXT,detail TEXT);
            """)
    def db(self):
        c=sqlite3.connect(self.path,timeout=10);c.row_factory=sqlite3.Row;return c
    def _validate(self,p,w):
        ident(p);ident(w.task)
        if w.state not in STATES or w.mode not in MODE or not w.title.strip() or not w.worker.strip():raise ValueError("invalid work")
        if w.mode=="write" and not w.files:raise ValueError("write reservation needs exact paths")
        if w.mode=="read_only" and w.files:raise ValueError("read-only work cannot reserve writes")
        return sorted(set(norm(f) for f in w.files))
    def _save(self,c,p,w,files,action):
        c.execute("""INSERT INTO work VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
                     ON CONFLICT(project,task) DO UPDATE SET worker=excluded.worker,title=excluded.title,state=excluded.state,mode=excluded.mode,
                     files=excluded.files,branch=excluded.branch,revision=excluded.revision,source=excluded.source,observed_at=excluded.observed_at,note=excluded.note""",
                  (p,w.task,w.worker,w.title,w.state,w.mode,json.dumps(files),w.branch,w.revision,w.source,w.observed_at or now(),w.note))
        c.execute("INSERT INTO audit VALUES(?,?,?,?,?)",(p,action,w.task,now(),w.state))
    def observe(self,p,w):
        """Record externally observed status; does not give authority or enforce locks."""
        files=self._validate(p,w)
        with closing(self.db()) as c,c:
            c.execute("BEGIN IMMEDIATE")
            self._save(c,p,w,files,"observed")
    def reserve(self,p,w):
        """Owner-only preflight. Unknown active external write scope blocks new writes."""
        files=self._validate(p,w)
        if w.state!="reserved":raise ValueError("reservation state required")
        with closing(self.db()) as c,c:
            c.execute("BEGIN IMMEDIATE")
            existing=c.execute("SELECT * FROM work WHERE project=? AND task!=?",(p,w.task)).fetchall()
            if w.mode=="write":
                for r in existing:
                    if r["state"] not in (ACTIVE|{"listed_unknown","quota_paused"}):continue
                    if r["mode"]=="unknown": raise ValueError("unknown external scope: "+r["task"])
                    if r["mode"]=="write" and any(collides(a,b) for a in files for b in json.loads(r["files"])):
                        raise ValueError("overlapping write reservation: "+r["task"])
            self._save(c,p,w,files,"reserved")
    def provider(self,p,provider,state,remaining=None,next_reset="",source="",observed_at=""):
        ident(p)
        if state not in {"available","quota_paused","unknown","offline"}:raise ValueError("bad provider state")
        if remaining is not None and not 0<=remaining<=100:raise ValueError("remaining percentage invalid")
        # This prototype deliberately never enables paid overage.
        with closing(self.db()) as c,c:
            c.execute("INSERT OR REPLACE INTO provider_state VALUES(?,?,?,?,?,?,?,0)",(p,provider,state,remaining,next_reset,observed_at or now(),source))
    def eligible(self,p,provider,max_age_s=300):
        with closing(self.db()) as c:
            r=c.execute("SELECT * FROM provider_state WHERE project=? AND provider=?",(p,provider)).fetchone()
        if not r or r["state"]!="available" or r["remaining"] is None or r["remaining"]<=0:return False
        try: age=(datetime.datetime.now(datetime.timezone.utc)-datetime.datetime.fromisoformat(r["observed_at"])).total_seconds()
        except (ValueError,TypeError):return False
        return 0<=age<=max_age_s # displayed reset does not establish capacity; require fresh check
    def snapshot(self,p):
        ident(p)
        with closing(self.db()) as c:
            workers=[dict(r) for r in c.execute("SELECT * FROM work WHERE project=? ORDER BY CASE state WHEN 'working' THEN 0 WHEN 'reserved' THEN 1 WHEN 'listed_unknown' THEN 2 ELSE 3 END,worker,task",(p,))]
            for w in workers:w["files"]=json.loads(w["files"])
            providers=[dict(r) for r in c.execute("SELECT * FROM provider_state WHERE project=? ORDER BY provider",(p,))]
        return {"project":p,"workers":workers,"providers":providers,"generated_at":now()}

def render(data):
    rows=[]
    for w in data["workers"]:
        scope="Read only — no code writes" if w["mode"]=="read_only" else (", ".join(w["files"]) if w["files"] else "Unknown — do not allocate overlapping writes")
        rows.append(f"<tr><td><b>{quote(w['worker'])}</b><small>{quote(w['title'])}</small></td><td><span class='badge {quote(w['state'])}'>{quote(w['state'].replace('_',' '))}</span></td><td>{quote(scope)}<small>{quote(w['branch'] or 'Branch not verified')}{' · '+quote(w['revision']) if w['revision'] else ''}</small></td><td>{source_link(w['source'],'Source')}<small>{quote(w['observed_at'])}</small></td><td>{quote(w['note'])}</td></tr>")
    prs=[]
    for p in data["providers"]:
        prs.append(f"<article><b>{quote(p['provider'])}</b><p>{quote(p['state'].replace('_',' '))}</p><strong>{quote(str(p['remaining'])+'%' if p['remaining'] is not None else 'Not verified')}</strong><small>Next reset: {quote(p['next_reset'] or 'not verified')}</small><small>{source_link(p['source'],'Source')} · {quote(p['observed_at'])}</small><small>Paid overage: OFF in this prototype</small></article>")
    count=len(data["workers"]);active=sum(w["state"]=="working" for w in data["workers"])
    verified=sum(w["state"]=="verified" for w in data["workers"])
    unknown=sum(w["mode"]=="unknown" and w["state"] in ACTIVE|{"listed_unknown","quota_paused"} for w in data["workers"])
    return f"""<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AIMC status — {quote(data['project'])}</title><style>
    :root{{color-scheme:dark;--bg:#101522;--panel:#1a2334;--muted:#93a1b8;--ink:#eff3ff;--accent:#6ee7b7}}
    *{{box-sizing:border-box}}body{{margin:0;padding:32px 24px;background:var(--bg);color:var(--ink);font:16px system-ui}}main{{max-width:1280px;margin:auto}}h1{{font-size:32px;margin:0 0 4px}}h2{{font-size:20px;margin:30px 0 12px}}p{{margin:8px 0;color:var(--muted)}}small{{display:block;color:var(--muted);margin-top:6px;font-size:12px;overflow-wrap:anywhere}}a{{color:#8cbdff}}.grid{{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px}}article,.banner{{padding:18px;background:var(--panel);border:1px solid #34415d;border-radius:12px}}article strong{{display:block;font-size:27px;margin:6px 0;color:var(--accent)}}.banner{{margin:18px 0;color:#fbd38d}}.scroll{{overflow-x:auto;border:1px solid #34415d;border-radius:12px}}table{{border-collapse:collapse;width:100%;min-width:850px;background:var(--panel)}}th,td{{padding:14px;text-align:left;vertical-align:top;border-bottom:1px solid #34415d}}th{{color:var(--muted);font-size:12px;text-transform:uppercase;letter-spacing:.05em}}.badge{{border-radius:12px;padding:4px 9px;font-size:12px;display:inline-block;white-space:nowrap;background:#475569}}.working{{background:#14532d;color:#bbf7d0}}.verified{{background:#0e7490}}.reserved{{background:#1e40af}}.listed_unknown{{background:#713f12;color:#fef3c7}}footer{{margin-top:20px;color:var(--muted);font-size:13px}}</style><main>
    <h1>AIMC · Project status</h1><p>{quote(data['project'])} · Read-only snapshot · {quote(data['generated_at'])}</p>
    <div class="banner">External worker status is observed, not controlled. Unknown active scopes block new write reservations. No automatic agent messaging or provider quota evasion.</div>
    <div class="grid"><article>Listed assignments<strong>{count}</strong></article><article>Observed working<strong>{active}</strong></article><article>Independently verified<strong>{verified}</strong></article><article>Unknown write scopes<strong>{unknown}</strong></article></div>
    <h2>Provider capacity</h2><div class="grid">{''.join(prs) or '<article>Not yet checked</article>'}</div>
    <h2>Work lanes</h2><div class="scroll"><table><thead><tr><th>Worker / assignment</th><th>Status</th><th>Write scope</th><th>Receipt</th><th>Note</th></tr></thead><tbody>{''.join(rows)}</tbody></table></div>
    <footer>Owner-managed status only. Not a live push feed yet. A verified result requires independent evidence; a listed worker or submitted chat is not a completed task.</footer></main></html>"""

if __name__=="__main__":
    import argparse
    p=argparse.ArgumentParser();p.add_argument("--db",required=True);p.add_argument("--project",required=True);p.add_argument("--out",required=True)
    a=p.parse_args();Path(a.out).write_text(render(Tracker(a.db).snapshot(a.project)),encoding="utf-8")
