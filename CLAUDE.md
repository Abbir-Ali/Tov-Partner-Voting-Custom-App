@AGENTS.md
@.kiro/steering/project.md
@.kiro/steering/review.md

# Claude Code notes
- The builder is Claude Code. When Abbir says "run the handoff", read `.kiro/handoff/prompt.md` from disk and do exactly that task; write the report to `.kiro/handoff/report.md` (first line = the prompt's first line). Read `.kiro/handoff/decisions.md` for Abbir's standing decisions.
- Run your own reviewer (a subagent, not yourself) on the changed files before committing; put its findings in the report.
- Branch workflow for every handoff: start a new branch from an up-to-date `main` (name given in the prompt, e.g. `task-43-line-attribution`). When the work is done and all checks and the reviewer pass: commit on the branch, `git checkout main`, `git merge --no-ff <branch>`, then `git push origin main`. If any check fails, don't commit or merge; report it.
- Never commit `.kiro/handoff/`, `.env`, `logs/`, `scripts/oneoff/`, `.claude/settings.local.json` or secrets. Show `git status --short` before every commit.
- Never use the Shopify connector / Shopify MCP tools (store_info, theme tools, graphql) in this project: they are connected to TOV's LIVE store (tovfurniture.com). Use only the Shopify CLI (`shopify app dev`), which points to the dev store abbir-official-dev-store. If a step seems to need the connector, skip it and list it under Not tested.
- Never run `git reset --hard`, `git clean`, `git rebase`, `rm -rf`, or `shopify app deploy`/`release`.
- Scripts use `TEST_CUSTOMER_ID`. Abbir's dev-store account abbirali113@gmail.com (10230090825813) is the browser test customer: UI writes allowed, undo every change and list it in the report.
- Never stop to ask mid-run: follow decisions.md 'Autonomy, 8 Dec' (raise a size limit to the smallest fitting value and report it; skip only checks that need Abbir and list them under Not tested). Reply to Abbir in Roman Urdu; code, docs and reports in English.
- Every prompt starts with `Lane: FAST` or `Lane: FULL`. No lane = FULL.
- FULL lane: everything above (reviewer subagent, all checks, screenshots as the prompt asks).
- FAST lane (small fixes; Abbir's chat Claude reviews the diff afterwards): skip the reviewer subagent and the spec/docs updates unless the prompt asks. Run only `npm run lint` and the build(s) for the files you touched (`npm run build:vote` for anything under app/vote-page, app/results-page or app/wishlist-page; `npm run build` if app/routes or app/models changed). Run `npm run test:vote` only if app/vote-page changed. Verify UI with one check of the changed screen (DOM text or one screenshot), not a full matrix. Clean up any test boards. Keep the report short: hashes, size, what you checked, anything odd. Commit, merge --no-ff and push as usual if the checks pass.
