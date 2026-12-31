"""Owner-curated project document store. Not a chat log or agent message bus."""
from __future__ import annotations
import hashlib, re, sqlite3, datetime
from pathlib import Path
from contextlib import closing

ID = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$")
KINDS = {"requirements", "design", "release_notes", "reference", "test_report", "decision"}
MAX_TEXT = 180_000
SECRET = re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:AIza[\w-]{30,}|AQ\.[\w-]{30,}|gh[pousr]_[A-Za-z0-9]{20,}|ctl_[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9_-]{20,})\b", re.I)
TRANSCRIPT = re.compile(r"(?im)^\s*(?:role\s*:\s*(?:user|assistant|system)|<\/?(?:user|assistant|system)>|(?:user|assistant)\s*:\s).*$")

def _id(value):
    if not isinstance(value, str) or not ID.fullmatch(value):
        raise ValueError("invalid identifier")
    return value

def timestamp():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()

class Vault:
    def __init__(self, path: str | Path):
        self.path = str(path)
        with closing(sqlite3.connect(self.path)) as c:
            c.execute("PRAGMA journal_mode=WAL")
            c.executescript("""
                CREATE TABLE IF NOT EXISTS documents(
                    project TEXT NOT NULL, doc_id TEXT NOT NULL, revision INTEGER NOT NULL,
                    title TEXT NOT NULL, kind TEXT NOT NULL, source TEXT NOT NULL, body TEXT NOT NULL,
                    sha256 TEXT NOT NULL, approved_at TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0,
                    PRIMARY KEY(project,doc_id,revision));
            """)
            c.commit()

    def _db(self):
        c = sqlite3.connect(self.path, timeout=10)
        c.row_factory = sqlite3.Row
        return c

    def publish(self, project, doc_id, title, kind, source, body, *, owner_confirmed=False):
        """Local owner operation only; do not invoke from a model/tool endpoint."""
        if not owner_confirmed:
            raise PermissionError("owner review and confirmation required")
        _id(project); _id(doc_id)
        if kind not in KINDS or not isinstance(body,str) or not body or len(body)>MAX_TEXT:
            raise ValueError("unsupported document category or length")
        if not title or len(title)>160 or not source or len(source)>400:
            raise ValueError("title and source are required")
        # Heuristic extra safety check, not proof of absence of private data.
        if SECRET.search(body+" "+source+" "+title) or TRANSCRIPT.search(body):
            raise ValueError("possible secret or conversation transcript: rejected")
        digest = hashlib.sha256(body.encode()).hexdigest()
        with closing(self._db()) as c, c:
            c.execute("BEGIN IMMEDIATE")
            last=c.execute("SELECT revision,sha256,revoked FROM documents WHERE project=? AND doc_id=? ORDER BY revision DESC LIMIT 1",(project,doc_id)).fetchone()
            if last and last["sha256"]==digest and not last["revoked"]:
                return int(last["revision"])
            rev=int(last["revision"])+1 if last else 1
            c.execute("INSERT INTO documents(project,doc_id,revision,title,kind,source,body,sha256,approved_at) VALUES(?,?,?,?,?,?,?,?,?)",
                      (project,doc_id,rev,title,kind,source,body,digest,timestamp()))
            return rev

    def revoke(self, project, doc_id, revision=None):
        _id(project);_id(doc_id)
        with closing(self._db()) as c,c:
            if revision is None:
                c.execute("UPDATE documents SET revoked=1 WHERE project=? AND doc_id=?",(project,doc_id))
            else:
                c.execute("UPDATE documents SET revoked=1 WHERE project=? AND doc_id=? AND revision=?",(project,doc_id,revision))

    def list(self, project, query="", limit=20):
        _id(project)
        limit=max(1,min(50,int(limit)))
        if not isinstance(query,str) or len(query)>200: raise ValueError("query too long")
        # Search literal text, not SQL wildcard syntax supplied by a model.
        with closing(self._db()) as c:
            rows=c.execute("""SELECT project,doc_id,revision,title,kind,source,sha256,approved_at
             FROM documents AS d WHERE project=? AND revoked=0
             AND revision=(SELECT MAX(revision) FROM documents WHERE project=d.project AND doc_id=d.doc_id)
             AND (instr(lower(title),lower(?))>0 OR instr(lower(body),lower(?))>0)
             ORDER BY approved_at DESC, doc_id LIMIT ?""",(project,query,query,limit)).fetchall()
            return [dict(r) for r in rows]

    def read(self,project,doc_id,revision=None,offset=0,limit=12000):
        _id(project); _id(doc_id)
        if not isinstance(offset,int) or offset<0: raise ValueError("invalid offset")
        limit=max(1,min(20000,int(limit)))
        with closing(self._db()) as c:
            if revision is None:
                r=c.execute("SELECT * FROM documents WHERE project=? AND doc_id=? ORDER BY revision DESC LIMIT 1",(project,doc_id)).fetchone()
            else:
                r=c.execute("SELECT * FROM documents WHERE project=? AND doc_id=? AND revision=?",(project,doc_id,int(revision))).fetchone()
            if not r or r["revoked"]: raise KeyError("document/revision not available")
            if hashlib.sha256(r["body"].encode()).hexdigest()!=r["sha256"]:
                raise ValueError("document hash mismatch")
            x={k:r[k] for k in ("project","doc_id","revision","title","kind","source","sha256","approved_at")}
            x.update(text=r["body"][offset:offset+limit],offset=offset,total_chars=len(r["body"]),next_offset=offset+limit if offset+limit<len(r["body"]) else None)
            return x
