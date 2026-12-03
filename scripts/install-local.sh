#!/bin/zsh
# install-local.sh: copy John's fork of Space Lists into the Herdr app and reload it.
#
# Canonical source: this repo, branch `deployed`, folder mods/space-groups/.
# Installed copy:  ~/.config/herdr-app/mods/space-groups/ (a real folder, not a link,
#   so Herdr hot-reloads it; every window's mods folder links to that one).
# Steps: refuse unless on `deployed` with a clean mods/ folder; replace a leftover link
#   with a folder; rsync the mod in (--delete, so removed files go); `herdr-app check` it;
#   then in every open Herdr window switch the layout away and back, because the
#   secondary windows read the mods folder through a link and never hot-reload.
# Usage: scripts/install-local.sh [--force]   (--force skips the branch/clean check)
set -eu
repo="${0:A:h:h}"
src="$repo/mods/space-groups/"
dst="$HOME/.config/herdr-app/mods/space-groups"

if [[ "${1:-}" != "--force" ]]; then
  branch="$(git -C "$repo" branch --show-current)"
  [[ "$branch" == deployed ]] || { echo "install-local: on branch '$branch', not 'deployed' (use --force to install anyway)" >&2; exit 1; }
  [[ -z "$(git -C "$repo" status --porcelain -- mods)" ]] || { echo "install-local: uncommitted changes under mods/; commit them first (or --force)" >&2; exit 1; }
fi

[[ -L "$dst" ]] && trash "$dst"          # the old install was a link into this repo
mkdir -p "$dst"
rsync -a --delete "$src" "$dst/"
herdr-app check "$dst" 2>&1 | grep -v -E '^\s*WARN' | tail -2
# John's copy of Herdr's stock sidebar sheet (agents grouped by list), installed the same way.
if [[ -d "$repo/mods/sheet-side-lists" ]]; then
  dst2="$HOME/.config/herdr-app/mods/sheet-side-lists"
  mkdir -p "$dst2"
  rsync -a --delete --exclude gpui-kit.d.ts --exclude jsconfig.json "$repo/mods/sheet-side-lists/" "$dst2/"
  herdr-app check "$dst2" 2>&1 | grep -v -E '^\s*WARN' | tail -2
fi
# Let every window finish the hot reload the copy just started before switching layouts: a
# layout switch that lands mid-render leaves "This view could not be rendered: interrupted" on
# screen until the next change (seen 2026-12-03; renders themselves take 11-17 ms).
sleep 4

for home in "$HOME/.config/herdr-app" "$HOME"/.config/herdr-app-*(N/); do
  layout="$(HERDR_APP_HOME="$home" herdr-app status 2>/dev/null | python3 -c 'import sys,json;print(json.load(sys.stdin)["layout"])' 2>/dev/null)" || continue
  [[ -n "$layout" ]] || continue
  other=main; [[ "$layout" == main ]] && other=terminals
  HERDR_APP_HOME="$home" herdr-app do layout.switch "{\"name\":\"$other\"}" >/dev/null 2>&1
  sleep 1
  # Switch back and confirm it took: under heavy load a switch can fail silently, and a window
  # left on the other layout would be read as its own layout by the next run (2026-12-03:
  # the Development window was stranded on `main` that way).
  back=""
  for try in 1 2 3 4 5; do
    HERDR_APP_HOME="$home" herdr-app do layout.switch "{\"name\":\"$layout\"}" >/dev/null 2>&1
    back="$(HERDR_APP_HOME="$home" herdr-app status 2>/dev/null | python3 -c 'import sys,json;print(json.load(sys.stdin)["layout"])' 2>/dev/null)"
    [[ "$back" == "$layout" ]] && break
    sleep 2
  done
  if [[ "$back" == "$layout" ]]; then echo "reloaded ${home:t} ($layout)"
  else echo "install-local: ${home:t} did not switch back to '$layout' (now '$back'); run: HERDR_APP_HOME=$home herdr-app do layout.switch '{\"name\":\"$layout\"}'" >&2; fi
done
