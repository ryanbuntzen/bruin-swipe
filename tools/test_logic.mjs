// Runs the app's logic modules (js/*.js, everything but app.js) against the real data file.
// node tools/test_logic.mjs
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const db = JSON.parse(readFileSync(new URL("../data/foods.json", import.meta.url), "utf8"));
const FILES = ["clock", "nutrition", "diet", "swipes", "plate"].map(f =>
  [f + ".js", readFileSync(new URL(`../js/${f}.js`, import.meta.url), "utf8")]);

// Load the modules the way the page does: classic scripts sharing one global scope, with
// the food database in place. `now` freezes the clock for the functions that read it.
// Arrays made inside come from another realm, so compare them through Array.from.
function load(now, data = db) {
  const ctx = vm.createContext({});
  if (now) {
    const Real = Date, t = now.getTime();
    ctx.Date = class extends Real {
      constructor(...a) { super(...(a.length ? a : [t])); }
      static now() { return t; }
    };
  }
  for (const [name, src] of FILES) vm.runInContext(src, ctx, { filename: name });
  ctx.D = data; ctx.NUT = data.nutrients; ctx.MEASURED = data.measured;
  return ctx;
}
const at = (y, mo, d, h) => new Date(y, mo - 1, d, Math.floor(h), Math.round((h % 1) * 60));

const L = load();
const { vecOf, sumVecs, get, targets, scoreItem, dayKey } = L;
const byName = n => Object.entries(db.items).find(([, v]) => v.n === n);
const find = n => Object.values(db.items).find(v => v.n === n);

// 1. a plain item's vector is UCLA's own panel, untouched
{
  const [id, it] = byName("Fried Eggs");
  const v = vecOf({ id, q: 1 });
  assert.equal(v[0], it.v[0], "kcal passed through");
  assert.equal(get(v, "protein"), it.v[db.nutrients.indexOf("protein")]);
  // 5 eggs is 5x one serving
  assert.equal(vecOf({ id, q: 5 })[0], it.v[0] * 5, "quantity scales");
}

// 2. a build totals its chosen components and nothing else
{
  const [id, it] = byName("Build-Your-Own Burrito");
  assert.ok(it.b && it.b.length, "burrito is a builder");
  const comps = {};
  const picked = it.b.flat().slice(0, 3);
  picked.forEach(c => { comps[c] = 1; });
  const v = vecOf({ id, q: 1, comps });
  const want = picked.reduce((a, c) => a + (db.items[c].v?.[0] || 0), 0);
  assert.ok(Math.abs(v[0] - want) < 0.01, `build kcal ${v[0]} vs ${want}`);
  // doubling one component moves the total by exactly that component
  comps[picked[0]] = 2;
  const v2 = vecOf({ id, q: 1, comps });
  assert.ok(Math.abs(v2[0] - v[0] - db.items[picked[0]].v[0]) < 0.01, "component qty scales");
}

// 3. a day rolls over at 05:00, not midnight
{
  assert.equal(dayKey(at(2026, 9, 29, 4.5)), "2026-09-28", "4:30am still counts as the night before");
  assert.equal(dayKey(at(2026, 9, 29, 5.5)), "2026-09-29", "5:30am is the new day");
  assert.equal(dayKey(at(2026, 9, 29, 23.5)), "2026-09-29");
}

// 4. targets scale with the calorie goal only when the rule is on, and ceilings never move
{
  assert.equal(targets({ goal: 3100, rules: [] }).protein, 50);
  const scaled = targets({ goal: 3100, rules: ["scale"] });
  assert.ok(Math.abs(scaled.protein - 50 * 3100 / 2000) < 1e-9, "protein scales 1.55x");
  assert.equal(scaled.sodium, 2300, "sodium ceiling does not scale");
  assert.equal(scaled.satfat, 20, "saturated fat ceiling does not scale");
  assert.equal(scaled.kcal, 3100);
}

// 5. every stored vector is the right length and free of NaN
{
  let bad = 0;
  for (const [, it] of Object.entries(db.items)) {
    if (!it.v) continue;
    if (it.v.length !== db.nutrients.length || it.v.some(x => typeof x !== "number" || Number.isNaN(x))) bad++;
  }
  assert.equal(bad, 0, `${bad} items with a malformed nutrient vector`);
}

// 6. the recommender scores finite, and ranks a gap-filler above an empty one
{
  const gl = [{ k: "vit_c", frac: 0.1, missing: 80, target: 90 },
              { k: "calcium", frac: 0.2, missing: 900, target: 1300 }];
  let finite = true, n = 0;
  for (const [, it] of Object.entries(db.items)) {
    if (!it.v) continue;
    const s = scoreItem(it, gl);
    if (!Number.isFinite(s) || s < 0) finite = false;
    n++;
  }
  assert.ok(finite, "all scores finite and non-negative");
  assert.ok(n > 800, "scored the corpus");
  const orange = find("Orange Juice");
  if (orange) assert.ok(scoreItem(orange, gl) > 0, "vitamin C item scores on a vitamin C gap");
}

// 7. sums add up across a logged day
{
  const [a] = byName("Fried Eggs"), [b] = byName("Sticky Rice");
  const tot = sumVecs([{ id: a, q: 2 }, { id: b, q: 1 }]);
  assert.ok(Math.abs(tot[0] - (db.items[a].v[0] * 2 + db.items[b].v[0])) < 0.01, "day total adds up");
}

// 8. the meal-of-day clock: 4pm is dinner, 2am is the late counter
{
  const meal = h => load(at(2026, 9, 29, h)).currentMeal();
  assert.equal(meal(8), "Breakfast");
  assert.equal(meal(12), "Lunch");
  assert.equal(meal(16.45), "Dinner", "4:27pm is not breakfast");
  assert.equal(meal(22), "Late");
  assert.equal(meal(2), "Late", "2am belongs to the night before");
  const C = load(at(2026, 9, 29, 16.45));
  assert.equal(C.mealMatchesNow("Breakfast"), false);
  assert.equal(C.mealMatchesNow("Dinner"), true);
}

// 9. slot targets count real units, not UCLA servings
{
  const eggs = find("Scrambled Eggs");
  // one UCLA serving of scrambled eggs is already about two eggs, so asking for five
  // must not hand back five servings
  assert.equal(L.unitsPerServing(eggs), 2);
  const q = L.servingsForUnits(eggs, 5);
  assert.ok(q <= 3, `five eggs should be at most 3 servings, got ${q}`);
  assert.ok(!/\b(9|10|11|12)\b/.test(L.portionText(eggs, q)), "no ten-egg plates");
  // and counting is per serving then multiplied, so it does not drift
  const fried = find("Fried Eggs");
  assert.equal(L.portionText(fried, 5), (L.unitsPerServing(fried) * 5) + " eggs");
}

// 10. published service hours beat the clock heuristic
{
  // a weekday that is in the scraped hours: weekend brunch hours break the 8am checks
  const day = Object.keys(db.venues.find(v => v.n === "De Neve").hours).sort()
    .find(k => new Date(k + "T12:00").getDay() % 6).split("-").map(Number);
  const C = (h, d = day) => load(at(d[0], d[1], d[2], h));
  const deneve = db.venues.find(v => v.n === "De Neve");
  assert.ok(deneve.hours, "De Neve has published hours");

  // the clock alone calls 4:27pm dinner; the hall does not open until five
  assert.equal(C(16.45).servingNow(deneve, "Dinner"), false, "dinner is not served at 4:27");
  assert.match(C(16.45).venueStatus(deneve), /Closed .*Dinner at 5pm/);
  assert.equal(C(17.5).servingNow(deneve, "Dinner"), true);
  assert.match(C(17.5).venueStatus(deneve), /Dinner now/);
  assert.match(C(20.9).venueStatus(deneve), /closes in \d+ min/);
  // a dated hall with no menu on a day inside the scraped week is closed, whatever hours say
  const shut = db.venues.find(v => v.kind === "ayce" && db.dates.some(d => !v.menu[d]));
  if (shut) {
    const off = db.dates.find(d => !shut.menu[d]).split("-").map(Number);
    assert.equal(C(12, off).venueStatus(shut), "Closed today", `${shut.n} has no menu that day`);
    assert.equal(C(12, off).servingNow(shut, "Lunch"), false);
  }
  assert.equal(C(8).servingNow(deneve, "Breakfast"), true);

  // a hall closed for the night has no meal to walk into -- not tomorrow's breakfast
  const plate = db.venues.find(v => v.n === "Bruin Plate");
  const keys = ["Breakfast", "Lunch", "Dinner"];
  assert.equal(C(8).focusMeal(plate, keys), "Breakfast");
  assert.equal(C(9.5).focusMeal(plate, keys), "Lunch", "between meals, the next one");
  assert.equal(C(21.5).focusMeal(plate, keys), null, "9:30pm: closed, no breakfast eggs");
  assert.equal(C(0.5, [day[0], day[1], day[2] + 1]).focusMeal(plate, keys), null, "12:30am: the night before, no breakfast yet");
  const sproul = db.venues.find(v => v.n === "Sproul");     // no published hours: the clock
  assert.equal(C(21.5).focusMeal(sproul, keys), null);
  assert.equal(C(12).focusMeal(sproul, keys), "Lunch");
}

// 11. leaving the bun behind comes off the total, and scales with servings
{
  const [id, it] = byName("Bruin Cheeseburger");
  assert.ok((it.rm || []).includes("bun"), "the burger offers to skip its bun");
  const whole = vecOf({ id, q: 1 });
  const naked = vecOf({ id, q: 1, skip: ["bun"] });
  const bun = db.removals.bun.v[0];
  assert.ok(Math.abs((whole[0] - naked[0]) - bun) < 0.01, "one bun comes off");
  assert.ok(naked[0] < whole[0] && naked[0] > 0, "and the patty is still there");
  const two = vecOf({ id, q: 2, skip: ["bun"] });
  assert.ok(Math.abs(two[0] - naked[0] * 2) < 0.01, "two burgers, two buns");
  // carbs should drop more than protein does
  const ci = db.nutrients.indexOf("carb"), pi = db.nutrients.indexOf("protein");
  assert.ok(whole[ci] - naked[ci] > whole[pi] - naked[pi], "a bun is mostly carbohydrate");
}

// 12. the allowlist diet: staples survive, and the things it exists to exclude do not
{
  const owner = L.activeDiets({ diets: [] }, true);          // nothing ticked: it applies on its own
  assert.deepEqual(Array.from(owner), ["animalfruit"]);
  for (const n of ["Fried Eggs", "Scrambled Eggs", "Sticky Rice", "Bruin Cheeseburger",
                   "Bruin Burger", "Pork Sausage", "Bacon", "Cantaloupe", "Banana",
                   "Lowfat Milk", "Low Fat Greek Yogurt", "Sweet Potato Fries",
                   "Grilled Rosemary Chicken Breast", "Orange Juice",
                   // the bread, the veg and the sauce come off a meat dish; smoothies and coconut are in
                   "Bruin Fresh Smoothie", "Shredded Coconut", "Cheesesteak", "Ham & Swiss Sandwich",
                   "Daube Beef Provençal", "Beef and Broccoli", "Whole Wheat Sourdough Bread",
                   // cooked greens are in, wherever the hall serves them
                   "Strawberries", "Wild Blueberries",            // "strawberr" once stopped at the word edge
                   "Roasted Brussels Sprouts", "Roasted Broccoli", "Roasted Broccoli w/ Garlic",
                   "Sauteed Kale", "Roasted Kale", "Sautéed Spinach", "Wilted Collard Greens"]) {
    const it = find(n);
    if (it) assert.equal(L.blocked(it, owner), false, `${n} should be on the diet`);
  }
  for (const n of ["Almond Butter", "Peanut Butter", "Chocolate Peanut Butter",
                   "Garlicky Green Beans", "Oatmeal", "Chicken Tortilla Soup",
                   "Cheese Pizza", "Banana Walnut Muffin", "Spinach", "Baby Spinach",
                   // raw, or a green inside something else
                   "Spaghetti w/ Broccoli Pesto", "Kale & Quinoa Pilaf", "Artichoke Spinach Dip",
                   "Tortellini w/ Spinach & Mornay Sauce", "Italian Broccoli & Cauliflower",
                   // a meat dish is still out when the rest can't be picked off, or the meat isn't meat
                   "Chicken Noodle Soup", "Chicken & Sundried Tomato Pizza", "Pepperoni and Cheese Calzone", "Vegan Chicken Caesar Sandwich",
                   'Roasted Garden "Salmon" Sandwich', "Wheat Berry"]) {
    const it = find(n);
    if (it) assert.equal(L.blocked(it, owner), true, `${n} should be off the diet`);
  }
  // and the diet is owner-only: ticking it on someone else's profile does nothing
  assert.deepEqual(Array.from(L.activeDiets({ diets: ["animalfruit"] }, false)), [], "owner diets are never ticked");
  // the bun stays on the tray for the owner, never for anyone else, and sourdough is eaten
  const burger = find("Bruin Cheeseburger");
  assert.deepEqual(Array.from(L.leftOnTray(burger, owner)), Array.from(burger.rm));
  assert.deepEqual(Array.from(L.leftOnTray(burger, [])), []);
  assert.deepEqual(Array.from(L.leftOnTray({ n: "Turkey on Sourdough", rm: ["bread"] }, owner)), [],
                   "sourdough is eaten");
}

// 13. the swipe budget: a 19 Regular with 4 left on Saturday gets 2 today, not 3
{
  const t = (d, h) => new Date(2026, 9, d, h).getTime();      // Oct 2026: the 3rd is a Saturday
  // 15 swipes Mon 9/28 - Fri 10/2, three meals planned every day
  const swipes = [];
  for (let d = 28; d <= 32; d++) for (const h of [9, 13, 18]) if (swipes.length < 15)
    swipes.push(new Date(2026, 8, d, h).getTime());
  const reg = { plan: "19R", meals: [3, 3, 3, 3, 3, 3, 3], swipes };
  const b = L.budget(reg, t(3, 10));
  assert.equal(b.left, 4, "19 minus 15");
  assert.equal(b.today, 2, "4 left over Sat+Sun is 2 a day");
  assert.equal(L.budget(reg, t(5, 10)).left, 19, "Monday resets");
  // a Premier pot counts down from what was typed in, and plans 2-meal days lightly
  const p = L.budget({ plan: "19P", meals: [2, 2, 2, 2, 2, 2, 2], planEnd: "2026-12-11",
                       left: { n: 150, at: t(1, 8) }, swipes: [t(1, 12), t(2, 12)] }, t(3, 10));
  assert.equal(p.left, 148, "typed count minus swipes since");
  assert.equal(p.today, 2, "plenty left: the plan's own meals");
}

// 14. Café 1919's weekday specials only show on their own day
{
  const C = load(at(2026, 10, 2, 21.5));                       // Fri Oct 2, 9:30pm
  assert.equal(C.offToday({ n: "Tue - Chicken Parmesan" }), true, "no Tuesday special on a Friday");
  assert.equal(C.offToday({ n: "Fri - Calzone" }), false, "Friday's is on");
  assert.equal(C.offToday({ n: "Chicken Parmesan" }), false, "ordinary items untouched");
}

// 15. an open counter that can't cover the meal loses to the next hall meal
{
  const names = l => Array.from(L.gapPool(l), x => x.v.n);
  const c = (n, kind, open, kcal, target) => ({ v: { n, kind }, open, plate: { kcal, target } });
  const cafe = c("Bruin Café", "pickup", true, 793, 1940), plate = c("Bruin Plate", "ayce", false, 1900, 1940);
  assert.deepEqual(names([cafe, plate]), ["Bruin Plate"], "1,940 needed: wait for the hall");
  const small = c("Bruin Café", "pickup", true, 700, 750);
  assert.deepEqual(names([small, plate]), ["Bruin Café"], "a counter that covers it is fine now");
  assert.deepEqual(names([cafe]), ["Bruin Café"], "halls shut for the night: best on offer");
  const open = c("De Neve", "ayce", true, 1800, 1940);
  assert.deepEqual(names([cafe, open, plate]), ["De Neve"], "an open hall wins");
}

// 16. plant iron and zinc, and calcium from high-oxalate greens, count at what's absorbed
{
  const A = load(null, { ...db, nutrients: ["kcal", "iron", "zinc", "calcium"] });
  const v = [20, 1.8, 1.5, 60];
  const r = it => Array.from(A.absorbed(v, it), x => +x.toFixed(2));
  assert.deepEqual(r({ n: "Spinach", t: ["vegan"] }), [20, 1, 1, 10], "spinach: plant iron, zinc, oxalate calcium");
  assert.deepEqual(r({ n: "Roasted Brussels Sprouts", t: ["vegan"] }), [20, 1, 1, 60], "sprouts: calcium is fine");
  assert.deepEqual(r({ n: "Grilled Rosemary Chicken Breast" }), v, "animal foods untouched");
}

// 17. logging food spends one swipe a meal; only a Premier plan is asked about a second
{
  const t = (h, m = 0) => new Date(2026, 9, 6, h, m).getTime();   // Tue Oct 6
  const reg = { plan: "19R", swipes: [] };
  assert.equal(L.logMealSwipe(reg, t(12)), "new");
  assert.equal(reg.swipes.length, 1, "the swipe is recorded");
  assert.equal(L.logMealSwipe(reg, t(13)), "same", "Regular: one swipe a meal period");
  assert.equal(L.logMealSwipe(reg, t(18)), "new", "dinner is a new meal");
  const prem = { plan: "19P", swipes: [] };
  L.logMealSwipe(prem, t(12));
  assert.equal(L.logMealSwipe(prem, t(12, 10)), "same", "ten minutes later is the same sitting");
  assert.equal(L.logMealSwipe(prem, t(13)), "ask", "an hour later might be a second swipe");
  assert.equal(prem.swipes.length, 1, "asking spends nothing");
}

// 18. a suggested plate stays on the diet, near its calorie target, and takes the right shape
{
  const v = db.venues.find(x => x.kind === "ayce" && Object.values(x.menu).some(m => m.Dinner));
  assert.ok(v, "some hall has a dinner menu");
  const rows = Object.values(v.menu).find(m => m.Dinner).Dinner;
  const day = (diets, owner) => ({ gaps: [], diets, owner, target: 1200, eaten: L.zero(),
                                   T: targets({ goal: 3200, rules: [] }), left: 2 });
  const own = L.suggestPlate(rows, 0, "Dinner", v, day(["animalfruit"], true));
  assert.ok(own && own.picks.length, `${v.n} dinner makes an owner plate`);
  own.picks.forEach(p => assert.equal(L.blocked(p.it, ["animalfruit"]), false, `${p.it.n} is on the diet`));
  assert.equal(own.picks[0].slot.n, "meat", "the owner's plate starts with meat");
  assert.ok(own.kcal <= 1200 * 1.25, `owner plate ${Math.round(own.kcal)} kcal is not far over 1,200`);
  const any = L.suggestPlate(rows, 0, "Dinner", v, day([], false));
  assert.ok(any && any.picks.some(p => p.slot.n === "protein"), "everyone else gets MyPlate's protein slot");
  // the same seed gives the same plate; the shuffle button changes the seed
  const again = L.suggestPlate(rows, 0, "Dinner", v, day(["animalfruit"], true));
  assert.deepEqual(Array.from(again.picks, p => p.id), Array.from(own.picks, p => p.id), "plates are stable");
  // a day already short on something steers the plate's gaps, not just its calories
  const log = [{ id: byName("Fried Eggs")[0], q: 3 }];
  assert.ok(L.gaps(log, targets({ goal: 3200, rules: [] }), false).some(g => g.k === "vit_c"),
            "eggs alone leave vitamin C short");
}

// 19. a closed hall still shows the meals already over, and Extended Dinner reads as unlisted
{
  const deneve = db.venues.find(v => v.n === "De Neve");
  const k = Object.keys(deneve.hours).sort().find(d => (deneve.hours[d]["Extended Dinner"] || [])[0] === 1320);
  assert.ok(k, "De Neve lists an Extended Dinner from 10pm");
  const [y, m, d] = k.split("-").map(Number);
  const C = h => load(at(y, m, d, h));
  const keys = ["Breakfast", "Lunch", "Dinner"];
  assert.deepEqual(keys.map(x => C(15).mealOver(deneve, x)), [true, true, false], "3pm: breakfast and lunch are over");
  assert.deepEqual(keys.map(x => C(22.5).mealOver(deneve, x)), [true, true, true], "10:30pm: all three are over");
  assert.ok(C(0.5).mealOver(deneve, "Dinner"), "12:30am is still the night before");
  assert.equal(C(22.5).unlistedWindow(deneve, keys), "Extended Dinner", "open, with no menu posted");
  assert.equal(C(18).unlistedWindow(deneve, keys), null, "dinner has its menu");
  assert.equal(C(21.5).unlistedWindow(deneve, keys), null, "between dinner and extended dinner, nothing is open");
}

console.log("all logic checks passed");
