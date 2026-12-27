/* Cookbook phone app: data logic with no screen code, so it can be tested on its own.
 * Mirrors the rules in the desktop app (cookbook_core.py) for formatting, search and edits. */
(function (root) {
  "use strict";

  const SECTIONS = [
    "Fruit & veg", "Meat", "Dairy", "Tins & jars", "Dry goods & bakery", "Freezer & drinks",
    "Household", "Ready meals", "Check your cupboards", "Other",
  ];
  const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  const PLURAL_UNITS = ["tin", "sprig", "pack", "bunch", "slice", "pinch"];

  // ---------- dates (all as "YYYY-MM-DD" in local time) ----------
  function isoDate(d) {
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  function parseDate(text) {
    const [y, m, d] = text.split("-").map(Number);
    return new Date(y, m - 1, d);
  }
  function mondayOf(d) {
    const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const shift = (copy.getDay() + 6) % 7; // Monday = 0
    copy.setDate(copy.getDate() - shift);
    return copy;
  }
  function addDays(text, days) {
    const d = parseDate(text);
    d.setDate(d.getDate() + days);
    return isoDate(d);
  }
  function dayName(text) {
    return DAY_NAMES[(parseDate(text).getDay() + 6) % 7];
  }
  function shortDate(text) {
    return parseDate(text).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  }

  // ---------- numbers and ingredient text ----------
  function formatNumber(value) {
    if (value === null || value === undefined) return "";
    if (Math.abs(value - Math.round(value)) < 1e-9) return String(Math.round(value));
    return value.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
  }
  function ingredientText(qty, unit, name) {
    name = name.charAt(0).toUpperCase() + name.slice(1);
    if (qty === null || qty === undefined) return name;
    const number = formatNumber(qty);
    if (!unit) return `${name}, ${number}`;
    if (PLURAL_UNITS.includes(unit) && Math.abs(qty - 1) > 1e-9) unit += unit === "pinch" ? "es" : "s";
    return `${name}, ${number} ${unit}`;
  }
  function recipeIngredient(ingredient) {
    let text = ingredientText(ingredient.qty, ingredient.unit || "", ingredient.name);
    if (ingredient.prep) text += ` \u2013 ${ingredient.prep}`;
    return text;
  }

  // ---------- scaling a recipe to the portions being cooked (same rules as cookbook_core.py) ----------
  function nearest(value, step) {
    return Math.floor(value / step + 0.5) * step;
  }
  function cookingQuantity(qty, unit, factor) {
    if (qty === null || qty === undefined || Math.abs(factor - 1) < 1e-9) return qty;
    const value = qty * factor;
    if (["sprig", "pinch", "pack", "bunch", "slice"].includes(unit)) return Math.max(1, Math.ceil(value - 1e-9));
    if (!unit || unit === "tin") return Math.max(0.5, nearest(value, value >= 3 ? 1 : 0.5));
    if (unit === "tsp" || unit === "tbsp") return value >= 0.25 ? nearest(value, 0.25) : Math.max(0.125, nearest(value, 0.125));
    if (unit === "g" || unit === "ml") return value >= 50 ? nearest(value, 5) : Math.max(1, nearest(value, 1));
    return Math.round(value * 100) / 100;
  }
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
  function searchTerms(query) {
    return query.toLowerCase().replace(/,/g, " ").split(/\s+/).filter(Boolean);
  }
  function termForms(term) {
    const forms = [term];
    if (term.endsWith("ies") && term.length > 4) forms.push(term.slice(0, -3) + "y", term.slice(0, -2));
    else if (term.endsWith("es") && term.length > 4) forms.push(term.slice(0, -2));
    if (term.endsWith("s") && term.length > 3) forms.push(term.slice(0, -1));
    return forms;
  }
  function contains(text, term) {
    const lower = (text || "").toLowerCase();
    return termForms(term).some((form) => lower.includes(form));
  }
  function recipeMatches(recipe, query) {
    const terms = searchTerms(query);
    if (!terms.length) return true;
    const texts = [recipe.name, (recipe.tags || []).join(" ")].concat((recipe.ingredients || []).map((i) => i.name));
    return terms.every((term) => texts.some((text) => contains(text, term)));
  }
  function matchingIngredients(recipe, query) {
    const terms = searchTerms(query);
    return (recipe.ingredients || []).filter((i) => terms.some((t) => contains(i.name, t))).map((i) => i.name);
  }

  // ---------- reading the data ----------
  function mealKey(meal) {
    return meal.id || `${meal.date}|${meal.recipe_id}|${meal.cook !== false}`;
  }
  // A plan entry for a day with no cooking: it has no recipe and nothing to buy.
  function isEatingOut(meal) {
    return meal.recipe_id === "eating-out";
  }
  function planFor(plans, weekStart) {
    return ((plans && plans.plans) || []).find((p) => p.week_start === weekStart) || null;
  }
  function listFor(shopping, weekStart) {
    return ((shopping && shopping.lists) || []).find((l) => l.week_start === weekStart) || null;
  }
  function savedPortions(meal) {
    if (meal.cook === false) return 0;
    const eating = meal.eating !== undefined ? meal.eating : meal.servings;
    return Math.max(0, (meal.servings || 0) - (eating || 0));
  }
  function leftoversFrom(plan, meal) {
    if (!meal.id || meal.cook === false) return [];
    return plan.meals.filter((m) => m.cook === false && m.from_id === meal.id);
  }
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
  const FILE_FOR = { tick: "shopping", add: "shopping", done: "plans", move: "plans", rate: "ratings" };

  function daysBetween(from, to) {
    return Math.round((parseDate(to) - parseDate(from)) / 86400000);
  }

  // Where a meal could move to this week, and what would happen to its leftovers.
  function moveChoices(plan, meal) {
    const week = plan.week_start;
    const last = addDays(week, 6);
    const choices = [];
    for (let n = 0; n < 7; n++) {
      const day = addDays(week, n);
      const choice = { date: day, current: day === meal.date, allowed: true, note: "" };
      if (meal.cook === false) {
        if (meal.from_date && day <= meal.from_date) {
          choice.allowed = false;
          choice.note = "before it's cooked";
        }
      } else {
        const offset = daysBetween(meal.date, day);
        const clipped = leftoversFrom(plan, meal).some((m) => addDays(m.date, offset) > last);
        if (clipped) choice.note = "leftovers would stop at Sunday";
      }
      choices.push(choice);
    }
    return choices;
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function applyOp(fileData, op) {
    const data = clone(fileData);
    if (op.type === "tick") {
      const list = listFor(data, op.week);
      if (list) {
        const item = list.items.find((i) => i.section === op.section && i.text.toLowerCase() === op.text.toLowerCase());
        if (item) item.checked = op.checked;
      }
    } else if (op.type === "add") {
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
      const plan = planFor(data, op.week);
      if (plan) {
        const meal = plan.meals.find((m) => mealKey(m) === op.key);
        if (meal) meal.done = op.done;
      }
    } else if (op.type === "move") {
      const plan = planFor(data, op.week);
      const meal = plan && plan.meals.find((m) => mealKey(m) === op.key);
      if (meal && op.date !== meal.date) {
        const last = addDays(plan.week_start, 6);
        const target = op.date < plan.week_start ? plan.week_start : op.date > last ? last : op.date;
        if (meal.cook === false) {
          if (!meal.from_date || target > meal.from_date) meal.date = target;
        } else {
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
      data.ratings = data.ratings || [];
      if (!data.ratings.some((r) => r.id && r.id === op.entry.id)) data.ratings.push(clone(op.entry));
    } else {
      throw new Error("Unknown change: " + op.type);
    }
    return data;
  }

  function applyOps(fileData, ops) {
    return ops.reduce((data, op) => applyOp(data, op), fileData);
  }

  function newId() {
    return Math.random().toString(16).slice(2, 10);
  }

  // ---------- base64 that copes with £, é and emoji ----------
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
  function toJson(data) {
    return JSON.stringify(data, null, 2) + "\n";
  }

  const api = {
    SECTIONS, DAY_NAMES, FILE_FOR,
    isoDate, parseDate, mondayOf, addDays, dayName, shortDate,
    formatNumber, ingredientText, recipeIngredient, cookingQuantity, scaleIngredient, mealCookServings,
    searchTerms, recipeMatches, matchingIngredients,
    mealKey, isEatingOut, planFor, listFor, savedPortions, leftoversFrom, ratingSummary, sortItems, moveChoices, daysBetween,
    applyOp, applyOps, newId, encodeBase64, decodeBase64, toJson,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Logic = api;
})(typeof self !== "undefined" ? self : this);
