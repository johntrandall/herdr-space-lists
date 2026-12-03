// Space Lists' saved state, kept in Herdr's shared state (saved in shared.json):
//   space-groups.pins     [spaceId]                 pinned spaces, in the order they were pinned
//   space-groups.folders  [{ id, name }]            folders, in the order they were made
//   space-groups.assign   { spaceId: folderId }     the folder each space is in
//   space-groups.folded   [folderId | "pinned"]     sections folded in the sidebar
//   space-groups.one-open true | absent             opening a section folds the others
//   space-groups.hidden   [folderId]                lists hidden from the sidebar
//   space-groups.hide-unlisted true | absent        spaces in no list (and not pinned) leave the sidebar
import { shared, setShared, spaces, panes, exec, window } from "herdr";

const PINS = "space-groups.pins";
const FOLDERS = "space-groups.folders";
const ASSIGN = "space-groups.assign";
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
export const folders = () => list(FOLDERS).filter((f) => f && typeof f.id === "string" && typeof f.name === "string");
export const assignments = () => map(ASSIGN);
export const folded = () => new Set(list(FOLDED));
export const hidden = () => new Set(list(HIDDEN).filter((id) => folders().some((f) => f.id === id)));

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

// Every section key: Pinned and each list.
const sectionKeys = () => ["pinned", ...folders().map((f) => f.id)];

export const oneOpen = () => shared(ONE_OPEN) === true;

// With one-open on, opening a section folds every other one.
export function toggleFolded(key) {
  const f = folded();
  if (f.has(key)) {
    f.delete(key);
    if (oneOpen()) for (const k of sectionKeys()) if (k !== key) f.add(k);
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
  const a = { ...assignments() };
  if (folderId) a[spaceId] = folderId;
  else delete a[spaceId];
  setShared(ASSIGN, a);
}

export function newFolder(name, spaceId) {
  const clean = String(name ?? "").trim();
  if (!clean) return null;
  const id = `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  setShared(FOLDERS, [...folders(), { id, name: clean }]);
  if (spaceId) assign(spaceId, id);
  return id;
}

export function renameFolder(id, name) {
  const clean = String(name ?? "").trim();
  if (!clean) return;
  setShared(FOLDERS, folders().map((f) => (f.id === id ? { ...f, name: clean } : f)));
}

// Its spaces go back to the main list; the spaces themselves stay open.
export function deleteFolder(id) {
  setShared(FOLDERS, folders().filter((f) => f.id !== id));
  setShared(ASSIGN, Object.fromEntries(Object.entries(assignments()).filter(([, f]) => f !== id)));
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
  const a = assignments();
  const folderIds = new Set(folders().map((f) => f.id));
  const keptA = Object.fromEntries(Object.entries(a).filter(([s, f]) => ids.has(s) && folderIds.has(f)));
  if (Object.keys(keptA).length !== Object.keys(a).length) setShared(ASSIGN, keptA);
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
