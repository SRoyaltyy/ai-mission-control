/* AIMC living project inventory: deterministic, side-effect-free transform.
   It accepts already-authorized Git tree metadata and source text. It does not
   collect prompts, execute repository contents, or contact any AI service.
   Do not send private results to public repositories. */
export function completeTree(tree) {
  if(!tree || tree.truncated !== false || !Array.isArray(tree.tree)) throw Error("incomplete tree; retain last good snapshot");
  const entries=tree.tree.filter(x=>x.type==="blob"||x.type==="commit");
  if(new Set(entries.map(x=>x.path)).size!==entries.length) throw Error("duplicate path");
  if(entries.some(x=>typeof x.path!=="string"||!(/^[0-9a-f]{40}$/i.test(x.sha)))) throw Error("invalid tree entry");
  return entries;
}
export function diffTrees(previous,next){
  const old=new Map(previous.map(x=>[x.path,x])), cur=new Map(next.map(x=>[x.path,x]));
  return {added:next.filter(x=>!old.has(x.path)),modified:next.filter(x=>old.has(x.path)&&old.get(x.path).sha!==x.sha),removed:previous.filter(x=>!cur.has(x.path))};
}
export function eligible(path,size){return /\.(py|js|mjs|ts|tsx|jsx|gs|sh|ps1)$/i.test(path)&&size>0&&size<=200000&&!path.startsWith(".agents/")&&!/(^|\/)(?:\.env(?:\.|$)|credentials?|secrets?)(?:\/|$)/i.test(path)}
export function category(p){
 if(/(^|\/)(tests?|test[_-])|\.test\./i.test(p))return "Test / verification";
 if(/(^|\/)(docs?|\.agents)\/|\.md$|\.txt$/i.test(p))return "Documentation / text";
 if(/requirements|package(-lock)?\.json|wrangler|\.gitignore|\.env\.example|Dockerfile|compose|\.toml$/i.test(p))return "Configuration / dependency";
 if(/\.(sqlite|db|csv|parquet|jsonl|json|wav|mp3|png|jpg|zip)$/i.test(p))return "Data / asset / manifest";
 if(/(^|\/)(web|site|dashboard)\//i.test(p))return "Web interface";
 if(/(^|\/)(tools|scripts|maintenance)\//i.test(p))return "Tooling / maintenance";
 if(/(^|\/)(cloudflare|worker)\//i.test(p))return "Cloud / gateway";
 return "Application / support code";
}
export function lexical(path,source,actualSha,expectedSha) {
  if(actualSha!==expectedSha)throw Error("blob hash mismatched");
  const py=path.endsWith(".py");
  const symbols=py?[...source.matchAll(/^(?:async\s+)?(?:def|class)\s+([A-Za-z_]\w*)/gm)].map(m=>m[1]):[...source.matchAll(/^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|class)\s+([A-Za-z_$][\w$]*)/gm)].map(m=>m[1]);
  const imports=py?[...source.matchAll(/^\s*(?:from\s+([.\w]+)\s+import\s+([^\n#]+)|import\s+([\w., ]+))/gm)].flatMap(m=>m[1]?[m[1]]:m[3].split(",").map(s=>s.trim().split(/\s+/)[0])):[...source.matchAll(/(?:\bfrom\s*|\bimport\s*|\brequire\(\s*)["']([@/\w.\-]+)["']/g)].map(m=>m[1]);
  return {lines:source.split("\n").length,symbols:[...new Set(symbols)],imports:[...new Set(imports)],sha:actualSha};
}
function normalize(p){let parts=[];for(const s of p.split("/")){if(s===".."){if(!parts.length)return null;parts.pop()}else if(s!=="."&&s)parts.push(s)}return parts.join("/")}
export function resolveLocal(paths,p,i) {
  const dir=p.split("/").slice(0,-1).join("/");let c=[];
  if(p.endsWith(".py")){
    const rel=i.match(/^\.+/)?.[0].length??0,mod=i.replace(/^\.+/,"").replace(/\./g,"/");
    if(rel){const dirParts=dir?dir.split("/"):[];if(rel>dirParts.length+1)return null;const base=dirParts.slice(0,dirParts.length-rel+1).join("/");c=[normalize(base+"/"+mod+".py"),normalize(base+"/"+mod+"/__init__.py")]}
    else{
      const suffixes=[mod+".py",mod+"/__init__.py"];
      for(const candidate of paths) if(suffixes.some(s=>candidate===s||candidate.endsWith("/"+s))) c.push(candidate);
    }
  } else if(i.startsWith(".")){
    const q=normalize(dir+"/"+i);if(q===null)return null;c=[q,q+".js",q+".mjs",q+".ts",q+".tsx",q+"/index.js",q+"/index.ts"];
  }
  const m=[...new Set(c.filter(t=>t&&paths.has(t)&&t!==p))];return m.length===1?m[0]:null;
}
export function pinLink(repo,commit,path) {if(!/^[\w.-]+\/[\w.-]+$/.test(repo)||!(/^[0-9a-f]{40}$/i.test(commit)))throw Error("invalid repository or commit");return "https://github.com/"+repo+"/blob/"+commit+"/"+path.split("/").map(encodeURIComponent).join("/")}
