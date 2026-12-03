#!/bin/zsh
# check-stock-drift.sh: has Herdr changed any stock mod we replaced with a copy?
#
# Our copies of Herdr's own (stock) mods record, in their mod.json "cloned_from", the
# installed.json hashes of the stock files they were copied from. Herdr updates its stock
# mods (and installed.json) on each app update; our copies stay as they are. This lists,
# per copy, every stock file whose hash changed since we copied it, so we can read what
# Herdr changed and port what is useful (see UPSTREAM.md).
# Read-only. Usage: scripts/check-stock-drift.sh   (exit 0: no drift; 1: drift found)
set -eu
repo="${0:A:h:h}"
python3 - "$repo" <<'PY'
import json, os, sys, glob
repo = sys.argv[1]
installed = json.load(open(os.path.expanduser("~/.config/herdr-app/installed.json")))
drift = False
entries = []
for mj in sorted(glob.glob(f"{repo}/mods/*/mod.json")):
    src = json.load(open(mj)).get("cloned_from")
    if isinstance(src, dict) and "installed_json_hashes" in src:
        entries.append((os.path.basename(os.path.dirname(mj)), src))
bl = f"{repo}/stock-baselines.json"
if os.path.exists(bl):
    entries += [(k, v) for k, v in json.load(open(bl)).items() if not k.startswith("_")]
for ours, src in entries:
    stock = src["name"]
    now = installed.get(stock, {})
    changed = [f for f, h in src["installed_json_hashes"].items() if now.get(f) != h]
    added = [f for f in now if f not in src["installed_json_hashes"]]
    if changed or added:
        drift = True
        print(f"{ours}: stock '{stock}' changed since herdr-app {src.get('herdr_app')}: changed {changed or '-'}, new {added or '-'}")
        print(f"  read: ~/.config/herdr-app/mods/{stock}/  vs  {repo}/mods/{ours}/")
    else:
        print(f"{ours}: stock '{stock}' unchanged since herdr-app {src.get('herdr_app')}")
sys.exit(1 if drift else 0)
PY
