@AGENTS.md
@.kiro/steering/project.md
@.kiro/steering/review.md

# Claude Code notes
- Same rules as Kiro (steering files above). The handoff flow is identical: when Abbir says "run the handoff", read `.kiro/handoff/prompt.md` from disk and do exactly that task; write the report to `.kiro/handoff/report.md` (first line = the prompt's first line).
- Studio rule: if the handoff prompt has a `<!-- studio -->` block, don't commit, merge or push: run the checks, write the report and stop; Agent Studio does git. The branch workflow below applies only to prompts without that block.
- Branch workflow for every handoff: start a new branch from an up-to-date `main` (name given in the prompt, e.g. `task-43-line-attribution`). When the work is done and all checks and the reviewer pass: commit on the branch, `git checkout main`, `git merge --no-ff <branch>`, then `git push origin main`. If any check fails, don't commit or merge; report it.
- Never commit `.kiro/handoff/`, `.env`, `logs/`, `scripts/oneoff/`, `.claude/settings.local.json` or secrets. Show `git status --short` before every commit.
- Never run `git reset --hard`, `git clean`, `git rebase`, `rm -rf`, or `shopify app deploy`/`release`.
- Never write to customer 10230090825813 (Abbir's real account) from scripts; use `TEST_CUSTOMER_ID`.
- Don't change build size limits without asking. Reply to Abbir in Roman Urdu; code, docs and reports in English.
