# Space Lists: notes for agents

A Herdr mod: the Spaces sidebar with lists, pins and "Open in file manager". RECIPE.md is the brief of the mod; README.md is for users.

## Releases

Every change that users get goes out as a release. Read RELEASING.md before you change a version, tag or release; it has the steps and the checks. In short: a new `"version"` in `mods/space-groups/mod.json`, an entry at the top of CHANGELOG.md, a tag `vX.Y.Z` and `gh release create` with that entry.

The mod checks GitHub for new release tags once a day and has an **Update** button (`update.js`, `version.js`). So the tag must equal `"v" + version` in `mod.json`, or Update refuses the download.

## Herdr runs only the GitHub release

The installed copy in `~/.config/herdr-app/mods/space-groups/` is always a release from GitHub, as users get it. To try a change on this computer: release it, then install it with the sidebar's **Update** button (delete `~/.config/herdr-app/data/space-groups/updates.json` to make the check run now) or from `git clone --depth 1 --branch vX.Y.Z`. Then compare the installed folder with a fresh clone of the tag (`diff -r`). Herdr writes `gpui-kit.d.ts` and `jsconfig.json` into the folder itself; they do not count.

## Names

The display name is **Space Lists** and the repo is `AlexJoom/herdr-space-lists`. The mod was first called Space Groups, so the folder, the layout id (`"mod": "space-groups"`) and the saved keys (`space-groups.*`) keep the name `space-groups`. Keep them: if they change, existing installs lose their lists and pins.

## Other

- The README must name every network request the mod makes and say how to turn it off.
- MARKETING.md is local only (in .gitignore): draft posts, not for the public repo.
- The README animation is made from `demo/`; demo/README.md tells how to make it again.
- Write user-facing text (README, CHANGELOG, UI strings) in ASD-STE100 Simplified Technical English.

## John's fork: updates

On every Herdr app update and every upstream Space Lists release, follow UPSTREAM.md: run `scripts/check-stock-drift.sh` and review the stock panels we replaced (`spaces`, `sheet-side`) for features to port.
