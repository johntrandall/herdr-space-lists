// The right-click menu, opened as a popup with props
//   { role: "menu", kind: "space", id }   a space: pin, folder, file manager, and Herdr's own items
//   { role: "menu", kind: "folder", id }  a folder: rename, sub-lists, move, hide, delete
// and the name dialog, props { role: "prompt", action: "new-folder" | "rename-folder", id?, space?, parent?, value? }.
// ↑/↓ move, Enter runs, Esc closes.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { run, props, closeOverlay, openOverlay, theme, spaces, exec, notify } from "herdr";
import {
  folders, folderOf, isPinned, togglePin, assign, deleteFolder, newFolder, renameFolder,
  placeOf, openInFileManager, fileManagerName, oneOpen, toggleOneOpen, hidden, hideFolder, showHidden, hideUnlisted, toggleHideUnlisted, moveFolder,
  parentOf, childrenOf, topFolders, treeOrder, siblingsOf, setParent,
} from "./store.js";

const ICON = (name) => `mods/space-groups/icons/${name}.svg`;

// A space's checkout: "main" (a repo's own), "linked" (a worktree), or null.
async function checkout(folder, on) {
  const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd: folder, on });
  const common = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: folder, on });
  if (top.code !== 0 || common.code !== 0) return null;
  return common.stdout.trim() === `${top.stdout.trim()}/.git` ? "main" : "linked";
}

function prompt(p) {
  openOverlay({ mod: "space-groups", kind: "dialog", width: 380, props: { role: "prompt", ...p } });
}

// Each item: { label, icon, act, rule? (a line above it), checked?, hint? (dim text on the
// right), next? (opens a page of this menu instead of closing it) }.
// A list's name for a menu: a sub-list shows its parent first.
const fullName = (f) => {
  const p = parentOf(f.id);
  return p ? `${folders().find((x) => x.id === p)?.name} › ${f.name}` : f.name;
};

// The lists page: every list (each sub-list under its parent), then New list…, under a Back row.
function listItems(id) {
  const current = folderOf(id);
  return [
    { label: "Back", icon: "chevron-left", next: (m) => { m.page = null; m.at = 1; } },
    ...treeOrder().map((f, i) => ({
      label: fullName(f),
      icon: f.id === current ? "check" : "folder",
      checked: f.id === current,
      rule: i === 0,
      act: () => assign(id, f.id === current ? null : f.id),
    })),
    { label: "New list…", icon: "folder-plus", rule: true, act: () => prompt({ action: "new-folder", space: id }) },
  ];
}

function spaceItems(id, git, page) {
  const s = spaces().find((x) => x.id === id);
  if (!s) return [];
  if (page === "lists") return listItems(id);
  const current = folders().find((f) => f.id === folderOf(id));
  const pinned = isPinned(id);
  const local = !s.machine;
  return [
    pinned
      ? { label: "Unpin space", icon: "pin-off", act: () => togglePin(id) }
      : { label: "Pin space", icon: "pin", act: () => togglePin(id) },
    { label: current ? "Move to List" : "Add to List", icon: "folder", hint: current?.name, trail: "chevron-right", next: (m) => { m.page = "lists"; m.at = folderOf(id) ? 1 + treeOrder().findIndex((f) => f.id === folderOf(id)) : 1; } },
    ...(current ? [{ label: `Remove from "${current.name}"`, icon: "minus", act: () => assign(id, null) }] : []),
    ...(local
      ? [{
          label: `Open in ${fileManagerName()}`, icon: "folder", rule: true,
          act: async () => {
            const folder = placeOf(s);
            const error = folder ? await openInFileManager(folder) : "this space has no folder";
            if (error) notify({ title: "Could not open the folder", body: error, level: "error" });
          },
        }]
      : []),
    { label: "Rename", icon: "square-pen", rule: true, act: () => run("space.rename", { id }) },
    ...(git
      ? [
          { label: "New worktree", icon: "git-branch", act: () => openOverlay({ mod: "worktree", kind: "dialog", width: 440, height: 260, props: { space: id, action: "new" } }) },
          { label: "Open worktree", icon: "git-branch", act: () => openOverlay({ mod: "worktree", kind: "dialog", width: 560, height: 480, props: { space: id, action: "open" } }) },
        ]
      : []),
    ...(git === "linked" ? [{ label: "Remove worktree", icon: "git-branch", act: () => openOverlay({ mod: "worktree", kind: "dialog", width: 440, height: 260, props: { space: id, action: "remove" } }) }] : []),
    { label: "Close", icon: "x", rule: true, act: () => run("space.close", { id }) },
  ];
}

// The "Move into list" page: every other top-level list, under a Back row.
function parentItems(id) {
  return [
    { label: "Back", icon: "chevron-left", next: (m) => { m.page = null; m.at = 0; } },
    ...topFolders().filter((f) => f.id !== id).map((f, i) => ({
      label: f.name, icon: "folder", rule: i === 0, act: () => setParent(id, f.id),
    })),
  ];
}

function folderItems(id, page) {
  const f = folders().find((x) => x.id === id);
  if (!f) return [];
  if (page === "parents") return parentItems(id);
  const parent = folders().find((x) => x.id === parentOf(id));
  const hasKids = childrenOf(id).length > 0;
  const sibs = siblingsOf(id);
  const others = topFolders().some((x) => x.id !== id);
  return [
    { label: "Rename list…", icon: "square-pen", act: () => prompt({ action: "rename-folder", id, value: f.name }) },
    { label: "Hide list", icon: "minus", act: () => hideFolder(id) },
    ...(!parent ? [{ label: "New sub-list…", icon: "folder-plus", rule: true, act: () => prompt({ action: "new-folder", parent: id }) }] : []),
    ...(!hasKids && others ? [{ label: parent ? "Move to other list" : "Move into list", icon: "folder", trail: "chevron-right", rule: Boolean(parent), next: (m) => { m.page = "parents"; m.at = 1; } }] : []),
    ...(parent ? [{ label: `Move out of "${parent.name}"`, icon: "minus", act: () => setParent(id, null) }] : []),
    ...(sibs[0]?.id !== id ? [{ label: "Move list up", icon: "chevron-left", rule: true, act: () => moveFolder(id, -1) }] : []),
    ...(sibs.at(-1)?.id !== id ? [{ label: "Move list down", icon: "chevron-right", rule: sibs[0]?.id === id, act: () => moveFolder(id, 1) }] : []),
    { label: "Delete list", icon: "x", rule: true, hint: hasKids ? "sub-lists stay" : undefined, act: () => deleteFolder(id) },
  ];
}

export class Menu {
  init(cx) {
    this.at = 0;
    this.git = null;
    this.handle = cx.focus_handle();
    this.handle.focus();
    const p = props();
    const space = p?.kind === "space" && spaces().find((s) => s.id === p.id);
    const folder = space && placeOf(space);
    if (folder)
      cx.spawn(async (cx) => {
        this.git = await checkout(folder, space.machine).catch(() => null);
        cx.notify();
      });
  }

  items() {
    const p = props() ?? {};
    if (p.kind === "empty") return [
      { label: "New list…", icon: "folder-plus", act: () => prompt({ action: "new-folder" }) },
      { label: "New space", icon: "plus", act: () => run("space.new") },
      { label: "One list open at a time", icon: oneOpen() ? "check" : "minus", checked: oneOpen(), rule: true, act: () => toggleOneOpen() },
      ...(hidden().size ? [{ label: `Show hidden lists (${hidden().size})`, icon: "plus", rule: true, act: () => showHidden() }] : []),
      { label: "Hide spaces in no list", icon: hideUnlisted() ? "check" : "minus", checked: hideUnlisted(), rule: true, act: () => toggleHideUnlisted() },
    ];
    return p.kind === "folder" ? folderItems(p.id, this.page) : spaceItems(p.id, this.git, this.page);
  }

  choose(i, cx) {
    const it = this.items()[i];
    if (!it) return;
    if (it.next) { it.next(this); cx?.notify(); return; }
    closeOverlay(props()?.overlay);
    it.act();
  }

  render() {
    const t = theme();
    const list = this.items();
    return v_flex()
      .id("sg-menu")
      .track_focus(this.handle)
      .w_full()
      .min_h(0)
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .on_key_down((e, cx) => {
        if (!list.length) return;
        if (e.key === "down") this.at = (this.at + 1) % list.length;
        else if (e.key === "up") this.at = (this.at + list.length - 1) % list.length;
        else if (e.key === "enter") this.choose(this.at, cx);
        else if (e.key === "left" && this.page) { this.page = null; this.at = 1; }
        else if (e.key === "right" && list[this.at]?.next) list[this.at].next(this);
        else if (e.key === "escape") closeOverlay(props().overlay);
        else return;
        cx.notify();
      })
      .children(
        list.map((it, i) =>
          v_flex()
            .when(i > 0 && Boolean(it.rule), (el) => el.child(div().mx(7).my(4).h(1).bg(t.border)))
            .child(
              h_flex()
                .id(`sg-mi-${i}`)
                .h(31)
                .px(8)
                .gap(9)
                .rounded(7)
                .items_center()
                .text_color(t.foreground)
                .when(i === this.at, (el) => el.bg(t.selected))
                .hover((s) => s.bg(t.hover))
                .on_click((_e, cx) => this.choose(i, cx))
                .child(svg(ICON(it.icon)).size(14).flex_none().text_color(it.checked ? t.accent : t.muted))
                .child(div().flex_1().min_w(0).truncate().child(it.label))
                .when(Boolean(it.hint), (el) => el.child(div().flex_none().max_w(80).truncate().text_size(11).text_color(t.dim).child(it.hint)))
                .when(Boolean(it.trail), (el) => el.child(svg(ICON(it.trail)).size(12).flex_none().text_color(t.dim))),
            ),
        ),
      );
  }
}

export class Prompt {
  init(cx) {
    const p = props() ?? {};
    this.text = p.value ?? "";
    this.input = InputState.new({ value: this.text, placeholder: "List name" });
    if (this.text) this.input.set_selected_range({ start: 0, end: this.text.length });
    this.input.on("change", (_e, cx) => { this.text = this.input.value(); cx.notify(); });
    this.input.on("submit", () => this.submit());
    this.input.focus();
    cx.timer.after(600, () => this.input.focus());
    this.handle = cx.focus_handle();
  }

  submit() {
    const p = props() ?? {};
    if (!this.text.trim()) return;
    closeOverlay(p.overlay);
    if (p.action === "rename-folder") renameFolder(p.id, this.text);
    else newFolder(this.text, p.space, p.parent);
  }

  render() {
    const t = theme();
    const p = props() ?? {};
    const button = (id, text, primary, action) => h_flex().id(id).h(32).px(14).items_center().rounded(8)
      .border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
      .text_color(primary ? t.solid_foreground : t.foreground).text_size(12.5).font_medium().cursor_pointer()
      .hover((s) => s.opacity(0.88)).on_click(action).child(text);
    return v_flex().id("sg-prompt").track_focus(this.handle)
      .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(p.overlay); cx.stop_propagation(); } })
      .w_full().min_h(0).p(18).bg(t.popover).text_color(t.foreground)
      .child(h_flex().items_center()
        .child(div().flex_1().text_size(15).font_semibold().child(p.action === "rename-folder" ? "Rename list" : p.parent ? "New sub-list" : "New list"))
        .child(div().text_size(11).text_color(t.dim).child("Esc")))
      .child(div().pt(16).pb(7).text_size(11.5).text_color(t.dim).child("Name"))
      .child(Input.new(this.input).h(36).px(10).rounded(9).border_1().border_color(t.accent).bg(t.background).text_size(12.8).text_color(t.foreground))
      .child(h_flex().pt(20).gap(8).justify_end()
        .child(button("sg-cancel", "Cancel", false, () => closeOverlay(p.overlay)))
        .child(button("sg-save", "Save", true, () => this.submit())));
  }
}
