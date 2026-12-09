"""Bundle worker/src/*.js into a single paste-ready worker/dist/worker.js for Cloudflare Dashboard."""
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / "worker" / "src"
OUT = ROOT / "worker" / "dist" / "worker.js"

ORDER = ["agents.js", "dag.js", "prompts.js", "sheets.js", "index.js"]


def strip_module_glue(code: str, is_entry: bool) -> str:
    # Remove local relative imports (single-line)
    code = re.sub(r'^\s*import\s+.*?from\s+["\']\.\/[^"\']+["\'];?\s*$', '', code, flags=re.MULTILINE)
    if not is_entry:
        # Strip `export ` prefix on top-level declarations so everything shares one module scope
        code = re.sub(r'^export\s+(?=(?:const|let|var|function|async\s+function|class)\b)', '', code, flags=re.MULTILINE)
    return code.strip()


def main() -> None:
    parts = [
        "// =============================================================================",
        "// AI Mission Control — Single-File Cloudflare Worker Bundle (auto-generated)",
        "// Paste this entire file into Cloudflare Dashboard -> Workers -> Edit Code.",
        "// Requires KV binding: MISSION_KV, Secret: ADMIN_TOKEN",
        "// Optional Secrets: SHEETS_WEBHOOK_URL, SHEETS_WEBHOOK_SECRET",
        "// =============================================================================",
        "",
    ]
    for name in ORDER:
        raw = (SRC / name).read_text(encoding="utf-8")
        cleaned = strip_module_glue(raw, is_entry=(name == "index.js"))
        parts.append(f"// --- {name} ---\n{cleaned}\n")

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text("\n".join(parts), encoding="utf-8")
    print(f"Bundled {OUT} ({OUT.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
