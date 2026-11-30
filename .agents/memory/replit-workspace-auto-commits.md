---
name: Replit workspace auto-commits
description: Recheck workspace Git state before publishing when commits may appear during an active turn.
---

Replit may create an Agent-authored commit during an active editing turn, so files that appeared modified earlier can become part of `HEAD` before the release push.

**Why:** During Android release preparation, an Agent-authored commit appeared with the version bump while validation was still running, changing the branch tip and worktree status.

**How to apply:** Before branching, pushing, or dispatching a release, check `git status`, `git log -1`, and the exact full commit SHA; dispatch only after confirming the remote ref matches that SHA.
