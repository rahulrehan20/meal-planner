function buildSuggestionModel(assignments, today) {
  const model = new Map();
  const todayMs = Date.parse(today);
  for (const key of Object.keys(assignments)) {
    const [date, type] = key.split(":");
    if (date > today) continue;
    const dateMs = Date.parse(date);
    const weekday = new Date(dateMs).getUTCDay();
    const ageDays = (todayMs - dateMs) / 86400000;
    const weight = 2 ** (-ageDays / 90);
    if (!model.has(type)) model.set(type, new Map());
    const dishes = model.get(type);
    const ids = getAssignedMealIds(key, assignments);
    for (const id of ids) {
      const stats = dishes.get(id) ?? { count: 0, frequency: 0, weekdays: Array(7).fill(0), pairs: new Map() };
      stats.count++;
      stats.frequency += weight;
      stats.weekdays[weekday] += weight;
      for (const other of ids) {
        if (id !== other) stats.pairs.set(other, (stats.pairs.get(other) ?? 0) + 1);
      }
      dishes.set(id, stats);
    }
  }
  return model;
}

// Require repeated co-occurrence and discount pairs involving a ubiquitous staple.
function mealPairStrength(dishes, id, other) {
  const a = dishes.get(id);
  const b = dishes.get(other);
  const together = a?.pairs.get(other) ?? 0;
  if (together < 2 || together / Math.min(a.count, b.count) < 0.6) return 0;
  return together / Math.sqrt(a.count * b.count);
}

function dishesInSuggestionWindow(slotKey, assignments) {
  const target = new Date(slotKey.slice(0, 10) + "T12:00:00");
  const monday = startOfWeek(target);
  const threeDaysBefore = addDays(target, -3);
  const firstDay = threeDaysBefore < monday ? threeDaysBefore : monday;
  const nextMonday = addDays(monday, 7);
  const planned = new Set();
  for (let day = firstDay; day < nextMonday; day = addDays(day, 1)) {
    const date = toDateKey(day);
    for (const type of MEAL_TYPES) {
      const key = date + ":" + type.toLowerCase();
      for (const id of getAssignedMealIds(key, assignments)) planned.add(id);
    }
  }
  return planned;
}

function setupMealSuggestions() {
  const panel = document.querySelector("#mealSuggestion");
  const heading = panel.querySelector("#suggestionHeading");
  const choices = panel.querySelector("#suggestionChoices");
  const actions = panel.querySelector(".suggestion-actions");
  const accept = panel.querySelector("#acceptSuggestion");
  const skip = panel.querySelector("#skipSuggestion");
  const storageKey = "meal-planner.suggestion-feedback.v1";
  const rounds = new Map();
  let feedback = [];
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey));
    if (Array.isArray(stored)) feedback = stored.filter(entry => entry && Array.isArray(entry.ids)
      && Number.isFinite(entry.time) && [1, -1].includes(entry.vote)).slice(-120);
  } catch { /* History-based suggestions also work without browser storage. */ }

  let model, modelRevision, modelDay;
  let anchor = null;
  let offered = [];
  let busy = false;
  let openTimer, closeTimer;

  function canSuggest(cell) {
    return cell && getAssignedMealIds(cell.dataset.key).length < 2;
  }

  function roundFor(key) {
    const contents = JSON.stringify(getAssignedMealIds(key));
    let round = rounds.get(key);
    if (!round || round.contents !== contents) {
      round = { contents, passes: 0, skipped: new Set() };
      rounds.set(key, round);
    }
    return round;
  }

  function remember(key, ids, vote) {
    const [date, type] = key.split(":");
    feedback.push({ type, weekday: new Date(date).getUTCDay(), ids, vote, time: Date.now() });
    feedback = feedback.slice(-120);
    try { localStorage.setItem(storageKey, JSON.stringify(feedback)); } catch { /* Use this session only. */ }
  }

  function recommend(key, round) {
    const assigned = getAssignedMealIds(key);
    const room = MAX_DISHES_PER_SLOT - assigned.length;
    if (room <= 0 || round.passes >= 5) return [];
    if (modelRevision !== state.revision || modelDay !== state.calendarDay) {
      model = buildSuggestionModel(state.assignments, state.calendarDay);
      modelRevision = state.revision;
      modelDay = state.calendarDay;
    }
    const [date, type] = key.split(":");
    const dishes = model.get(type);
    if (!dishes) return [];
    const weekday = new Date(date).getUTCDay();
    const preference = new Map();
    const now = Date.now();
    for (const entry of feedback) {
      if (entry.type !== type) continue;
      const weight = (entry.weekday === weekday ? 1 : 0.35) * 2 ** (-(now - entry.time) / (30 * 86400000));
      for (const id of entry.ids) preference.set(id, (preference.get(id) ?? 0) + entry.vote * weight);
    }
    const candidates = [];
    const planned = dishesInSuggestionWindow(key, state.assignments);
    for (const meal of state.meals) {
      const stats = dishes.get(meal.id);
      if (!stats || planned.has(meal.id) || round.skipped.has(meal.id)) continue;
      const affinity = Math.max(0, ...assigned.map(id => mealPairStrength(dishes, meal.id, id)));
      const adjustment = Math.max(-3, Math.min(3, preference.get(meal.id) ?? 0));
      const score = (stats.frequency + 3 * stats.weekdays[weekday]) * (1 + 3 * affinity) * 1.35 ** adjustment;
      candidates.push({ meal, score });
    }
    candidates.sort((a, b) => b.score - a.score || a.meal.name.localeCompare(b.meal.name));
    if (!candidates.length) return [];
    const first = candidates[0].meal;
    if (room === 1) return [first];
    let partner, best = 0;
    for (const candidate of candidates.slice(1)) {
      const strength = mealPairStrength(dishes, first.id, candidate.meal.id);
      const score = strength * Math.sqrt(candidate.score / candidates[0].score);
      if (score > best) {
        best = score;
        partner = candidate.meal;
      }
    }
    return partner ? [first, partner] : [first];
  }

  function position() {
    const rect = anchor.getBoundingClientRect();
    const center = rect.left + (rect.width - panel.offsetWidth) / 2;
    const left = Math.max(8, Math.min(center, innerWidth - panel.offsetWidth - 8));
    const top = rect.bottom + panel.offsetHeight <= innerHeight - 8 ? rect.bottom : rect.top - panel.offsetHeight;
    panel.style.left = left + "px";
    panel.style.top = Math.max(8, top) + "px";
  }

  function show(cell) {
    if (busy || state.saving || !state.revision || !cell.isConnected || editDialogs.some(dialog => dialog.open)) return;
    anchor = cell;
    setSaveError(panel);
    const key = cell.dataset.key;
    offered = recommend(key, roundFor(key));
    heading.textContent = offered.length ? "Suggested:" : "No suggestions";
    choices.replaceChildren();
    for (const meal of offered) {
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.value = meal.id;
      input.checked = true;
      label.append(input, document.createTextNode(meal.name));
      choices.append(label);
    }
    actions.hidden = !offered.length;
    accept.disabled = skip.disabled = false;
    panel.hidden = false;
    position();
  }

  function hide() {
    clearTimeout(openTimer);
    clearTimeout(closeTimer);
    anchor = null;
    panel.hidden = true;
  }

  function leave() {
    clearTimeout(openTimer);
    clearTimeout(closeTimer);
    closeTimer = setTimeout(hide, 170);
  }

  plannerGrid.addEventListener("pointerover", event => {
    if (event.pointerType !== "mouse" || event.buttons || busy) return;
    const cell = event.target.closest(".planner-cell");
    if (!cell || cell.contains(event.relatedTarget)) return;
    clearTimeout(closeTimer);
    clearTimeout(openTimer);
    if (cell !== anchor) {
      hide();
      if (!canSuggest(cell)) return;
      openTimer = setTimeout(() => { if (cell.matches(":hover")) show(cell); }, 300);
    }
  });
  plannerGrid.addEventListener("pointerout", event => {
    const cell = event.target.closest(".planner-cell");
    if (event.pointerType === "mouse" && cell && !cell.contains(event.relatedTarget)) leave();
  });
  panel.addEventListener("pointerenter", () => { clearTimeout(closeTimer); clearTimeout(openTimer); });
  panel.addEventListener("pointerleave", leave);
  document.addEventListener("pointerdown", event => {
    if (!panel.contains(event.target)) hide();
  });
  document.addEventListener("keydown", event => { if (event.key === "Escape") hide(); });
  window.addEventListener("blur", hide);
  window.addEventListener("resize", hide);
  document.addEventListener("scroll", event => {
    if (!anchor || panel.contains(event.target)) return;
    if (anchor.matches(":hover") || panel.matches(":hover")) position();
    else hide();
  }, true);

  choices.addEventListener("change", () => { accept.disabled = !choices.querySelector(":checked"); });
  skip.addEventListener("click", () => {
    if (!anchor || busy) return;
    const key = anchor.dataset.key;
    const round = roundFor(key);
    const ids = offered.map(meal => meal.id);
    for (const id of ids) round.skipped.add(id);
    round.passes++;
    remember(key, ids, -1);
    show(anchor);
  });
  accept.addEventListener("click", async () => {
    if (!anchor || busy || state.saving) return;
    const key = anchor.dataset.key;
    const selected = Array.from(choices.querySelectorAll(":checked"), input => input.value);
    const assigned = getAssignedMealIds(key);
    if (!selected.length || selected.some(id => assigned.includes(id)) || assigned.length + selected.length > MAX_DISHES_PER_SLOT) return;
    busy = true;
    clearTimeout(closeTimer);
    accept.disabled = skip.disabled = true;
    for (const input of choices.querySelectorAll("input")) input.disabled = true;
    const stillEligible = latest => {
      const planned = dishesInSuggestionWindow(key, latest.assignments);
      return selected.every(id => !planned.has(id));
    };
    const saved = await saveSlotMeals(panel, key, [...assigned, ...selected],
      selected.length === 1 ? "Dish added" : "Dishes added", stillEligible);
    busy = false;
    if (saved) {
      remember(key, selected, 1);
      rounds.delete(key);
      hide();
    } else {
      const message = panel.querySelector(".save-error").textContent;
      if (anchor) {
        const previous = offered.map(meal => meal.id);
        show(anchor);
        for (const input of choices.querySelectorAll("input")) {
          input.checked = selected.includes(input.value) || !previous.includes(input.value);
        }
        accept.disabled = !choices.querySelector(":checked");
        setSaveError(panel, message);
        position();
      } else {
        showToast(message);
      }
    }
  });

  return {
    plannerRendered() {
      if (busy && anchor) {
        anchor = plannerGrid.querySelector(`[data-key="${CSS.escape(anchor.dataset.key)}"]`);
        if (canSuggest(anchor)) { position(); return; }
      }
      hide();
    },
  };
}
