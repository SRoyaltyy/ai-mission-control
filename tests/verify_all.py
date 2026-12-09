"""Static & cross-file consistency verification for AI Mission Control."""
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
EXPECTED_AGENTS = {"chatgpt", "venice", "kimi", "gemini", "grok"}


def assert_true(cond: bool, msg: str) -> None:
    if not cond:
        print(f"[FAIL] {msg}")
        sys.exit(1)
    print(f"[PASS] {msg}")


def main() -> None:
    bundle = (ROOT / "worker" / "dist" / "worker.js").read_text(encoding="utf-8")
    assert_true(len(bundle) > 10000, f"Worker bundle present ({len(bundle):,} chars)")

    # Ensure no stray relative imports remain in single-file bundle
    bad_imports = re.findall(r'^\s*import\s+.*$', bundle, flags=re.MULTILINE)
    assert_true(len(bad_imports) == 0, f"Zero stray import statements in bundle (found {len(bad_imports)})")

    # Ensure exactly one `export default` and no stray `export const/function`
    default_exports = re.findall(r'^\s*export\s+default\b', bundle, flags=re.MULTILINE)
    other_exports = re.findall(r'^\s*export\s+(?!default\b)', bundle, flags=re.MULTILINE)
    assert_true(len(default_exports) == 1, f"Exactly one default export in bundle (found {len(default_exports)})")
    assert_true(len(other_exports) == 0, f"Zero non-default exports in bundle (found {len(other_exports)})")

    # Check duplicate top-level declarations in bundle
    decls = re.findall(r'^(?:const|function|async function)\s+([A-Za-z0-9_]+)\b', bundle, flags=re.MULTILINE)
    dupes = sorted({d for d in decls if decls.count(d) > 1})
    assert_true(len(dupes) == 0, f"Zero duplicate top-level identifiers in bundle (dupes={dupes})")

    # Check all 5 agents exist across Worker, Dashboard, and Tampermonkey runner
    for rel in ["worker/src/agents.js", "docs/index.html", "docs/app.js", "runner/ai-workspace-runner.user.js"]:
        txt = (ROOT / rel).read_text(encoding="utf-8")
        missing = [a for a in EXPECTED_AGENTS if a not in txt]
        assert_true(len(missing) == 0, f"All 5 agents present in {rel} (missing={missing})")

    # Check Tampermonkey @match directives cover all 5 sites
    tm = (ROOT / "runner" / "ai-workspace-runner.user.js").read_text(encoding="utf-8")
    for domain in ["venice.ai", "chatgpt.com", "kimi.com", "gemini.google.com", "grok.com"]:
        assert_true(f"https://{domain}" in tm or f"https://www.{domain}" in tm, f"Tampermonkey @match includes {domain}")

    # Check Google Apps Script defines all 4 expected tabs
    gs = (ROOT / "sheets" / "Code.gs").read_text(encoding="utf-8")
    for tab in ["Task_Progress", "Extracted_Data", "Goals_Log", "Agent_Messages"]:
        assert_true(tab in gs, f"Apps Script handles tab {tab}")

    # Check docker-compose binds port to localhost only (never public 0.0.0.0)
    dc = (ROOT / "runner" / "24-7-free-host" / "docker-compose.yml").read_text(encoding="utf-8")
    assert_true("127.0.0.1:3000:3000" in dc, "Docker Chromium port bound safely to 127.0.0.1")

    print("\nALL STATIC CHECKS PASSED!")


if __name__ == "__main__":
    main()
