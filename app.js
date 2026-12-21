// The calculator's page: a tape of entries over the input, a keypad under them, and the
// menus over the screen. Python runs in a worker (backend.js, worker.js):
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
  menu: null, // the menu on the screen (a MENUS name, or all)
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
  if (!state.entries.length) tapeEl.append(el("p", "hint", "Type an expression and press ⏎. trig, calc, alg… list more functions, by number; all lists everything."));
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
  } else if (!input.value && /^([+*/^]|-$|\.[A-Za-z])/.test(before)) {
    before = `ans${before}`; // on an empty line, an operator or a method (.subs) continues from ans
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
    openAll();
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

// typing anywhere lands in the input; a digit picks from a menu, any other key closes it
// (? opens the list of everything)
document.addEventListener("keydown", (e) => {
  if (MENUS[state.menu] && /^\d$/.test(e.key)) {
    e.preventDefault();
    pick(itemIndex(e.key));
    return;
  }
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

// --- menus: numbered lists over the screen -------------------------------------------------------
//
// A menu key (trig, calc, …) lists more functions on the screen, numbered, as on a TI-84: a
// digit (or a tap) inserts one. `all` lists everything there is (py/calc/catalog.py), with
// examples. A menu's item: [label, what it types (| is the caret), the catalog entry its
// description comes from, if not the label].

const MENUS = {
  trig: [["asin", "asin(|)"], ["acos", "acos(|)"], ["atan", "atan(|)"], ["atan2", "atan2(|, )"], ["sinh", "sinh(|)"], ["cosh", "cosh(|)"], ["tanh", "tanh(|)"], ["°", "°"], ["deg", "deg(|)"], ["trigsimp", "trigsimp(|)"]],
  calc: [["diff", "diff(|, x)"], ["integrate", "integrate(|, x)"], ["integrate a…b", "integrate(|, (x, 0, 1))", "integrate"], ["limit", "limit(|, x, 0)"], ["summation", "summation(|, (k, 1, n))"], ["product", "product(|, (k, 1, n))"], ["series", "series(|, x, 0, 6)"], ["dsolve", "dsolve(|, f(x))"], ["plot", "plot(|, (x, -5, 5))"]],
  alg: [["solve", "solve(|, x)"], ["factor", "factor(|)"], ["expand", "expand(|)"], ["simplify", "simplify(|)"], ["subs", ".subs(x, |)"], ["apart", "apart(|)"], ["together", "together(|)"], ["cancel", "cancel(|)"], ["nsolve", "nsolve(|, x, 0)"], ["linsolve", "linsolve([|], [x, y])"]],
  num: [["abs", "abs(|)", "Abs"], ["n!", "factorial(|)", "factorial"], ["exp", "exp(|)"], ["binomial", "binomial(|, )"], ["gcd", "gcd(|, )"], ["lcm", "lcm(|, )"], ["floor", "floor(|)"], ["ceiling", "ceiling(|)"], ["isprime", "isprime(|)"], ["factorint", "factorint(|)"]],
  mat: [["M[…]", "M[|]"], ["V[…]", "V[|]"], ["det", "det(|)"], ["inverse", ".inv()", "inv"], ["transpose", ".T"], ["eye", "eye(|)"], ["dot", ".dot(|)"], ["cross", ".cross(|)"], ["eigenvals", ".eigenvals()"], ["rref", ".rref()"]],
  stat: [["mean", "mean([|])"], ["median", "median([|])"], ["stdev", "stdev([|])"], ["variance", "variance([|])"], ["Normal", 'Normal("X", |, 1)'], ["Binomial", 'Binomial("X", |, 1/2)'], ["Poisson", 'Poisson("X", |)'], ["P", "P(|)"], ["pdf", "pdf(|, )"], ["cdf", "cdf(|, )"]],
};

// a key's digit as a menu's item: 1 is the first, 0 the tenth
const itemIndex = (digit) => (digit === "0" ? 9 : Number(digit) - 1);

function openMenu(name) {
  if (state.menu === name) return closeSheet();
  if (name === "all") return openAll();
  const summary = (entry) => state.catalog.find((c) => c.name === entry)?.summary ?? "";
  const list = el("div", "menu");
  MENUS[name].forEach(([label, , from], i) => {
    const row = el("button", "row");
    row.type = "button";
    row.append(el("span", "n", String((i + 1) % 10)), el("code", "name", label), el("span", "summary", summary(from ?? label)));
    row.addEventListener("click", () => pick(i));
    list.append(row);
  });
  showSheet(name, el("h3", "", name), list);
}

function pick(i) {
  const item = MENUS[state.menu]?.[i];
  if (!item) return;
  closeSheet();
  insert(item[1]);
}

// everything, grouped, with examples (all, or ? on an empty line)
function openAll() {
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
      insert(entry.insert.endsWith("(") ? `${entry.insert}|)` : entry.insert); // name( gets its closing bracket
    });
    list.append(row);
  }
  if (!state.catalog.length) list.append(el("p", "hint", "Starting Python…"));
  const keys = el("p", "keys", "With a keyboard: ⏎ evaluate · ↑ ↓ earlier lines · Esc clear the line · Ctrl+C stop · ? this list");
  showSheet("all", list, keys);
}

function showSheet(menu, ...content) {
  state.menu = menu;
  sheetEl.replaceChildren(...content);
  sheetEl.hidden = false;
  sheetEl.scrollTop = 0;
  for (const button of keypadEl.querySelectorAll(".key")) button.classList.toggle("on", keyOf.get(button).menu === menu);
}

function closeSheet() {
  state.menu = null;
  sheetEl.hidden = true;
  keypadEl.querySelector(".key.on")?.classList.remove("on");
}

// --- the keypad -------------------------------------------------------------------------------
//
// As on a scientific calculator, one layout with everything on it: small function keys over
// the number pad. A key types text (`type`, | where the caret goes) or does something (`run`),
// or opens a menu (`menu`). ⌫ and the arrows repeat while held.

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

const menu = (name) => ({ label: name, menu: name, kind: "menu" });
const word = (label, type) => ({ label, type, kind: "word" });
const digit = (d) => ({ label: d, type: d, kind: "digit" });
const op = (label, type) => ({ label, type, kind: "op" });

const FUNCTION_KEYS = [
  menu("trig"), menu("calc"), menu("alg"), menu("num"), menu("mat"), menu("stat"),
  word("sin", "sin(|)"), word("cos", "cos(|)"), word("tan", "tan(|)"), word("ln", "log(|)"), word("log", "log(|, 10)"), { label: "√", type: "sqrt(|)" },
  { label: "x", type: "x", kind: "var" }, { label: "π", type: "pi" }, { label: "e", type: "e", kind: "var" }, { label: "^", type: "^" }, { label: "x²", type: "^2" }, { label: "abc", run: systemKeyboard, kind: "word" },
  { label: "(", type: "(" }, { label: ")", type: ")" }, { label: ",", type: ", " }, { label: "=", type: "=" },
  { label: "◀", run: () => moveCaret(-1), repeat: true }, { label: "▶", run: () => moveCaret(1), repeat: true },
];

const NUMBER_KEYS = [
  digit("7"), digit("8"), digit("9"), { label: "⌫", run: backspace, repeat: true, kind: "fn" }, { label: "C", run: clearLine, kind: "fn" },
  digit("4"), digit("5"), digit("6"), op("×", "*"), op("÷", "/"),
  digit("1"), digit("2"), digit("3"), op("+", "+"), op("−", "-"),
  digit("0"), digit("."), word("ans", "ans"), { label: "all", menu: "all", kind: "fn" }, { label: "⏎", run: submit, kind: "enter" },
];

function press(key) {
  if (key.menu) return openMenu(key.menu);
  if (MENUS[state.menu] && /^\d$/.test(key.type)) return pick(itemIndex(key.type)); // a menu's item by number
  closeSheet();
  if (key.type) insert(key.type);
  else key.run();
}

const keyOf = new Map(); // button -> its key

function renderKeypad() {
  const grid = (className, keys) => {
    const node = el("div", className);
    for (const key of keys) {
      const button = el("button", `key ${key.kind ?? ""}`, key.label);
      button.type = "button";
      keyOf.set(button, key);
      node.append(button);
    }
    return node;
  };
  keypadEl.replaceChildren(grid("functions", FUNCTION_KEYS), grid("numbers", NUMBER_KEYS));
}

// Keys act on release, so iOS takes abc's focus() as part of the tap; held, ⌫ and the
// arrows repeat instead
let held = null;
keypadEl.addEventListener("pointerdown", (e) => {
  const button = e.target.closest(".key");
  if (!button || held) return;
  e.preventDefault(); // keep the focus in the input
  const key = keyOf.get(button);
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
    if (state.menu) openMenu(state.menu);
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
