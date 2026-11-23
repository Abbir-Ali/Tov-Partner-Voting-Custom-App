@AGENTS.md
@.kiro/steering/project.md
@.kiro/steering/review.md

# Claude Code notes
- Same rules as Kiro (steering files above). The handoff flow is identical: when Abbir says "run the handoff", read `.kiro/handoff/prompt.md` from disk and do exactly that task; write the report to `.kiro/handoff/report.md` (first line = the prompt's first line).
- Never commit unless the prompt is a "commit" handoff. Never commit `.kiro/handoff/`, `.env`, `logs/` or secrets. Never push.
- Never write to customer 10230090825813 (Abbir's real account) from scripts; use `TEST_CUSTOMER_ID`.
- Don't change build size limits without asking. Reply to Abbir in Roman Urdu; code, docs and reports in English.
