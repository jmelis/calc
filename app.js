// The calculator's page: a tape of entries over the input, the keypad under them, and the
// menus (menus.yaml) over the screen. Python runs in a worker (backend.js, worker.js): this
// sends what's typed and shows what comes back.
//
// ▲ ▼ ⏎ esc go to whatever is in front: an open menu, else the tape (▲ selects its cells,
// ⏎ inserts the selected one), else the line (⏎ evaluates). A computer's keyboard works
// the same way.

const tapeEl = document.getElementById("tape");
const scrollerEl = document.getElementById("scroller");
const input = document.getElementById("input");
const previewEl = document.getElementById("preview");
const loadingEl = document.getElementById("loading");
const menuEl = document.getElementById("menu");
const keypadEl = document.getElementById("keypad");

const CONTINUE_OPS = ["+", "-", "*", "/", "^"]; // typed first, these continue from ans

const state = {
  entries: [], // {id, input, input_latex, outputs, result, error, pending}
  names: { variables: [], functions: [], defined: [] },
  selected: null, // the tape cell ▲ ▼ are on (an element with data-insert), or null: the line
  menu: null, // the open menu and the ones it was opened from: [{label, items, index}]
  shift: false, // the next key does what's printed over it
  alpha: null, // "once": the next key types its letter; "lock": every key does
};

const backend = new Backend(onMessage);
const send = (message) => backend.handle(message);

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// Typeset inline, with \displaystyle so it looks like display math: inline math wraps at
// + and =, display math can only overflow. Long digit runs (100!) get break points too.
function tex(node, latex) {
  const breakable = latex.replace(/\d{30,}/g, (digits) => digits.match(/.{1,10}/g).join("\\allowbreak "));
  try {
    katex.render(`\\displaystyle ${breakable}`, node, { throwOnError: false, strict: "ignore" });
  } catch {
    node.textContent = latex;
  }
}

// --- the tape ----------------------------------------------------------------------------
//
// Each entry: what was typed (typeset), what it printed or drew, and its result, with the
// decimal value under it when that says something new. Each of those is a cell (data-insert:
// what it puts in the line): ▲ ▼ select one and ⏎ inserts it, or a tap does.

// A value with its prefix (a =, ≈). A list's elements come as separate pieces, so it wraps
// at its commas
function value(className, prefix, latex, items, insert) {
  const node = el("div", className);
  node.dataset.insert = insert;
  if (!items) {
    tex(node, prefix ? `${prefix} ${latex}` : latex);
    return node;
  }
  const last = items.items.length - 1;
  items.items.forEach((item, i) => {
    const piece = el("span", "piece");
    const head = i === 0 ? `${prefix ? `${prefix} ` : ""}${items.open}` : "";
    tex(piece, `${head}${item}${i === last ? items.close : ","}`);
    node.append(piece);
  });
  return node;
}

function renderEntry(entry) {
  const node = el("div", "entry");
  node.dataset.id = entry.id;

  const typed = el("div", "in");
  typed.dataset.insert = entry.input;
  typed.append(el("span", "num", `$${entry.id}`));
  const src = el("div", entry.input_latex ? "src" : "src code");
  if (entry.input_latex) tex(src, entry.input_latex);
  else src.textContent = entry.input;
  typed.append(src);
  node.append(typed);

  if (entry.pending) {
    const busy = el("div", "busy");
    const stop = el("button", "", "stop");
    stop.addEventListener("click", () => send({ type: "interrupt" }));
    busy.append(el("span", "", "computing"), stop);
    node.append(busy);
    return node;
  }
  for (const out of entry.outputs ?? []) {
    if (out.kind === "text") {
      // a cell too: ▲ ▼ select it, a tap inserts it, holding it copies it
      const printed = el("pre", "printed", out.text.replace(/\n$/, ""));
      printed.dataset.insert = printed.textContent;
      node.append(printed);
    } else if (out.kind === "image") {
      const img = el("img", "plot");
      img.src = `data:image/png;base64,${out.png}`;
      if (out.width) img.style.width = `${out.width}px`; // the PNG is 2x, for sharp screens
      node.append(img);
    }
  }
  const r = entry.result;
  if (entry.error) node.append(el("div", "error", entry.error));
  else if (r?.latex === undefined && r) {
    const plain = el("pre", "value plain", r.plain ?? "");
    plain.dataset.insert = r.text;
    node.append(plain);
  } else if (r) {
    node.append(value("value", r.label ? `${r.label} =` : "", r.latex, r.items, r.text));
    if (r.float) node.append(value("decimal", r.float.exact ? "=" : "\\approx", r.float.latex, r.float.items, r.float.text));
  }
  return node;
}

function renderTape() {
  select(null);
  tapeEl.replaceChildren(...state.entries.map(renderEntry));
  scrollerEl.scrollTop = 0; // its end: it's a column-reverse
}

function showEntry(entry) {
  const node = renderEntry(entry);
  const old = tapeEl.querySelector(`.entry[data-id="${entry.id}"]`);
  if (old?.contains(state.selected)) select(null);
  if (old) old.replaceWith(node);
  else tapeEl.append(node);
  if (!state.selected) scrollerEl.scrollTop = 0;
}

function select(cell) {
  state.selected?.classList.remove("selected");
  state.selected = cell ?? null;
  cell?.classList.add("selected");
  cell?.scrollIntoView({ block: "nearest" });
}

// ▲ from the line selects the last cell; ▼ from the last goes back to the line
function moveSelection(delta) {
  const cells = [...tapeEl.querySelectorAll("[data-insert]")];
  const at = state.selected ? cells.indexOf(state.selected) : cells.length;
  const next = Math.max(0, at + delta);
  select(next >= cells.length ? null : cells[next]);
}

// A cell's text into the line, in brackets after something else, so 2 * (x + 1) stays what it was
function insertCell(cell) {
  const text = cell.dataset.insert;
  select(null);
  insert(input.value.trim() && !/^[\w.$]+$/.test(text) ? `(${text})` : text);
}

function copyCell(cell) {
  navigator.clipboard?.writeText(cell.dataset.insert).catch(() => {});
}

// A tap on a cell inserts it; holding one copies it, darkened once held long enough. The copy
// is on release: iOS lets a page write the clipboard only from there, not from a timer
let heldCell = null; // held long enough
let holdTimer = null;

tapeEl.addEventListener("pointerdown", (e) => {
  const cell = e.target.closest("[data-insert]");
  heldCell = null;
  clearTimeout(holdTimer);
  if (cell) holdTimer = setTimeout(() => (heldCell = cell).classList.add("held"), 500);
});
tapeEl.addEventListener("pointerup", () => {
  clearTimeout(holdTimer);
  heldCell?.classList.remove("held");
  if (heldCell) copyCell(heldCell);
});
tapeEl.addEventListener("pointercancel", () => {
  // scrolling
  clearTimeout(holdTimer);
  heldCell?.classList.remove("held");
  heldCell = null;
});
tapeEl.addEventListener("click", (e) => {
  const cell = e.target.closest("[data-insert]");
  if (heldCell) heldCell = null; // a hold: copied, not inserted
  else if (cell) insertCell(cell);
});
tapeEl.addEventListener("contextmenu", (e) => e.preventDefault());

// --- the line -----------------------------------------------------------------------------

// Text at the caret, over the selection; a | in it is where the caret goes, with the
// selection there (√ on a selected x+1 gives sqrt(x+1)). On an empty line, an operator or a
// method (.subs) continues from ans
function insert(template) {
  let [before, after = ""] = template.split("|");
  if (before === "-" && input.value === "ans-") {
    input.value = ""; // a second - means a negative number: --5 types -5
  } else if (!input.value && /^([+*/^!]|-$|\.[A-Za-z])/.test(before)) {
    before = `ans${before}`;
  }
  const { selectionStart: start, selectionEnd: end } = input;
  const selected = input.value.slice(start, end);
  input.setRangeText(before + selected + after, start, end);
  const caret = start + before.length + selected.length;
  input.setSelectionRange(caret, caret);
  edited();
}

function moveCaret(delta) {
  const { selectionStart: start, selectionEnd: end } = input;
  const at = start !== end ? (delta < 0 ? start : end) : Math.max(0, Math.min(input.value.length, start + delta));
  caretTo(at);
}

function caretTo(at) {
  input.setSelectionRange(at, at);
  input.focus();
}

function backspace() {
  const { selectionStart: start, selectionEnd: end } = input;
  if (start === end && start === 0) return;
  // in a line's indentation, back a level (4 spaces)
  const back = start === end && /^ +$/.test(lineBefore()) ? ((lineBefore().length - 1) % 4) + 1 : 1;
  input.setRangeText("", start === end ? start - back : start, end, "end");
  edited();
}

// --- Python blocks: a line starting with one of these takes more lines, as IPython does: ⏎ adds
// a line (indented after a ":"), ⏎ on an empty one runs it. shift ⏎ adds a line to any input
const BLOCK = /^(def|class|for|while|if|with|try|async)\b/;

// the line the caret is on, up to the caret
function lineBefore() {
  const at = input.selectionStart;
  return input.value.slice(input.value.lastIndexOf("\n", at - 1) + 1, at);
}

function newline() {
  const line = lineBefore();
  const indent = line.match(/^ */)[0] + (line.trimEnd().endsWith(":") ? "    " : "");
  input.setRangeText(`\n${indent}`, input.selectionStart, input.selectionEnd, "end");
  edited();
}

// the caret a line up or down, keeping its column; false on the first (last) line
function moveLine(delta) {
  const v = input.value;
  const at = input.selectionStart;
  const start = v.lastIndexOf("\n", at - 1) + 1;
  const column = at - start;
  if (delta < 0) {
    if (start === 0) return false;
    caretTo(Math.min(v.lastIndexOf("\n", start - 2) + 1 + column, start - 1));
  } else {
    const end = v.indexOf("\n", at);
    if (end < 0) return false;
    const next = v.indexOf("\n", end + 1);
    caretTo(Math.min(end + 1 + column, next < 0 ? v.length : next));
  }
  return true;
}

function clearLine() {
  input.value = "";
  edited();
}

// after every change to the line: its height, its preview
function edited() {
  input.focus();
  input.style.height = "auto";
  input.style.height = `${input.scrollHeight}px`;
  schedulePreview();
}

function enter() {
  if (BLOCK.test(input.value) && lineBefore().trim()) newline();
  else submit();
}

function submit() {
  // a Python block keeps its lines; anything else is one line (pasted, or shift ⏎)
  let src = BLOCK.test(input.value) ? input.value.trimEnd() : input.value.replace(/\s*\n\s*/g, " ").trim();
  // ⏎ on an empty line repeats the last entry, like a calculator (ans*2, ⏎, ⏎, ...)
  if (!src) src = state.entries.at(-1)?.input ?? "";
  if (!src) return;
  if (/^[+*/^]/.test(src)) src = `ans${src}`; // pasted: an operator first still continues from ans
  clearLine();
  if (COMMANDS[src]) COMMANDS[src]();
  else send({ type: "eval", src });
}

// :help opens the menu at more › help (by those labels: if they move, it opens what it finds)
const COMMANDS = {
  ":clear": () => send({ type: "clear" }),
  ":reset": () => send({ type: "reset" }),
  ":menu": () => openMenu("menu"),
  ":vars": () => openMenu("vars"),
  ":help": () => openMenuAt("more", "help"),
};
for (const name of ["menu", "vars", "help"]) COMMANDS[`:${name[0]}`] = COMMANDS[`:${name}`];

// --- the preview: what's being typed, typeset ------------------------------------------------

let previewSeq = 0;
let previewTimer = null;

function schedulePreview() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => {
    const src = input.value.trim();
    // plain arithmetic typesets as what was typed: nothing to show
    if (!src || /^[\d\s.+\-*()]*$/.test(src)) {
      previewSeq++; // a reply still on its way is stale
      previewEl.replaceChildren();
      previewEl.classList.remove("stale");
      return;
    }
    send({ type: "preview", seq: ++previewSeq, src, typing: true });
  }, 90);
}

function onPreview({ seq, latex }) {
  if (seq !== previewSeq) return;
  if (latex) {
    tex(previewEl, latex);
    previewEl.classList.remove("stale");
  } else previewEl.classList.add("stale"); // unfinished (1/100+): the last one, dimmed
}

// --- menus --------------------------------------------------------------------------------------
//
// A list over the screen, one line an item, the one ▲ ▼ are on highlighted: ⏎ (or ▶) picks it,
// and the first nine also by their digit. An item types its template; a submenu opens in its
// place, and esc (or ◀) goes back up. menu shows menus.yaml; vars what's defined. An item is
// [label, template, what it is], a submenu [label, [items]], a theme [label, { theme }, what it is].

let MENU = null; // menus.yaml, once read

// The deploy stamps index.html's scripts with the commit (app.js?v=…); menus.yaml gets the
// same, so an edit reaches the next reload
const STAMP = new URL(document.currentScript.src).search;

async function loadMenus() {
  try {
    const response = await fetch(`menus.yaml${STAMP}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    MENU = menuItems(jsyaml.load(await response.text()));
  } catch (e) {
    MENU = e; // the menu key shows where an edit went wrong
  }
}

// YAML's maps, in the file's order: a string is an item's template, {type, about} an item,
// {theme, about} a theme, and any other map a submenu
function menuItems(map, path = "") {
  return Object.entries(map).map(([label, value]) => {
    const where = `${path}${label}`;
    if (typeof value === "string") return [label, value, ""];
    if (!value || typeof value !== "object") throw new Error(`${where}: what it types, in quotes, or a submenu`);
    if (typeof value.theme === "string") return [label, { theme: value.theme }, value.about ?? ""];
    if (!("type" in value)) return [label, menuItems(value, `${where} › `)];
    const { type, about = "", ...rest } = value;
    // unquoted, a comma in diff(|, x) splits it in two
    if (typeof type !== "string" || typeof about !== "string" || Object.keys(rest).length) throw new Error(`${where}: put type and about in quotes`);
    return [label, type, about];
  });
}

function varsMenu() {
  const defined = state.names.defined.map((name) => {
    const fn = state.names.functions.includes(name);
    return [name, fn ? `${name}(|)` : name, fn ? "a function defined here" : "defined here"];
  });
  return [["ans", "ans", "the last result"], ...defined];
}

let lastMenu = null; // where the menu key's menu was left, to open there again

function openMenu(label) {
  if (state.menu?.[0].label === label) {
    // its key again: from a submenu to the top, from the top closed
    if (state.menu.length === 1) return closeMenu();
    state.menu = state.menu.slice(0, 1);
    return renderMenu();
  }
  if (state.menu) closeMenu();
  select(null);
  if (label === "menu" && lastMenu?.[0].items === MENU) state.menu = lastMenu;
  else {
    const items = label === "vars" ? varsMenu() : MENU instanceof Error ? [] : (MENU ?? [["loading…", "", ""]]);
    state.menu = [{ label, items, index: 0 }];
  }
  renderMenu();
}

// the menu key's menu, at the top, then down the submenus with these labels
function openMenuAt(...labels) {
  if (state.menu) closeMenu();
  openMenu("menu");
  state.menu = state.menu.slice(0, 1);
  for (const label of labels) {
    const level = state.menu.at(-1);
    const i = level.items.findIndex(([l, what]) => l === label && Array.isArray(what));
    if (i < 0) break;
    level.index = i;
    state.menu.push({ label, items: level.items[i][1], index: 0 });
  }
  renderMenu();
}

function closeMenu() {
  if (state.menu?.[0].label === "menu") lastMenu = state.menu;
  state.menu = null;
  menuEl.hidden = true;
  keypadEl.querySelector(".key.open")?.classList.remove("open");
}

function menuBack() {
  if (state.menu.length === 1) return closeMenu();
  state.menu.pop();
  renderMenu();
}

function menuMove(delta) {
  const level = state.menu.at(-1);
  if (!level.items.length) return;
  level.index = (level.index + delta + level.items.length) % level.items.length;
  renderMenu();
}

function menuPick(i) {
  const level = state.menu.at(-1);
  const item = level.items[i];
  if (!item) return;
  level.index = i;
  const [label, what] = item;
  if (Array.isArray(what)) {
    state.menu.push({ label, items: what, index: 0 });
    renderMenu();
    return;
  }
  if (what.theme) {
    setTheme(what.theme);
    return renderMenu(); // open still, to try another
  }
  if (!what) return renderMenu(); // a note (keys): nothing to type, so the menu stays
  closeMenu();
  insert(what);
}

function renderMenu() {
  const level = state.menu.at(-1);
  const list = el("div", "list");
  level.items.forEach(([label, what, summary], i) => {
    if (what.theme && what.theme === document.documentElement.dataset.theme) summary = `✓ ${summary}`;
    const row = el("div", i === level.index ? "row on" : "row");
    const submenu = Array.isArray(what);
    row.append(el("span", "n", i < 9 ? String(i + 1) : ""), el("span", "label", label), el("span", "summary", submenu ? "›" : summary));
    row.addEventListener("click", () => menuPick(i));
    list.append(row);
  });
  const title = el("div", "title", state.menu.map((m) => m.label).join(" › "));
  if (state.menu[0].label === "menu" && MENU instanceof Error) list.append(el("pre", "error", `menus.yaml is broken: ${MENU.message}`));
  menuEl.replaceChildren(title, list);
  menuEl.hidden = false;
  list.children[level.index]?.scrollIntoView({ block: "nearest" });
  for (const button of keypadEl.querySelectorAll(".key")) button.classList.toggle("open", keyOf.get(button).menu === state.menu[0].label);
}

// A theme is a block of colours in app.css. It's kept in localStorage, which index.html can read
// before the page first shows
function setTheme(name) {
  document.documentElement.dataset.theme = name;
  localStorage.setItem("calc.theme", name);
  themeBrowser();
}

// the browser's own bars (and a phone's status bar) in the theme's colour
function themeBrowser() {
  document.querySelector("meta[name=theme-color]").content = getComputedStyle(document.documentElement).getPropertyValue("--body").trim();
}
themeBrowser();

// --- ▲ ▼ ◀ ▶ ⏎ esc, from the keypad or a keyboard ----------------------------------------------

function navigate(action) {
  if (state.menu) {
    if (action === "up") menuMove(-1);
    else if (action === "down") menuMove(1);
    else if (action === "enter" || action === "right") menuPick(state.menu.at(-1).index);
    else if (action === "esc" || action === "left") menuBack();
    return;
  }
  // ▲ ▼ go through the lines of a block, then the tape
  if (action === "up" || action === "down") {
    const delta = action === "up" ? -1 : 1;
    if (state.selected || !moveLine(delta)) moveSelection(delta);
  } else if (action === "esc") {
    if (state.entries.some((e) => e.pending)) send({ type: "interrupt" });
    else if (state.alpha === "lock") setAlpha(null);
    else if (state.selected) select(null);
    else clearLine();
  } else if (action === "enter") {
    if (state.selected) insertCell(state.selected);
    else enter();
  } else {
    select(null);
    if (action === "left") moveCaret(-1);
    else if (action === "right") moveCaret(1);
    else if (action === "home") caretTo(0);
    else if (action === "end") caretTo(input.value.length);
  }
}

const KEYBOARD_NAV = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", Enter: "enter", Escape: "esc" };

input.addEventListener("keydown", (e) => {
  const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
  const action = plain && KEYBOARD_NAV[e.key];
  if (state.menu && plain && (action || /^[1-9]$/.test(e.key))) {
    e.preventDefault();
    if (action) navigate(action);
    else menuPick(Number(e.key) - 1);
  } else if (plain && e.key === "Enter" && e.shiftKey) {
    e.preventDefault();
    newline();
  } else if (plain && e.key === "Backspace" && /^ +$/.test(lineBefore()) && input.selectionStart === input.selectionEnd) {
    e.preventDefault();
    backspace(); // back an indentation level
  } else if (action && (state.selected || !["left", "right"].includes(action))) {
    e.preventDefault(); // ◀ ▶ move the caret as usual; the rest are ours
    navigate(action);
  } else if (plain && e.key.length === 1) {
    // anything typed goes to the line
    if (state.menu) closeMenu();
    select(null);
    if (CONTINUE_OPS.includes(e.key) && (!input.value || input.value === "ans-")) {
      e.preventDefault();
      insert(e.key);
    }
  }
});
input.addEventListener("input", edited);

const MAC = /Mac|iPhone|iPad/.test(navigator.platform);

// Ctrl+P is the menu key (not print), Ctrl+L clears the tape (as :clear, keeping the line),
// Ctrl+U deletes to the start of the line; Ctrl+A and Ctrl+E (start and end) are the
// browser's own on a Mac
const CTRL = {
  p: () => openMenu("menu"),
  l: () => send({ type: "clear" }),
  u: () => {
    input.setRangeText("", 0, input.selectionStart);
    edited();
  },
};

// typing anywhere lands in the line
document.addEventListener("keydown", (e) => {
  const only = !e.altKey && !e.shiftKey;
  // the system's copy key (Cmd+C on a Mac): the cell ▲ ▼ selected, unless text on the line is
  const copyKey = only && e.key === "c" && (MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey);
  if (copyKey && state.selected && input.selectionStart === input.selectionEnd) {
    e.preventDefault();
    copyCell(state.selected);
  } else if (only && e.ctrlKey && !e.metaKey && CTRL[e.key]) {
    e.preventDefault();
    CTRL[e.key]();
  } else if (document.activeElement !== input && !e.metaKey && !e.ctrlKey) input.focus();
});
// taps and clicks on the screen don't take the focus from the line
for (const node of [scrollerEl, menuEl]) node.addEventListener("mousedown", (e) => e.preventDefault());

// --- the keypad -------------------------------------------------------------------------------
//
// 40 keys, five by eight, as on a scientific calculator. Each does what it says; after shift,
// what's printed over it at the left (`shift`); after alpha, its letter (at the right). A key
// types text (`type`, | where the caret goes), moves (`nav`), opens a menu (`menu`) or does
// something (`run`). ⌫ and the arrows repeat while held.

function setShift(on) {
  state.shift = on;
  document.documentElement.classList.toggle("shift", on);
}

// alpha: once, then locked, then off
function setAlpha(mode) {
  state.alpha = mode;
  document.documentElement.classList.toggle("alpha", !!mode);
  keypadEl.querySelector(".key.alpha")?.classList.toggle("lock", mode === "lock");
}

const key = (label, type, second, kind) => ({ label, type, shift: second, kind });
const typed = (label, type) => ({ label, type });
const nav = (label, action, second) => ({ label, nav: action, repeat: true, shift: second, kind: "nav" });

const KEYS = [
  { label: "shift", run: () => setShift(!state.shift), modifier: true, kind: "shift" },
  { label: "alpha", run: () => setAlpha({ null: "once", once: "lock", lock: null }[state.alpha]), modifier: true, kind: "alpha" },
  nav("▲", "up"),
  { label: "menu", menu: "menu", kind: "fn" },
  { label: "esc", nav: "esc", kind: "fn cancel" },

  { label: "vars", menu: "vars", kind: "fn" },
  nav("◀", "left", { label: "⇤", nav: "home" }),
  nav("▼", "down"),
  nav("▶", "right", { label: "⇥", nav: "end" }),
  { label: "⌫", run: backspace, repeat: true, kind: "fn cancel" },

  key("sin", "sin(|)", typed("asin", "asin(|)"), "word"),
  key("cos", "cos(|)", typed("acos", "acos(|)"), "word"),
  key("tan", "tan(|)", typed("atan", "atan(|)"), "word"),
  key("ln", "log(|)", typed("eˣ", "exp(|)"), "word"),
  key("√", "sqrt(|)", typed("x²", "^2")),

  key("^", "^", typed("!", "!")),
  key("(", "(", typed("[", "[")),
  key(")", ")", typed("]", "]")),
  key(",", ", ", typed(":", ":")),
  key("÷", "/", null, "op"),

  key("x", "x", typed("y", "y"), "var"),
  key("7", "7", null, "digit"),
  key("8", "8", null, "digit"),
  key("9", "9", null, "digit"),
  key("×", "*", null, "op"),

  key("π", "pi", typed("e", "e")),
  key("4", "4", null, "digit"),
  key("5", "5", null, "digit"),
  key("6", "6", null, "digit"),
  key("−", "-", null, "op"),

  key("=", "="),
  key("1", "1", null, "digit"),
  key("2", "2", null, "digit"),
  key("3", "3", null, "digit"),
  key("+", "+", null, "op"),

  key("E", "E", typed("∞", "oo")),
  key("0", "0", null, "digit"),
  key(".", ".", null, "digit"),
  key("ans", "ans", null, "word"),
  { label: "⏎", nav: "enter", kind: "enter", shift: { label: "↵", run: newline } },
];

// alpha's letters, row by row from sin, then a space, _ and " (for names in stats: Normal("X", 0, 1))
const LETTERS = [..."abcdefghijklmnopqrstuvwxyz", "␣", "_", '"'];
KEYS.slice(10).filter((k) => k.kind !== "enter").forEach((k, i) => (k.letter = LETTERS[i]));

function press(k) {
  if (k.modifier) return k.run();
  const shifted = state.shift;
  setShift(false);
  if (state.alpha && k.letter) {
    if (state.alpha === "once") setAlpha(null);
    if (state.menu) closeMenu();
    select(null);
    const letter = k.letter === "␣" ? " " : k.letter;
    return insert(shifted ? letter.toUpperCase() : letter);
  }
  const spec = (shifted && k.shift) || k;
  if (spec.nav) return navigate(spec.nav);
  if (spec.menu) return openMenu(spec.menu);
  if (state.menu) {
    if (/^[1-9]$/.test(spec.type)) return menuPick(Number(spec.type) - 1); // an item by its number
    closeMenu();
  }
  select(null);
  if (spec.type) insert(spec.type);
  else spec.run();
}

const keyOf = new Map(); // button -> its key

function renderKeypad() {
  for (const k of KEYS) {
    const button = el("button", `key ${k.kind ?? ""}`);
    button.type = "button";
    button.append(el("span", "main", k.label));
    if (k.shift) button.append(el("span", "second", k.shift.label));
    if (k.letter) button.append(el("span", "letter", k.letter));
    keyOf.set(button, k);
    keypadEl.append(button);
  }
}

// A key acts as it's pressed; held, ⌫ and the arrows repeat
let held = null;
keypadEl.addEventListener("pointerdown", (e) => {
  const button = e.target.closest(".key");
  if (!button || held) return;
  e.preventDefault(); // keep the focus in the line
  const k = keyOf.get(button);
  held = { button, id: e.pointerId, timer: null };
  button.classList.add("down");
  press(k);
  if (k.repeat) {
    const again = () => {
      press(k);
      held.timer = setTimeout(again, 70);
    };
    held.timer = setTimeout(again, 400);
  }
});
function release(e) {
  if (!held || e.pointerId !== held.id) return;
  clearTimeout(held.timer);
  held.button.classList.remove("down");
  held = null;
}
keypadEl.addEventListener("pointerup", release);
keypadEl.addEventListener("pointercancel", release);
// no double-tap zoom or focus change from the keys
keypadEl.addEventListener("touchstart", (e) => e.target.closest(".key") && e.preventDefault(), { passive: false });
keypadEl.addEventListener("contextmenu", (e) => e.preventDefault());

// --- messages from the backend -----------------------------------------------------------------

function renderLoading({ text, fraction }) {
  loadingEl.hidden = !text;
  loadingEl.querySelector(".label").textContent = text ?? "";
  loadingEl.querySelector(".bar").hidden = fraction === null;
  loadingEl.querySelector(".fill").style.width = `${Math.round((fraction ?? 0) * 100)}%`;
}

function onMessage(msg) {
  if (msg.type === "status") renderLoading(msg);
  else if (msg.type === "init") {
    state.entries = msg.entries;
    renderTape();
  } else if (msg.type === "ready") {
    state.names = msg.names;
  } else if (msg.type === "pending") {
    const entry = { id: msg.id, input: msg.input, pending: true };
    state.entries.push(entry);
    showEntry(entry);
  } else if (msg.type === "entry") {
    if (msg.names) state.names = msg.names;
    const i = state.entries.findIndex((e) => e.id === msg.entry.id);
    if (i === -1) state.entries.push(msg.entry);
    else state.entries[i] = msg.entry;
    showEntry(msg.entry);
  } else if (msg.type === "preview") onPreview(msg);
}

renderKeypad();
loadMenus();
backend.start();
