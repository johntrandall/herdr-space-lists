# Keeping John's fork current: upstream Space Lists and replaced stock panels

**Start here.** This repo is John's fork of the Space Lists mod (upstream `AlexJoom/herdr-space-lists`, branch `main`; remote `origin`, never pushed to). John's public GitHub fork is https://github.com/johntrandall/herdr-space-lists (remote `johntrandall`, created 2026-12-03): push `deployed`, `feat/*` and `local/*` there after each change (`git push johntrandall deployed 'refs/heads/feat/*:refs/heads/feat/*'`). Our changes live on `feat/*` branches, merged into `deployed`, and `scripts/install-local.sh` installs `deployed` into the Herdr app. Two of our mods **replace a stock panel** that Herdr itself ships and updates. Herdr's updates go to its stock copy, not to ours, so we must look at them ourselves:

| Our mod | Replaces stock mod | Where it is used | Baseline recorded in |
|---|---|---|---|
| `space-groups` (Space Lists) | `spaces` (the Spaces sidebar) | `main-lists` layout, spaces block | `stock-baselines.json` |
| `sheet-side-lists` (agents grouped by list) | `sheet-side` (sidebar sheet; its Agents part) | `main-lists` layout, `agents` block | `mods/sheet-side-lists/mod.json` → `cloned_from` |

A "baseline" is the set of hashes Herdr records for each stock file in `~/.config/herdr-app/installed.json`, taken when we last reviewed that stock mod.

## On every Herdr app update (the "Herdr 0.1.x is ready · Restart" notice)

1. After Herdr restarts on the new version, run `scripts/check-stock-drift.sh`. It is read-only and lists every stock file that changed since its baseline (exit 1 when anything changed).
2. For each changed stock mod, read what Herdr changed: diff `~/.config/herdr-app/mods/<stock>/` against our copy (`mods/<ours>/`), and read Herdr's update notes (`~/.config/herdr-app/update-notes.json` and `update-notes-cache.md`).
3. Decide per change: **port it** (new feature or fix we want: bring it into our copy on a `feat/*` branch, merge to `deployed`, install), **skip it** (only touches what we replaced), or **ask John** (a visible feature he may want). Never copy the whole stock file over ours: that drops our features.
4. Update the baseline to the new hashes and Herdr version (`stock-baselines.json`, or `cloned_from` in the copy's `mod.json`), with the review date, and commit.
5. Also check that our mods still load: `herdr-app check ~/.config/herdr-app/mods/<ours>` and look at the sidebar. A Herdr change to the mod API breaks every mod, not just copies.

## Upstream Space Lists releases

The mod's own "Update" button is switched off in this fork (it would replace the folder with upstream's release and drop our features). To take an upstream release: `git fetch origin`, merge `origin/main` into `deployed`, resolve conflicts with our `feat/*` changes, install, look.
