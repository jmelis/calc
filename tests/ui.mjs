// The page on an emulated phone, by taps on its keys and typing: run by test_ui.py
// (node tests/ui.mjs <url>); prints what failed.
import { createRequire } from "module";

const { chromium, devices } = createRequire(import.meta.url)("playwright");
const url = process.argv[2];
const failures = [];
const check = (ok, what, got) => ok || failures.push(`${what}: got ${JSON.stringify(got)}`);

const browser = await chromium.launch();
const page = await browser.newPage({ ...devices["iPhone 13"] });
page.on("pageerror", (e) => failures.push(`page error: ${e}`));
await page.goto(url);
try {
  await page.waitForFunction(() => state.catalog.length, null, { timeout: 120000 });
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
const key = (label) => tap(`#keypad .key >> text="${label}"`);
async function keys(...labels) {
  for (const label of labels) await key(label);
}
const line = () => page.inputValue("#input");
const last = () => page.evaluate(() => state.entries.at(-1));
const settled = () => page.waitForFunction(() => !state.entries.some((e) => e.pending));

// a long line wraps and grows, rather than scrolling sideways
await page.focus("#input");
await page.keyboard.type(Array.from({ length: 12 }, (_, i) => `${i + 1}.25`).join(" + "));
const box = await page.evaluate(() => ({ scroll: input.scrollWidth, width: input.clientWidth, height: input.clientHeight }));
check(box.scroll <= box.width, "a long line fits the width", box);
check(box.height > 60, "a long line takes several rows", box);
await key("⏎");
await settled();
check((await last()).result?.text === "81.0000000000000", "the sum", (await last()).result);
check(await page.evaluate(() => input.clientHeight < 50), "the input is one row again", await page.evaluate(() => input.clientHeight));

// the keys; an operator first continues from ans; the decimal value shows under the exact one
await key("C");
await keys("1", "÷", "3", "⏎");
await settled();
check((await last()).result?.text === "1/3", "1 ÷ 3", (await last()).result);
await keys("×", "3");
check((await line()) === "ans*3", "× on an empty line", await line());
await key("C");
await tap(".entry:last-child .decimal");
check((await line()).startsWith("0.3333"), "a tap on the decimal value inserts it", await line());
await key("C");

// function keys type with the caret inside the brackets, around a selection
await key("sin");
check((await line()) === "sin()", "sin", await line());
await key("C");
await page.keyboard.type("x+1");
await page.evaluate(() => input.select());
await key("√");
check((await line()) === "sqrt(x+1)", "√ around a selection", await line());
await key("C");

// a menu's items by number: alg 2 is factor; a digit typed on a keyboard picks too
await keys("alg", "2");
check(!(await page.isVisible("#sheet")), "picking closes the menu", true);
check((await line()) === "factor()", "alg 2", await line());
await key("C");
await key("trig");
check(await page.isVisible("#sheet .menu"), "trig opens its menu", false);
await page.keyboard.press("3");
check((await line()) === "atan()", "trig, then 3 on a keyboard", await line());
await key("C");
await keys("mat", "4");
check((await line()) === "ans.inv()", "a method on an empty line applies to ans", await line());
await key("C");
await keys("calc", "calc");
check(!(await page.isVisible("#sheet")), "a menu's key again closes it", true);

// the list of everything inserts with the caret inside the brackets
await key("all");
check(await page.isVisible("#sheet"), "all opens the list", false);
await page.locator("#sheet .row", { hasText: "factor" }).first().scrollIntoViewIfNeeded();
await tap('#sheet .row:has(code.name:text-is("factor"))');
check(!(await page.isVisible("#sheet")), "picking closes the list", true);
check((await line()) === "factor()", "factor from the list", await line());
check(await page.evaluate(() => input.selectionStart === 7), "the caret inside factor()", await page.evaluate(() => input.selectionStart));
await page.keyboard.type("x^2 - 5x + 6");
await key("⏎");
await settled();
check((await last()).result?.text === "(x - 3)*(x - 2)", "factor(x^2 - 5x + 6)", (await last()).result);

// ↑ brings back what was typed
await page.keyboard.press("ArrowUp");
check((await line()) === "factor(x^2 - 5x + 6)", "↑", await line());
await key("C");

// a reload keeps the tape and the variables
await page.keyboard.type("a = 7");
await page.keyboard.press("Enter");
await settled();
await page.reload();
await page.waitForFunction(() => state.catalog.length, null, { timeout: 120000 });
await page.keyboard.type("a * 6");
await page.keyboard.press("Enter");
await settled();
check((await last()).result?.text === "42", "a survives a reload", (await last()).result);
check((await page.evaluate(() => state.entries.length)) === 5, "the tape survives a reload", await page.evaluate(() => state.entries.length));

await browser.close();
if (failures.length) {
  console.log(failures.join("\n"));
  process.exit(1);
}
