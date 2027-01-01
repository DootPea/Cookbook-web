/* The "brain" of the phone app: the rules for dates, amounts, searching and making changes.
 *
 * It never draws anything on screen (app.js does that), so it can be checked on its own by tests/logic.test.js.
 * The rules are the same as in the desktop app's cookbook_core.py. If one changes, change the other to match,
 * otherwise the two apps would show different amounts for the same recipe.
 *
 * Words used in the comments, here and in app.js:
 *   function        a named set of steps that can be used again and again
 *   return          the answer a function hands back to whoever asked
 *   const / let     give something a name; const never gets swapped for something else, let can be
 *   null            "nothing here"
 *   list [ ]        several things in order
 *   object { }      labelled information, such as { name: "Onions", qty: 2 }
 *   (x) => ...      a small function written in place, often without a name
 *   `text ${x}`     text with the value of x filled in
 *   a ? b : c       "if a, then b, otherwise c"
 *   a || b          "a, or b if there is no a"
 *   a && b          "b, but only if there is an a"
 *   JSON            the plain-text layout used by the data files
 */
// Everything sits inside one big function, which keeps these names from clashing with any others on the page.
// The list called "api" at the very bottom says which of them the rest of the app can use.
(function (root) {
  "use strict";

  // The shop sections in the order the shopping list shows them, the days of the week, and the units that gain an
  // "s" when there is more than one ("2 tins").
  const SECTIONS = [
    "Fruit & veg", "Meat", "Dairy", "Tins & jars", "Dry goods & bakery", "Freezer & drinks",
    "Household", "Ready meals", "Check your cupboards", "Other",
  ];
  const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  const PLURAL_UNITS = ["tin", "sprig", "pack", "bunch", "slice", "pinch"];

  // ---------- dates ----------
  // Dates are kept as text such as "2026-12-25", year first, so that they sort into the right order.

  // A real date -> "2026-12-25". padStart adds the 0 in front of single numbers.
  function isoDate(d) {
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  // "2026-12-25" -> a real date. (Months are counted from 0 here, so December is 11, hence the "- 1".)
  function parseDate(text) {
    const [y, m, d] = text.split("-").map(Number);
    return new Date(y, m - 1, d);
  }
  // The Monday of the week a date falls in. Weeks are always known by their Monday.
  function mondayOf(d) {
    const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const shift = (copy.getDay() + 6) % 7; // Monday = 0
    copy.setDate(copy.getDate() - shift);
    return copy;
  }
  // The date so many days later, or earlier if the number is negative.
  function addDays(text, days) {
    const d = parseDate(text);
    d.setDate(d.getDate() + days);
    return isoDate(d);
  }
  // "2026-12-25" -> "Friday"
  function dayName(text) {
    return DAY_NAMES[(parseDate(text).getDay() + 6) % 7];
  }
  // "2026-12-25" -> "25 Dec"
  function shortDate(text) {
    return parseDate(text).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  }

  // ---------- numbers and ingredient text ----------
  // Write a number the way a person would: 2 rather than 2.00, and 1.5 rather than 1.50.
  // (Computers store decimals very slightly off. 1e-9 is a billionth, so this asks "is it as good as whole?")
  function formatNumber(value) {
    if (value === null || value === undefined) return "";
    if (Math.abs(value - Math.round(value)) < 1e-9) return String(Math.round(value));
    return value.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
  }
  // Friendly text such as "Onions, 5" or "Chickpeas, 2 tins".
  function ingredientText(qty, unit, name) {
    name = name.charAt(0).toUpperCase() + name.slice(1);
    if (qty === null || qty === undefined) return name;
    const number = formatNumber(qty);
    if (!unit) return `${name}, ${number}`;
    if (PLURAL_UNITS.includes(unit) && Math.abs(qty - 1) > 1e-9) unit += unit === "pinch" ? "es" : "s";
    return `${name}, ${number} ${unit}`;
  }
  // The same, plus how to prepare it: "Onions, 1 - finely chopped".
  function recipeIngredient(ingredient) {
    let text = ingredientText(ingredient.qty, ingredient.unit || "", ingredient.name);
    if (ingredient.prep) text += ` \u2013 ${ingredient.prep}`;
    return text;
  }

  // ---------- scaling a recipe to the portions being cooked (same rules as cookbook_core.py) ----------
  // Round to the nearest step: nearest(437, 5) is 435.
  function nearest(value, step) {
    return Math.floor(value / step + 0.5) * step;
  }
  // Scale an amount for cooking, rounded to something you can measure. factor is 1.5 to make one and a half times
  // the recipe. Each kind of unit has its own rule: whole packs, half onions, quarter teaspoons, nearest 5 g.
  function cookingQuantity(qty, unit, factor) {
    if (qty === null || qty === undefined || Math.abs(factor - 1) < 1e-9) return qty;
    const value = qty * factor;
    if (["sprig", "pinch", "pack", "bunch", "slice"].includes(unit)) return Math.max(1, Math.ceil(value - 1e-9));
    if (!unit || unit === "tin") return Math.max(0.5, nearest(value, value >= 3 ? 1 : 0.5));
    if (unit === "tsp" || unit === "tbsp") return value >= 0.25 ? nearest(value, 0.25) : Math.max(0.125, nearest(value, 0.125));
    if (unit === "g" || unit === "ml") return value >= 50 ? nearest(value, 5) : Math.max(1, nearest(value, 1));
    return Math.round(value * 100) / 100;
  }
  // A copy of an ingredient with its amount scaled.
  function scaleIngredient(ingredient, factor) {
    return Object.assign({}, ingredient, { qty: cookingQuantity(ingredient.qty, ingredient.unit || "", factor) });
  }
  // Portions being cooked, also when the recipe is opened from a leftovers day.
  function mealCookServings(plan, meal) {
    if (meal.cook !== false) return meal.servings || null;
    const source = meal.from_id && plan.meals.find((m) => m.id === meal.from_id);
    return (source && source.servings) || null;
  }

  // ---------- search (same rules as the desktop app) ----------
  // Split a search into words: "chicken, spinach" -> ["chicken", "spinach"].
  function searchTerms(query) {
    return query.toLowerCase().replace(/,/g, " ").split(/\s+/).filter(Boolean);
  }
  // A word plus its singular, so "tomatoes" also finds "tomato" and "chillies" finds "chilli".
  function termForms(term) {
    const forms = [term];
    if (term.endsWith("ies") && term.length > 4) forms.push(term.slice(0, -3) + "y", term.slice(0, -2));
    else if (term.endsWith("es") && term.length > 4) forms.push(term.slice(0, -2));
    if (term.endsWith("s") && term.length > 3) forms.push(term.slice(0, -1));
    return forms;
  }
  // Does this text contain the search word, in any of its forms? Capital letters make no difference.
  function contains(text, term) {
    const lower = (text || "").toLowerCase();
    return termForms(term).some((form) => lower.includes(form));
  }
  // True if every word in the search is found in the recipe's name, tags or ingredients.
  function recipeMatches(recipe, query) {
    const terms = searchTerms(query);
    if (!terms.length) return true;
    const texts = [recipe.name, (recipe.tags || []).join(" ")].concat((recipe.ingredients || []).map((i) => i.name));
    return terms.every((term) => texts.some((text) => contains(text, term)));
  }
  // The recipe's ingredients that match the search, shown as "Has: baby spinach" in the list.
  function matchingIngredients(recipe, query) {
    const terms = searchTerms(query);
    return (recipe.ingredients || []).filter((i) => terms.some((t) => contains(i.name, t))).map((i) => i.name);
  }

  // ---------- reading the data ----------
  // What identifies a planned meal: its id or, for older meals without one, its day, recipe and kind.
  function mealKey(meal) {
    return meal.id || `${meal.date}|${meal.recipe_id}|${meal.cook !== false}`;
  }
  // A plan entry for a day with no cooking: it has no recipe and nothing to buy.
  function isEatingOut(meal) {
    return meal.recipe_id === "eating-out";
  }
  // The meal plan for the week starting on a given Monday, or null if there isn't one.
  function planFor(plans, weekStart) {
    return ((plans && plans.plans) || []).find((p) => p.week_start === weekStart) || null;
  }
  // The same for the shopping list.
  function listFor(shopping, weekStart) {
    return ((shopping && shopping.lists) || []).find((l) => l.week_start === weekStart) || null;
  }
  // How many portions of a cooked meal are left over after the day it is cooked.
  function savedPortions(meal) {
    if (meal.cook === false) return 0;
    const eating = meal.eating !== undefined ? meal.eating : meal.servings;
    return Math.max(0, (meal.servings || 0) - (eating || 0));
  }
  // The leftover days that come from a cooked meal.
  function leftoversFrom(plan, meal) {
    if (!meal.id || meal.cook === false) return [];
    return plan.meals.filter((m) => m.cook === false && m.from_id === meal.id);
  }
  // Average stars and number of ratings for each recipe. General feedback has no stars, so it is left out.
  function ratingSummary(ratings) {
    const totals = {};
    for (const r of (ratings && ratings.ratings) || []) {
      if (!r.recipe_id || !r.stars) continue;
      totals[r.recipe_id] = totals[r.recipe_id] || { count: 0, sum: 0 };
      totals[r.recipe_id].count += 1;
      totals[r.recipe_id].sum += r.stars;
    }
    const out = {};
    for (const id in totals) out[id] = { count: totals[id].count, average: totals[id].sum / totals[id].count };
    return out;
  }
  // Put shopping items in the order of SECTIONS. Items in the same section stay in the order they were in.
  function sortItems(items) {
    const order = (s) => (SECTIONS.indexOf(s) === -1 ? SECTIONS.length : SECTIONS.indexOf(s));
    return items
      .map((item, index) => ({ item, index }))
      .sort((a, b) => order(a.item.section) - order(b.item.section) || a.index - b.index)
      .map((x) => x.item);
  }

  // ---------- changes made on the phone ----------
  // Each change is a small "operation" that can be re-applied to the latest copy of a file,
  // so edits made elsewhere (desktop, Claude) in the meantime are kept, not overwritten.
  // Which data file each kind of change belongs to. tick and add are for shopping, done and move for the meal plan.
  const FILE_FOR = { tick: "shopping", add: "shopping", done: "plans", move: "plans", rate: "ratings" };

  // Whole days from one date to another. 86400000 is the number of milliseconds in a day.
  function daysBetween(from, to) {
    return Math.round((parseDate(to) - parseDate(from)) / 86400000);
  }

  // Where a meal could move to this week, and what would happen to its leftovers.
  function moveChoices(plan, meal) {
    const week = plan.week_start;
    const last = addDays(week, 6);
    const choices = [];
    // One choice for each day of the week.
    for (let n = 0; n < 7; n++) {
      const day = addDays(week, n);
      const choice = { date: day, current: day === meal.date, allowed: true, note: "" };
      // Leftovers can't be eaten before the meal has been cooked.
      if (meal.cook === false) {
        if (meal.from_date && day <= meal.from_date) {
          choice.allowed = false;
          choice.note = "before it's cooked";
        }
      } else {
        // A cooked meal takes its leftover days with it. Warn if that would push them past Sunday.
        const offset = daysBetween(meal.date, day);
        const clipped = leftoversFrom(plan, meal).some((m) => addDays(m.date, offset) > last);
        if (clipped) choice.note = "leftovers would stop at Sunday";
      }
      choices.push(choice);
    }
    return choices;
  }

  // A completely separate copy, so that changing one doesn't change the other.
  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  // Make one change to a copy of a data file, and hand back the changed copy. The original is left alone.
  function applyOp(fileData, op) {
    const data = clone(fileData);
    // Tick or untick a shopping item. If it has since been removed from the list, there is nothing to do.
    if (op.type === "tick") {
      const list = listFor(data, op.week);
      if (list) {
        const item = list.items.find((i) => i.section === op.section && i.text.toLowerCase() === op.text.toLowerCase());
        if (item) item.checked = op.checked;
      }
    } else if (op.type === "add") {
      // Add an item, starting a list for that week if there isn't one. Ignore it if it's already there.
      data.lists = data.lists || [];
      let list = listFor(data, op.week);
      if (!list) {
        list = { week_start: op.week, items: [] };
        data.lists.push(list);
        data.lists.sort((a, b) => (a.week_start < b.week_start ? -1 : 1));
      }
      const exists = list.items.some((i) => i.section === op.section && i.text.toLowerCase() === op.text.toLowerCase());
      if (!exists) {
        list.items.push({ section: op.section, text: op.text, checked: false, source: "manual", note: "" });
        list.items = sortItems(list.items);
      }
    } else if (op.type === "done") {
      // Mark a meal as done, or not done.
      const plan = planFor(data, op.week);
      if (plan) {
        const meal = plan.meals.find((m) => mealKey(m) === op.key);
        if (meal) meal.done = op.done;
      }
    } else if (op.type === "move") {
      const plan = planFor(data, op.week);
      // Move a meal to another day, keeping it within its own week.
      const meal = plan && plan.meals.find((m) => mealKey(m) === op.key);
      if (meal && op.date !== meal.date) {
        const last = addDays(plan.week_start, 6);
        const target = op.date < plan.week_start ? plan.week_start : op.date > last ? last : op.date;
        if (meal.cook === false) {
          // Leftovers only move if the new day is after the cooking day.
          if (!meal.from_date || target > meal.from_date) meal.date = target;
        } else {
          // Move the cooked meal, then its leftover days by the same number of days. They stop at Sunday.
          const offset = daysBetween(meal.date, target);
          const leftovers = leftoversFrom(plan, meal);
          meal.date = target;
          for (const left of leftovers) {
            let day = addDays(left.date, offset);
            if (day > last) day = last;
            if (day <= target) day = target < last ? addDays(target, 1) : target;
            left.date = day;
            left.from_date = target;
          }
        }
      }
    } else if (op.type === "rate") {
      // Add a rating, unless it's already there. (If the signal drops mid-send, the same one may be sent twice.)
      data.ratings = data.ratings || [];
      if (!data.ratings.some((r) => r.id && r.id === op.entry.id)) data.ratings.push(clone(op.entry));
    } else {
      throw new Error("Unknown change: " + op.type);
    }
    return data;
  }

  // Make several changes, one after another.
  function applyOps(fileData, ops) {
    return ops.reduce((data, op) => applyOp(data, op), fileData);
  }

  // A random 8-character id, so that each change and rating can be told apart.
  function newId() {
    return Math.random().toString(16).slice(2, 10);
  }

  // ---------- sending text to GitHub ----------
  // GitHub wants files written in "base64", a way of writing any text using only plain letters and numbers.
  // These two turn text into it and back, and cope with £, é and emoji.
  function encodeBase64(text) {
    const bytes = new TextEncoder().encode(text);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(binary);
  }
  function decodeBase64(b64) {
    const binary = atob(b64.replace(/\s/g, ""));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }
  // Write data out in the same neat layout as the desktop app, so that both save identical-looking files.
  function toJson(data) {
    return JSON.stringify(data, null, 2) + "\n";
  }

  // The names that the rest of the app may use. In app.js they are written with "L." in front, as in L.addDays.
  const api = {
    SECTIONS, DAY_NAMES, FILE_FOR,
    isoDate, parseDate, mondayOf, addDays, dayName, shortDate,
    formatNumber, ingredientText, recipeIngredient, cookingQuantity, scaleIngredient, mealCookServings,
    searchTerms, recipeMatches, matchingIngredients,
    mealKey, isEatingOut, planFor, listFor, savedPortions, leftoversFrom, ratingSummary, sortItems, moveChoices, daysBetween,
    applyOp, applyOps, newId, encodeBase64, decodeBase64, toJson,
  };
  // The tests load this file one way and the phone's browser another. This caters for both.
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Logic = api;
})(typeof self !== "undefined" ? self : this);
