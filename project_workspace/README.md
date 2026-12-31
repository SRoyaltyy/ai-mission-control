# AIMC Project Workspace — isolated proof of concept

**Status: locally tested, not deployed or connected to any Google account.** No existing AIMC endpoint, agent queue, production repo, credential or VM has been changed.

## Purpose and boundaries

Two independent components are intentionally separate:

1. **Owner-curated Project Reference Vault**: versioned, hash-checked reference documents with a static, project-scoped, read-only MCP interface. No transcript input, no full conversation context, no group chat/message dispatch, no other agent calls, no arbitrary tool discovery, no shell, no new permissions. For real private documents, first implement proper OAuth 2.1, HTTPS, owner-authenticated publication, encryption, revocation, access logs, and review with Google's developer mode.
2. **Independent work coordinator**: SQLite DAG, task leases, project-wide exact file conflict detection, lease expiry and retries, three-attempt cap, review queue and goal completion after every task is independently accepted. This is an internal component for explicitly authorized coding environments or human operators. It is not reachable through the Gemini connector. It has no actual model-provider adapter, no command executor or authentication service yet. Actor names are trusted local operator labels; production requires verified identities. Test receipts are reviewer-recorded, not automatically attested.

Do not combine the two into an agent-to-agent MCP relay. Google Connected Apps policy prohibits autonomous agent-to-agent communication and collecting full conversation history. See:
- https://developers.google.com/connected-apps/connected-apps-policy
- https://developers.google.com/connected-apps/mcp/server-optimization
- https://developers.google.com/connected-apps/mcp/oauth
- https://aistudio.google.com/docs/google-ai-plan-in-other-apps

For independent Gemini web red-teaming, use native Task mode and the repo import, or the future approved reference connector. The user explicitly initiates the task and reviews the resulting findings. For actual multi-agent automatic work, use permitted model APIs/official coding environments, respecting quota and billing. The Ultra pilot is limited in time and separate from the Gemini web allowance.

## Local install and check

Python 3.12+, official MCP SDK 1.29.0. No model key or paid API needed.

```bash
python -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
python -m unittest discover -s tests -v
python tests/test_mcp.py
```

The actual HTTP client test negotiates MCP 2025-11-25 and checks that only two static read-only tools are discoverable, exact project isolation is enforced, and unsupported execution calls fail.

## Local reference reader demo

```bash
python workspace_cli.py publish --db demo.sqlite --project demo --doc spec --kind requirements --title 'Synthetic parser requirement' --source 'owner-approved example' --file demo_spec.md --owner-confirmed
python mcp_reader.py --db demo.sqlite --project demo --port 8765
```

Use only synthetic or genuinely owner-reviewed references. Secret detection is heuristic, not a reliable classifier. This demo intentionally serves local loopback only; never expose it publicly as-is. No private materials should be supplied to an unauthenticated service.

## Internal orchestration case study

A synthetic stock-parser regression goal has two independent tasks: write a regression test and check documentation; a third integration task follows both. Different workers lease disjoint files. A failed review returns the task; a later review marks the same task verified only if every criterion passes. A vanished worker's lease expires and its stale submission is rejected. The goal closes only after all three tasks pass.

These checks are demonstrable in tests/test_core.py. Next engineering steps: connect the coordinator to a real sandboxed worktree/test runner (fixed approved operations), verify runner identities and receipts, integrate with the existing AIMC DAG as a versioned separate service, develop a legitimate export/checkpoint workflow for owner-owned project artifacts, and test using synthetic goals. No production rollout until these are validated, and no new MCP access until permission is explicitly approved.
