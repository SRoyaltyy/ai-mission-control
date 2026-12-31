import asyncio, tempfile, subprocess, sys, socket, os
from pathlib import Path
import httpx
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from vault import Vault
async def main():
    with tempfile.TemporaryDirectory() as td:
        path=Path(td)/"demo.sqlite"
        v=Vault(path)
        v.publish("demo","spec","Demonstration requirements","requirements","synthetic fixture","A parser must reject stale/redacted input.",owner_confirmed=True)
        v.publish("other","private","Other project","reference","synthetic fixture","Must never appear.",owner_confirmed=True)
        sock=socket.socket();sock.bind(("127.0.0.1",0));port=sock.getsockname()[1];sock.close()
        p=subprocess.Popen([sys.executable,str(ROOT/"mcp_reader.py"),"--db",str(path),"--project","demo","--port",str(port)],stdout=subprocess.PIPE,stderr=subprocess.PIPE)
        try:
            async with httpx.AsyncClient(timeout=4,trust_env=False) as client:
                url=f"http://127.0.0.1:{port}/mcp/v1"
                for _ in range(80):
                    try:
                        r=await client.get(url)
                        if r.status_code in (405,400,406):break
                    except httpx.HTTPError:pass
                    await asyncio.sleep(.1)
                else:raise RuntimeError("MCP server did not become ready")
                async with streamable_http_client(url,http_client=client) as (read,write,_):
                    async with ClientSession(read,write) as session:
                        init=await session.initialize()
                        assert init.protocolVersion in ("2025-11-25","2025-06-18","2025-03-26"),init.protocolVersion
                        tools=await session.list_tools()
                        assert {t.name for t in tools.tools}=={"search_project_documents","read_project_document"}
                        assert all(t.annotations.readOnlyHint for t in tools.tools)
                        search=await session.call_tool("search_project_documents",{"query":"parser"})
                        assert not search.isError and "Demonstration requirements" in str(search.content)
                        assert "Other project" not in str(search.content)
                        doc=await session.call_tool("read_project_document",{"doc_id":"spec"})
                        assert not doc.isError and "reject stale/redacted input" in str(doc.content)
                        denied=await session.call_tool("read_project_document",{"doc_id":"private"})
                        assert denied.isError
                        blocked=await session.call_tool("execute_command",{"command":"noop"})
                        assert blocked.isError
                        print("PASS actual Streamable HTTP MCP initialize",init.protocolVersion,
                              "tools/list, search/read, project isolation, no shell dispatcher")
        finally:
            p.terminate();p.wait(timeout=5)
if __name__=="__main__":asyncio.run(main())
