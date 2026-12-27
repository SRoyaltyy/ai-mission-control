"""Static & cross-file consistency verification for AI Mission Control v2.0."""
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
    assert_true("WORKER_VERSION = '2.1.0'" in bundle, "Worker bundle version is 2.1.0")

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

    # Verify v2.0 key resilience features exist in bundle
    for feat in ["/api/runner/release", "/api/goal/unlock", "/api/fleet/pacing", "/api/explainer/chat", "buildExplainerPrompt", "rescueMarkdownAsExecution", "buildFallbackGroupDag", "consensus_brief"]:
        assert_true(feat in bundle, f"Worker bundle includes v2.0 feature: {feat}")

    # Verify Priority Lane 0 rate-limit, human-safe cooldowns, idleWait, and mega-prompt RPC limits
    src_index = (ROOT / "worker" / "src" / "index.js").read_text(encoding="utf-8")
    for snippet in [
        "RPC_LEASE_TIMEOUT_MS = 360 * 1000",
        "RPC_MAX_PROMPT_CHARS = 96000",
        "finalContent.slice(0, 128000)",
        "Math.max(15, Math.min(480, Number(body.timeout_sec || 120)))",
        "function isRpcJobTimedOut(",
        "function rpcCooldownSeconds(",
        "fresh_chat: nextRpc.fresh_chat !== false",
        "session: nextRpc.session || null",
        "function wrapStorage(",
        "MISSION_DB",
        "kv_store",
        "(agentId === 'gemini' || agentId === 'grok' || agentId === 'venice') ? 12 : 45",
    ]:
        assert_true(snippet in bundle and snippet in src_index, f"Worker includes hardened RPC setting: {snippet}")
    assert_true("cooldown_seconds: 6" not in bundle and "cooldown_seconds: 6" not in src_index, "Legacy 6s RPC cooldown removed")
    cap_idx = src_index.find("reason: 'hourly_rate_cap'")
    lease_idx = src_index.find("nextRpc.status = 'leased'")
    assert_true(0 <= cap_idx < lease_idx, "Hourly rate limit enforced in Priority Lane 0 BEFORE leasing RPC job")

    # Check all 5 agents exist across Worker, Dashboard, and Tampermonkey runner
    for rel in ["worker/src/agents.js", "docs/index.html", "docs/app.js", "runner/ai-workspace-runner.user.js"]:
        txt = (ROOT / rel).read_text(encoding="utf-8")
        missing = [a for a in EXPECTED_AGENTS if a not in txt]
        assert_true(len(missing) == 0, f"All 5 agents present in {rel} (missing={missing})")

    # Check Tampermonkey v2.1 hardening, @noframes & Trusted Types CSP safety (ZERO innerHTML!)
    tm = (ROOT / "runner" / "ai-workspace-runner.user.js").read_text(encoding="utf-8")
    assert_true("@version      2.1." in tm, "Tampermonkey runner version is 2.1.x")
    assert_true("// @noframes" in tm and "window.top !== window.self" in tm, "Tampermonkey blocks hidden iframes (fixes Gemini /_/bscframe hijack)")
    assert_true("mat-progress-spinner" not in tm, "Global mat-progress-spinner false-generating bug removed")
    assert_true("aimc_sessions_" in tm and "isSameChatUrl" in tm, "Tampermonkey supports sticky single-chat sessions")
    assert_true("@updateURL" in tm and "@downloadURL" in tm, "Tampermonkey includes auto-update URLs")
    assert_true(".innerHTML" not in tm, "Tampermonkey runner has ZERO .innerHTML usage (Trusted Types CSP safe)")
    assert_true("/api/runner/release" in tm, "Tampermonkey calls /api/runner/release immediately on error")
    assert_true("extractCleanReply" in tm and "findLatestNonEchoReply" in tm, "Tampermonkey includes clean DOM extractor and prompt-echo guard")
    for domain in ["venice.ai", "chatgpt.com", "kimi.com", "gemini.google.com", "grok.com"]:
        assert_true(f"https://{domain}" in tm or f"https://www.{domain}" in tm, f"Tampermonkey @match includes {domain}")

    # Check Google Apps Script defines all 4 expected tabs
    gs = (ROOT / "sheets" / "Code.gs").read_text(encoding="utf-8")
    for tab in ["Task_Progress", "Extracted_Data", "Goals_Log", "Agent_Messages"]:
        assert_true(tab in gs, f"Apps Script handles tab {tab}")

    # Check docker-compose binds port to localhost only (never public 0.0.0.0)
    dc = (ROOT / "runner" / "24-7-free-host" / "docker-compose.yml").read_text(encoding="utf-8")
    assert_true("127.0.0.1:3000:3000" in dc, "Docker port bound safely to 127.0.0.1")

    print("\nALL STATIC CHECKS PASSED!")


if __name__ == "__main__":
    main()
