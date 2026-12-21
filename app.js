// The calculator's page: a tape of entries over the input, a keypad under them, and the
// function list (f(x)) over the screen. Python runs in a worker (backend.js, worker.js):
// this sends what's typed and shows what comes back.

const tapeEl = document.getElementById("tape");
const input = document.getElementById("input");
const previewEl = document.getElementById("preview");
const loadingEl = document.getElementById("loading");
const sheetEl = document.getElementById("sheet");
const keypadEl = document.getElementById("keypad");

const CONTINUE_OPS = ["+", "-", "*", "/", "^"]; // typed first, these continue from ans

const state = {
  entries: [], // {id, input, input_latex, outputs, result, error, pending}
  catalog: [], // the function list (py/calc/catalog.py)
  names: { variables: [], functions: [], defined: [] },
  back: -1, // ↑ ↓: how many inputs back the line is (-1: it isn't one of them)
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
// decimal value under it when that says something new. A tap on any of them inserts it.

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
    if (out.kind === "text") node.append(el("pre", "printed", out.text.replace(/\n$/, "")));
    else if (out.kind === "image") {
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
  tapeEl.replaceChildren(...state.entries.map(renderEntry));
  if (!state.entries.length) tapeEl.append(el("p", "hint", "Type an expression and press ⏎. f(x) lists what you can type."));
  scrollToEnd(tapeEl);
}

function showEntry(entry) {
  const node = renderEntry(entry);
  const old = tapeEl.querySelector(`.entry[data-id="${entry.id}"]`);
  if (old) old.replaceWith(node);
  else {
    tapeEl.querySelector(".hint")?.remove();
    tapeEl.append(node);
  }
  scrollToEnd(node);
}

// plots get their height only once loaded, after the scroll
function scrollToEnd(node) {
  tapeEl.scrollTop = tapeEl.scrollHeight;
  for (const img of node.querySelectorAll("img")) {
    if (!img.complete) img.addEventListener("load", () => (tapeEl.scrollTop = tapeEl.scrollHeight), { once: true });
  }
}

// the tape shrinks as the input grows; if it was showing its end, keep it there
let tapeAtEnd = true;
tapeEl.addEventListener("scroll", () => {
  tapeAtEnd = tapeEl.scrollHeight - tapeEl.scrollTop - tapeEl.clientHeight < 4;
});
new ResizeObserver(() => tapeAtEnd && (tapeEl.scrollTop = tapeEl.scrollHeight)).observe(tapeEl);

tapeEl.addEventListener("click", (e) => {
  const text = e.target.closest("[data-insert]")?.dataset.insert;
  if (!text) return;
  // in brackets after something else, so 2 * (x + 1) stays what it was
  insert(input.value.trim() && !/^[\w.$]+$/.test(text) ? `(${text})` : text);
});

// --- the input -----------------------------------------------------------------------------

// Text at the caret, over the selection; a | in it is where the caret goes, with the
// selection there (√ on a selected x+1 gives sqrt(x+1))
function insert(template) {
  let [before, after = ""] = template.split("|");
  if (before === "-" && input.value === "ans-") {
    input.value = ""; // a second - means a negative number: --5 types -5
  } else if (!input.value && CONTINUE_OPS.includes(before)) {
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
  input.setSelectionRange(at, at);
  input.focus();
}

function backspace() {
  const { selectionStart: start, selectionEnd: end } = input;
  if (start === end && start === 0) return;
  input.setRangeText("", start === end ? start - 1 : start, end, "end");
  edited();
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

function submit() {
  let src = input.value.replace(/\s*\n\s*/g, " ").trim();
  // ⏎ on an empty line repeats the last entry, like a calculator (ans*2, ⏎, ⏎, ...)
  if (!src) src = state.entries.at(-1)?.input ?? "";
  if (!src) return;
  if (/^[+*/^]/.test(src)) src = `ans${src}`; // pasted: an operator first still continues from ans
  if (src === ":clear") send({ type: "clear" });
  else if (src === ":reset") send({ type: "reset" });
  else send({ type: "eval", src });
  state.back = -1;
  clearLine();
}

// ↑ ↓ walk back through what was typed, while the line is empty or one of those
function recall(delta) {
  const inputs = state.entries.map((e) => e.input);
  if (input.value && (state.back < 0 || input.value !== inputs.at(-1 - state.back))) return false;
  const back = Math.max(-1, Math.min(inputs.length - 1, state.back + delta));
  state.back = back;
  input.value = back < 0 ? "" : inputs.at(-1 - back);
  edited();
  input.setSelectionRange(input.value.length, input.value.length);
  return true;
}

input.addEventListener("keydown", (e) => {
  const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
  if (e.key === "Enter" && plain) {
    e.preventDefault();
    submit();
  } else if (e.key === "Escape") {
    if (sheetEl.hidden) clearLine();
  } else if (e.key === "c" && e.ctrlKey && input.selectionStart === input.selectionEnd) {
    send({ type: "interrupt" }); // nothing selected, so it isn't a copy
  } else if (e.key === "?" && !input.value) {
    e.preventDefault();
    openSheet();
  } else if ((e.key === "ArrowUp" || e.key === "ArrowDown") && plain && !e.shiftKey) {
    if (recall(e.key === "ArrowUp" ? 1 : -1)) e.preventDefault();
  } else if (plain && CONTINUE_OPS.includes(e.key) && (!input.value || input.value === "ans-")) {
    e.preventDefault();
    insert(e.key);
  }
});
input.addEventListener("input", () => {
  state.back = -1;
  edited();
});

// typing anywhere lands in the input, and closes the function list (? opens it)
document.addEventListener("keydown", (e) => {
  if (!sheetEl.hidden && !["?", "Shift", "Control", "Alt", "Meta"].includes(e.key)) closeSheet();
  if (document.activeElement !== input && !e.metaKey && !e.ctrlKey) input.focus();
});
// taps and clicks on the screen don't take the focus from the input
for (const node of [tapeEl, sheetEl]) node.addEventListener("mousedown", (e) => e.preventDefault());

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

// --- the function list (f(x)) ------------------------------------------------------------------

function openSheet() {
  const defined = state.names.defined.map((name) => ({
    name,
    signature: "",
    summary: "",
    example: "",
    category: "Defined here",
    insert: state.names.functions.includes(name) ? `${name}(` : name,
  }));
  const list = el("div", "list");
  let category = null;
  for (const entry of [...defined, ...state.catalog]) {
    if (entry.category !== category) {
      category = entry.category;
      list.append(el("h3", "", category));
    }
    const row = el("button", "row");
    row.type = "button";
    const head = el("div", "head");
    head.append(el("code", "name", entry.name), el("code", "sig", entry.signature));
    row.append(head);
    if (entry.summary) row.append(el("div", "summary", entry.summary));
    if (entry.example && entry.example !== entry.name) row.append(el("code", "example", entry.example));
    row.addEventListener("click", () => {
      closeSheet();
      // name( gets its closing bracket; .method( on an empty line applies to ans
      let text = entry.insert.endsWith("(") ? `${entry.insert}|)` : entry.insert;
      if (text.startsWith(".") && !input.value) text = `ans${text}`;
      insert(text);
    });
    list.append(row);
  }
  if (!state.catalog.length) list.append(el("p", "hint", "Starting Python…"));
  const keys = el("p", "keys", "With a keyboard: ⏎ evaluate · ↑ ↓ earlier lines · Esc clear the line · Ctrl+C stop · ? this list");
  sheetEl.replaceChildren(list, keys);
  sheetEl.hidden = false;
  sheetEl.scrollTop = 0;
  keypadEl.querySelector(".key.sheet")?.classList.add("on");
}

function closeSheet() {
  sheetEl.hidden = true;
  keypadEl.querySelector(".key.sheet")?.classList.remove("on");
}

const toggleSheet = () => (sheetEl.hidden ? openSheet() : closeSheet());

// --- the keypad -------------------------------------------------------------------------------
//
// A key types text (`type`, | where the caret goes) or does something (`run`). ⌫ and the
// arrows repeat while held.

// abc: the phone's own keyboard, in place of the keypad until it's put away. The input
// has inputmode="none" otherwise; iOS raises its keyboard only for a focus() made while
// handling a tap, which this is
function systemKeyboard() {
  if (matchMedia("(pointer: coarse)").matches) {
    document.documentElement.classList.add("typing");
    input.inputMode = "text";
    input.blur();
  }
  input.focus();
}
input.addEventListener("blur", () =>
  setTimeout(() => {
    if (document.activeElement === input) return;
    document.documentElement.classList.remove("typing");
    input.inputMode = "none";
  }, 50),
);

const KEYS = [
  { label: "f(x)", run: toggleSheet, kind: "fn sheet" },
  { label: "abc", run: systemKeyboard, kind: "fn" },
  { label: "◀", run: () => moveCaret(-1), repeat: true, kind: "fn" },
  { label: "▶", run: () => moveCaret(1), repeat: true, kind: "fn" },
  { label: "⌫", run: backspace, repeat: true, kind: "fn" },

  { label: "C", run: clearLine, kind: "fn" },
  { label: "(", type: "(" },
  { label: ")", type: ")" },
  { label: "^", type: "^" },
  { label: "÷", type: "/", kind: "op" },

  { label: "x", type: "x", kind: "var" },
  { label: "7", type: "7", kind: "digit" },
  { label: "8", type: "8", kind: "digit" },
  { label: "9", type: "9", kind: "digit" },
  { label: "×", type: "*", kind: "op" },

  { label: "π", type: "pi" },
  { label: "4", type: "4", kind: "digit" },
  { label: "5", type: "5", kind: "digit" },
  { label: "6", type: "6", kind: "digit" },
  { label: "−", type: "-", kind: "op" },

  { label: "√", type: "sqrt(|)" },
  { label: "1", type: "1", kind: "digit" },
  { label: "2", type: "2", kind: "digit" },
  { label: "3", type: "3", kind: "digit" },
  { label: "+", type: "+", kind: "op" },

  { label: ",", type: ", " },
  { label: "0", type: "0", kind: "digit" },
  { label: ".", type: ".", kind: "digit" },
  { label: "=", type: "=" },
  { label: "⏎", run: submit, kind: "enter" },
];

function press(key) {
  if (key.run !== toggleSheet) closeSheet();
  if (key.type) insert(key.type);
  else key.run();
}

function renderKeypad() {
  keypadEl.replaceChildren(
    ...KEYS.map((key, i) => {
      const button = el("button", `key ${key.kind ?? ""}`, key.label);
      button.type = "button";
      button.dataset.i = i;
      return button;
    }),
  );
}

// Keys act on release, so iOS takes abc's focus() as part of the tap; held, ⌫ and the
// arrows repeat instead
let held = null;
keypadEl.addEventListener("pointerdown", (e) => {
  const button = e.target.closest(".key");
  if (!button || held) return;
  e.preventDefault(); // keep the focus in the input
  const key = KEYS[button.dataset.i];
  held = { button, key, id: e.pointerId, repeated: false, timer: null };
  button.classList.add("down");
  if (key.repeat) {
    const again = () => {
      held.repeated = true;
      press(key);
      held.timer = setTimeout(again, 70);
    };
    held.timer = setTimeout(again, 400);
  }
});
function release(e, act) {
  if (!held || e.pointerId !== held.id) return;
  const { button, key, repeated, timer } = held;
  held = null;
  clearTimeout(timer);
  button.classList.remove("down");
  if (act && !repeated) press(key);
}
keypadEl.addEventListener("pointerup", (e) => release(e, true));
keypadEl.addEventListener("pointercancel", (e) => release(e, false));
// no double-tap zoom or focus change from the keys
keypadEl.addEventListener("touchstart", (e) => e.target.closest(".key") && e.preventDefault(), { passive: false });
keypadEl.addEventListener("contextmenu", (e) => e.preventDefault());

// iOS covers the page with its keyboard instead of resizing it: follow the visual
// viewport, so the input stays above the keyboard
function fitViewport() {
  const vv = window.visualViewport;
  if (!vv || vv.scale > 1.01) return; // zoomed in: leave the layout alone
  document.documentElement.style.setProperty("--app-height", `${vv.height}px`);
  document.documentElement.style.setProperty("--app-top", `${vv.offsetTop}px`);
}
window.visualViewport?.addEventListener("resize", fitViewport);
window.visualViewport?.addEventListener("scroll", fitViewport);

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
    state.catalog = msg.catalog;
    state.names = msg.names;
    if (!sheetEl.hidden) openSheet();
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
fitViewport();
backend.start();
