// Drop a tab from the tab bar on the sidebar:
//   - on a space's row: the tab moves into that space (as its last tab);
//   - on a list's header: the tab becomes a new space in that list;
//   - on the Pinned header: the tab becomes a new pinned space.
//
// The tab bar is another mod. While a tab is dragged, it publishes
// shared("tab-drag") = { tab, space, name, at }; the sidebar reads it on mouse up.
// (In this install the tab bar is `sheet-tabs-join`, built by
// ~/.claude/scripts/herdr-app-join-patch, which adds that publish.)
//
// How a tab moves (Verified 2026-12-03 in TEST spaces): each terminal is parked
// (its pane goes, it keeps running, and park removes its herdr.* labels), then
// labelled herdr.space=<target> herdr.tab=<new id>. Herdr adopts a labelled
// terminal where its labels say, and an id it does not know becomes a new space
// or tab. Nothing is shown or focused, so the window stays where it is. A tab's
// terminals land together in one tab (side by side; the old split shape is not
// kept). The emptied tab, and an emptied space, close themselves. Mod panes in
// the source tab stay behind.

import { spaces, panes, run, hc, exec, notify } from "herdr";
import { assign, togglePin, isPinned } from "./store.js";

const HEX = "0123456789abcdef";
const newId = (prefix) => prefix + Array.from({ length: 32 }, () => HEX[Math.floor(Math.random() * 16)]).join("");
const nap = () => exec("sleep", ["0.15"]);
async function waitFor(test, tries = 40) {
  for (let i = 0; i < tries; i++) {
    if (test()) return true;
    await nap();
  }
  return test();
}
const say = (body, level = "warning") => notify({ title: "Move tab", body, level });

let busy = false;

// A drag is fresh for a minute; an old value left by a lost mouse up is ignored.
export function liveDrag(d) {
  return d && typeof d.tab === "string" && Date.now() - (d.at ?? 0) < 60000 ? d : null;
}

// target: { space } to move into a space, or { list } (a list id) / { pin: true } for a new space.
export async function moveTab(drag, target) {
  if (busy) return say("Another tab is still moving.");
  const srcSpace = spaces().find((s) => s.tabs.some((t) => t.id === drag.tab));
  const srcTab = srcSpace?.tabs.find((t) => t.id === drag.tab);
  if (!srcTab) return say("That tab is gone.");
  if (target.space === srcSpace.id) return;
  const dest = target.space ? spaces().find((s) => s.id === target.space) : null;
  if (target.space && !dest) return say("That space is gone.");
  // Labels name a machine's own ids; moving between machines would need the terminal itself to move.
  if ((srcSpace.machine ?? null) !== null || (dest && (dest.machine ?? null) !== null)) {
    return say("Moving a tab works for spaces on this computer only.");
  }
  const terms = panes().filter((p) => p.tab === srcTab.id && p.terminal).map((p) => p.terminal);
  if (!terms.length) return say("That tab has no terminals to move.");

  busy = true;
  const spaceId = target.space ?? newId("sp");
  const tabId = newId("tb");
  const name = srcTab.named ? srcTab.name : (drag.name || null);
  try {
    for (const t of terms) {
      run("terminal.park", { terminal: t });
      if (!(await waitFor(() => !panes().some((p) => p.terminal === t)))) {
        say(`${t} did not leave its tab; stopped.`, "error");
        return;
      }
      let landed = false;
      for (let attempt = 0; attempt < 3 && !landed; attempt++) {
        // Park removes the labels when the core answers; label again if they went after ours.
        await hc(["label", t, `herdr.space=${spaceId}`, `herdr.tab=${tabId}`]);
        landed = await waitFor(() => panes().some((p) => p.terminal === t && p.tab === tabId), 20);
      }
      if (!landed) {
        // Never leave a terminal running with no pane.
        run("terminal.keep", { terminal: t });
        say(`${t} could not move; it is back in a tab of its own.`, "error");
        return;
      }
    }
    if (name) run("tab.rename", { id: tabId, name });
    if (!target.space) {
      if (name) run("space.rename", { id: spaceId, name });
      await waitFor(() => spaces().some((s) => s.id === spaceId), 20);
      if (target.list) assign(spaceId, target.list);
      if (target.pin && !isPinned(spaceId)) togglePin(spaceId);
    }
  } finally {
    busy = false;
  }
}
