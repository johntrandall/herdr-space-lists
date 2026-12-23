// ── JOHN'S FORK (John Randall, 2026-12-03) ───────────────────────────────────────────────
// CANONICAL SOURCE: ~/dev/herdr-space-lists, branch `deployed`
//   (`main` = upstream AlexJoom/herdr-space-lists; `feat/*` = our features, one per branch;
//    `local/*` = changes for this machine only; `deployed` = main + every feat/* and local/*).
// The folder Herdr runs, ~/.config/herdr-app/mods/space-groups/, is a COPY of
//   mods/space-groups/ on `deployed`. Never edit the copy. Edit here, commit, merge into
//   `deployed`, then run  ~/dev/herdr-space-lists/scripts/install-local.sh  which copies it in,
//   checks it with `herdr-app check`, and reloads every open Herdr window.
// Why a copy, not a link: Herdr hot-reloads a mod only when files change under its own mods
//   folder; an edit through a link into ~/dev never reloads (Observed 2026-12-03).
// The upstream "Update" button is switched off in update.js: it would replace this folder
//   with upstream's release and drop our features.
// ─────────────────────────────────────────────────────────────────────────────────────────
// Space Lists: Herdr's spaces sidebar (cloned from the shipped `spaces` mod) with
// three additions:
//   1. Folders: right-click a space > a folder name, or drag it onto a folder's header.
//   2. Pins: right-click > Pin space, or drag it onto the Pinned header. Pinned spaces show first.
//   3. Right-click > Open in file manager: the space's current folder.
// The rest is Herdr's own: stable colored avatars, worktrees under their checkout,
// grouped by machine when more than one is known, git branch after the name.
// Click to switch, right-click for its menu, drag to reorder.
// One mod, three roles (props().role): the sidebar, "menu" (the right-click popup) and
// "prompt" (the folder name dialog).

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { spaces, machines, panes, run, openOverlay, exec, hc, theme, shared, setShared, watchFolder, window, layout, props, checking, notify, nextCommand } from "herdr";
import { pins, folders, topFolders, childrenOf, assignments, folded, hidden, showHidden, hideUnlisted, toggleFolded, togglePin, assign, isPinned, prune, moveToSection, loadLists, watchLists, placeFolder } from "./store.js";
import { Menu, Prompt } from "./menu.js";
import { checkForUpdate, installVersion, openLink, skipVersion, stopChecking } from "./update.js";
import { liveDrag, moveTab } from "./tabdrop.js";

const ICON = (name) => `mods/space-groups/icons/${name}.svg`;

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// Where a space is now: its first terminal's live folder, else where it was made.
// `ps`: panes(), read once by the caller (each read copies every pane).
// Indexed once per panes() read (tab -> its first pane with a folder, in panes() order), so a
// render costs spaces + panes, not spaces x panes; with ~100 spaces and ~230 panes the plain scan
// ran past Herdr's render time limit ("interrupted"). Same answer as ps.find(...) over the space's tabs.
const firstCwd = new WeakMap();
function place(s, ps) {
  let idx = firstCwd.get(ps);
  if (!idx) {
    idx = new Map();
    ps.forEach((p, i) => { if (p.cwd && !idx.has(p.tab)) idx.set(p.tab, { i, cwd: p.cwd }); });
    firstCwd.set(ps, idx);
  }
  let best = null;
  for (const c of s.tabs ?? []) { const e = idx.get(c.id); if (e && (!best || e.i < best.i)) best = e; }
  return best?.cwd || s.folder;
}
const rowHeight = ({ tree }) => (tree ? 28 : 30);
const RAIL_CELL = 32;
// A space's name and its git tail never shrink below this, so a short one ("api")
// stays readable instead of turning into an ellipsis next to a long branch.
const SIDE_MIN = 48;
const railCell = (el) => h_flex().flex_none().justify_center().child(el);
// List-header counts (design R6): two fixed-width, right-aligned groups split by a thin bar, so
// the bar and both groups line up from list to list and under the legend; numbers keep close slashes.
const SPACES_W = 34, TERMS_W = 80;
const where = (s, ps) => JSON.stringify([s.machine ?? null, place(s, ps)]);
const base = (path) => path.replace(/\/+$/, "").split("/").pop();
// A repo's name from its git folder: the folder holding .git, a bare repo's own
// name, or the folder holding a hidden bare repo (<project>/.bare).
const repoName = (common) => {
  if (common.endsWith("/.git")) return base(common.slice(0, -5));
  const own = base(common);
  return own === ".bare" ? base(common.slice(0, -own.length - 1)) : own.replace(/\.git$/, "");
};
// Changes made outside Herdr (an editor's save, a commit in another app): looked
// for this often, in repos the list shows, while the window is in front.
const FALLBACK = 60000;
// Places looked at together (two git runs each). All at once, a few hundred spaces
// run out of the app's open files (256 when started from the Dock on macOS) or
// past a machine core's 16 running execs, and those spaces wait for FALLBACK.
const AT_ONCE = 6;

// Both runs, finished: a place isn't done while one of its runs still holds a slot.
async function both(a, b) {
  const done = await Promise.allSettled([a, b]);
  const failed = done.find((d) => d.status === "rejected");
  if (failed) throw failed.reason;
  return done.map((d) => d.value);
}

// What a stored color name looks like on an avatar (the same in every mod
// that draws space avatars): one strong color per hue, light and dark alike.
const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };

// Keep the whole leading emoji in the avatar (same rule in spaces and picker).
// Newer pictographs such as 🖥 may be drawn as emoji without VS16. A trailing
// selector, modifier or joiner can signal that we matched only part of a glyph.
const EMOJI = /^(?:[#*0-9]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|(?:\p{Emoji_Presentation}|(?=[\u{1F000}-\u{1FFFF}])\p{Extended_Pictographic}|\p{Extended_Pictographic}(?=\uFE0F)|\p{Emoji_Modifier_Base}(?=\p{Emoji_Modifier}))\uFE0F?[\p{Emoji_Modifier}\u{E0020}-\u{E007F}]*(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)(?![\p{Grapheme_Extend}\p{Emoji_Modifier}\u200D])/u;
function spaceAvatar(name) {
  return EMOJI.exec(name)?.[0] ?? ([...name][0]?.toUpperCase() ?? "?");
}

// A space speaks up only when something in it needs you.
// Statuses that make a space count as live in a list header.
const LIVE = new Set(["working", "blocked", "done"]);
// Terminals in a list's spaces, one bucket each (John 2026-12-03, design F6):
// live   = an agent runs in it: it reports any status (working, blocked, done or idle) or is an agent program;
// parked = a parked Claude stub (`claude-park stub`). macOS framework Python runs as "Python", which Herdr
//          does not look through, so ~/.config/herdr-app/programs.json lists "Python" as an interpreter and
//          adds a "claude-park" entry; without it every stub reads as program "python" and counts as other;
// other  = any other program in front (btop, a dashboard, a server);
// total  = every terminal, bare shells included. Mod panes are not terminals and do not count.
const PARKED = /claude-park/i;
function terminalCounts(rows, byTab) {
  const c = { live: 0, parked: 0, other: 0, total: 0 };
  for (const r of rows) for (const tb of r.w.tabs ?? []) for (const p of byTab.get(tb.id) ?? []) {
    c.total++;
    const prog = p.program ?? {};
    if (p.status || prog.agent || prog.key === "claude") c.live++;
    else if (PARKED.test(prog.key ?? "") || PARKED.test(prog.name ?? "")) c.parked++;
    else if (!prog.shell) c.other++;
  }
  return c;
}
// `ps`: panes() as ordered() already read it this render (each read copies every pane).
function tabPanes(ps) {
  const byTab = new Map();
  for (const p of ps) if (p.terminal) {
    const list = byTab.get(p.tab);
    if (list) list.push(p); else byTab.set(p.tab, [p]);
  }
  return byTab;
}

export function glyph(status) {
  return status === "blocked" || status === "done" ? "●" : "·";
}

export function tone(t, status) {
  return t[status] ?? t.unknown;
}

// The window's scope: the set of space ids the herdr-scope mod publishes as the shared
// key `herdr.scope` ({ label, spaces: [ids] }), or null to show every space. Shape as
// proposed for Herdr in herdrdev/herdr-app#1666; this mod knows nothing of the rules.
function scopeIds() {
  const v = shared("herdr.scope");
  return v && Array.isArray(v.spaces) ? new Set(v.spaces) : null;
}

export default class SpaceGroups extends View {
  init(_props, cx) {
    const role = props()?.role;
    this.impl = role === "menu" ? new Menu() : role === "prompt" ? new Prompt() : new Spaces();
    this.impl.init(cx);
    // Commands from outside the window (`herdr-app do space-groups.<command>`, or a key bound to
    // "space-groups:<command>"): show-hidden brings back this window's hidden lists, as the
    // empty-space menu's "Show hidden lists" does.
    if (!role && !checking()) cx.spawn(async () => { for (;;) { if ((await nextCommand()) === "show-hidden") showHidden(); } });
  }

  render(cx) {
    return this.impl.render(cx);
  }
}

class Spaces {
  init(cx) {
    this.git = {}; // where() -> { name, branch, ahead, behind, repo, linked }, null: not a repo
    this.checked = {}; // where() -> when it was last looked at
    this.unsure = new Set(); // where()s git couldn't answer for (a machine away)
    this.pending = new Set(); // where()s to look at next
    this.busy = {}; // pane -> an agent working or a program in front of its shell
    this.ready = {}; // machine -> its layout was readable at the last look
    this.at = {}; // space -> its where() at the last look
    this.watching = new Map(); // local repos' pending folder watches
    // Spaces made while this runs wait (at most a moment) for their git, so a
    // worktree appears under its repo instead of jumping there.
    this.shown = new Set(spaces().map((s) => s.id));
    this.born = {};
    this.pressed = null;
    this.over = null;
    this.pressedHead = null; // a list header being dragged to reorder the lists
    this.tabOver = null; // the row (space id) or header ("head:<key>") a tab from the tab bar is over
    this.scroll = ScrollHandle.new(); // the list's position: the active space is brought into view through it
    this.activeAt = -1; // the active space's place among the list's children (headers and rows), -1 when not drawn
    this.machines = [];
    try {
      this.reconnecting = JSON.parse(localStorage.getItem("machines.reconnecting") ?? "{}");
      if (!this.reconnecting || typeof this.reconnecting !== "object" || Array.isArray(this.reconnecting)) this.reconnecting = {};
      for (const state of Object.values(this.reconnecting)) state.busy = false;
    } catch { this.reconnecting = {}; }
    try { this.folded = new Set(JSON.parse(localStorage.getItem("machines.folded") ?? "[]")); } catch { this.folded = new Set(); }
    // What a space row shows beside its name (round 10 toggle): "numbers" (its terminal counts),
    // "folder" (its folder and git branch, as Herdr shows), or "both" (two lines). Per window.
    this.rowMode = ["numbers", "folder", "both"].includes(localStorage.getItem("rows.mode")) ? localStorage.getItem("rows.mode") : "folder";
    this.refreshMachines(cx);
    cx.timer.every(15000, cx => this.refreshMachines(cx));
    // Refresh only when the refs could have changed (see `due`).
    cx.timer.every(250, (cx) => this.checkNew(cx));
    // The lists are shared by every Herdr window through one file: read it, then
    // reload whenever it changes (another window made or moved something).
    if (!checking()) cx.spawn(async (cx) => {
      await loadLists();
      cx.notify();
      for (;;) {
        // Any event: reload and redraw (also after this window's own menu wrote the file).
        const ok = await watchLists().then(() => true, () => false);
        if (!ok) await new Promise((r) => cx.timer.after(5000, () => r()));
        await loadLists();
        cx.notify();
      }
    });
    // New versions: at most one look a day (see update.js).
    this.update = null;
    if (!checking()) cx.spawn(async (cx) => { this.update = await checkForUpdate().catch(() => null); cx.notify(); });
  }

  // A newer release is on GitHub: what it is, and a way to install it, read about it, or hush.
  updateBanner(t) {
    const u = this.update;
    const link = (id, label, tooltip, onClick, solid = false) => div().id(id).flex_none().px(8).h(22).flex().items_center().rounded(5).text_size(11)
      .when(solid, (e) => e.bg(t.accent).text_color(t.accent_foreground).font_semibold())
      .when(!solid, (e) => e.text_color(t.muted).hover((s) => s.bg(t.hover)))
      .cursor_pointer().tooltip(tooltip).on_click((_e, cx) => onClick(cx)).child(label);
    const hide = (cx, fn) => { this.update = null; cx.notify(); cx.spawn(async () => { await fn(); }); };
    const body = u.busy ? `Installing version ${u.latest}…`
      : u.kind === "link" ? `Version ${u.latest} is available (you have ${u.current}). This mod is a link to a folder: run "git pull" in ${u.target}.`
        : `Version ${u.latest} is available. You have ${u.current}.`;
    return v_flex().flex_none().gap(6).mx(8).mb(6).px(10).py(8).rounded(8).bg(t.raised).text_size(11)
      .child(div().font_semibold().text_color(t.foreground).child("A new version of Space Lists"))
      .child(div().text_color(t.muted).child(body))
      .when(Boolean(u.error), (e) => e.child(div().text_color(t.ansi1).child(u.error)))
      .when(!u.busy, (e) => e.child(h_flex().gap(4).flex_wrap()
        .when(u.kind !== "link", (e) => e
          .child(link("sg-up-install", "Update", `Download release ${u.latest} from GitHub and install it in place of ${u.current}`, (cx) => this.installUpdate(cx), true)))
        .child(link("sg-up-notes", "What's new", u.notes, () => { openLink(u.notes); }))
        .child(link("sg-up-skip", "Not now", `Say nothing until a version newer than ${u.latest}`, (cx) => hide(cx, () => skipVersion(u.latest))))
        .child(link("sg-up-off", "Stop checking", "No more checks for new versions. Delete data/space-groups/updates.json to check again.", (cx) => hide(cx, stopChecking)))));
  }

  // Herdr reloads a mod when its files change, so the sidebar shows the new version by itself.
  installUpdate(cx) {
    const u = this.update;
    if (!u || u.busy) return;
    u.busy = true;
    u.error = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await installVersion(u.latest);
        this.update = null;
        notify({ title: `Space Lists ${u.latest} installed`, body: "The sidebar now runs the new version. Your lists and pins are kept.", level: "success", timeout: 8000 });
      } catch (e) {
        u.error = `The update failed, nothing changed: ${String(e?.message ?? e)}`;
      }
      u.busy = false;
      cx.notify();
    });
  }

  checkNew(cx) {
    const now = Date.now();
    const sp = spaces();
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    const due = this.due(now, sp, panes());
    if (due.size) this.refreshGit(due, cx);
    if (sp.some((s) => !this.shown.has(s.id)) || this.orderingDue(now)) cx.notify();
  }

  // Places whose git could have changed: new ones (a new space, a cd), where a
  // command or an agent's turn just ended (a checkout, a commit, edits), those on
  // a machine that is back, and repos in view whose fallback is due.
  due(now, sp, ps) {
    // Moved there: what it knew of that place may be old.
    const at = {};
    for (const s of sp) at[s.id] = where(s, ps);
    const keys = new Set(Object.values(at).filter((k) => JSON.parse(k)[1]));
    for (const k of Object.keys(this.git)) if (!keys.has(k)) {
      delete this.git[k];
      delete this.checked[k];
      this.unsure.delete(k);
    }
    const repos = new Set(Object.values(this.git).filter(Boolean).map((g) => g.repo));
    for (const [repo, pending] of this.watching) if (!repos.has(JSON.stringify([null, repo]))) {
      this.watching.delete(repo);
      pending.cancel();
    }
    const due = new Set([...keys].filter((k) => !(k in this.git)));
    for (const [id, k] of Object.entries(at)) if (this.at[id] && this.at[id] !== k && keys.has(k)) due.add(k);
    this.at = at;
    const spaceOf = {};
    for (const s of sp) for (const t of s.tabs ?? []) spaceOf[t.id] = s;
    const busy = {};
    for (const p of ps) {
      if (!p.terminal || !spaceOf[p.tab]) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) this.sameRepo(at[spaceOf[p.tab].id], keys).forEach((k) => due.add(k));
    }
    this.busy = busy;
    for (const m of machines()) {
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name] === false) for (const k of keys) if (JSON.parse(k)[0] === m.name) due.add(k);
      this.ready[m.name] = ready;
    }
    if (window().active) {
      for (const k of keys) {
        const asks = this.git[k] || this.unsure.has(k);
        if (asks && !this.folded.has(JSON.parse(k)[0]) && now - (this.checked[k] ?? 0) > FALLBACK) due.add(k);
      }
    }
    return due;
  }

  // `key` and the other places in its repo (a commit there moves their ahead/behind).
  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  }

  refreshMachines(cx) {
    cx.spawn(async cx => {
      try { const r = await hc(["machine", "ls", "--json"]); if (r.code === 0) this.machines = (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary); } catch {}
      cx.notify();
    });
  }

  rebuilt(machine) {
    return machine?.state === "unreachable" && /^a different core answers there \("[^"]+"\)$/.test(machine.why ?? "");
  }

  reconnect(machine, cx) {
    const name = machine.name;
    if (this.reconnecting[name]?.busy) return;
    const state = this.reconnecting[name] ??= { machine, removed: false };
    state.busy = true;
    state.error = null;
    localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
    cx.notify();
    cx.spawn(async cx => {
      try {
        const ask = async args => {
          const r = await hc([...args, "--json"]);
          if (r.code !== 0) {
            let error;
            try { error = JSON.parse(r.stdout || r.stderr).error?.message; } catch {}
            throw new Error(error || r.stderr || r.stdout || "Couldn't connect.");
          }
        };
        if (!state.removed) {
          await ask(["machine", "rm", name]);
          state.removed = true;
          localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
        }
        const args = ["machine", "add"];
        if (machine.via) args.push("--via", machine.target);
        else args.push(machine.target);
        args.push("--name", name);
        if (machine.session) args.push("--session", machine.session);
        if (machine.temporary) args.push("--temp");
        await ask(args);
        this.folded.delete(name);
        localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
        delete this.reconnecting[name];
      } catch (e) {
        state.error = String(e.message ?? e);
        state.busy = false;
      }
      localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
      this.refreshMachines(cx);
      cx.notify();
    });
  }

  // One look at a time, each place once however often it was asked for meanwhile.
  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      while (this.pending.size) {
        const keys = [...this.pending];
        this.pending.clear();
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(AT_ONCE, keys.length) }, async () => {
          while (next < keys.length) await this.check(keys[next++], cx);
        }));
      }
      this.refreshing = false;
      cx.notify();
    });
  }

  // One place's git: branch, ahead/behind, its repo.
  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      // Ref-only reads avoid scanning the worktree or waking its index watch.
      // Two reads: a folder name may itself contain a newline.
      const [r, common] = await both(
        exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel"], { cwd, on }),
        exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on }),
      );
      if (r.code !== 0 || common.code !== 0) {
        // Only git's own "no" is remembered as no repo; anything else is asked again.
        if (!/not a git repository/i.test(r.code !== 0 ? r.stderr : common.stderr)) {
          this.unsure.add(key);
          this.git[key] ??= null;
        } else this.git[key] = null;
        return;
      }
      // The repo's own .git folder names it; a worktree's top differs from it.
      const top = r.stdout.replace(/\n$/, ""), repo = common.stdout.replace(/\n$/, "");
      const [branch, counts] = await both(
        exec("git", ["symbolic-ref", "-q", "HEAD"], { cwd, on }),
        exec("git", ["rev-list", "--left-right", "--count", "HEAD...@{upstream}"], { cwd, on }),
      );
      const name = repoName(repo);
      const [ahead, behind] = counts.code === 0 ? counts.stdout.trim().split(/\s+/).map(Number) : [0, 0];
      const info = { name, branch: branch.code === 0 ? branch.stdout.trim().replace(/^refs\/heads\//, "") : "(detached)", ahead, behind, repo: JSON.stringify([on, repo]), linked: repo !== `${top}/.git` };
      this.git[key] = info;
      if (!on) this.watch(repo, cx);
    } catch {
      // Couldn't ask (the machine is away): keep what it showed, look again later.
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }

  watch(repo, cx) {
    if (this.watching.has(repo)) return;
    const pending = watchFolder(repo);
    this.watching.set(repo, pending);
    cx.spawn(async (cx) => {
      let current = pending;
      try {
        for (;;) {
          await current;
          if (this.watching.get(repo) !== current) return;
          const mine = JSON.stringify([null, repo]);
          const keys = Object.keys(this.git).filter((k) => this.git[k]?.repo === mine);
          if (!keys.length) break;
          this.refreshGit(keys, cx);
          current = watchFolder(repo);
          this.watching.set(repo, current);
        }
      } catch {}
      if (this.watching.get(repo) === current) this.watching.delete(repo);
    });
  }

  menu(w) {
    // A popup is as tall as its items; height is only the most.
    openOverlay({ mod: "space-groups", kind: "popup", width: 240, height: 560, props: { role: "menu", kind: "space", id: w.id } });
  }

  folderMenu(id) {
    openOverlay({ mod: "space-groups", kind: "popup", width: 240, height: 420, props: { role: "menu", kind: "folder", id } });
  }

  // A section's header: Pinned, or a folder. Click folds it; drop a dragged space on it
  // to pin it or put it in the folder; right-click a folder for Rename and Delete.
  // `live`: spaces in it whose agents are working, waiting on the person (blocked) or finished
  // unseen (done). Idle agents, parked Claude stubs and plain shells report idle or no status.
  // `tabs`: terminal counts (terminalCounts). `depth` 1 is a sub-list: its header is indented
  // under its parent's. A parent's counts include its sub-lists' spaces and terminals.
  sectionHead(key, title, icon, count, live, tabs, t, collapsed, depth = 0) {
    const isFolder = key !== "pinned";
    // The folder fills: blue while an agent is live in the list, grey while only other programs run.
    const lit = icon !== "folder" ? null : tabs.live ? t.accent : tabs.other ? t.muted : null;
    const shut = folded().has(key);
    const target = this.pressed !== null && this.overHead === key;
    // Dragging a list header onto another list's header moves it there (a plain click still folds).
    const listTarget = isFolder && this.pressedHead !== null && this.pressedHead !== key && this.overHead === key;
    // A tab dragged from the tab bar: dropping it here makes it a new space in this list (or pinned).
    const tabTarget = liveDrag(shared("tab-drag")) !== null && this.tabOver === `head:${key}`;
    const head = h_flex().id(`sg-head-${key}`).h(26).flex_none().gap(7).items_center().rounded(6)
      .text_size(11).text_color(target ? t.foreground : t.dim).cursor_pointer()
      .when(target || tabTarget, (el) => el.bg(t.selected))
      .when(tabTarget, (el) => el.border_1().border_color(t.accent))
      .when(listTarget, (el) => el.border_t(2).border_color(t.accent))
      .when(this.pressedHead === key && this.overHead !== key, (el) => el.opacity(0.5))
      .when(!target, (el) => el.hover((s) => s.bg(t.hover)))
      .on_mouse_down("left", (_e, cx) => {
        if (!isFolder) return;
        this.pressedHead = key;
        this.overHead = key;
        cx.notify();
      })
      .on_mouse_move((_e, cx) => {
        if (liveDrag(shared("tab-drag")) && this.tabOver !== `head:${key}`) { this.tabOver = `head:${key}`; cx.notify(); }
        if ((this.pressed !== null || this.pressedHead !== null) && this.overHead !== key) {
          this.overHead = key;
          this.over = null;
          cx.notify();
        }
      })
      .on_mouse_up("left", (_e, cx) => {
        const tab = liveDrag(shared("tab-drag"));
        if (tab) {
          setShared("tab-drag", null);
          this.tabOver = null;
          this.pressed = null; this.pressedHead = null; this.over = null; this.overHead = null;
          cx.spawn(async () => moveTab(tab, isFolder ? { list: key } : { pin: true }));
          cx.notify();
          return;
        }
        const dragged = this.pressed;
        const draggedHead = this.pressedHead;
        this.pressed = null;
        this.pressedHead = null;
        this.over = null;
        this.overHead = null;
        if (draggedHead !== null && draggedHead !== key) {
          if (isFolder) placeFolder(draggedHead, key);
        } else if (dragged !== null) {
          if (!isFolder) { if (!isPinned(dragged)) togglePin(dragged); }
          else { assign(dragged, key); if (isPinned(dragged)) togglePin(dragged); }
        } else toggleFolded(key);
        cx.notify();
      })
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); if (isFolder) this.folderMenu(key); });
    if (collapsed) {
      return railCell(head.w(RAIL_CELL).justify_center().tooltip(`${title} (${live} live of ${count} spaces; terminals: ${tabs.live} live, ${tabs.parked} parked, ${tabs.other} other, ${tabs.total} in all)${shut ? " · folded" : ""}`)
        .child(svg(ICON(lit ? `${icon}-filled` : icon)).size(13).flex_none().text_color(lit ?? (shut ? t.dim : t.muted))));
    }
    // Spaces live/total | terminals live/parked/other/total. A zero is faded in place.
    const n = (v, color) => div().text_color(v ? color : t.dim).when(!v, (el) => el.opacity(0.45)).child(String(v));
    const slash = () => div().text_color(t.dim).opacity(0.45).child("/");
    const has = tabs.total > 0;
    return head.px(8)
      .when(depth > 0, (el) => el.ml(14))
      .child(svg(ICON(lit ? `${icon}-filled` : icon)).size(13).flex_none().when(lit, (el) => el.text_color(lit)))
      .child(div().flex_1().min_w(0).truncate().text_size(13).when(tabs.live > 0, (el) => el.text_color(t.foreground)).child(title))
      .child(h_flex().id(`sg-live-${key}`).flex_none().w(SPACES_W).justify_end()
        .tooltip(`Spaces: ${live} live (working, blocked or done) of ${count}`)
        .child(n(live, t.accent)).child(slash()).child(div().text_color(t.dim).child(String(count))))
      .child(div().flex_none().w(1).h(11).bg(t.border))
      .child(h_flex().id(`sg-terms-${key}`).flex_none().w(TERMS_W).justify_end()
        .tooltip(has ? `Terminals: ${tabs.live} live agents (working, blocked, done or idle), ${tabs.parked} parked (claude-park), ${tabs.other} other programs, ${tabs.total - tabs.live - tabs.parked - tabs.other} shells (${tabs.total} in all)` : "No terminals")
        .when(has, (el) => el.child(n(tabs.live, t.accent)).child(slash())
          .child(n(tabs.parked, t.muted)).child(slash())
          .child(n(tabs.other, t.dim)).child(slash())
          .child(div().text_color(t.dim).child(String(tabs.total)))))
      .child(svg(ICON(`chevron-${shut ? "right" : "down"}`)).size(11).flex_none());
  }

  legend(t) {
    // Over the list headers' two groups (sectionHead): captions on top, symbols under them.
    // ▶ live (play), ⏸ parked (pause: Enter resumes it), >_ other programs, ∑ all terminals.
    const ic = (name, color) => svg(ICON(name)).size(9).flex_none().text_color(color);
    const sl = () => div().text_color(t.dim).opacity(0.45).child("/");
    const sum = () => div().text_color(t.dim).child("∑");
    const group = (id, w, caption, marks) => v_flex().id(id).flex_none().w(w).items_end()
      .child(div().text_size(9).text_color(t.dim).opacity(0.7).child(caption))
      .child(h_flex().items_center().text_size(10).children(marks));
    return h_flex().id("sg-legend").flex_none().justify_end().items_end().gap(7).pr(34).pb(3)
      .tooltip("List headers: live spaces / all spaces (live = an agent working, blocked or done) | terminals: ▶ live agents (working, blocked, done or idle) / ⏸ parked Claude stubs / >_ other programs / ∑ all terminals, shells included")
      .child(group("sg-legend-spaces", SPACES_W, "spaces", [ic("play", t.accent), sl(), sum()]))
      .child(div().flex_none().w(1).h(11).mb(1).bg(t.border))
      .child(group("sg-legend-terms", TERMS_W, "terminals", [ic("play", t.accent), sl(), ic("pause", t.muted), sl(), ic("terminal", t.dim), sl(), sum()]));
  }

  // Pinned first, then each folder, then the spaces in no folder (Herdr's own list).
  // With a window scope (shared `herdr.scope`, published by the herdr-scope mod), only
  // the spaces in it are drawn, the active one always, and lists left empty by it go.
  grouped(t, collapsed) {
    const scope = scopeIds();
    const all = this.ordered().filter((r) => !scope || scope.has(r.w.id) || r.w.active);
    const byId = new Map(all.map((r) => [r.w.id, r]));
    const pinIds = pins().filter((id) => byId.has(id));
    const pinned = new Set(pinIds);
    const folderIds = new Set(folders().map((f) => f.id));
    const a = assignments();
    const inFolder = (r) => !pinned.has(r.w.id) && folderIds.has(a[r.w.id]);
    // With hide-unlisted on, spaces in no list leave the sidebar, except the active one.
    const rest = all.filter((r) => !pinned.has(r.w.id) && !inFolder(r) && (!hideUnlisted() || r.w.active));
    const shut = folded();
    const pre = [];
    let activePre = -1;
    // A folded section still shows its active space (switched to from Agents, the
    // picker or a key), so the space you are in is always in view.
    const byTab = tabPanes(this.ps ?? panes());
    this.byTab = byTab;
    const head = (key, title, icon, counted, depth) => {
      const live = counted.filter((r) => LIVE.has(r.w.status)).length;
      pre.push(this.sectionHead(key, title, icon, counted.length, live, terminalCounts(counted, byTab), t, collapsed, depth));
    };
    const body = (key, rows, open, indent) => {
      for (const r of open ? rows : rows.filter((r) => r.w.active)) {
        if (r.w.active) activePre = pre.length;
        pre.push(collapsed ? this.compact(r, t) : this.row({ ...r, tree: null, section: key }, t, indent));
      }
    };
    if (pinIds.length) {
      const rows = pinIds.map((id) => byId.get(id));
      head("pinned", "Pinned", "pin", rows, 0);
      body("pinned", rows, !shut.has("pinned"), 14);
    }
    const hid = hidden();
    const rowsOf = (id) => all.filter((r) => inFolder(r) && a[r.w.id] === id);
    // Each top-level list: its header, its own spaces, then its sub-lists (one level).
    // A folded parent shows only the active space, wherever in it that is.
    for (const f of topFolders()) {
      const own = rowsOf(f.id);
      const kids = childrenOf(f.id).map((k) => ({ k, rows: rowsOf(k.id) }));
      const every = [...own, ...kids.flatMap((c) => c.rows)];
      if (hid.has(f.id) && !every.some((r) => r.w.active)) continue;
      if (scope && !every.length) continue;
      head(f.id, f.name, "folder", every, 0);
      const open = !shut.has(f.id);
      body(f.id, own, open, 14);
      for (const { k, rows } of kids) {
        if (!open) { body(k.id, rows, false, 28); continue; }
        if (hid.has(k.id) && !rows.some((r) => r.w.active)) continue;
        if (scope && !rows.length) continue;
        head(k.id, k.name, "folder", rows, 1);
        body(k.id, rows, !shut.has(k.id), 28);
      }
    }
    const items = this.machineGroups(rest, t, collapsed);
    if (!pre.length) return items;
    const rule = div().id("sg-rule").flex_none().mx(8).my(5).h(1).bg(t.border);
    const lead = items.length ? [...pre, rule] : pre;
    if (activePre >= 0) this.activeAt = activePre;
    else if (this.activeAt >= 0) this.activeAt += lead.length;
    return [...lead, ...items];
  }

  orderingDue(now) {
    return this.ordering && now - this.ordering.at >= 1000
      && this.ordering.machines.every(name => machines().some(m => m.name === name && m.layout === "ready"));
  }

  // Spaces in order, each worktree space moved under its main checkout's.
  ordered() {
    const sp = spaces(), ps = panes();
    this.ps = ps;
    const ready = (w) => this.shown.has(w.id) || where(w, ps) in this.git || Date.now() - (this.born[w.id] ??= Date.now()) > 1500;
    for (const w of sp) if (!this.shown.has(w.id) && ready(w)) this.shown.add(w.id);
    const list = sp.map((w, i) => ({ w, i, g: this.git[where(w, ps)] ?? null }));
    const mains = new Set(list.filter((r) => r.g && !r.g.linked).map((r) => r.g.repo));
    const nested = (r) => r.g?.linked && mains.has(r.g.repo);
    const out = [];
    const placed = new Set(); // repos whose worktrees are listed (under the first of its spaces)
    for (const r of list) {
      if (nested(r)) continue;
      out.push({ ...r, tree: null });
      if (!r.g || r.g.linked || placed.has(r.g.repo)) continue;
      placed.add(r.g.repo);
      const kids = list.filter((k) => nested(k) && k.g.repo === r.g.repo);
      kids.forEach((k, n) => out.push({ ...k, tree: n === kids.length - 1 ? "└─" : "├─" }));
    }
    // Simulate the batch so later indexes include earlier moves. An attempted
    // write can lose a sync conflict: allow the echo to settle before retrying.
    const order = sp.map(w => w.id);
    const target = out.map(r => r.w.id);
    const key = JSON.stringify([order, target, machines()]);
    if (order.every((id, i) => id === target[i])) {
      this.ordering = null;
    } else if (this.ordering?.key !== key || this.orderingDue(Date.now())) {
      const moved = new Set();
      this.ordering = { key, at: Date.now(), machines: [] };
      for (let i = 0; i < out.length; i++) {
        const from = order.indexOf(out[i].w.id);
        if (from === i) continue;
        run("space.move", { id: out[i].w.id, index: i + 1 });
        moved.add(out[i].w.machine ?? null);
        order.splice(i, 0, order.splice(from, 1)[0]);
      }
      this.ordering.machines = [...moved];
    }
    return out.filter(r => this.shown.has(r.w.id));
  }

  // The rows, under a header per machine once one isn't this computer.
  machineGroups(rows, t, collapsed) {
    const draw = (r) => (collapsed ? this.compact(r, t) : this.row(r, t));
    // Where the active space's row lands among the children this returns: the list scrolls by its direct
    // children, and machine headers, login notes and loading rows count too.
    this.activeAt = -1;
    let before = 0;
    const remote = [...new Set([...rows.map(r => r.w.machine).filter(Boolean), ...this.machines.map(m => m.name), ...Object.keys(this.reconnecting)])].sort();
    const loading = m => {
      const layout = machines().find(k => k.name === m)?.layout;
      return layout === "loading" || (!layout && this.machines.some(k => k.name === m && k.state === "connected"))
        || spaces().some(s => (s.machine ?? null) === m && !this.shown.has(s.id));
    };
    const loadingRow = m => h_flex().id(`machine-loading-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).items_center().when(collapsed, el => el.justify_center()).text_size(12).text_color(t.dim).child(collapsed ? "…" : "Loading…");
    if (!remote.length) {
      if (loading(null) && !rows.length) return [loadingRow(null)];
      this.activeAt = rows.findIndex(r => r.w.active);
      return rows.map(draw);
    }
    const machineNames = [null, ...remote];
    return machineNames.flatMap((m) => {
      const mine = rows.filter((r) => (r.w.machine ?? null) === m);
      const repair = this.reconnecting[m];
      const machine = this.machines.find(k => k.name === m) ?? repair?.machine;
      const connected = !m || machine?.state === "connected";
      const rebuilt = this.rebuilt(machine) || !!repair;
      const login = machine?.state === "needs_login" ? `hc machine login ${m}` : null;
      const folded = this.folded.has(m);
      const icon = svg(`mods/space-groups/icons/${m ? "server" : "monitor"}.svg`).size(13).flex_none();
      const badge = div().absolute().right(-3).bottom(-2).size(6).rounded(3).border_1().border_color(t.chrome).bg(connected ? t.ansi2 : t.dim);
      const head = h_flex().id(`machine-${m ?? "local"}`).h(26).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().text_size(11).text_color(t.dim)
        .when(collapsed, el => el.mt(4).w(RAIL_CELL).justify_center().rounded(6).tooltip(login ? `${m} needs a login: run ${login}. Click for Copy.` : m ? `${m} · ${connected ? "connected" : (machine?.state ?? "asleep").replace(/_/g, " ")}` : "This computer"))
        .cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => {
          if (collapsed && login) { run("app.settings", { section: "machines" }); return; }
          folded ? this.folded.delete(m) : this.folded.add(m);
          localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
          cx.notify();
        })
        .when(machine?.keeps_running_after_logout === false, el => el.child(div().id(`machine-logout-${m}`)
          .flex_none().text_color(t.blocked).tooltip("Agents stop when you disconnect. Click for the fix.")
          .on_click((_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "machine-add", kind: "dialog", width: 560 }); }).child("⚠")))
        .when(!collapsed, el => el.child(icon))
        .when(collapsed, el => el.child(div().relative().flex_none().child(icon).when(Boolean(m), el => el.child(badge))))
        .when(!collapsed, el => el.child(div().flex_1().truncate().child(m ?? "This computer"))
          .when(!connected && !rebuilt && !login, el => el.child(div().flex_none().child((machine?.state ?? "asleep").replace(/_/g, " "))))
          .when(rebuilt, el => el.child(h_flex().flex_none().gap(3).items_center()
            .child(div().max_w(140).truncate().child(repair?.error || "rebuilt ·"))
            .child(div().id(`machine-connect-${m}`).text_color(repair?.error ? t.blocked : t.muted)
              .hover(s => s.text_color(t.foreground))
              .tooltip(repair?.error || "This machine was rebuilt or replaced. Click to connect to the new one.")
              .on_click((_e, cx) => { cx.stop_propagation(); this.reconnect(machine, cx); })
              .child(repair?.busy ? "Connecting…" : "Connect"))))
          .when(connected, el => el.child(div().id(`machine-add-${m ?? "local"}`).flex_none().px(4).rounded(4).hover(s => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { cx.stop_propagation(); run("space.new", { machine: m ?? "" }); }).child("+")))
          .child(div().size(6).rounded(3).flex_none().bg(connected ? t.ansi2 : t.dim))
          .child(svg(`mods/space-groups/icons/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none()));
      const empty = h_flex().id(`machine-new-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().rounded(7)
        .text_size(12).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
        .on_click(() => run("space.new", { machine: m ?? "" }))
        .when(collapsed, el => el.w(RAIL_CELL).rounded(6).justify_center().tooltip(`New space on ${m ?? "this computer"}`)
          .child(h_flex().size(18).rounded(5).border_1().border_color(t.dim).items_center().justify_center()
            .child(svg("mods/space-groups/icons/plus.svg").size(10))))
        .when(!collapsed, el => el.child(svg("mods/space-groups/icons/plus.svg").size(12)).child("New space there"));
      if (!collapsed && rebuilt) { before += 1; return [head]; }
      const cell = collapsed ? railCell : (el) => el;
      const guidance = !collapsed && login ? [v_flex().px(8).pb(6).gap(3).flex_none()
        .child(div().text_size(11).text_color(t.blocked).child("needs a login: run"))
        .child(h_flex().gap(5).items_center()
          .child(div().flex_1().min_w(0).truncate().tooltip(login).text_size(11).text_color(t.muted).child(login))
          .child(div().id(`machine-login-copy-${m}`).flex_none().px(5).py(2).rounded(4)
            .text_size(11).text_color(t.foreground).bg(t.raised).cursor_pointer().hover(s => s.bg(t.hover))
            .on_click((_e, cx) => { cx.stop_propagation(); cx.write_to_clipboard(login); this.copiedLogin = login; cx.notify(); })
            .child(this.copiedLogin === login ? "Copied" : "Copy")))] : [];
      // Folded: only its active space, as in a folded list.
      const shown = folded ? mine.filter(r => r.w.active) : mine;
      const items = [cell(head), ...guidance, ...(folded ? shown.map(draw) : mine.length ? mine.map(draw) : [loading(m) ? loadingRow(m) : cell(empty)])];
      const first = shown.findIndex(r => r.w.active);
      if (first >= 0) this.activeAt = before + 1 + guidance.length + first;
      before += items.length;
      return items;
    });
  }

  // Only what's unusual, after the name: "herdr \u00b7 spike \u21912 \u21931". The repo or
  // branch goes when the name already says it (a worktree is named after its branch),
  // and master/main go: nearly every space is on one. When the row is full, it
  // and the name both start from their text's width and give way in proportion.
  gitTail(g, tree, name, t) {
    const raw = g.branch ?? "detached";
    const fullName = name.toLowerCase();
    const emoji = EMOJI.exec(name)?.[0];
    const label = emoji ? name.slice(emoji.length).trim().toLowerCase() : fullName;
    const same = (a) => {
      const text = a.toLowerCase();
      return text === fullName || text === label;
    };
    const branch = same(raw) || raw === "master" || raw === "main" ? "" : raw;
    const repo = tree || same(g.name) ? "" : g.name;
    const where = [repo, branch].filter(Boolean).join(" \u00b7 ");
    return h_flex()
      .flex_auto()
      .min_w(where ? SIDE_MIN : 0)
      .gap(5)
      .justify_end()
      .items_center()
      .text_size(11.5)
      .text_color(t.dim)
      .when(Boolean(where), (el) => el.child(div().min_w(0).truncate().child(where)))
      .when(g.ahead > 0, (el) => el.child(div().flex_none().text_color(t.ansi2).child(`\u2191${g.ahead}`)))
      .when(g.behind > 0, (el) => el.child(div().flex_none().text_color(t.ansi1).child(`\u2193${g.behind}`)));
  }

  row({ w, i, g, tree, section = null }, t, indent = 0) {
    const on = w.active;
    const fromIndex = this.pressed === null ? -1 : spaces().findIndex(s => s.id === this.pressed);
    const colors = shared("space.colors") ?? {};
    const color = colors[w.id] ?? "ansi6";
    const fill = color.startsWith("#") ? color : (MARK[color] ?? t[color]);
    // State bar at the row's left edge (round 9, S2): blue while an agent is live in the space,
    // grey while only another program runs, none for parked stubs and shells.
    const st = terminalCounts([{ w }], this.byTab ?? new Map());
    const stateColor = st.live ? t.accent : st.other ? t.muted : null;
    return v_flex()
      .relative()
      .id(`space-${w.id}`)
      .when(Boolean(stateColor), (el) => el.child(div().absolute().left(indent > 0 ? indent - 4 : 2).top(6).bottom(6).w(3).rounded(2).bg(stateColor)))
      .px(8)
      .when(indent > 0, (el) => el.pl(8 + indent))
      .h(this.rowMode === "both" ? 42 : rowHeight({ tree }))
      .flex_none()
      .justify_center()
      .rounded(8)
      .when(on, (el) => el.bg(t.selected))
      .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      .when(liveDrag(shared("tab-drag")) !== null && this.tabOver === w.id, (el) => el.border_1().border_color(t.accent).bg(t.selected))
      .when(this.pressed === w.id && this.over !== w.id, (el) => el.opacity(0.5))
      .when(this.pressed !== null && this.over === w.id && this.pressed !== w.id, (el) => el.child(
        div().absolute().left(0).right(0).h(2).bg(t.accent)
          .when(fromIndex < i, line => line.bottom(0))
          .when(fromIndex > i, line => line.top(0)),
      ))
      .on_mouse_down("left", () => {
        this.pressed = w.id;
        this.over = w.id;
      })
      .on_mouse_move((_e, cx) => {
        if (liveDrag(shared("tab-drag")) && this.tabOver !== w.id) { this.tabOver = w.id; cx.notify(); }
        const source = spaces().find(s => s.id === this.pressed);
        const over = source && (source.machine ?? null) === (w.machine ?? null) ? w.id : null;
        if (this.pressed !== null && (this.over !== over || this.overHead)) {
          this.over = over;
          this.overHead = null;
          cx.notify();
        }
      })
      .on_mouse_up("left", (_e, cx) => {
        const tab = liveDrag(shared("tab-drag"));
        if (tab) {
          // A tab from the tab bar dropped on this space: it moves here (the window stays where it is).
          setShared("tab-drag", null);
          this.tabOver = null;
          this.pressed = null; this.over = null;
          cx.spawn(async () => moveTab(tab, { space: w.id }));
          cx.notify();
          return;
        }
        const from = this.pressed;
        const over = this.over;
        this.pressed = null;
        this.over = null;
        if (from !== null && over === w.id && from !== w.id) {
          // Dropped on a row: it joins that row's section (Pinned, a list or the
          // main list) at that place.
          moveToSection(from, section, w.id);
          const index = spaces().findIndex(s => s.id === w.id);
          if (index !== -1) run("space.move", { id: from, index: index + 1 });
        } else if (from === w.id) run("space.select", { id: w.id });
        cx.notify();
      })
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.menu(w); })
      .child(this.rowBody(w, g, tree, fill, t));
  }

  // A space row's content for the toggle's mode. The name is never what gives way: in "folder" the
  // folder shrinks first; in "numbers" the counts have a fixed slot; in "both" the name has a line
  // to itself. The counts slot lines up under the list header's terminals group (TERMS_W, then the
  // header's 7 px gap and 11 px chevron: 9 here after the row's 9 px gap).
  rowBody(w, g, tree, fill, t) {
    const mode = this.rowMode;
    const lead = (el) => el
      .when(Boolean(tree), el => el.pl(22).child(svg("mods/space-groups/icons/branch.svg").size(13).flex_none().text_color(t.dim)))
      .when(!tree, el => el.child(h_flex().size(18).flex_none().rounded(5).bg(fill).items_center().justify_center().text_size(10.5).font_bold().text_color("#ffffff").child(spaceAvatar(w.name))));
    const c = terminalCounts([{ w }], this.byTab ?? new Map());
    const n = (v, color) => div().text_color(v ? color : t.dim).when(!v, (el) => el.opacity(0.45)).child(String(v));
    const slash = () => div().text_color(t.dim).opacity(0.45).child("/");
    const counts = (size) => h_flex().id(`sg-row-terms-${w.id}`).flex_none().w(TERMS_W).justify_end().text_size(size)
      .tooltip(c.total ? `Terminals: ${c.live} live agents, ${c.parked} parked, ${c.other} other programs, ${c.total - c.live - c.parked - c.other} shells (${c.total} in all)` : "No terminals")
      .when(c.total > 0, (el) => el.child(n(c.live, t.accent)).child(slash()).child(n(c.parked, t.muted)).child(slash())
        .child(n(c.other, t.dim)).child(slash()).child(div().text_color(t.dim).child(String(c.total))))
    ;
    const countsRow = (size) => h_flex().flex_none().items_center().child(counts(size)).child(div().flex_none().w(9));
    const tail = () => (g ? this.gitTail(g, tree, w.name, t) : div().flex_1());
    if (mode === "numbers") return lead(h_flex().gap(9).items_center())
      .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(w.name))
      .child(countsRow(11.5));
    if (mode === "both") return lead(h_flex().gap(9).items_start())
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(div().min_w(0).truncate().text_color(t.foreground).child(w.name))
        .child(h_flex().items_center().gap(7).text_size(11)
          .child(g ? this.gitTail(g, tree, w.name, t).justify_start() : div().flex_1())
          .child(countsRow(11))));
    return lead(h_flex().gap(9).items_center().overflow_hidden())
      .child(div().flex_shrink_0().text_color(t.foreground).child(w.name))
      .child(tail().min_w(0));
  }

  setRowMode(mode, cx) {
    this.rowMode = mode;
    localStorage.setItem("rows.mode", mode);
    cx.notify();
  }

  // The toggle beside the Spaces title: numbers | folder | both.
  rowToggle(t) {
    const cell = (mode, icon, tip) => div().id(`sg-mode-${mode}`).w(22).h(18).flex_none().flex().items_center().justify_center()
      .cursor_pointer().tooltip(tip)
      .when(this.rowMode === mode, (el) => el.bg(t.selected).text_color(t.foreground))
      .when(this.rowMode !== mode, (el) => el.hover((st) => st.bg(t.hover).text_color(t.foreground)))
      .on_click((_e, cx) => this.setRowMode(mode, cx))
      .child(svg(ICON(icon)).size(11));
    return h_flex().id("sg-mode").flex_none().mr(4).rounded(5).border_1().border_color(t.border).overflow_hidden()
      .child(cell("numbers", "hash", "Space rows: terminal counts"))
      .child(div().w(1).h(18).bg(t.border))
      .child(cell("folder", "folder", "Space rows: folder and git branch"))
      .child(div().w(1).h(18).bg(t.border))
      .child(cell("both", "rows-2", "Space rows: both, on two lines"));
  }

  compact({ w, i }, t) {
    return railCell(h_flex()
      .id(`space-${w.id}`)
      .relative()
      .w(RAIL_CELL)
      .h(26)
      .rounded(6)
      .justify_center()
      .items_center()
      .when(w.active, (el) => el.bg(t.selected))
      .when(!w.active, (el) => el.hover((s) => s.bg(t.hover)))
      .on_click(() => run("space.select", { id: w.id }))
      .child(div().text_color(w.active ? t.foreground : t.muted).child(String(i + 1)))
      .child(div().absolute().right(5).text_color(tone(t, w.status)).child(glyph(w.status))));
  }

  render() {
    const t = theme();
    const collapsed = narrow();
    const palette = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
    const sp = spaces();
    const ids = new Set(sp.map(p => p.id));
    const kept = Object.fromEntries(Object.entries(shared("space.colors") ?? {}).filter(([id]) => ids.has(id)));
    let changed = Object.keys(kept).length !== Object.keys(shared("space.colors") ?? {}).length;
    for (const p of sp) {
      if (kept[p.id] || p.name === "~") continue;
      const uses = c => Object.values(kept).filter(v => v === c).length;
      kept[p.id] = palette.reduce((best, c) => uses(c) < uses(best) ? c : best);
      changed = true;
    }
    if (changed) setShared("space.colors", kept);
    prune();
    const list = this.grouped(t, collapsed);
    // Bring the active space into view when it, or its place in the list, changes; a row already in view stays put.
    const active = sp.find(p => p.active)?.id;
    if (active !== this.revealed || this.activeAt !== this.revealedAt) {
      this.revealed = active;
      this.revealedAt = this.activeAt;
      if (this.activeAt >= 0) this.scroll.scroll_to_item(this.activeAt);
    }
    return v_flex().size_full().min_h(0).bg(t.chrome).text_size(13)
      .child(h_flex().h(31).pl(16).pr(10).items_center().justify_between().text_size(11.5).text_color(t.dim)
        .when(collapsed, el => el.pl(0).pr(0).justify_center())
        .when(!collapsed, el => el.child(div().flex_1().child("Spaces")))
        .when(!collapsed, el => el.child(this.rowToggle(t)))
        .when(!collapsed, el => el.child(div().id("sg-folder-new").size(26).flex_none().flex().items_center().justify_center().rounded(6)
          .tooltip("New list").hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => openOverlay({ mod: "space-groups", kind: "dialog", width: 380, props: { role: "prompt", action: "new-folder" } }))
          .child(svg(ICON("folder-plus")).size(14))))
        .child(div().id("space-new").size(26).flex_none().flex().items_center().justify_center().rounded(6).hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => run("space.new")).child(svg("mods/space-groups/icons/plus.svg").size(14))))
      // Legend for the list-header counts (design F6), right-aligned over their columns:
      // spaces live/∑, then terminals live/parked/other/∑, each with a caption under it.
      .when(!collapsed, el => el.child(this.legend(t)))
      // A rule between the sidebar's header (title, toggle, legend) and the lists.
      .when(!collapsed, el => el.child(div().id("sg-header-rule").flex_none().h(1).mx(16).mt(2).mb(4).bg(t.border)))
      // The rail has no room for it: it shows when the sidebar is wide again.
      .when(!collapsed && Boolean(this.update), el => el.child(this.updateBanner(t)))
      .child(v_flex().flex_1().min_h(0).px(collapsed ? 0 : 8).pb(14).overflow_y_scrollbar().mode("always").track_scroll(this.scroll)
        // A block above (another mod's) growing, or the window resizing, shrinks this list and can push the active space out.
        .on_size_change((_size, cx) => { if (this.activeAt >= 0) { this.scroll.scroll_to_item(this.activeAt); cx.notify(); } })
        .on_mouse_up("left", (_e, cx) => { this.pressed = null; this.pressedHead = null; this.overHead = null; this.tabOver = null; cx.notify(); })
        // Right-click on empty space in the list: New list, New space
        .on_mouse_down("right", () => openOverlay({ mod: "space-groups", kind: "popup", width: 240, height: 320, props: { role: "menu", kind: "empty" } }))
        .children(list));
  }
}
