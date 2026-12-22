// The page on an emulated phone, by taps on its keys and typing: run by test_ui.py
// (node tests/ui.mjs <url>); prints what failed.
import { createRequire } from "module";

const { chromium, devices } = createRequire(import.meta.url)("playwright");
const url = process.argv[2];
const failures = [];
const check = (ok, what, got) => ok || failures.push(`${what}: got ${JSON.stringify(got)}`);

const browser = await chromium.launch();
const page = await browser.newPage({ ...devices["iPhone 13"], permissions: ["clipboard-read", "clipboard-write"] });
page.on("pageerror", (e) => failures.push(`page error: ${e}`));
await page.goto(url);
try {
  await page.waitForFunction(() => backend.ready, null, { timeout: 120000 });
} catch {
  // no Python (offline: Pyodide comes from the CDN): test_ui.py skips
  console.log(await page.evaluate(() => document.querySelector("#loading .label").textContent || "Python didn't start"));
  await browser.close();
  process.exit(77);
}

async function tap(selector) {
  const box = await page.locator(selector).first().boundingBox();
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}
// a key by what it says (not what shift or alpha make it)
const key = (label) => tap(`#keypad .key:has(.main:text-is("${label}"))`);
async function keys(...labels) {
  for (const label of labels) await key(label);
}
const line = () => page.inputValue("#input");
const last = () => page.evaluate(() => state.entries.at(-1));
const settled = () => page.waitForFunction(() => !state.entries.some((e) => e.pending));
const menuTitle = () => page.evaluate(() => (menuEl.hidden ? null : menuEl.querySelector(".title").textContent));

// a long line wraps and grows, rather than scrolling sideways
await page.focus("#input");
await page.keyboard.type(Array.from({ length: 12 }, (_, i) => `${i + 1}.25`).join(" + "));
const box = await page.evaluate(() => ({ scroll: input.scrollWidth, width: input.clientWidth, height: input.clientHeight, content: input.scrollHeight }));
check(box.scroll <= box.width, "a long line fits the width", box);
check(box.height > 60, "a long line takes several rows", box);
check(box.content <= box.height, "the input is as tall as its text", box);
await key("⏎");
await settled();
check((await last()).result?.text === "81.0000000000000", "the sum", (await last()).result);
check(await page.evaluate(() => input.clientHeight < 50), "the input is one row again", await page.evaluate(() => input.clientHeight));

// a result arriving in the same frame as the room for the tape shrinks still shows whole
const below = await page.evaluate(async () => {
  for (let i = 0; i < 9; i++) tapeEl.append(renderEntry({ ...state.entries.at(-1), id: `t${i}` }));
  showEntry({ ...state.entries.at(-1), id: "last" });
  renderLoading({ text: "x", fraction: 0.5 });
  await new Promise((r) => setTimeout(r, 200));
  const cut = tapeEl.lastChild.getBoundingClientRect().bottom - loadingEl.getBoundingClientRect().top;
  renderLoading({ text: null });
  renderTape();
  return cut;
});
check(below <= 0, "the tape's end stays in sight as the room shrinks", below);

// the keys; an operator first continues from ans; the decimal value shows under the exact one
await keys("1", "÷", "3", "⏎");
await settled();
check((await last()).result?.text === "1/3", "1 ÷ 3", (await last()).result);
await keys("×", "3");
check((await line()) === "ans*3", "× on an empty line", await line());
await key("esc");
check((await line()) === "", "esc clears the line", await line());
await tap(".entry:last-child .decimal");
check((await line()).startsWith("0.3333"), "a tap on the decimal value inserts it", await line());
await key("esc");

// ▲ ▼ select the tape's cells, ⏎ inserts the one selected; ▼ past the last is the line again
await key("▲");
check(await page.evaluate(() => state.selected?.classList.contains("decimal")), "▲ selects the last cell", false);
await keys("▲", "▲");
check(await page.evaluate(() => state.selected?.classList.contains("in")), "▲ ▲ ▲: the input 1/3", false);
await keys("▼", "▼", "▼");
check(await page.evaluate(() => state.selected === null), "▼ past the end: the line", true);
await keys("▲", "▲", "▲", "⏎");
check((await line()) === "1/3", "⏎ inserts the selected input", await line());
await key("esc");
await page.keyboard.press("ArrowUp");
await page.keyboard.press("Enter");
check((await line()).startsWith("0.3333"), "a keyboard's ↑ ⏎ too", await line());
await key("esc");

// function keys type with the caret inside the brackets, around a selection; shift, the other function
await key("sin");
check((await line()) === "sin()", "sin", await line());
await key("esc");
await keys("shift", "sin");
check((await line()) === "asin()", "shift sin", await line());
await key("esc");
await page.keyboard.type("x+1");
await page.evaluate(() => input.select());
await key("√");
check((await line()) === "sqrt(x+1)", "√ around a selection", await line());
await key("esc");

// alpha: a letter, then back; shift alpha a capital; alpha alpha locks
await keys("alpha", "shift", "√", "alpha", "4");
check((await line()) === "Eq", "alpha shift √ (E), alpha 4 (q)", await line());
await keys("4");
check((await line()) === "Eq4", "alpha lasts one key", await line());
await key("esc");
await keys("alpha", "alpha", "7", "6", "7", "esc", "7");
check((await line()) === "lsl7", "alpha alpha locks until esc", await line());
await key("esc");

// menus: a digit picks; ▲ ▼ ⏎ (round from the ends); submenus; esc goes up; menu opens
// where it was left, menu again goes to the top, and at the top closes
await keys("menu", "2", "2");
check((await line()) === "factor()", "menu 2 2", await line());
await key("esc");
await key("menu");
check((await menuTitle()) === "menu › alg", "menu opens where it was left", await menuTitle());
await keys("▼", "⏎");
check((await line()) === "expand()", "▼ ⏎ from factor", await line());
await key("esc");
await keys("menu", "menu");
check((await menuTitle()) === "menu", "menu in a submenu goes to the top", await menuTitle());
await key("menu");
check((await menuTitle()) === null, "menu at the top closes", await menuTitle());
await keys("menu", "2", "▲", "⏎", "⏎");
check((await line()) === "Eq(, )", "▲ round to the last, a submenu", await line());
await key("esc");
await keys("menu", "menu", "7", "8");
check((await menuTitle()) === "menu › stat › probability", "a submenu", await menuTitle());
await key("1");
check((await line()) === 'Normal("X", , 1)', "an item in a submenu", await line());
await key("esc");
await keys("menu", "esc");
check((await menuTitle()) === "menu › stat", "esc goes up a level", await menuTitle());
await keys("esc", "esc");
check((await menuTitle()) === null, "esc at the top closes", await menuTitle());
await page.keyboard.press("Escape");
await keys("menu", "6", "4");
check((await line()) === "ans.inv()", "a method on an empty line applies to ans", await line());
await key("esc");
await keys("menu", "menu");
await page.keyboard.press("2");
await page.keyboard.press("ArrowDown");
await page.keyboard.press("Enter");
check((await line()) === "factor()", "a keyboard's digits and arrows in menus", await line());
await page.keyboard.press("Escape");
// a Python block: ⏎ adds a line, indented after a ":", ⌫ goes back a level, ▲ ▼ go through
// its lines, and ⏎ on an empty line runs it
await page.keyboard.type("def g(n):");
await key("⏎");
check((await line()) === "def g(n):\n    ", "⏎ after a : indents", await line());
await page.keyboard.type("if n > 1:");
await key("⏎");
await page.keyboard.type("return n + 1");
await key("⏎");
await key("⌫");
check((await line()) === "def g(n):\n    if n > 1:\n        return n + 1\n    ", "⌫ goes back a level", await line());
await page.keyboard.type("return 0");
await key("▲");
const lineNumber = () => page.evaluate(() => input.value.slice(0, input.selectionStart).split("\n").length);
check((await lineNumber()) === 3 && (await page.evaluate(() => state.selected)) === null, "▲ goes up a line in a block", await lineNumber());
await key("▼");
await keys("⏎", "⏎");
await settled();
check((await last()).input === "def g(n):\n    if n > 1:\n        return n + 1\n    return 0" && !(await last()).error, "⏎ on an empty line runs it", await last());
await page.keyboard.type("g(4)");
await key("⏎");
await settled();
check((await last()).result?.text === "5", "the block's function", (await last()).result);
// what's printed is a cell too
await page.keyboard.type("print(6*7)");
await key("⏎");
await settled();
await key("▲");
check(await page.evaluate(() => state.selected?.classList.contains("printed") && state.selected.dataset.insert === "42"), "▲ selects printed output", false);
await key("esc");
await page.keyboard.type("1+");
await keys("shift", "⏎");
check((await line()) === "1+\n", "shift ⏎ adds a line", await line());
await page.keyboard.type("2");
await key("⏎");
await settled();
check((await last()).input === "1+ 2" && (await last()).result?.text === "3", "any other input is one line", await last());

// :m, :help typed and ⏎ open the menu, and its help
await page.keyboard.type(":m");
await page.keyboard.press("Enter");
check((await menuTitle()) === "menu › alg", ":m is the menu key", await menuTitle());
check((await line()) === "", ":m leaves the line empty", await line());
await page.keyboard.press("Escape");
await page.keyboard.press("Escape");
await page.keyboard.press("Control+p");
check((await menuTitle()) === "menu", "Ctrl+P is the menu key", await menuTitle());
await page.keyboard.press("Control+p");
check((await menuTitle()) === null, "Ctrl+P at the top closes", await menuTitle());
await page.keyboard.type(":help");
await page.keyboard.press("Enter");
check((await menuTitle()) === "menu › more › help", ":help", await menuTitle());
await keys("esc", "esc", "esc");
check((await menuTitle()) === null, "closed", await menuTitle());
await page.keyboard.type("12+34");
await page.keyboard.press("ArrowLeft");
await page.keyboard.press("Control+u");
check((await line()) === "4", "Ctrl+U deletes to the start of the line", await line());
await page.keyboard.press("Escape");
await page.keyboard.type("2+2");
await page.keyboard.press("Enter");
await settled();
await page.keyboard.type("7");
await page.keyboard.press("Control+l");
await page.waitForFunction(() => !state.entries.length);
check((await line()) === "7", "Ctrl+L clears the tape and keeps the line", await line());
await page.keyboard.press("Escape");
await keys("menu", "9", "3", "7", "1");
check((await menuTitle()) === "menu › more › help › keybindings", "a note keeps the menu open", await menuTitle());
check((await line()) === "", "a note types nothing", await line());
await keys("esc", "esc", "esc", "esc");
check((await menuTitle()) === null, "esc all the way out", await menuTitle());

// a theme shows as it's picked, with the menu still open to try another; a reload (below) keeps it
const look = () => page.evaluate(() => [document.documentElement.dataset.theme, getComputedStyle(document.body).backgroundColor, document.querySelector("meta[name=theme-color]").content].join(" "));
check((await look()) === "graphite rgb(42, 44, 48) #2a2c30", "graphite to start with", await look());
await page.evaluate(() => openMenuAt("more", "themes"));
await keys("4", "3");
check((await look()) === "tejas rgb(35, 39, 47) #23272f", "a theme picked", await look());
check((await menuTitle()) === "menu › more › themes", "themes stay open", await menuTitle());
check((await page.locator("#menu .row.on").textContent()).includes("✓"), "the theme in use is ticked", await page.locator("#menu .row.on").textContent());
await keys("esc", "esc", "esc");

// vars lists what's defined; a reload keeps the tape and the variables
await page.keyboard.type("a = 7");
await page.keyboard.press("Enter");
await settled();
await keys("vars", "2");
check((await line()) === "a", "vars 2", await line());
await key("esc");
await page.keyboard.type(":v");
await page.keyboard.press("Enter");
check((await menuTitle()) === "vars", ":v is the vars key", await menuTitle());
await page.keyboard.press("Escape");
// the system's copy key copies the cell ▲ selected; holding a cell copies it, and doesn't insert it
const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
await key("▲");
await page.keyboard.press("ControlOrMeta+c");
check((await clipboard()) === "7", "the copy key copies the selected cell", await clipboard());
await key("esc");
await page.evaluate(() => navigator.clipboard.writeText(""));
const cell = await page.locator(".entry:last-child .value").boundingBox();
await page.mouse.move(cell.x + cell.width - 10, cell.y + cell.height / 2);
await page.mouse.down();
await page.waitForTimeout(700);
await page.mouse.up();
check((await clipboard()) === "7", "holding a cell copies it", await clipboard());
check((await line()) === "", "holding a cell doesn't insert it", await line());
// esc stops a computation
await page.keyboard.type("while True: pass");
await page.keyboard.press("Enter");
await page.keyboard.press("Enter"); // a block: the second runs it
await page.waitForFunction(() => state.entries.at(-1)?.pending);
await key("esc");
await settled();
check(/KeyboardInterrupt/.test((await last()).error), "esc stops a computation", await last());
await page.waitForFunction(() => backend.ready, null, { timeout: 120000 });
await page.reload();
await page.waitForFunction(() => backend.ready, null, { timeout: 120000 });
check((await look()) === "tejas rgb(35, 39, 47) #23272f", "the theme survives a reload", await look());
await page.keyboard.type("a * 6");
await page.keyboard.press("Enter");
await settled();
check((await last()).result?.text === "42", "a survives a reload", (await last()).result);
check((await page.evaluate(() => state.entries.length)) === 3, "the tape survives a reload", await page.evaluate(() => state.entries.length));

await browser.close();
if (failures.length) {
  console.log(failures.join("\n"));
  process.exit(1);
}
