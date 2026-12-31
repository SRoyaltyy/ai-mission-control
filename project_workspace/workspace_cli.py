"""Local owner CLI. Not an MCP tool."""
import argparse,json
from pathlib import Path
from vault import Vault
from coordinator import Coordinator
def main():
    p=argparse.ArgumentParser();s=p.add_subparsers(dest="cmd",required=True)
    doc=s.add_parser("publish")
    for k in ("db","project","doc","kind","title","source","file"):doc.add_argument("--"+k,required=True)
    doc.add_argument("--owner-confirmed",action="store_true")
    revoke=s.add_parser("revoke")
    for k in ("db","project","doc"):revoke.add_argument("--"+k,required=True)
    revoke.add_argument("--revision",type=int)
    status=s.add_parser("status")
    for k in ("db","project","goal"):status.add_argument("--"+k,required=True)
    a=p.parse_args()
    if a.cmd=="publish":
        v=Vault(a.db)
        body=Path(a.file).read_text(encoding="utf-8")
        print(json.dumps({"revision":v.publish(a.project,a.doc,a.title,a.kind,a.source,body,owner_confirmed=a.owner_confirmed)}))
    elif a.cmd=="revoke":
        Vault(a.db).revoke(a.project,a.doc,a.revision);print("revoked")
    else: print(json.dumps(Coordinator(a.db).status(a.project,a.goal),indent=2))
if __name__=="__main__":main()
