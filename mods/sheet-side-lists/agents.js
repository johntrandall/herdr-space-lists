// ── JOHN'S COPY of Herdr's stock sidebar sheet (mod "sheet-side"), 2026-12-03 ──────────────
// Copied from herdr-app 0.1.20 (installed.json hashes in mod.json) to give the Agents part a
// "Grouped by list" view: Space Lists list -> sub-list -> space -> agent, each level folding.
// Only the agents part changed (this file and the sort button in main.js). Herdr keeps updating
// its own sheet-side; this copy does not get those changes. On each Herdr update, compare the
// stock files with the hashes in mod.json and port what is useful (procedure: the migration
// README, "Replaced stock panels"). Source: ~/dev/herdr-space-lists, mods/sheet-side-lists.
import { div, image, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { agents, terminals, panes, focused, spaces, hc, run, shared, setShared, setAgentOrder, window, layoutOptions, home, readTextFile, watchFolder, checking } from "herdr";

// Space Lists' lists, read only (the Spaces sidebar writes them).
const LISTS_DIR = `${home()}/.config/herdr-space-lists`;
let LISTS = { folders: [], assign: {} };
async function loadLists() {
  const text = await readTextFile(`${LISTS_DIR}/lists.json`).catch(() => null);
  try { const v = JSON.parse(text ?? "null"); LISTS = { folders: Array.isArray(v?.folders) ? v.folders : [], assign: v?.assign ?? {} }; } catch {}
}
// Two levels of grouping (John 2026-12-03, round 12 option 1): an outer and an inner grouping,
// each List › space, Space, Status or None. Shared state of this window, own keys (the stock
// panel's "agents.sort" is left alone). Agents in the innermost group go most urgent first.
export const GROUP_LABEL = { lists: "List › space", space: "Space", status: "Status", none: "None" };
export const OUTERS = ["lists", "space", "status", "none"];
export const INNERS = { lists: ["none", "status"], space: ["none", "status"], status: ["none", "lists", "space"], none: ["none"] };
export const outerGroup = () => OUTERS.includes(shared("agents-lists.outer")) ? shared("agents-lists.outer") : "lists";
export const innerGroup = () => INNERS[outerGroup()].includes(shared("agents-lists.inner")) ? shared("agents-lists.inner") : "none";
export const setOuterGroup = v => setShared("agents-lists.outer", v);
export const setInnerGroup = v => setShared("agents-lists.inner", v);
const LEVELS = { lists: ["lists"], space: ["space"], status: ["status"], none: [] };
// Order of agents inside the innermost group (John 2026-12-03: "add the other sorting options").
export const SORT_LABEL = { urgency: "Urgency", recent: "Most recent", name: "Name" };
export const SORTS = ["urgency", "recent", "name"];
export const sortBy = () => SORTS.includes(shared("agents-lists.sortBy")) ? shared("agents-lists.sortBy") : "urgency";
export const setSortBy = v => setShared("agents-lists.sortBy", v);
// "Only open lists": hide agents whose space is in a list folded in this window's Spaces
// sidebar (Space Lists keeps the folded list ids in shared "space-groups.folded"). Per window.
// Shared state (this window), so the view menu's popup and the panel see the same value.
export const onlyOpen = () => shared("agents-lists.onlyOpen") !== false;
export const toggleOnlyOpen = () => setShared("agents-lists.onlyOpen", !onlyOpen());
function inFoldedList(spaceId) {
  const fid = (LISTS.assign ?? {})[spaceId];
  if (!fid) return false;
  const shut = new Set(shared("space-groups.folded") ?? []);
  const f = LISTS.folders.find(x => x.id === fid);
  return !!f && (shut.has(f.id) || (!!f.parent && shut.has(f.parent)));
}

const rank = { blocked: 4, done: 3, working: 2, idle: 1 };
const urgency = status => rank[status] ?? 0;
const sections = { blocked: "Needs you", done: "Done", working: "Working", idle: "Idle" };
export const groupedBySpace = () => outerGroup() !== "status" && outerGroup() !== "none";

// Keep the same title rules as the shipped Agents list.
const clean = s => (s ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();

function labelsFor(list) {
  const leads = new Map();
  for (const pane of panes()) {
    if (!pane.terminal) continue;
    const lead = leads.get(pane.tab);
    if (!lead || (!lead.program?.agent && (pane.program?.agent || (!lead.focused && pane.focused)))) leads.set(pane.tab, pane);
  }
  const tabs = new Map(spaces().flatMap(s => s.tabs).map(tab => [tab.id, tab]));
  const counts = new Map();
  for (const a of list) counts.set(a.tab, (counts.get(a.tab) ?? 0) + 1);
  const labels = new Map();
  const seen = new Map();
  for (const a of list) {
    const tab = tabs.get(a.tab);
    const many = counts.get(a.tab) > 1;
    const lead = many ? a : leads.get(a.tab);
    const program = lead?.program?.name;
    const live = clean(lead?.title);
    const path = /^[~/]|^[A-Za-z]:\\/.test((lead?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
    const telling = live && live !== (lead?.terminal ?? lead?.address) && live !== program && !path && !live.includes("@") && live.toLowerCase() !== lead?.program?.key;
    const label = tab ? ((tab.name === program || !tab.named || many) && telling ? live : tab.name) : a.title || a.program?.name || "";
    const detail = /^\d+$/.test(label) ? null : label;
    const key = JSON.stringify([a.space_name, detail]);
    seen.set(key, (seen.get(key) ?? 0) + 1);
    labels.set(a.address, { label, detail, key });
  }
  for (const entry of labels.values()) {
    if (entry.detail === null && seen.get(entry.key) > 1) entry.detail = entry.label;
  }
  return labels;
}

function age(ms) {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

function appIcon(program, size, t) {
  if (!program?.icon) return null;
  return program.tint
    ? svg(program.icon).size(size).flex_none().text_color(t.foreground)
    : image(program.icon).size(size).flex_none();
}

function mark(t, status, compact = false) {
  if (status === "blocked") return h_flex().h(18).px(compact ? 4 : 6).flex_none().items_center().justify_center().rounded(5)
    .bg(t.blocked + "26").text_color(t.blocked).text_size(10.5).font_semibold().child(compact ? "!" : "Needs you");
  const slot = h_flex().w(14).flex_none().items_center().justify_center();
  if (status === "working") return slot.child(svg("mods/workspace-chrome/spinner.svg").size(12).text_color(t.working).spin(900));
  const dot = div().size(7).rounded_full();
  if (status === "idle") return slot.child(dot.border(1.5).border_color(t.idle ?? t.dim));
  return status === "done" ? slot.child(dot.bg(t.done)) : slot;
}

// Agent address -> helpers folded (true) or shown (false), as the person last chose. Read fresh
// each time: several copies of this mod share the store, and none may write over another's click.
function helperChoices() {
  try {
    const value = JSON.parse(localStorage.getItem("helpers.folded") ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}
const saveHelperChoices = choices => localStorage.setItem("helpers.folded", JSON.stringify(choices));

export class AgentList {
  constructor(cx, persist) {
    this.persist = persist;
    this.idleOpen = localStorage.getItem("idle.open") === "true";
    // Folded groups, remembered per window (lists and spaces of the list view too).
    try { this.folded = new Set(JSON.parse(localStorage.getItem("agents.folded") ?? "[]")); } catch { this.folded = new Set(); }
    if (persist && !checking()) cx.spawn(async (cx) => {
      await loadLists();
      cx.notify();
      for (;;) {
        const ok = await watchFolder(LISTS_DIR).then(() => true, () => false);
        if (!ok) await new Promise((r) => cx.timer.after(5000, () => r()));
        await loadLists();
        cx.notify();
      }
    });
    this.pendingPins = new Map();
    this.writingPins = new Set();
    this.restoringPins = new Set();
    try { this.changed = JSON.parse(localStorage.getItem("agents.changed") ?? "{}"); }
    catch { this.changed = {}; }
    if (!this.changed || typeof this.changed !== "object" || Array.isArray(this.changed)) this.changed = {};

    if (persist) cx.timer.every(30000, cx => { if (window()?.visible && agents().length) cx.notify(); });
  }

  restorePins(all) {
    const stored = localStorage.getItem("agents.pendingPins");
    if (!stored) return;
    let pins;
    try { pins = JSON.parse(stored); } catch { return; }
    if (!Array.isArray(pins) || !pins.length) return;

    const live = new Map(all.filter(terminal => terminal.state === "live").map(terminal => [terminal.address, terminal]));
    // The core's label is the confirmation, even if the write was sent earlier.
    const pending = pins.filter(address => {
      if (typeof address !== "string" || !address) return false;
      const terminal = live.get(address);
      if (!terminal || terminal.labels?.["herdr.pinned"]) {
        this.restoringPins.delete(address);
        return !terminal;
      }
      if (!this.restoringPins.has(address)) {
        this.restoringPins.add(address);
        run("terminal.pin", { terminal: address, pinned: true });
      }
      return true;
    });
    if (pending.length !== pins.length) localStorage.setItem("agents.pendingPins", JSON.stringify(pending));
  }

  togglePin(agent, cx) {
    const request = this.pendingPins.get(agent.address);
    this.writePin(agent.address, !(request?.visible ? request.pinned : agent.pinned), cx);
  }

  writePin(address, pinned, cx) {
    const request = { pinned, accepted: false, visible: true };
    this.pendingPins.set(address, request);
    this.hovered = null;
    cx.notify();
    // The feedback can expire while an older request still holds up this one.
    cx.timer.after(4000, cx => {
      if (this.pendingPins.get(address) !== request) return;
      request.visible = false;
      if (request.accepted) this.pendingPins.delete(address);
      cx.notify();
    });

    // Use the same core label as terminal.pin, with a result we can check.
    // Serialize clicks on one row so a slow pin cannot overwrite a newer unpin.
    if (this.writingPins.has(address)) return;
    this.writingPins.add(address);
    cx.spawn(async cx => {
      try {
        for (let next = this.pendingPins.get(address); next; next = this.pendingPins.get(address)) {
          let accepted = false;
          try {
            const result = await hc(["label", address, `herdr.pinned=${next.pinned ? "1" : ""}`]);
            accepted = result.code === 0;
          } catch {}
          if (this.pendingPins.get(address) !== next) continue;
          if (accepted && next.visible) next.accepted = true;
          else this.pendingPins.delete(address);
          cx.notify();
          break;
        }
      } finally {
        this.writingPins.delete(address);
      }
    });
  }

  track(list, now) {
    let dirty = false;
    for (const a of list) {
      const status = a.status === "done" ? "idle" : a.status;
      const previous = this.changed[a.address];
      if ((previous?.s ?? previous?.status) === status) continue;
      this.changed[a.address] = { s: status, at: now };
      dirty = true;
    }
    if (!dirty) return;
    const addresses = new Set(list.map(a => a.address));
    for (const [address, entry] of Object.entries(this.changed)) {
      if (!addresses.has(address) && now - entry.at > 30 * 86400000) {
        delete this.changed[address];
      }
    }
    // A fold outlives its agent only as long as the agent's age record does.
    if (this.persist) {
      const choices = helperChoices();
      const stale = Object.keys(choices).filter(a => !addresses.has(a) && !(a in this.changed));
      if (stale.length) { for (const a of stale) delete choices[a]; saveHelperChoices(choices); }
    }
    if (this.persist) localStorage.setItem("agents.changed", JSON.stringify(this.changed));
  }

  row(t, a, { label, detail }, members, now, byPriority, folded, forced) {
    const toggle = (_e, cx) => {
      cx.stop_propagation();
      saveHelperChoices({ ...helperChoices(), [a.address]: !folded });
      cx.notify();
    };
    const duration = age(now - this.changed[a.address].at);
    const machine = a.address.includes("/") ? a.address.split("/")[0] : null;
    const pic = appIcon(a.program, 15, t);
    const full = byPriority || a.pinned;
    const title = full ? a.space_name || label : detail ?? (/^\d+$/.test(label) ? a.program?.name || label : label);
    const helperStatus = members.reduce((top, kid) => urgency(kid.status) > urgency(top) ? kid.status : top, null);
    return h_flex().id(`agent-${a.address}`).h(30).px(8).gap(7).rounded(7).flex_none().items_center()
      .when(a.focused, el => el.bg(t.selected))
      .hover(s => s.bg(t.hover)).cursor_pointer()
      .tooltip([a.space_name, detail, machine].filter(Boolean).join(" · "))
      .on_hover((over, cx) => {
        if (over) this.hovered = a.address;
        else if (this.hovered === a.address) this.hovered = null;
        cx.notify();
      })
      .on_click(() => run("pane.focus", { pane: a.pane }))
      .when(Boolean(pic), el => el.child(div().id(`agent-icon-${a.address}`).flex_none().child(pic)
        .when(members.length > 0 && !forced, icon => icon.on_click(toggle))))
      .child(h_flex().flex_1().min_w(0).items_center().gap(5)
        // No fixed width cap (the stock sheet caps the name at 200 px, 112 px beside a detail): the name
        // takes the room the row has, and shortens only when the sidebar is too narrow for it. Beside a
        // detail, the two share the row and shorten together (John 2026-12-04).
        .child(div().min_w(0).truncate().text_color(a.status === "idle" && !a.focused ? t.muted : t.foreground).child(title))
        .when(full && Boolean(detail), el => el.child(div().min_w(0).truncate().text_color(t.dim).child(`· ${detail}`))))
      .when(Boolean(machine), el => el.child(div().text_size(10).text_color(t.dim).child(machine)))
      .when(members.length > 0, el => el.child(h_flex().id(`helper-fold-${a.address}`).gap(2).flex_none().items_center()
        .text_size(11.5).text_color(folded ? t[helperStatus] ?? t.dim : t.dim)
        .when(!forced, btn => btn.h(18).px(3).rounded(4).cursor_pointer()
          .hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click(toggle).tooltip(folded ? "Show helpers" : "Hide helpers"))
        .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11))
        .when(folded, btn => btn.child(String(members.length)))))
      .when(this.hovered === a.address, el => el.child(
        div().id(`pin-${a.address}`).p(2).rounded(4).flex_none().text_color(t.dim).cursor_pointer()
          .hover(s => s.bg(t.hover).text_color(t.foreground))
          .tooltip(a.pinned ? "Unpin" : "Pin to the top")
          .on_click((_e, cx) => {
            cx.stop_propagation();
            this.togglePin(a, cx);
          })
          .child(svg(`mods/workspace-chrome/${a.pinned ? "pin-off" : "pin"}.svg`).size(13))))
      .when(this.hovered !== a.address, el => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(duration)))
      .child(mark(t, a.status, byPriority && !a.pinned));
  }

  subRow(t, parent, { terminal: k, status, lines }, shown, listed, byPriority) {
    const pic = appIcon(k.program, 14, t);
    return h_flex().id(`helper-${parent}-${k.address}`).h(26).pl(28).pr(8).rounded(7).flex_none().items_center()
      .when(k.address === shown, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).cursor_pointer()
      .on_click(() => run(listed.has(k.address) ? "pane.focus" : "terminal.peek", { terminal: k.address }))
      .children(lines.map(line => div().self_start().mt(-4).w(9).h(17).mr(4).flex_none()
        .when(Boolean(line), el => el.border_l(1.5).border_color(t.input))
        .when(line === "└" || line === "├", el => el.border_b(1.5).rounded_bl(6))))
      .when(Boolean(pic), el => el.child(div().mr(8).child(pic)))
      .child(div().flex_1().min_w(0).truncate().text_color(k.address === shown ? t.foreground : t.muted).child(k.name || k.template || k.program?.name || k.address))
      .child(mark(t, status, byPriority));
  }

  rows(t, rail) {
    const all = terminals();
    if (this.persist) this.restorePins(all);
    const list = agents().map(agent => {
      const request = this.pendingPins.get(agent.address);
      if (!request?.visible) return agent;
      if (request.accepted && agent.pinned === request.pinned) {
        this.pendingPins.delete(agent.address);
        return agent;
      }
      return { ...agent, pinned: request.pinned };
    });
    const listed = new Map(list.map(a => [a.address, a.status]));
    const families = new Map();
    for (const k of all) {
      if (!k.parent || k.state !== "live") continue;
      if (!families.has(k.parent)) families.set(k.parent, []);
      families.get(k.parent).push(k);
    }
    const tree = (parent, lead = []) => {
      const members = families.get(parent) ?? [];
      return members.flatMap((k, i) => {
        const last = i === members.length - 1;
        const status = listed.get(k.address) ?? (k.status === "error" ? "blocked" : k.status === "done" ? "idle" : k.status);
        return [{ terminal: k, status, lines: [...lead, last ? "└" : "├"] }, ...tree(k.address, [...lead, last ? "" : "│"])];
      });
    };
    const helpers = new Map(list.map(a => [a.address, tree(a.address)]));
    const nested = new Set([...helpers.values()].flatMap(ks => ks.map(k => k.terminal.address)));
    const status = a => [a.status, ...helpers.get(a.address).map(k => k.status === "done" ? "idle" : k.status)]
      .reduce((top, next) => urgency(next) > urgency(top) ? next : top, null);
    const now = Date.now();
    this.track(list, now);
    // A window scope (shared `herdr.scope`, from the herdr-scope mod) keeps only its spaces' agents,
    // and the active space's.
    const scope = shared("herdr.scope");
    const scoped = scope && Array.isArray(scope.spaces) ? new Set(scope.spaces) : null;
    const activeSpace = scoped ? spaces().find(s => s.active)?.id : null;
    const top = list.filter(a => rail || a.pinned || !nested.has(a.address))
      .filter(a => !scoped || scoped.has(a.space) || a.space === activeSpace)
      .map(a => ({ agent: a, state: status(a) }));
    const levels = [...LEVELS[outerGroup()], ...LEVELS[innerGroup()]];
    // No space level anywhere: rows name their space themselves (as the stock Priority view).
    const byPriority = !levels.includes("space") && !levels.includes("lists");
    const at = item => this.changed[item.agent.address]?.at ?? 0;
    const nameOf = item => (item.agent.tab_name || item.agent.title || item.agent.space_name || "").toLowerCase();
    const order = sortBy();
    top.sort(order === "recent" ? (a, b) => at(b) - at(a) || b.agent.seq - a.agent.seq
      : order === "name" ? (a, b) => nameOf(a).localeCompare(nameOf(b)) || at(b) - at(a)
      : (a, b) => urgency(b.state) - urgency(a.state) || at(b) - at(a) || b.agent.seq - a.agent.seq);
    const pinned = top.filter(item => item.agent.pinned);
    // Only open lists: agents of spaces in a folded list leave the panel; one line at the end counts them.
    const hidden = onlyOpen() ? top.filter(item => !item.agent.pinned && inFoldedList(item.agent.space)) : [];
    const hiddenSet = new Set(hidden);
    const rest = top.filter(item => !item.agent.pinned && !hiddenSet.has(item));

    const ordered = [...pinned, ...rest];
    setAgentOrder(ordered.map(({ agent }) => agent.address));
    // A fixed cell centered in the rail: the rail is wider where window buttons sit above it.
    if (rail) return ordered.map(({ agent: a }, i) => h_flex().flex_none().justify_center().child(h_flex().id(`agent-${a.address}`).w(36).h(26).px(1).gap(3)
      .rounded(6).flex_none().items_center().when(a.focused, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
      .tooltip(`${a.space_name} · ${a.tab_name}`).on_click(() => run("pane.focus", { pane: a.pane }))
      .child(h_flex().flex_1().min_w(0).justify_end().child(appIcon(a.program, 15, t) ?? div().text_color(a.focused ? t.foreground : t.muted).child(String(i + 1))))
      .child(mark(t, a.status, true))));

    const titles = labelsFor(ordered.map(({ agent }) => agent));
    const shown = focused()?.agent;
    const groups = pinned.length ? [{ id: "pinned", label: "Pinned", members: pinned }] : [];
    // Groups, outermost first, each { id, label, members, state, depth, kind, leaf }; only leaf
    // groups (the innermost) list agent rows. "lists" is the Space Lists tree: list, its
    // sub-lists, and the spaces in them; spaces in no list go under "Not in a list".
    const folders = LISTS.folders, assign = LISTS.assign ?? {};
    const known = new Set(folders.map(f => f.id));
    const kidsOf = id => folders.filter(f => f.parent === id);
    const spaceRank = new Map(spaces().map((sp, i) => [sp.id, i]));
    const bySpaceOf = items => {
      const m = new Map();
      for (const item of items) { const sp = item.agent.space; if (!m.has(sp)) m.set(sp, []); m.get(sp).push(item); }
      return new Map([...m].sort((x, y) => (spaceRank.get(x[0]) ?? 1e9) - (spaceRank.get(y[0]) ?? 1e9)));
    };
    const STATUS_ORDER = ["blocked", "done", "working", "idle"];
    const emit = (items, rem, depth, prefix) => {
      if (!rem.length) return;
      const [level, ...more] = rem, leaf = !more.length;
      if (level === "status") {
        for (const st of STATUS_ORDER) {
          const members = items.filter(item => (item.state ?? "idle") === st);
          if (!members.length) continue;
          groups.push({ id: `${prefix}status-${st}`, label: sections[st], members, state: st, depth, kind: "status", leaf });
          emit(members, more, depth + 1, `${prefix}${st}/`);
        }
      } else if (level === "space") {
        for (const [sp, members] of bySpaceOf(items)) {
          groups.push({ id: `${prefix}space-${sp}`, label: members[0].agent.space_name, members, state: null, depth, kind: "space", leaf });
          emit(members, more, depth + 1, `${prefix}${sp}/`);
        }
      } else if (level === "lists") {
        const bySpace = bySpaceOf(items);
        const spacesIn = fid => [...bySpace.keys()].filter(sp => assign[sp] === fid);
        const under = fid => [...spacesIn(fid), ...kidsOf(fid).flatMap(k => spacesIn(k.id))].flatMap(sp => bySpace.get(sp));
        const space = (sp, d) => {
          groups.push({ id: `${prefix}space-${sp}`, label: bySpace.get(sp)[0].agent.space_name, members: bySpace.get(sp), state: null, depth: d, kind: "space", leaf });
          emit(bySpace.get(sp), more, d + 1, `${prefix}${sp}/`);
        };
        const list = (f, d) => {
          const members = under(f.id);
          if (!members.length) return;
          groups.push({ id: `${prefix}list-${f.id}`, label: f.name, members, state: null, depth: d, kind: "list", leaf: false });
          for (const sp of spacesIn(f.id)) space(sp, d + 1);
          for (const k of kidsOf(f.id)) list(k, d + 1);
        };
        for (const f of folders.filter(f => !f.parent || !known.has(f.parent))) list(f, depth);
        const loose = [...bySpace.keys()].filter(sp => !known.has(assign[sp]));
        if (loose.length) {
          groups.push({ id: `${prefix}list-other`, label: "Not in a list", members: loose.flatMap(sp => bySpace.get(sp)), state: null, depth, kind: "list", plain: true, leaf: false });
          for (const sp of loose) space(sp, depth + 1);
        }
      }
    };
    if (levels.length) emit(rest, levels, 0, "");
    else if (rest.length) groups.push({ id: "flat", label: "", members: rest, state: null, depth: 0, kind: "flat", leaf: true, noHeader: true });
    for (const g of groups) if (g.id === "pinned") Object.assign(g, { depth: 0, kind: "pinned", leaf: true });
    // A folded list hides everything nested under it.
    let hideBelow = Infinity;
    const saveFolds = () => { if (this.persist) localStorage.setItem("agents.folded", JSON.stringify([...this.folded])); };
    const tail = !hidden.length ? [] : (() => {
      const need = hidden.filter(({ agent }) => agent.status === "blocked").length;
      return [h_flex().id("agents-hidden-folded").mt(6).h(24).px(8).gap(6).flex_none().items_center().rounded(7).text_size(11.5)
        .text_color(t.dim).cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground))
        .tooltip("Agents in lists folded in the Spaces sidebar. Click to show them (turns the filter off).")
        .on_click((_e, cx) => { toggleOnlyOpen(); cx.notify(); })
        .child(`${hidden.length} agent${hidden.length === 1 ? "" : "s"} in folded lists`)
        .when(need > 0, el => el.child(div().text_color(t.blocked).child(`· ${need} need${need === 1 ? "s" : ""} you`)))];
    })();
    return [...groups.flatMap(({ id, label, members, state, depth = 0, kind, plain, leaf, noHeader }) => {
      if (depth > hideBelow) return [];
      hideBelow = Infinity;
      const idle = state === "idle";
      const open = !this.folded.has(id);
      const top = members.reduce((top, { agent }) => urgency(agent.status) > urgency(top) ? agent.status : top, null);
      if (!leaf && !open) hideBelow = depth;
      const busy = members.some(({ agent }) => agent.status !== "idle");
      const header = h_flex().id(`agent-section-${id}`).mt(4).h(26).px(8).gap(7).flex_none().items_center().text_size(11.5)
        .when(depth > 0, el => el.ml(depth * 14))
        .when(kind === "status" && state !== "idle", el => el.child(mark(t, state, true)))
        .when(kind === "list" && !plain, el => el.child(svg("mods/space-groups/icons/folder.svg").size(13).flex_none().text_color(busy ? t.accent : t.dim)))
        .text_color(idle ? t.muted : t[state] ?? (kind === "list" ? t.muted : t.dim))
        .child(div().font_medium().truncate().when(kind === "list", el => el.text_size(12.5)).child(label))
        .child(div().text_color(t.dim).child(String(members.length)))
        .rounded(7).hover(s => s.bg(t.hover)).cursor_pointer()
        .on_click((_e, cx) => {
          if (open) this.folded.add(id);
          else this.folded.delete(id);
          saveFolds();
          cx.notify();
        })
        .child(div().flex_1())
        .when(!open && !byPriority && top && top !== "idle", el => el.child(mark(t, top, true)))
        .when(!open, el => el.child(svg("mods/workspace-chrome/chevron-right.svg").size(13).text_color(t.dim)));
      const choices = helperChoices();
      // A hairline above each outermost group (as the classic TUI sidebar draws its groups),
      // none between inner groups; not above the first group.
      const rule = depth === 0 && !noHeader && groups.indexOf(groups.find(g => g.id === id)) > 0
        ? [div().id(`agent-rule-${id}`).h(1).flex_none().mx(8).mt(8).bg(t.border)] : [];
      if (!leaf) return [...rule, header];
      const indent = depth > 0 ? depth * 14 : 0;
      return [...rule, ...(noHeader ? [] : [header]), ...(open || noHeader ? members.flatMap(({ agent: a }) => {
        const kids = helpers.get(a.address);
        const forced = kids.some(k => k.status === "blocked");
        // Until the person chooses, the layout's option decides; a helper that needs you always shows.
        const folded = (choices[a.address] ?? layoutOptions().helpers === "folded") && !forced;
        return [this.row(t, a, titles.get(a.address), kids, now, byPriority, folded, forced),
          ...(folded ? [] : kids.map(k => this.subRow(t, a.address, k, shown, listed, byPriority)))].map(r => indent ? r.ml(indent) : r);
      }) : [])];
    }), ...tail];
  }
}
