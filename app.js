// The calculator's page: a tape of entries over the input, a keypad under them, and the
// function list (all…) over the screen. Python runs in a worker (backend.js, worker.js):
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
  page: "123", // the keypad's page: 123, fx, abc
  caps: false, // ⇧: the next letter is a capital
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
  if (!state.entries.length) tapeEl.append(el("p", "hint", "Type and press ⏎. f(x) has functions; all… lists everything."));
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

// --- the function list (all…) ------------------------------------------------------------------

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
// Three pages, picked by the tabs over them: 123 (numbers and operators), f(x) (the common
// functions, and all… for the function list) and abc (letters; the phone's own keyboard is
// never used, the input is inputmode="none"). ◀ ▶ are next to the tabs, and every page has
// ⌫ and ⏎ in the same places. A key types text (`type`, | where the caret goes) or does
// something (`run`); ⌫ and the arrows repeat while held.

const digit = (d) => ({ label: d, type: d, kind: "digit" });
const op = (label, type) => ({ label, type, kind: "op" });
const fn = (label, type) => ({ label, type, kind: "word" });
const BACKSPACE = { label: "⌫", run: () => backspace(), repeat: true, kind: "fn" };
const ENTER = { label: "⏎", run: () => submit(), kind: "enter" };

const TABS = [
  { label: "123", page: "123" },
  { label: "f(x)", page: "fx" },
  { label: "abc", page: "abc" },
  { label: "◀", run: () => moveCaret(-1), repeat: true },
  { label: "▶", run: () => moveCaret(1), repeat: true },
];

const PAGES = {
  123: {
    columns: 5,
    keys: [
      { label: "C", run: () => clearLine(), kind: "fn" }, { label: "(", type: "(" }, { label: ")", type: ")" }, { label: "^", type: "^" }, BACKSPACE,
      digit("7"), digit("8"), digit("9"), op("÷", "/"), { label: "x", type: "x", kind: "var" },
      digit("4"), digit("5"), digit("6"), op("×", "*"), { label: "=", type: "=" },
      digit("1"), digit("2"), digit("3"), op("−", "-"), { label: "π", type: "pi" },
      digit("0"), digit("."), { label: ",", type: ", " }, op("+", "+"), ENTER,
    ],
  },
  fx: {
    columns: 5,
    keys: [
      fn("sin", "sin(|)"), fn("cos", "cos(|)"), fn("tan", "tan(|)"), { label: "√", type: "sqrt(|)" }, BACKSPACE,
      fn("asin", "asin(|)"), fn("acos", "acos(|)"), fn("atan", "atan(|)"), fn("ln", "log(|)"), fn("log₁₀", "log(|, 10)"),
      fn("eˣ", "exp(|)"), fn("n!", "factorial(|)"), fn("|x|", "abs(|)"), { label: "°", type: "°" }, fn("plot", "plot(|)"),
      fn("d/dx", "diff(|, x)"), fn("∫", "integrate(|, x)"), fn("lim", "limit(|, x, 0)"), fn("Σ", "summation(|, (k, 1, n))"), fn("simplify", "simplify(|)"),
      fn("solve", "solve(|, x)"), fn("factor", "factor(|)"), fn("expand", "expand(|)"), { label: "all…", run: () => toggleSheet(), sheet: true, kind: "fn sheet" }, ENTER,
    ],
  },
  abc: {
    columns: 10,
    keys: [
      ..."1234567890".split("").map(digit),
      ..."qwertyuiop", ..."asdfghjkl", { label: '"', type: '"' },
      { label: "⇧", run: () => setCaps(!state.caps), kind: "fn caps" }, ..."zxcvbnm", { ...BACKSPACE, span: 2 },
      { label: "(", type: "(" }, { label: ")", type: ")" }, { label: ",", type: ", " }, { label: "=", type: "=" },
      { label: "space", type: " ", kind: "fn", span: 3 }, { label: "_", type: "_" }, { ...ENTER, span: 2 },
    ].map((key) => (typeof key === "string" ? { label: key, type: key, letter: true } : key)),
  },
};

function setCaps(on) {
  state.caps = on;
  renderKeypad();
}

function press(key) {
  if (!key.sheet) closeSheet();
  if (key.page) {
    state.page = key.page;
    renderKeypad();
  } else if (key.letter) {
    insert(state.caps ? key.type.toUpperCase() : key.type);
    if (state.caps) setCaps(false);
  } else if (key.type) insert(key.type);
  else key.run();
}

const keyOf = new Map(); // button -> its key

function keyButton(key, className) {
  const label = key.letter && state.caps ? key.label.toUpperCase() : key.label;
  const button = el("button", `key ${className ?? ""} ${key.kind ?? ""}`, label);
  button.type = "button";
  if (key.span) button.style.gridColumn = `span ${key.span}`;
  keyOf.set(button, key);
  return button;
}

function renderKeypad() {
  keyOf.clear();
  const tabs = el("div", "tabs");
  tabs.append(...TABS.map((key) => keyButton(key, key.page === state.page ? "tab on" : "tab")));
  const { columns, keys } = PAGES[state.page];
  const page = el("div", `page page-${state.page}`);
  page.style.gridTemplateColumns = `repeat(${columns}, minmax(0, 1fr))`;
  page.append(...keys.map((key) => keyButton(key, key.letter ? "letter" : "")));
  keypadEl.replaceChildren(tabs, page);
  if (state.caps) keypadEl.querySelector(".caps").classList.add("on");
}

// A key acts as it's pressed; held, ⌫ and the arrows repeat
let held = null;
keypadEl.addEventListener("pointerdown", (e) => {
  const button = e.target.closest(".key");
  if (!button || held) return;
  e.preventDefault(); // keep the focus in the input
  const key = keyOf.get(button);
  held = { button, id: e.pointerId, timer: null };
  button.classList.add("down");
  press(key);
  if (key.repeat) {
    const again = () => {
      press(key);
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
backend.start();
