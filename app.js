/* Cookbook phone app: screens and syncing with the Cookbook repo on GitHub. */
(function () {
  "use strict";
  const L = window.Logic;

  // ======================================================================
  // Stored on this phone only (browser storage)
  // ======================================================================
  const KEYS = { config: "cookbook.config", base: "cookbook.base", queue: "cookbook.queue", prefs: "cookbook.prefs" };
  const FILES = ["recipes", "plans", "shopping", "ratings"];
  const EMPTY = { recipes: { recipes: [] }, plans: { plans: [] }, shopping: { lists: [] }, ratings: { ratings: [] } };

  function load(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  }
  function store(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      /* storage full or blocked: the app still works for this visit */
    }
  }

  const state = {
    config: load(KEYS.config, { token: "", owner: "DootPea", repo: "Cookbook", branch: "main" }),
    // base = the files as last read from (or saved to) GitHub, with their version ids (sha)
    base: load(KEYS.base, { files: null, shas: {}, syncedAt: null }),
    queue: load(KEYS.queue, []), // changes made here that GitHub hasn't got yet
    prefs: load(KEYS.prefs, { hideTicked: false }),
    view: "plan",
    recipeId: null,
    cooking: false, // Cooking Mode: keep the screen on while a recipe is open
    portions: null, // portions the open recipe is shown for; null = as written
    rateFor: null,
    week: L.isoDate(L.mondayOf(new Date())),
    search: "",
    sheet: null, // the meal whose "move" panel is open
    busy: false,
    error: null,
  };
  if (!state.base.files) state.base.files = JSON.parse(JSON.stringify(EMPTY));
  for (const name of FILES) if (!state.base.files[name]) state.base.files[name] = JSON.parse(JSON.stringify(EMPTY[name]));

  function saveBase() { store(KEYS.base, state.base); }
  function saveQueue() { store(KEYS.queue, state.queue); }

  // What the screens show: GitHub's copy plus any changes still waiting to sync.
  function current(name) {
    const ops = state.queue.filter((op) => L.FILE_FOR[op.type] === name);
    return ops.length ? L.applyOps(state.base.files[name], ops) : state.base.files[name];
  }

  // ======================================================================
  // GitHub
  // ======================================================================
  class SyncError extends Error {
    constructor(message, kind) {
      super(message);
      this.kind = kind; // "offline", "auth", "notfound", "conflict", "other"
    }
  }

  async function github(path, options) {
    const cfg = state.config;
    if (!cfg.token) throw new SyncError("Add your GitHub token in Settings.", "auth");
    const url = `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${path}`;
    let response;
    try {
      response = await fetch(options && options.method === "PUT" ? url : `${url}?ref=${encodeURIComponent(cfg.branch)}`, {
        method: (options && options.method) || "GET",
        headers: Object.assign({
          Authorization: `Bearer ${cfg.token}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
        }, options && options.body ? { "Content-Type": "application/json" } : {}),
        body: options && options.body,
        cache: "no-store",
      });
    } catch (e) {
      throw new SyncError("No connection. Your changes are saved on this phone and will sync later.", "offline");
    }
    if (response.status === 401) throw new SyncError("GitHub didn't accept the token. Check it in Settings.", "auth");
    if (response.status === 403) throw new SyncError("The token can't access this repo. Check its permissions in Settings.", "auth");
    return response;
  }

  async function getFile(name) {
    const response = await github(`data/${name}.json`);
    if (response.status === 404) {
      const repoCheck = await github("data");
      if (repoCheck.status === 404) throw new SyncError("Couldn't find the Cookbook repo. Check the details in Settings.", "notfound");
      return { data: JSON.parse(JSON.stringify(EMPTY[name])), sha: null };
    }
    if (!response.ok) throw new SyncError(`GitHub said ${response.status} while reading ${name}.`, "other");
    const json = await response.json();
    return { data: JSON.parse(L.decodeBase64(json.content)), sha: json.sha };
  }

  async function putFile(name, data, sha) {
    const body = { message: `Phone app: update ${name}`, content: L.encodeBase64(L.toJson(data)), branch: state.config.branch };
    if (sha) body.sha = sha;
    const response = await github(`data/${name}.json`, { method: "PUT", body: JSON.stringify(body) });
    if (response.status === 409 || response.status === 422) return { conflict: true };
    if (!response.ok) throw new SyncError(`GitHub said ${response.status} while saving ${name}.`, "other");
    const json = await response.json();
    return { sha: json.content.sha };
  }

  // Send waiting changes. Each file is re-read first and the changes re-applied on top,
  // so anything changed on the desktop or by Claude in the meantime is kept.
  let flushing = null;
  function flush() {
    if (!flushing) flushing = doFlush().finally(() => { flushing = null; });
    return flushing;
  }
  async function doFlush() {
    for (const name of ["shopping", "plans", "ratings"]) {
      for (let attempt = 0; ; attempt++) {
        const ops = state.queue.filter((op) => L.FILE_FOR[op.type] === name);
        if (!ops.length) break;
        const latest = await getFile(name);
        const updated = L.applyOps(latest.data, ops);
        const result = await putFile(name, updated, latest.sha);
        if (result.conflict) {
          if (attempt >= 3) throw new SyncError("Couldn't save because the file kept changing. Try Sync again.", "conflict");
          continue; // someone else saved in between: read again and re-apply
        }
        const sent = new Set(ops.map((op) => op.id));
        state.queue = state.queue.filter((op) => !sent.has(op.id));
        state.base.files[name] = updated;
        state.base.shas[name] = result.sha;
        saveQueue();
        saveBase();
        break;
      }
    }
  }

  async function sync(options) {
    if (!state.config.token) {
      render();
      return;
    }
    state.busy = true;
    renderStatus();
    try {
      await flush();
      if (!(options && options.sendOnly)) {
        const results = await Promise.all(FILES.map((name) => getFile(name)));
        FILES.forEach((name, i) => {
          state.base.files[name] = results[i].data;
          state.base.shas[name] = results[i].sha;
        });
        state.base.syncedAt = new Date().toISOString();
        saveBase();
      }
      state.error = null;
    } catch (e) {
      state.error = e instanceof SyncError ? e : new SyncError(String(e.message || e), "other");
    } finally {
      state.busy = false;
      if (state.view === "rate" && rateTouched) renderStatus(); // don't wipe a rating that's being written
      else render();
    }
  }

  let rateTouched = false;
  function change(op) {
    op.id = L.newId();
    state.queue.push(op);
    saveQueue();
    render();
    if (state.config.token) sync({ sendOnly: true });
  }

  // ======================================================================
  // Small helpers for the screens
  // ======================================================================
  const canStayAwake = "wakeLock" in navigator;
  const app = document.getElementById("app");
  const statusEl = document.getElementById("status");
  const toastEl = document.getElementById("toast");

  function esc(text) {
    return String(text === undefined || text === null ? "" : text)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function stars(n) {
    const half = Math.round((n || 0) * 2) / 2; // draw to the nearest half star
    return `<span class="stars" role="img" aria-label="${half} out of 5 stars" style="--fill:${half * 20}%">${"\u2605".repeat(5)}</span>`;
  }
  function recipeById(id) {
    return current("recipes").recipes.find((r) => r.id === id) || null;
  }
  function recipeName(id) {
    const r = recipeById(id);
    return r ? r.name : "(recipe not found)";
  }
  let toastTimer = null;
  function toast(text) {
    toastEl.textContent = text;
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("show"), 2200);
  }
  function weekNav() {
    const end = L.addDays(state.week, 6);
    const thisWeek = L.isoDate(L.mondayOf(new Date()));
    return `<div class="weeknav">
      <button class="icon" data-action="week" data-step="-1" aria-label="Previous week">\u2039</button>
      <div class="weeklabel"><strong>${esc(L.shortDate(state.week))} \u2013 ${esc(L.shortDate(end))}</strong>
        ${state.week === thisWeek ? '<span class="muted">This week</span>'
          : '<button class="link" data-action="thisweek">Back to this week</button>'}</div>
      <button class="icon" data-action="week" data-step="1" aria-label="Next week">\u203a</button>
    </div>`;
  }

  // ======================================================================
  // Screens
  // ======================================================================
  function renderSetup() {
    return `<section class="card setup">
      <h2>Connect to your Cookbook</h2>
      <p>This app reads and saves the same recipes, plans, shopping lists and ratings as your desktop app,
      using your Cookbook repo on GitHub. It needs a GitHub access token, stored only on this phone.</p>
      <button class="primary" data-action="go" data-view="settings">Set up now</button>
    </section>`;
  }

  function renderPlan() {
    const plan = L.planFor(current("plans"), state.week);
    const today = L.isoDate(new Date());
    let html = weekNav();
    if (!plan || !plan.meals.length) {
      return html + `<p class="empty">No meals planned for this week yet. Plan them in the desktop app or ask Claude.</p>`;
    }
    const toDo = plan.meals.filter((m) => !L.isEatingOut(m));
    const done = toDo.filter((m) => m.done).length;
    if (toDo.length) html += `<p class="muted progress">${done} of ${toDo.length} done</p>`;
    for (let n = 0; n < 7; n++) {
      const day = L.addDays(state.week, n);
      const meals = plan.meals
        .filter((m) => m.date === day)
        .sort((a, b) => (a.cook === false) - (b.cook === false));
      html += `<h3 class="day${day === today ? " today" : ""}">${esc(L.DAY_NAMES[n])} <span>${esc(L.shortDate(day))}</span>${day === today ? ' <em>Today</em>' : ""}</h3>`;
      if (!meals.length) {
        html += `<p class="nothing">Nothing planned</p>`;
        continue;
      }
      for (const meal of meals) {
        if (L.isEatingOut(meal)) {
          html += `<div class="meal"><div class="mealbody"><span class="name">Eating out</span></div></div>`;
          continue;
        }
        const recipe = recipeById(meal.recipe_id);
        const bits = [];
        let extra = "";
        if (meal.cook === false) {
          bits.push(`Leftovers${meal.from_date ? " from " + esc(L.dayName(meal.from_date).slice(0, 3)) : ""}`);
          bits.push(`serving ${esc(meal.servings)}`);
        } else {
          const serving = meal.eating !== undefined ? meal.eating : meal.servings;
          bits.push(`Cook ${esc(meal.servings)}`, `serving ${esc(serving)}`);
          const saved = L.savedPortions(meal);
          if (saved) {
            const days = L.leftoversFrom(plan, meal).sort((a, b) => (a.date < b.date ? -1 : 1))
              .map((m) => `${L.dayName(m.date).slice(0, 3)} ${m.servings}`);
            extra = `Saves ${saved}${days.length ? ": " + esc(days.join(", ")) : ""}`;
          }
        }
        if (recipe && recipe.kcal_per_portion) bits.push(`~${recipe.kcal_per_portion} kcal`);
        html += `<div class="meal${meal.done ? " done" : ""}${meal.cook === false ? " leftover" : ""}">
          <button class="check" data-action="done" data-key="${esc(L.mealKey(meal))}" aria-pressed="${!!meal.done}"
            aria-label="${meal.done ? "Mark not done" : "Mark done"}"><span class="box">${meal.done ? "\u2713" : ""}</span></button>
          <button class="mealbody" data-action="recipe" data-id="${esc(meal.recipe_id)}" data-portions="${esc(L.mealCookServings(plan, meal) || "")}">
            <span class="name">${esc(recipeName(meal.recipe_id))}</span>
            <span class="meta">${bits.join(" \u00b7 ")}</span>
            ${extra ? `<span class="meta">${extra}</span>` : ""}
          </button>
          <button class="more" data-action="sheet" data-key="${esc(L.mealKey(meal))}"
            aria-label="Move ${esc(recipeName(meal.recipe_id))} to another day">\u22ee</button>
        </div>`;
      }
    }
    return html;
  }

  function renderShopping() {
    const list = L.listFor(current("shopping"), state.week);
    const items = list ? L.sortItems(list.items) : [];
    let html = weekNav();
    const ticked = items.filter((i) => i.checked).length;
    html += `<details class="card add"><summary>Add an item</summary>
      <form data-form="add">
        <input name="text" placeholder="e.g. Batteries" autocomplete="off" required>
        <select name="section">${L.SECTIONS.map((s) => `<option${s === "Other" ? " selected" : ""}>${esc(s)}</option>`).join("")}</select>
        <button class="primary" type="submit">Add</button>
      </form></details>`;
    if (!items.length) {
      return html + `<p class="empty">No shopping list for this week yet. Build one in the desktop app
        (Shopping list \u2192 Update from meal plan), or add items above.</p>`;
    }
    html += `<div class="listbar"><span class="muted">${ticked} of ${items.length} ticked</span>
      <label class="toggle"><input type="checkbox" data-action="hideticked" ${state.prefs.hideTicked ? "checked" : ""}> Hide ticked</label></div>`;
    let section = null;
    for (const item of items) {
      if (state.prefs.hideTicked && item.checked) continue;
      if (item.section !== section) {
        if (section !== null) html += `</ul>`;
        section = item.section;
        html += `<h3 class="section">${esc(section)}</h3><ul class="items">`;
      }
      html += `<li><button class="item${item.checked ? " ticked" : ""}" data-action="tick"
        data-section="${esc(item.section)}" data-text="${esc(item.text)}" aria-pressed="${!!item.checked}">
        <span class="box">${item.checked ? "\u2713" : ""}</span><span>${esc(item.text)}</span></button></li>`;
    }
    if (section !== null) html += `</ul>`;
    if (state.prefs.hideTicked && ticked === items.length) html += `<p class="empty">Everything's ticked off. \u{1F389}</p>`;
    return html;
  }

  function recipeListHtml() {
    const summary = L.ratingSummary(current("ratings"));
    const recipes = current("recipes").recipes
      .filter((r) => L.recipeMatches(r, state.search))
      .sort((a, b) => a.name.localeCompare(b.name));
    if (!recipes.length) return `<p class="empty">No recipes match "${esc(state.search)}".</p>`;
    return recipes.map((r) => {
      const found = state.search ? L.matchingIngredients(r, state.search) : [];
      const rating = summary[r.id];
      const meta = [];
      if (r.kcal_per_portion) meta.push(`~${r.kcal_per_portion} kcal`);
      if (rating) meta.push(`${stars(rating.average)} ${L.formatNumber(Math.round(rating.average * 10) / 10)} (${rating.count})`);
      return `<button class="recipe" data-action="recipe" data-id="${esc(r.id)}">
        <span class="name">${esc(r.name)}</span>
        ${meta.length ? `<span class="meta">${meta.join(" \u00b7 ")}</span>` : ""}
        ${found.length ? `<span class="meta found">Has: ${esc(found.join(", "))}</span>` : ""}
      </button>`;
    }).join("");
  }

  function renderRecipes() {
    return `<input class="search" type="search" placeholder="Search recipes or ingredients" value="${esc(state.search)}"
      data-input="search" aria-label="Search recipes or ingredients">
      <div id="recipe-list">${recipeListHtml()}</div>`;
  }

  function renderRecipe() {
    const r = recipeById(state.recipeId);
    if (!r) return `<button class="back" data-action="go" data-view="recipes">\u2039 Recipes</button><p class="empty">Recipe not found.</p>`;
    const serves = r.serves || 1;
    const portions = state.portions || serves;
    const factor = portions / serves;
    const meta = [];
    if (r.prep_min) meta.push(`Prep ${esc(r.prep_min)} min`);
    if (r.cook_min) meta.push(`Cook ${esc(r.cook_min)} min`);
    if (r.kcal_per_portion) meta.push(`~${esc(r.kcal_per_portion)} kcal per portion${r.kcal_note ? ` (${esc(r.kcal_note)})` : ""}`);
    const ratings = current("ratings").ratings.filter((x) => x.recipe_id === r.id)
      .sort((a, b) => (a.date < b.date ? 1 : -1));
    const summary = L.ratingSummary(current("ratings"))[r.id];
    let html = `<button class="back" data-action="go" data-view="${esc(state.backTo || "recipes")}">\u2039 Back</button>
      <article class="recipeview">
      <h2>${esc(r.name)}</h2>
      <p class="chips">${meta.map((m) => `<span>${m}</span>`).join("")}</p>
      ${canStayAwake ? `<label class="cooking${state.cooking ? " on" : ""}">
        <span><strong>Cooking Mode</strong><small>${state.cooking ? "Screen will stay on" : "Keep the screen on"}</small></span>
        <input type="checkbox" role="switch" data-action="cooking"${state.cooking ? " checked" : ""}></label>` : ""}
      <div class="portions"><span>Portions</span>
        <button data-action="portions" data-step="-1" aria-label="Fewer portions"${portions <= 1 ? " disabled" : ""}>\u2212</button>
        <strong aria-live="polite">${esc(portions)}</strong>
        <button data-action="portions" data-step="1" aria-label="More portions"${portions >= 40 ? " disabled" : ""}>+</button></div>
      <h3>Ingredients</h3><ul class="ingredients">${r.ingredients.map((i) => `<li>${esc(L.recipeIngredient(L.scaleIngredient(i, factor)))}</li>`).join("")}</ul>
      ${portions !== serves ? `<p class="muted small">Ingredients adjusted: the recipe is written for ${esc(serves)}. Pan sizes, timings and notes are for ${esc(serves)}, so adjust those by eye.</p>` : ""}
      <h3>Method</h3><ol class="method">${(r.method || []).map((s) => `<li>${esc(s)}</li>`).join("")}</ol>`;
    if (r.wine) html += `<h3>Wine match</h3><p>${esc(r.wine)}</p>`;
    if (r.notes) html += `<h3>Notes</h3><p>${esc(r.notes)}</p>`;
    if (r.sources && r.sources.length) {
      html += `<h3>Source${r.sources.length > 1 ? "s" : ""}</h3><ul class="sources">${r.sources
        .map((s) => `<li><a href="${esc(s)}" target="_blank" rel="noopener">${esc(s.replace(/^https?:\/\/(www\.)?/, ""))}</a></li>`).join("")}</ul>`;
    }
    html += `<h3>Ratings &amp; feedback</h3>`;
    if (!ratings.length) html += `<p class="muted">Not rated yet.</p>`;
    else {
      if (summary) html += `<p class="muted">Average ${summary.average.toFixed(1)}/5 from ${summary.count} cook(s)</p>`;
      html += ratings.map((x) => `<div class="rating"><div><strong>${esc(L.shortDate(x.date))}</strong>
        ${x.stars ? `${stars(x.stars)} ${esc(x.stars)}` : ""}
        ${x.would_cook_again === true ? '<span class="muted">would cook again</span>' : x.would_cook_again === false ? '<span class="muted">would not cook again</span>' : ""}</div>
        ${x.notes ? `<p>${esc(x.notes)}</p>` : ""}</div>`).join("");
    }
    html += `<button class="primary wide" data-action="ratethis" data-id="${esc(r.id)}">Rate this recipe</button></article>`;
    return html;
  }

  function renderRate() {
    const recipes = current("recipes").recipes.slice().sort((a, b) => a.name.localeCompare(b.name));
    const picked = state.rateFor || "";
    return `<form class="card rate" data-form="rate">
      <h2>Rate a recipe or leave feedback</h2>
      <label>Recipe<select name="recipe"><option value="">(General feedback)</option>
        ${recipes.map((r) => `<option value="${esc(r.id)}"${r.id === picked ? " selected" : ""}>${esc(r.name)}</option>`).join("")}
      </select></label>
      <label>Date cooked<input type="date" name="date" value="${L.isoDate(new Date())}" required></label>
      <div class="starpick"><span class="picklabel" id="stars-label">Stars <small>tap the left side of a star for a half, or slide</small></span>
        <div class="pickrow"><div class="pick" data-stars>
          <input type="range" name="stars" min="0.5" max="5" step="0.5" value="4" aria-labelledby="stars-label">
          ${stars(4)}</div><output>4</output></div></div>
      <label class="toggle"><input type="checkbox" name="again" checked> Would cook again</label>
      <label>Thoughts<textarea name="notes" rows="4" placeholder="What worked, what you'd change\u2026"></textarea></label>
      <button class="primary wide" type="submit">Save</button>
    </form>`;
  }

  function renderSettings() {
    const c = state.config;
    return `<form class="card settings" data-form="settings">
      <h2>Settings</h2>
      <label>GitHub token<input name="token" type="password" value="${esc(c.token)}" autocomplete="off"
        placeholder="github_pat_\u2026" spellcheck="false"></label>
      <p class="muted small">Make a <strong>fine-grained token</strong> on GitHub (Settings \u2192 Developer settings \u2192
        Personal access tokens \u2192 Fine-grained tokens) with access to <strong>only the Cookbook repo</strong> and
        <strong>Contents: Read and write</strong>. It's stored only on this phone.</p>
      <details><summary>Repo details</summary>
        <label>Owner<input name="owner" value="${esc(c.owner)}" autocapitalize="off" spellcheck="false"></label>
        <label>Repo<input name="repo" value="${esc(c.repo)}" autocapitalize="off" spellcheck="false"></label>
        <label>Branch<input name="branch" value="${esc(c.branch)}" autocapitalize="off" spellcheck="false"></label>
      </details>
      <button class="primary wide" type="submit">Save and connect</button>
      ${c.token ? '<button class="wide danger" type="button" data-action="forget">Remove token from this phone</button>' : ""}
      <p class="muted small">${state.queue.length} change(s) waiting to sync.
        ${state.base.syncedAt ? "Last synced " + esc(new Date(state.base.syncedAt).toLocaleString("en-GB")) + "." : ""}</p>
    </form>`;
  }

  function renderSheet() {
    const plan = L.planFor(current("plans"), state.week);
    const meal = plan && plan.meals.find((m) => L.mealKey(m) === state.sheet);
    if (!meal) { state.sheet = null; return ""; }
    const choices = L.moveChoices(plan, meal);
    const leftovers = L.leftoversFrom(plan, meal);
    let note = "";
    if (meal.cook === false && meal.from_date) note = `Leftovers can only go on a day after ${L.dayName(meal.from_date)}.`;
    else if (leftovers.length) note = `Its leftover day${leftovers.length > 1 ? "s move" : " moves"} with it, keeping the same gap.`;
    const kind = meal.cook === false ? "Leftovers" : `Cook ${meal.servings}`;
    return `<div class="sheet-backdrop" data-action="closesheet"></div>
      <div class="sheet" role="dialog" aria-modal="true" aria-label="Move meal">
        <div class="grab" aria-hidden="true"></div>
        <h3>${esc(recipeName(meal.recipe_id))}</h3>
        <p class="muted small">${esc(kind)} \u00b7 ${esc(L.dayName(meal.date))} ${esc(L.shortDate(meal.date))}</p>
        <p class="sheet-label">Move to</p>
        <div class="days">${choices.map((c) => {
          const label = L.dayName(c.date).slice(0, 3);
          return `<button data-action="moveto" data-date="${c.date}" class="${c.current ? "current" : ""}${c.note && c.allowed ? " warn" : ""}"
            ${c.allowed && !c.current ? "" : "disabled"} title="${esc(c.note)}">
            <span>${label}</span><strong>${esc(L.parseDate(c.date).getDate())}</strong></button>`;
        }).join("")}</div>
        ${note ? `<p class="muted small">${esc(note)}</p>` : ""}
        ${choices.some((c) => c.note && c.allowed) ? `<p class="muted small">\u26a0 Days marked with a dot would push leftovers past Sunday, so they'd stop at Sunday.</p>` : ""}
        <div class="sheet-actions">
          <button data-action="recipe" data-id="${esc(meal.recipe_id)}" data-portions="${esc(L.mealCookServings(plan, meal) || "")}">Open recipe</button>
          <button class="primary" data-action="closesheet">Close</button>
        </div>
      </div>`;
  }

  // ======================================================================
  // Drawing the page
  // ======================================================================
  function renderStatus() {
    let text, cls;
    if (!state.config.token) { text = "Set up"; cls = "warn"; }
    else if (state.busy) { text = "Syncing\u2026"; cls = ""; }
    else if (state.error && state.error.kind === "offline") { text = state.queue.length ? `Offline \u00b7 ${state.queue.length} to sync` : "Offline"; cls = "warn"; }
    else if (state.error) { text = "Sync problem"; cls = "bad"; }
    else if (state.queue.length) { text = `${state.queue.length} to sync`; cls = "warn"; }
    else { text = "Synced"; cls = "good"; }
    statusEl.textContent = text;
    statusEl.className = "status " + cls;
  }

  function render() {
    renderStatus();
    let html = "";
    if (state.error && state.error.kind !== "offline") html += `<p class="banner">${esc(state.error.message)}</p>`;
    if (!state.config.token && state.view !== "settings") html += renderSetup();
    else if (state.view === "plan") html += renderPlan();
    else if (state.view === "shopping") html += renderShopping();
    else if (state.view === "recipes") html += renderRecipes();
    else if (state.view === "recipe") html += renderRecipe();
    else if (state.view === "rate") html += renderRate();
    else if (state.view === "settings") html += renderSettings();
    if (state.sheet && state.view === "plan") html += renderSheet();
    app.innerHTML = html;
    document.body.classList.toggle("sheet-open", !!(state.sheet && state.view === "plan"));
    updateWakeLock();
    document.querySelectorAll("nav.tabs button").forEach((b) => {
      const active = b.dataset.view === state.view || (state.view === "recipe" && b.dataset.view === "recipes");
      b.classList.toggle("active", active);
      b.setAttribute("aria-current", active ? "page" : "false");
    });
  }

  function go(view) {
    rateTouched = false;
    state.view = view;
    window.scrollTo(0, 0);
    render();
  }

  // ======================================================================
  // Cooking Mode: ask the phone not to sleep while a recipe is on screen
  // ======================================================================
  let wakeLock = null;
  let wakeBusy = false;
  async function updateWakeLock() {
    if (!canStayAwake || wakeBusy) return; // a running call re-checks when it finishes
    const wanted = () => state.cooking && state.view === "recipe" && document.visibilityState === "visible";
    wakeBusy = true;
    try {
      while (wanted() !== !!wakeLock) {
        if (wakeLock) {
          const lock = wakeLock;
          wakeLock = null;
          await lock.release();
        } else {
          const lock = await navigator.wakeLock.request("screen");
          wakeLock = lock;
          // The phone drops the lock itself when you leave the app; it's asked for again when you're back.
          lock.addEventListener("release", () => { if (wakeLock === lock) { wakeLock = null; updateWakeLock(); } });
        }
      }
    } catch (e) {
      wakeLock = null;
      if (wanted()) {
        state.cooking = false;
        render();
        toast("Your phone wouldn't keep the screen on. Is battery saver on?");
      }
    } finally {
      wakeBusy = false;
    }
  }

  // ======================================================================
  // Taps, typing and forms
  // ======================================================================
  document.addEventListener("click", (event) => {
    const el = event.target.closest("[data-action]");
    if (!el) return;
    const a = el.dataset.action;
    if (a === "go") {
      if (el.dataset.view === "rate") state.rateFor = null;
      go(el.dataset.view);
    } else if (a === "sync") sync();
    else if (a === "week") { state.week = L.addDays(state.week, 7 * Number(el.dataset.step)); render(); }
    else if (a === "thisweek") { state.week = L.isoDate(L.mondayOf(new Date())); render(); }
    else if (a === "sheet") { state.sheet = el.dataset.key; render(); }
    else if (a === "closesheet") { state.sheet = null; render(); }
    else if (a === "moveto") {
      const key = state.sheet;
      state.sheet = null;
      if (key && !el.disabled) {
        change({ type: "move", week: state.week, key, date: el.dataset.date });
        toast(`Moved to ${L.dayName(el.dataset.date)}`);
      } else render();
    }
    else if (a === "portions") {
      const r = recipeById(state.recipeId);
      if (r) { state.portions = Math.min(40, Math.max(1, (state.portions || r.serves || 1) + Number(el.dataset.step))); render(); }
    }
    else if (a === "recipe") { state.sheet = null; state.recipeId = el.dataset.id; state.portions = Number(el.dataset.portions) || null; state.backTo = state.view === "recipe" ? state.backTo : state.view; go("recipe"); }
    else if (a === "done") {
      const plan = L.planFor(current("plans"), state.week);
      const meal = plan && plan.meals.find((m) => L.mealKey(m) === el.dataset.key);
      if (meal) change({ type: "done", week: state.week, key: el.dataset.key, done: !meal.done });
    } else if (a === "tick") {
      const list = L.listFor(current("shopping"), state.week);
      const item = list && list.items.find((i) => i.section === el.dataset.section && i.text === el.dataset.text);
      if (item) change({ type: "tick", week: state.week, section: item.section, text: item.text, checked: !item.checked });
    } else if (a === "ratethis") { state.rateFor = el.dataset.id; go("rate"); }
    else if (a === "forget") {
      if (confirm("Remove the GitHub token from this phone? Changes not yet synced stay saved here.")) {
        state.config.token = "";
        store(KEYS.config, state.config);
        render();
      }
    }
  });

  document.addEventListener("change", (event) => {
    if (event.target.dataset.action === "cooking") {
      state.cooking = event.target.checked;
      render();
    }
    if (event.target.dataset.action === "hideticked") {
      state.prefs.hideTicked = event.target.checked;
      store(KEYS.prefs, state.prefs);
      render();
    }
  });

  // Star picker: tap or slide. The left 40% of a star gives a half, the rest the whole star.
  function pickStars(row, clientX) {
    const box = row.querySelector(".stars").getBoundingClientRect();
    const at = Math.min(4.999, Math.max(0, ((clientX - box.left) / box.width) * 5));
    const value = Math.floor(at) + (at % 1 < 0.4 ? 0.5 : 1);
    const input = row.querySelector("input");
    if (Number(input.value) !== value) {
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }
  document.addEventListener("pointerdown", (event) => {
    const row = event.target.closest("[data-stars]");
    if (!row || event.button) return;
    row.setPointerCapture(event.pointerId);
    pickStars(row, event.clientX);
  });
  document.addEventListener("pointermove", (event) => {
    const row = event.target.closest && event.target.closest("[data-stars]");
    if (row && row.hasPointerCapture(event.pointerId)) pickStars(row, event.clientX);
  });

  document.addEventListener("input", (event) => {
    if (event.target.closest("form[data-form=rate]")) rateTouched = true;
    if (event.target.name === "stars") {
      const row = event.target.closest(".pickrow");
      row.querySelector(".stars").outerHTML = stars(Number(event.target.value));
      row.querySelector("output").textContent = event.target.value;
    }
    if (event.target.dataset.input === "search") {
      state.search = event.target.value;
      const box = document.getElementById("recipe-list");
      if (box) box.innerHTML = recipeListHtml(); // keep the keyboard open: only redraw the list
    }
  });

  document.addEventListener("submit", (event) => {
    const form = event.target.closest("form[data-form]");
    if (!form) return;
    event.preventDefault();
    const data = new FormData(form);
    if (form.dataset.form === "add") {
      const text = String(data.get("text") || "").trim();
      if (!text) return;
      change({ type: "add", week: state.week, section: String(data.get("section")), text });
      toast(`Added ${text}`);
    } else if (form.dataset.form === "rate") {
      const recipeId = String(data.get("recipe") || "") || null;
      change({
        type: "rate",
        entry: {
          id: L.newId(),
          date: String(data.get("date")),
          recipe_id: recipeId,
          stars: recipeId ? Number(data.get("stars")) : null,
          would_cook_again: recipeId ? data.get("again") === "on" : null,
          notes: String(data.get("notes") || "").trim(),
        },
      });
      toast("Saved");
      if (recipeId) { state.recipeId = recipeId; state.portions = null; state.backTo = "recipes"; go("recipe"); }
      else go("plan");
    } else if (form.dataset.form === "settings") {
      state.config = {
        token: String(data.get("token") || "").trim(),
        owner: String(data.get("owner") || "").trim() || "DootPea",
        repo: String(data.get("repo") || "").trim() || "Cookbook",
        branch: String(data.get("branch") || "").trim() || "main",
      };
      store(KEYS.config, state.config);
      state.error = null;
      sync().then(() => {
        if (!state.error) { toast("Connected"); go("plan"); }
      });
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && state.sheet) { state.sheet = null; render(); }
  });

  // Sync when the app comes back to the front, and when the connection returns.
  document.addEventListener("visibilitychange", () => {
    updateWakeLock();
    if (document.visibilityState === "visible" && state.config.token) sync();
  });
  window.addEventListener("online", () => { if (state.config.token) sync(); });

  // For the automated tests.
  window.CookbookApp = { state, sync, flush, current };

  if ("serviceWorker" in navigator && location.protocol === "https:") {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }

  render();
  if (state.config.token) sync();
})();
