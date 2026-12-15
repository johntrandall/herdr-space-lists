// Space Lists' saved state.
// The lists, and which space is in which, are kept in ONE file shared by every Herdr
// window on this computer, LISTS_FILE (each window may have its own HERDR_APP_HOME and
// shared.json; the lists should be the same in all of them):
//   { "folders": [{ id, name, parent? }], "assign": { spaceId: folderId } }
// `parent` (optional) nests a list one level under a top-level list (a sub-list). A list
// with sub-lists cannot itself have a parent; a parent that is missing or nested is ignored.
// Written with writeTextFile's compare-and-swap, so two windows never overwrite each
// other's change; every window watches the folder and reloads.
// What one window shows stays in Herdr's shared state (shared.json), per window:
//   space-groups.pins     [spaceId]                 pinned spaces, in the order they were pinned
//   space-groups.folded   [folderId | "pinned"]     sections folded in the sidebar
//   space-groups.one-open true | absent             opening a section folds the others
//   space-groups.hidden   [folderId]                lists hidden from the sidebar
//   space-groups.hide-unlisted true | absent        spaces in no list (and not pinned) leave the sidebar
// space-groups.folders and space-groups.assign in shared state are read once, to seed
// the file when it does not exist yet.
import { shared, setShared, spaces, panes, exec, window, home, readTextFile, writeTextFile, watchFolder, checking } from "herdr";

export const LISTS_DIR = `${home()}/.config/herdr-space-lists`;
const LISTS_FILE = `${LISTS_DIR}/lists.json`;
let lists = { folders: [], assign: {} };
let listsText = null; // the file's text as last read or written (writeTextFile's "expected")
let listsLoaded = false;

const cleanLists = (v) => ({
  folders: Array.isArray(v?.folders) ? v.folders.filter((f) => f && typeof f.id === "string" && typeof f.name === "string") : [],
  assign: v?.assign && typeof v.assign === "object" && !Array.isArray(v.assign) ? v.assign : {},
});

// Read the file; when it is missing, seed it from this window's old shared-state lists.
export async function loadLists() {
  if (!checking()) await exec("mkdir", ["-p", LISTS_DIR]).catch(() => null);
  const text = await readTextFile(LISTS_FILE).catch(() => null);
  if (text === null) {
    lists = cleanLists({ folders: shared("space-groups.folders"), assign: shared("space-groups.assign") });
    listsText = null;
    listsLoaded = true;
    if (!checking() && (lists.folders.length || Object.keys(lists.assign).length)) await saveLists((x) => x);
    return true;
  }
  if (text === listsText && listsLoaded) return false;
  try { lists = cleanLists(JSON.parse(text)); } catch { return false; }
  listsText = text;
  listsLoaded = true;
  return true;
}

// Apply a change to the lists: at once here, then to the file. If another window
// changed the file first, reload and apply the change again on top of theirs.
async function saveLists(change) {
  lists = cleanLists(change(cleanLists(lists)));
  if (checking()) return;
  for (let attempt = 0; attempt < 3; attempt++) {
    const text = JSON.stringify(lists, null, 2) + "\n";
    try {
      await exec("mkdir", ["-p", LISTS_DIR]);
      await writeTextFile(LISTS_FILE, text, listsText);
      listsText = text;
      return;
    } catch {
      const fresh = await readTextFile(LISTS_FILE).catch(() => null);
      listsText = fresh;
      if (fresh !== null) { try { lists = cleanLists(change(cleanLists(JSON.parse(fresh)))); } catch {} }
    }
  }
}

// Wait for the next change in the lists folder (for a view's watch loop).
export function watchLists() {
  return watchFolder(LISTS_DIR);
}

const PINS = "space-groups.pins";
const FOLDED = "space-groups.folded";
const ONE_OPEN = "space-groups.one-open";
const HIDDEN = "space-groups.hidden";
const HIDE_UNLISTED = "space-groups.hide-unlisted";

const list = (key) => (Array.isArray(shared(key)) ? shared(key) : []);
const map = (key) => {
  const v = shared(key);
  return v && typeof v === "object" && !Array.isArray(v) ? v : {};
};

export const pins = () => list(PINS).filter((id) => typeof id === "string");
export const folders = () => lists.folders;

// The parent of list `id` in the array `fs`, or null for a top-level list. Only one level:
// the parent must exist, must not be the list itself, and must have no parent of its own.
const parentIn = (fs, id) => {
  const p = fs.find((f) => f.id === id)?.parent;
  if (!p || p === id) return null;
  return fs.some((f) => f.id === p && !f.parent) ? p : null;
};
export const parentOf = (id) => parentIn(folders(), id);
export const topFolders = () => folders().filter((f) => parentIn(folders(), f.id) === null);
export const childrenOf = (id) => folders().filter((f) => parentIn(folders(), f.id) === id);
// Each top-level list, then its sub-lists: the order the sidebar and the menus show.
export const treeOrder = () => topFolders().flatMap((f) => [f, ...childrenOf(f.id)]);
// The lists at the same level with the same parent, in order.
export const siblingsOf = (id) => {
  const p = parentOf(id);
  return p ? childrenOf(p) : topFolders();
};
export const assignments = () => lists.assign;
export const folded = () => new Set(list(FOLDED));
// A hidden top-level list hides its sub-lists too.
export const hidden = () => {
  const own = new Set(list(HIDDEN).filter((id) => folders().some((f) => f.id === id)));
  for (const f of folders()) if (own.has(parentOf(f.id))) own.add(f.id);
  return own;
};

export const isPinned = (id) => pins().includes(id);
export const folderOf = (id) => {
  const f = assignments()[id];
  return folders().some((x) => x.id === f) ? f : null;
};

export function togglePin(id) {
  const p = pins();
  setShared(PINS, p.includes(id) ? p.filter((x) => x !== id) : [...p, id]);
}

// A space dropped on a row joins that row's section: "pinned" (before the row it was
// dropped on), a list's id, or null for the main list.
export function moveToSection(spaceId, section, beforeId) {
  if (section === "pinned") {
    const p = pins().filter((x) => x !== spaceId);
    const at = p.indexOf(beforeId);
    p.splice(at < 0 ? p.length : at, 0, spaceId);
    setShared(PINS, p);
    return;
  }
  if (isPinned(spaceId)) togglePin(spaceId);
  assign(spaceId, section);
}

// The section keys at one level: Pinned and the top-level lists, or the sub-lists of one parent.
const sectionKeys = (key) => {
  const p = key && key !== "pinned" ? parentOf(key) : null;
  return p ? childrenOf(p).map((f) => f.id) : ["pinned", ...topFolders().map((f) => f.id)];
};

export const oneOpen = () => shared(ONE_OPEN) === true;

// With one-open on, opening a section folds every other one.
export function toggleFolded(key) {
  const f = folded();
  if (f.has(key)) {
    f.delete(key);
    if (oneOpen()) for (const k of sectionKeys(key)) if (k !== key) f.add(k);
  } else f.add(key);
  setShared(FOLDED, [...f]);
}

// Turning it on keeps the first open section open and folds the rest.
export function toggleOneOpen() {
  const on = !oneOpen();
  setShared(ONE_OPEN, on);
  if (!on) return;
  const f = folded();
  const keep = sectionKeys().find((k) => !f.has(k));
  setShared(FOLDED, sectionKeys().filter((k) => k !== keep));
}

// A hidden list and its spaces leave the sidebar (unless it holds the active space);
// "Show hidden lists" in the empty-space menu brings them all back.
export function hideFolder(id) {
  setShared(HIDDEN, [...new Set([...hidden(), id])]);
}

export function showHidden() {
  setShared(HIDDEN, []);
}

export const hideUnlisted = () => shared(HIDE_UNLISTED) === true;
export function toggleHideUnlisted() {
  setShared(HIDE_UNLISTED, !hideUnlisted());
}

export function assign(spaceId, folderId) {
  saveLists((x) => {
    if (folderId) x.assign = { ...x.assign, [spaceId]: folderId };
    else { x.assign = { ...x.assign }; delete x.assign[spaceId]; }
    return x;
  });
}

export function newFolder(name, spaceId, parentId) {
  const clean = String(name ?? "").trim();
  if (!clean) return null;
  const id = `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  saveLists((x) => {
    const parent = parentId && parentIn(x.folders, parentId) === null && x.folders.some((f) => f.id === parentId) ? parentId : null;
    x.folders = [...x.folders, parent ? { id, name: clean, parent } : { id, name: clean }];
    if (spaceId) x.assign = { ...x.assign, [spaceId]: id };
    return x;
  });
  return id;
}

export function renameFolder(id, name) {
  const clean = String(name ?? "").trim();
  if (!clean) return;
  saveLists((x) => ({ ...x, folders: x.folders.map((f) => (f.id === id ? { ...f, name: clean } : f)) }));
}

// Move a list one place up (-1) or down (+1) among its siblings; shared by every window.
export function moveFolder(id, step) {
  saveLists((x) => {
    const fs = [...x.folders];
    const i = fs.findIndex((f) => f.id === id);
    if (i < 0) return x;
    const p = parentIn(fs, id);
    let j = i + step;
    while (j >= 0 && j < fs.length && parentIn(fs, fs[j].id) !== p) j += step;
    if (j < 0 || j >= fs.length) return x;
    [fs[i], fs[j]] = [fs[j], fs[i]];
    return { ...x, folders: fs };
  });
}

// Make list `id` a sub-list of `parentId`, or top-level when parentId is null. Refused when
// `parentId` is itself a sub-list, or when `id` has sub-lists (only one level of nesting).
export function setParent(id, parentId) {
  if (id === parentId) return;
  saveLists((x) => {
    if (parentId && (!x.folders.some((f) => f.id === parentId) || parentIn(x.folders, parentId) !== null)) return x;
    if (parentId && x.folders.some((f) => parentIn(x.folders, f.id) === id)) return x;
    return { ...x, folders: x.folders.map((f) => {
      if (f.id !== id) return f;
      const { parent: _old, ...rest } = f;
      return parentId ? { ...rest, parent: parentId } : rest;
    }) };
  });
}

// Put list `id` where list `targetId` is (dragging a header onto another); shared by every window.
// It takes the target's level: dropped on a sub-list's header it joins that parent; dropped on
// a top-level header it becomes top-level. A list with sub-lists cannot go into another list.
export function placeFolder(id, targetId) {
  if (id === targetId) return;
  saveLists((x) => {
    const fs = [...x.folders];
    const from = fs.findIndex((f) => f.id === id), to = fs.findIndex((f) => f.id === targetId);
    if (from < 0 || to < 0) return x;
    const parent = parentIn(fs, targetId);
    if (parent && (parent === id || fs.some((f) => parentIn(fs, f.id) === id))) return x;
    const [moved] = fs.splice(from, 1);
    const { parent: _old, ...rest } = moved;
    fs.splice(to, 0, parent ? { ...rest, parent } : rest);
    return { ...x, folders: fs };
  });
}

// Its spaces go back to the main list; the spaces themselves stay open. Its sub-lists
// become top-level lists, with their spaces.
export function deleteFolder(id) {
  saveLists((x) => ({
    folders: x.folders.filter((f) => f.id !== id).map((f) => {
      if (f.parent !== id) return f;
      const { parent: _old, ...rest } = f;
      return rest;
    }),
    assign: Object.fromEntries(Object.entries(x.assign).filter(([, f]) => f !== id)),
  }));
  setShared(FOLDED, [...folded()].filter((k) => k !== id));
  setShared(HIDDEN, list(HIDDEN).filter((k) => k !== id));
}

// Forget spaces that were closed, so pins and assignments don't pile up.
export function prune() {
  const ids = new Set(spaces().map((s) => s.id));
  if (!ids.size) return; // Spaces not loaded yet: keep everything.
  const p = pins();
  const keptPins = p.filter((id) => ids.has(id));
  if (keptPins.length !== p.length) setShared(PINS, keptPins);
  if (!listsLoaded) return; // the shared lists file is not read yet: keep everything.
  const a = assignments();
  const folderIds = new Set(folders().map((f) => f.id));
  // Keep the assignment of a space that is not here now: on a new Mac, or after a restore, the
  // spaces come back later with the same ids, and dropping them emptied every list (2026-12-13).
  // Only the assignment to a deleted list goes.
  const keep = ([, f]) => folderIds.has(f);
  if (Object.entries(a).every(keep)) return;
  saveLists((x) => ({ ...x, assign: Object.fromEntries(Object.entries(x.assign).filter(keep)) }));
}

// Where a space is now: its first terminal's live folder, else where it was made.
export function placeOf(s) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return panes().find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}

// Linux: `gio open` returns once the file manager has started; without gio,
// xdg-open runs in its own session, as on some desktops it waits for the app to close.
const OPEN_SH = `[ -d "$1" ] || { echo 'The folder is no longer there.' >&2; exit 1; }
if command -v gio >/dev/null 2>&1; then exec gio open "$1"; fi
command -v xdg-open >/dev/null 2>&1 || { echo 'Neither gio nor xdg-open is installed.' >&2; exit 1; }
setsid -f xdg-open "$1" >/dev/null 2>&1`;

export async function openInFileManager(folder) {
  const platform = window()?.platform;
  const cmd =
    platform === "macos" ? ["open", [folder]]
    : platform === "windows" ? ["explorer", [folder]]
    : ["sh", ["-c", OPEN_SH, "open", folder]];
  const r = await exec(cmd[0], cmd[1], { timeout: 10000 }).catch((e) => ({ code: 1, stderr: String(e) }));
  // explorer.exe exits 1 even when it opened the folder.
  return platform === "windows" || r.code === 0 ? null : (r.stderr?.trim() || "it failed");
}

export const fileManagerName = () => {
  const p = window()?.platform;
  return p === "macos" ? "Finder" : p === "windows" ? "Explorer" : "file manager";
};
