// Automatic checks ("tests") for logic.js. You never need to run these to use the app.
// To run them anyway you need Node, a tool that runs JavaScript outside a browser:  node tests/logic.test.js
//
// Each check makes a small example, runs the real code and compares the answer with what it should be.
// "assert" means "this must be true". If one isn't, the run stops there and says which.
const assert = require("assert");
const L = require("../logic.js");
// Made-up recipes, so no personal data lives in this public repo.
const recipes = [
  { id: "creamy-tomato-spinach-pasta", name: "Creamy tomato and spinach pasta", tags: ["italian"],
    ingredients: [{ name: "baby spinach" }, { name: "chopped tomatoes (400g)" }, { name: "double cream" }] },
  { id: "duck-cherry-port-dauphinoise", name: "Duck with cherry sauce", tags: ["french"],
    ingredients: [{ name: "duck breasts" }, { name: "frozen cherries" }, { name: "double cream" }] },
  { id: "chickpea-curry", name: "Chickpea curry", tags: ["curry"],
    ingredients: [{ name: "baby spinach" }, { name: "chickpeas (400g)" }] },
];

// Formatting matches the desktop app
assert.strictEqual(L.ingredientText(5, "", "onions"), "Onions, 5");
assert.strictEqual(L.ingredientText(2, "tin", "chickpeas"), "Chickpeas, 2 tins");
assert.strictEqual(L.ingredientText(1, "pinch", "nutmeg"), "Nutmeg, 1 pinch");
assert.strictEqual(L.ingredientText(0.25, "tsp", "yeast"), "Yeast, 0.25 tsp");
assert.strictEqual(L.recipeIngredient({ qty: 1, unit: "", name: "onions", prep: "finely chopped" }), "Onions, 1 \u2013 finely chopped");

// Search matches the desktop app
const ids = (q) => recipes.filter((r) => L.recipeMatches(r, q)).map((r) => r.id).sort();
assert.ok(ids("spinach").includes("creamy-tomato-spinach-pasta"));
assert.ok(!ids("spinach").includes("duck-cherry-port-dauphinoise"));
assert.ok(ids("cherries").includes("duck-cherry-port-dauphinoise"));
assert.deepStrictEqual(ids("duck spinach"), []);

// Dates: weeks start on Monday
assert.strictEqual(L.isoDate(L.mondayOf(new Date(2026, 11, 27))), "2026-12-21");
assert.strictEqual(L.addDays("2026-12-31", 1), "2027-01-01");
assert.strictEqual(L.dayName("2026-12-25"), "Friday");

// Changes re-apply cleanly on top of someone else's edits
const shopping = { lists: [{ week_start: "2026-12-21", items: [
  { section: "Fruit & veg", text: "Onions, 5", checked: false, source: "recipe" },
  { section: "Dairy", text: "Milk", checked: false, source: "manual" }] }] };
let s = L.applyOp(shopping, { type: "tick", week: "2026-12-21", section: "Fruit & veg", text: "onions, 5", checked: true });
assert.strictEqual(s.lists[0].items[0].checked, true);
assert.strictEqual(shopping.lists[0].items[0].checked, false, "original left untouched");
s = L.applyOp(s, { type: "add", week: "2026-12-21", section: "Household", text: "Batteries" });
s = L.applyOp(s, { type: "add", week: "2026-12-21", section: "Household", text: "batteries" }); // duplicate ignored
assert.strictEqual(s.lists[0].items.filter((i) => i.text.toLowerCase() === "batteries").length, 1);
assert.deepStrictEqual(s.lists[0].items.map((i) => i.section), ["Fruit & veg", "Dairy", "Household"]);
s = L.applyOp(s, { type: "add", week: "2027-01-04", section: "Other", text: "Candles" }); // new week list
assert.strictEqual(L.listFor(s, "2027-01-04").items.length, 1);

// Ticking meals as done, including an older meal that has no id.
const plans = { plans: [{ week_start: "2026-12-21", meals: [
  { id: "a1", date: "2026-12-21", recipe_id: "x", servings: 4, eating: 2, cook: true },
  { date: "2026-12-22", recipe_id: "x", servings: 2, cook: false }] }] };
let p = L.applyOp(plans, { type: "done", week: "2026-12-21", key: "a1", done: true });
p = L.applyOp(p, { type: "done", week: "2026-12-21", key: "2026-12-22|x|false", done: true });
assert.deepStrictEqual(p.plans[0].meals.map((m) => m.done), [true, true]);

// Sending the same rating twice only saves it once.
const entry = { id: "r1", date: "2026-12-22", recipe_id: "x", stars: 5, would_cook_again: true, notes: "Lovely" };
let r = L.applyOps({ ratings: [] }, [{ type: "rate", entry }, { type: "rate", entry }]); // retried send
assert.strictEqual(r.ratings.length, 1);

// Text with £ and accents survives the trip to GitHub and back
const text = L.toJson({ note: "Crème fraîche, £1.50 \u{1F35E}" });
assert.strictEqual(L.decodeBase64(L.encodeBase64(text)), text);
assert.ok(text.endsWith("}\n"));

// Eating out is a plan entry with no recipe
assert.strictEqual(L.isEatingOut({ date: "2027-01-04", recipe_id: "eating-out", cook: false }), true);
assert.strictEqual(L.isEatingOut({ date: "2027-01-04", recipe_id: "stew", cook: false }), false);

// Moving meals between days
const week = { plans: [{ week_start: "2026-12-21", meals: [
  { id: "s1", date: "2026-12-23", recipe_id: "stew", servings: 6, eating: 3, cook: true },
  { id: "s2", date: "2026-12-24", recipe_id: "stew", servings: 3, cook: false, from_id: "s1", from_date: "2026-12-23" },
  { id: "d1", date: "2026-12-25", recipe_id: "duck", servings: 3, eating: 3, cook: true }] }] };
let w = L.applyOp(week, { type: "move", week: "2026-12-21", key: "s1", date: "2026-12-25" }); // stew Wed -> Fri
let meals = Object.fromEntries(w.plans[0].meals.map((m) => [m.id, m]));
assert.deepStrictEqual([meals.s1.date, meals.s2.date, meals.s2.from_date], ["2026-12-25", "2026-12-26", "2026-12-25"]);
w = L.applyOp(w, { type: "move", week: "2026-12-21", key: "d1", date: "2026-12-23" });            // duck Fri -> Wed
assert.strictEqual(w.plans[0].meals.find((m) => m.id === "d1").date, "2026-12-23");
w = L.applyOp(w, { type: "move", week: "2026-12-21", key: "s1", date: "2026-12-27" });            // to Sunday
meals = Object.fromEntries(w.plans[0].meals.map((m) => [m.id, m]));
assert.deepStrictEqual([meals.s1.date, meals.s2.date], ["2026-12-27", "2026-12-27"]);              // leftovers stop at Sunday
let l = L.applyOp(week, { type: "move", week: "2026-12-21", key: "s2", date: "2026-12-22" });     // leftover before cooking
assert.strictEqual(l.plans[0].meals.find((m) => m.id === "s2").date, "2026-12-24", "refused");
l = L.applyOp(week, { type: "move", week: "2026-12-21", key: "s2", date: "2026-12-26" });
assert.strictEqual(l.plans[0].meals.find((m) => m.id === "s2").date, "2026-12-26");
const choices = L.moveChoices(week.plans[0], week.plans[0].meals[1]);
assert.deepStrictEqual(choices.map((c) => c.allowed), [false, false, false, true, true, true, true]);
assert.strictEqual(L.moveChoices(week.plans[0], week.plans[0].meals[0])[6].note, "leftovers would stop at Sunday");

// Scaling to the portions being cooked
const q = L.cookingQuantity;
assert.deepStrictEqual([q(8, "", 1.5), q(1, "", 1.5), q(3, "", 1.5), q(500, "ml", 1.5), q(2, "tin", 1.5), q(1, "sprig", 1.5), q(null, "", 1.5)],
  [12, 1.5, 5, 750, 3, 2, null]);
// Cooking what the recipe serves changes nothing, and a leftovers day uses the portions that were cooked.
assert.strictEqual(q(0.5, "", 1), 0.5);
const fed = { meals: [{ id: "a", servings: 6 }, { id: "b", cook: false, servings: 3, from_id: "a" }] };
assert.deepStrictEqual(fed.meals.map((m) => L.mealCookServings(fed, m)), [6, 6]);

console.log("logic tests passed");
