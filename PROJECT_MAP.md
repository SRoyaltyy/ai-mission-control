# Standing project-map documentation rule (owner directive)

Every substantive project change must be accompanied by a factual, human-readable project record. Treat it as part of the definition of done, for work by any developer or authorized tool, not as an AI-to-AI message or automated dispatch channel.

1. Before work, read the existing project map, source requirements and current committed revision; do not assume draft or deployed state is the same as main.
2. For every component added, modified, removed or renamed, write **what it is** and **why it exists/changed** in simple English, exact path or identifier, operation, UTC date, dependency/prerequisite links, known limitations and purpose. Use factual evidence and distinguish designed, implemented, tested, rejected, deployed and unknown.
3. Include a short per-change Markdown record under `project-map/changes/` with a unique timestamp + descriptive suffix, in the same commit as substantive changes whenever possible. Use the base commit in the record; the containing Git commit supplies the actual change SHA and Git timestamp (do not try to make a commit self-reference its own hash). Document actual test commands/outcomes and what wasn't run; never invent a percentage or claim a test passed on preliminary/synthetic data. No recursive record for an administrative map-only refresh.
4. GitHub is the source of truth for committed code. Put human-readable deliverables, approved reports, test evidence and supporting copies in the owner's private project Drive folder when supported, with timestamp, version, and Git reference. If working in a web chat without repository write permission, return the complete draft/test artifacts with their evidence and status; save authorized copies to Drive where available, never claim a commit or deployment that did not take place. Do not share outside the owner's authorized account. Do not copy credentials, protected raw audio, personal information, raw prompts or chat history.
5. The owner-maintained living inventory is generated from real repository revisions and approved project artifacts. Keep records factual and standalone, not task instructions to another agent, chat messages, quota workarounds or automated agent-to-agent communication. Uncommitted work must be explicitly labeled draft; changes are visible to repo polling after the commit is pushed.
6. For each milestone, state its prerequisite(s), defined acceptance condition, and evidence-backed state. Position on the 0–100 roadmap represents ordering/dependency, not an accuracy percentage. Only independently measured acceptance can make a gate green.

## Change record template

- UTC time:
- Base revision:
- Component/path:
- Operation: added / changed / removed / renamed
- What:
- Why:
- Dependencies / prerequisites:
- Evidence / artifact link:
- Tests performed and results:
- Status / limitations:

The owner stores private inventory and project artifact links in their authenticated workspace; never hard-code a private workspace identifier in the public repository.
