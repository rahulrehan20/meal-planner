const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MEAL_TYPES = ["Breakfast", "Lunch", "Dinner"];
const MAX_DISHES_PER_SLOT = 4;
const SYNC_INTERVAL_MS = 10_000;
const SAVE_TIMEOUT_MS = 8_000;
const saveRequests = new WeakMap();

const state = {
  weekStart: startOfWeek(new Date()),
  calendarDay: toDateKey(new Date()),
  currentWeekStart: startOfWeek(new Date()),
  meals: [],
  assignments: {},
  revision: null,
  saving: false,
  selectedSlot: null,
  expandedMealId: null,
  editingMealId: null,
  mealChoiceId: null,
  mealOptionIndex: -1,
  pendingDeleteMealId: null,
  assignmentSaving: false,
  mealSaving: false,
  newMeal: null,
  lastDeletion: null,
  undoingDeletionId: null,
};

const plannerGrid = document.querySelector("#plannerGrid");
const weekLabel = document.querySelector("#weekLabel");
const weekRange = document.querySelector("#weekRange");
const mealList = document.querySelector("#mealList");
const mealListToggle = document.querySelector("#mealListToggle");
const savedMealsContent = document.querySelector("#savedMealsContent");
const mealCount = document.querySelector("#mealCount");
const toast = document.querySelector("#toast");
const syncStatus = document.querySelector("#syncStatus");

const mealDialog = document.querySelector("#mealDialog");
const mealForm = document.querySelector("#mealForm");
const mealDialogTitle = document.querySelector("#mealDialogTitle");
const mealNameInput = document.querySelector("#mealNameInput");
const mealNotesInput = document.querySelector("#mealNotesInput");
const mealDuplicateWarning = document.querySelector("#mealDuplicateWarning");
const saveMealButton = document.querySelector("#saveMealButton");

const assignDialog = document.querySelector("#assignDialog");
const assignForm = document.querySelector("#assignForm");
const assignSlotLabel = document.querySelector("#assignSlotLabel");
const mealPicker = document.querySelector("#mealPicker");
const mealPickerInput = document.querySelector("#mealPickerInput");
const mealPickerToggle = document.querySelector("#mealPickerToggle");
const mealOptions = document.querySelector("#mealOptions");
const assignedMeals = document.querySelector("#assignedMeals");
const addToSlotControls = document.querySelector("#addToSlotControls");
const addToSlotButton = document.querySelector("#addToSlotButton");

const scheduleDialog = document.querySelector("#scheduleDialog");
const scheduleGrid = document.querySelector("#scheduleGrid");
const scheduleStatus = document.querySelector("#scheduleStatus");
let scheduleMealId = null;
let scheduleWeek;

const deleteMealDialog = document.querySelector("#deleteMealDialog");
const deleteMealForm = document.querySelector("#deleteMealForm");
const deleteMealMessage = document.querySelector("#deleteMealMessage");
const undoDeleteButton = document.querySelector("#undoDeleteButton");
const undoDeleteDialog = document.querySelector("#undoDeleteDialog");
const undoDeleteForm = document.querySelector("#undoDeleteForm");
const undoDeleteMessage = document.querySelector("#undoDeleteMessage");


const editDialogs = [mealDialog, assignDialog, scheduleDialog, deleteMealDialog, undoDeleteDialog];
for (const dialog of editDialogs) {
  dialog.addEventListener("close", syncPlanner);
  dialog.addEventListener("cancel", event => {
    if (state.saving) event.preventDefault();
  });
}

function setSaveError(dialog, message = "") {
  const error = dialog.querySelector(".save-error");
  error.textContent = message;
  error.hidden = !message;
}


document.querySelector("#addMealButton").addEventListener("click", () => {
  state.editingMealId = null;
  state.newMeal = { id: createMealId(), createdAt: new Date().toISOString() };
  saveRequests.delete(mealDialog);
  mealForm.reset();
  loadRecipeForm();
  setSaveError(mealDialog);
  mealDialogTitle.textContent = "Add Meal";
  saveMealButton.textContent = "Save meal";
  updateMealDuplicateWarning();
  mealDialog.showModal();
  mealNameInput.focus();
});

function openEditMealDialog(mealId) {
  const meal = state.meals.find(item => item.id === mealId);
  if (!meal) {
    return;
  }

  state.editingMealId = mealId;
  saveRequests.delete(mealDialog);
  mealForm.reset();
  setSaveError(mealDialog);
  mealNameInput.value = meal.name;
  loadRecipeForm(meal.recipe);
  mealNotesInput.value = meal.notes || "";
  mealDialogTitle.textContent = "Edit Meal";
  saveMealButton.textContent = "Save changes";
  updateMealDuplicateWarning();
  mealDialog.showModal();
  mealNameInput.focus();
}

function createMealId() {
  if (typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return `meal-${Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("")}`;
}

function normalizedMealName(name) {
  return String(name).trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

function findExistingMeal(name) {
  const normalizedName = normalizedMealName(name);
  return normalizedName ? state.meals.find(meal => meal.id !== state.editingMealId && normalizedMealName(meal.name) === normalizedName) : null;
}

function updateMealDuplicateWarning() {
  const existingMeal = findExistingMeal(mealNameInput.value);
  mealDuplicateWarning.hidden = !existingMeal;
  mealDuplicateWarning.textContent = existingMeal
    ? `Already saved as "${existingMeal.name}". Use the existing meal instead.`
    : "";
  mealNameInput.setCustomValidity(existingMeal ? "This meal is already saved." : "");
  mealNameInput.setAttribute("aria-invalid", existingMeal ? "true" : "false");
  saveMealButton.disabled = Boolean(existingMeal) || state.mealSaving;
  return existingMeal;
}

mealNameInput.addEventListener("input", updateMealDuplicateWarning);
mealPickerInput.addEventListener("focus", openMealOptions);
mealPickerInput.addEventListener("click", () => {
  if (state.mealChoiceId) {
    state.mealChoiceId = null;
    mealPickerInput.value = "";
    updateMealPicker();
  }
  openMealOptions();
});
mealPickerInput.addEventListener("input", () => {
  state.mealChoiceId = null;
  state.mealOptionIndex = -1;
  openMealOptions();
  updateMealPicker();
});
mealPickerInput.addEventListener("keydown", handleMealPickerKeydown);
mealPickerToggle.addEventListener("click", () => {
  if (state.mealChoiceId) {
    state.mealChoiceId = null;
    mealPickerInput.value = "";
    updateMealPicker();
  }
  if (mealOptions.hidden) {
    openMealOptions();
  } else {
    closeMealOptions();
  }
});
document.addEventListener("pointerdown", event => {
  if (assignDialog.open && !mealPicker.contains(event.target) && !transferDetails.contains(event.target)) {
    closeMealOptions();
  }
});

document.querySelector("#previousWeekButton").addEventListener("click", () => {
  state.weekStart = addDays(state.weekStart, -7);
  render();
});

document.querySelector("#nextWeekButton").addEventListener("click", () => {
  state.weekStart = addDays(state.weekStart, 7);
  render();
});

mealForm.addEventListener("submit", async event => {
  if (state.saving) {
    event.preventDefault();
    return;
  }
  if (event.submitter?.value === "cancel") {
    return;
  }

  event.preventDefault();
  const name = mealNameInput.value.trim();
  const notes = mealNotesInput.value.trim();

  if (!name || state.mealSaving || updateMealDuplicateWarning()) {
    return;
  }

  const editingIndex = state.meals.findIndex(meal => meal.id === state.editingMealId);
  if (state.editingMealId && editingIndex === -1) {
    setSaveError(mealDialog, "This meal was deleted in another tab or device. Copy your changes before closing.");
    return;
  }

  const previousMeal = editingIndex >= 0 ? state.meals[editingIndex] : null;
  const meal = {
    id: (previousMeal ?? state.newMeal).id,
    name,
    notes,
    recipe: readRecipeForm(),
    createdAt: (previousMeal ?? state.newMeal).createdAt,
  };
  const meals = [...state.meals];
  if (editingIndex >= 0) {
    meals[editingIndex] = meal;
  } else {
    meals.push(meal);
  }
  state.mealSaving = true;
  saveMealButton.disabled = true;
  mealNameInput.readOnly = mealNotesInput.readOnly = true;
  recipeFields.disabled = true;
  const label = saveMealButton.textContent;
  let message = previousMeal ? "Meal updated" : "Meal saved";
  if (!previousMeal && !meal.recipe.ingredients.length && !meal.recipe.steps
      && !["plate", "outside"].includes(normalizedMealName(name)) && !saveRequests.has(mealDialog)) {
    saveMealButton.textContent = "Finding recipe…";
    state.saving = true;
    try {
      message = await autofillNewMeal(meal);
    } finally {
      state.saving = false;
    }
  }
  saveMealButton.textContent = "Saving…";
  const saved = await saveData(mealDialog, { meals, assignments: state.assignments },
    message,
    latest => rebaseMeal(meal, previousMeal, latest));
  state.mealSaving = false;
  mealNameInput.readOnly = mealNotesInput.readOnly = false;
  recipeFields.disabled = false;
  saveMealButton.textContent = label;
  if (saved) {
    mealDialog.close();
  } else {
    updateMealDuplicateWarning();
  }
});

assignForm.addEventListener("submit", async event => {
  if (state.saving) {
    event.preventDefault();
    return;
  }
  if (event.submitter?.value === "cancel") {
    return;
  }

  event.preventDefault();
  const slot = state.selectedSlot;
  const mealId = state.mealChoiceId;
  if (!slot || !mealId) {
    return;
  }

  const assignedIds = getAssignedMealIds(slot.key);
  if (assignedIds.length >= MAX_DISHES_PER_SLOT || assignedIds.includes(mealId)) {
    return;
  }

  await updateSlotMeals(slot.key, [...assignedIds, mealId], "Meal added to this day");
});

deleteMealForm.addEventListener("submit", async event => {
  if (state.saving) {
    event.preventDefault();
    return;
  }
  if (event.submitter?.value === "cancel") {
    state.pendingDeleteMealId = null;
    return;
  }

  event.preventDefault();
  const mealId = state.pendingDeleteMealId;
  if (mealId && await deleteMeal(mealId)) {
    state.pendingDeleteMealId = null;
    deleteMealDialog.close();
  }
});

undoDeleteButton.addEventListener("click", () => {
  const deletion = state.lastDeletion;
  if (!deletion) return;
  state.undoingDeletionId = deletion.id;
  saveRequests.delete(undoDeleteDialog);
  undoDeleteMessage.textContent = `Restore "${deletion.names.join(", ")}" and its meal slots where possible. Slots edited since the deletion will keep their latest entries.`;
  setSaveError(undoDeleteDialog);
  undoDeleteDialog.showModal();
});

undoDeleteForm.addEventListener("submit", async event => {
  if (state.saving) {
    event.preventDefault();
    return;
  }
  if (event.submitter?.value === "cancel") return;

  event.preventDefault();
  const id = state.undoingDeletionId;
  const button = event.submitter;
  if (button) button.disabled = true;
  const saved = await saveData(undoDeleteDialog, { undoDeletion: id }, receipt => {
    const restored = receipt?.restoredSlots ?? 0;
    const skipped = receipt?.skippedSlots ?? 0;
    return `Meal restored. Restored ${restored} meal ${restored === 1 ? "slot" : "slots"}.`
      + (skipped ? ` Kept ${skipped} changed ${skipped === 1 ? "slot" : "slots"}.` : "");
  }, latest => latest.lastDeletion?.id === id ? { undoDeletion: id } : null);
  if (button) button.disabled = false;
  if (saved) undoDeleteDialog.close();
});

function refreshCalendar() {
  const now = new Date();
  const day = toDateKey(now);
  if (day === state.calendarDay) return;

  const followedCurrentWeek = toDateKey(state.weekStart) === toDateKey(state.currentWeekStart);
  state.calendarDay = day;
  state.currentWeekStart = startOfWeek(now);
  if (followedCurrentWeek) state.weekStart = state.currentWeekStart;
  render();
}

let syncing = false;

function canSync() {
  return !document.hidden && !state.saving && !editDialogs.some(dialog => dialog.open);
}

function setSyncStatus(message = "") {
  if (!syncStatus) return;
  syncStatus.textContent = message;
  syncStatus.hidden = !message;
}

async function syncPlanner() {
  if (!canSync()) return;
  refreshCalendar();
  if (syncing) return;

  syncing = true;
  const revision = state.revision;
  try {
    const response = await fetch("api.php", {
      cache: "no-store",
      headers: revision ? { "If-None-Match": `"${revision}"` } : {},
      signal: AbortSignal.timeout?.(8_000),
    });
    const stillCurrent = () => canSync() && revision === state.revision;
    if (response.status === 401) {
      if (stillCurrent()) window.location.replace("./");
      return;
    }
    if (response.status === 304) {
      if (stillCurrent()) setSyncStatus();
      return;
    }
    if (!response.ok) {
      throw new Error(await responseErrorMessage(response, "Load failed"));
    }

    const data = await response.json();
    if (stillCurrent()) {
      if (data?.revision !== revision) applySavedData(data);
      setSyncStatus();
    }
  } catch (error) {
    if (canSync() && revision === state.revision) {
      setSyncStatus(revision
        ? "Could not check for updates. Showing the last saved copy."
        : "Could not load the planner. Trying again when connected.");
    }
    console.error(error);
  } finally {
    syncing = false;
  }
}

function applySavedData(data) {
  if (!data || typeof data.revision !== "string" || !Array.isArray(data.meals)
    || !data.assignments || typeof data.assignments !== "object") {
    throw new Error("The server did not return a valid planner. Your changes are still in this tab.");
  }
  state.meals = data.meals;
  state.shoppingChecked = data.shoppingChecked ?? {};
  state.assignments = data.assignments;
  state.revision = data.revision;
  state.lastDeletion = data.lastDeletion ?? null;
  render();
}

class UnconfirmedSave extends Error {}

async function postSave(payload) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), SAVE_TIMEOUT_MS);
    try {
      const response = await fetch("api.php", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, slotCapacity: MAX_DISHES_PER_SLOT }),
        signal: abort.signal,
      });
      if ([502, 503, 504].includes(response.status)) {
        throw new Error("Planner unavailable");
      }
      let data;
      try {
        data = await response.json();
      } catch (error) {
        if (response.ok) throw error;
      }
      if (response.ok && typeof data?.revision !== "string") {
        throw new Error("Invalid save acknowledgement");
      }
      return { response, data };
    } catch {
      if (attempt === 1) {
        throw new UnconfirmedSave("Could not confirm the save. Your edit is still open. Retry when connected.");
      }
    } finally {
      clearTimeout(timer);
    }
  }
}

async function saveData(dialog, changes, message, rebase) {
  setSaveError(dialog);
  if (!state.revision) {
    setSaveError(dialog, "The saved planner did not load. Copy any unsaved text before refreshing.");
    return false;
  }

  state.saving = true;
  const draft = JSON.stringify(changes);
  const pending = saveRequests.get(dialog);
  let payload = pending?.draft === draft ? pending.payload
    : { ...changes, revision: state.revision, requestId: createMealId() };
  let latestBeforeRetry = null;
  try {
    for (let attempt = 0; ; attempt++) {
      saveRequests.set(dialog, { draft, payload });
      const { response, data } = await postSave(payload);

      if (response.status === 401) {
        throw new Error("Unlock the planner in another tab, then return here and retry your edit.");
      }
      if (response.status === 409 && data?.current) {
        const latest = data.current;
        const rebased = attempt < 2 ? rebase?.(latest) : null;
        if (rebased) {
          latestBeforeRetry = latest;
          payload = { ...rebased, revision: latest.revision, requestId: createMealId() };
          continue;
        }
        if (payload.undoDeletion || dialog === deleteMealDialog) {
          applySavedData(latest);
          if (dialog === deleteMealDialog) updateDeleteMessage(state.pendingDeleteMealId);
        } else {
          applySaveConflict(dialog, latest, data.error);
        }
      }
      if (!response.ok) {
        if (response.status === 409 && !data?.current && latestBeforeRetry) {
          applySaveConflict(dialog, latestBeforeRetry, data?.error);
        }
        throw new Error(data?.error || `Save failed: ${response.status}`);
      }

      saveRequests.delete(dialog);
      applySavedData(data);
      setSyncStatus();
      showToast(typeof message === "function" ? message(data.receipt) : message);
      return true;
    }
  } catch (error) {
    if (!(error instanceof UnconfirmedSave)) saveRequests.delete(dialog);
    setSaveError(dialog, error.message || "Could not save. Please try again.");
    return false;
  } finally {
    state.saving = false;
  }
}

function rebaseMeal(draft, original, latest) {
  const current = latest.meals.find(meal => meal.id === draft.id);
  if (!original) {
    return current ? null : { meals: [...latest.meals, draft], assignments: latest.assignments };
  }
  if (!current) return null;

  const updated = { ...current };
  for (const field of ["name", "notes"]) {
    if (draft[field] === original[field]) continue;
    if (current[field] !== original[field] && current[field] !== draft[field]) return null;
    updated[field] = draft[field];
  }
  const recipe = mergeRecipe(draft.recipe, original.recipe, current.recipe);
  if (recipe.conflicts.length) return null;
  updated.recipe = recipe.value;
  return {
    meals: latest.meals.map(meal => meal.id === updated.id ? updated : meal),
    assignments: latest.assignments,
  };
}

function applySaveConflict(dialog, latest, message) {
  const previous = state.meals.find(meal => meal.id === state.editingMealId);
  applySavedData(latest);
  const current = state.meals.find(meal => meal.id === state.editingMealId);
  if (dialog !== mealDialog || !previous || !current) return;

  const conflicts = [];
  for (const [input, field] of [[mealNameInput, "name"], [mealNotesInput, "notes"]]) {
    if (input.value.trim() === previous[field]) {
      input.value = current[field];
    } else if (previous[field] !== current[field] && input.value.trim() !== current[field]) {
      conflicts.push(`Saved ${field}: "${current[field] || "(empty)"}".`);
    }
  }
  const recipe = mergeRecipe(readRecipeForm(), previous.recipe, current.recipe);
  if (JSON.stringify(readRecipeForm()) !== JSON.stringify(recipe.value)) fillRecipeFields(recipe.value);
  if (recipe.conflicts.length) conflicts.push(`Review your recipe edits to ${recipe.conflicts.join(", ")} before saving again.`);
  if (conflicts.length) throw new Error(`${message} ${conflicts.join(" ")}`);
}

async function responseErrorMessage(response, fallback) {
  try {
    const data = await response.json();
    if (data && typeof data.error === "string") {
      return data.error;
    }
  } catch {
    // The server may return an HTML/PHP error page instead of JSON.
  }

  return `${fallback}: ${response.status}`;
}

function render() {
  renderWeekHeader();
  renderPlanner();
  mealSuggestions?.plannerRendered();
  renderMeals();
  if (shoppingDialog.open) renderShopping();
  if (recipeCard.open) renderRecipeCard();
  undoDeleteButton.hidden = !state.lastDeletion;
}

function renderWeekHeader() {
  const end = addDays(state.weekStart, 6);
  const todayStart = startOfWeek(new Date());
  const difference = Math.round((state.weekStart - todayStart) / (7 * 24 * 60 * 60 * 1000));

  weekLabel.textContent = difference === 0 ? "Current week" : difference > 0 ? `${difference} week${difference > 1 ? "s" : ""} ahead` : `${Math.abs(difference)} week${Math.abs(difference) > 1 ? "s" : ""} back`;
  weekRange.textContent = `${formatDate(state.weekStart)} – ${formatDate(end)}`;
}

function renderPlanner() {
  plannerGrid.innerHTML = "";
  for (const label of ["Day", ...MEAL_TYPES]) appendHeader(label, plannerGrid);

  DAYS.forEach((day, dayIndex) => {
    const date = addDays(state.weekStart, dayIndex);
    const dateKey = toDateKey(date);
    const isToday = dateKey === toDateKey(new Date());
    const dayLabel = document.createElement("div");
    dayLabel.className = `day-label${isToday ? " today-row today-start" : ""}`;
    dayLabel.innerHTML = `<strong>${day}</strong><span>${formatDate(date)}</span>`;
    plannerGrid.append(dayLabel);

    MEAL_TYPES.forEach((mealType, mealIndex) => {
      const key = `${dateKey}:${mealType.toLowerCase()}`;
      const meals = getAssignedMealIds(key)
        .map(id => state.meals.find(item => item.id === id))
        .filter(Boolean);
      const cell = document.createElement(meals.length ? "div" : "button");
      cell.className = `planner-cell${meals.length ? "" : " empty"}${isToday ? " today-row" : ""}${isToday && mealIndex === MEAL_TYPES.length - 1 ? " today-end" : ""}`;
      cell.dataset.key = key;

      if (meals.length === 0) {
        cell.type = "button";
        cell.setAttribute("aria-label", `${day} ${mealType}: Add meal`);
        cell.innerHTML = `<span class="add-mark">+</span><span class="add-label">Add</span>`;
        cell.addEventListener("click", () => openAssignDialog({ key, day, date, mealType }));
      } else {
        cell.addEventListener("click", () => openAssignDialog({ key, day, date, mealType }));
        meals.forEach(meal => {
          const row = document.createElement("div");
          const hasNotes = Boolean(String(meal.notes || "").trim());
          const hasRecipe = hasRecipeDetails(meal.recipe);
          row.className = `slot-meal-row${hasNotes || hasRecipe ? " has-reference" : ""}`;
          const openButton = document.createElement("button");
          openButton.type = "button";
          openButton.className = "slot-meal-open";
          openButton.innerHTML = `<span class="meal-name">${escapeHtml(meal.name)}</span>`;
          openButton.setAttribute("aria-label", `Change ${day} ${mealType} meals`);
          row.append(openButton);

          if (hasNotes || hasRecipe) {
            const noteButton = document.createElement("button");
            noteButton.type = "button";
            noteButton.className = "reference-button";
            const automatic = hasRecipe && !hasNotes && !meal.recipe.personallyEdited
              && Boolean(meal.recipe.ingredientSource || meal.recipe.methodSource);
            const label = automatic ? "autofilled recipe" : hasRecipe ? "recipe" : "notes";
            if (automatic) noteButton.classList.add("autofilled-recipe");
            noteButton.textContent = automatic ? "🤖" : getReferenceUrl(meal.notes) ? "🔗" : "📝";
            noteButton.title = automatic ? "View autofilled recipe" : hasRecipe ? "View recipe" : "View saved meal notes";
            noteButton.setAttribute("aria-label", `View ${label} for ${meal.name}`);
            noteButton.addEventListener("click", event => {
              event.stopPropagation();
              if (hasRecipe) openRecipeCard(meal.id);
              else showMealReference(meal.id);
            });
            row.append(noteButton);
          }
          cell.append(row);
        });
      }
      plannerGrid.append(cell);
    });
  });
}

function groupMealsByHistory() {
  const usageByMeal = new Map();
  const slotTypes = MEAL_TYPES.map(type => type.toLowerCase());
  for (const key of Object.keys(state.assignments)) {
    const [day, slot] = key.split(":");
    const index = slotTypes.indexOf(slot);
    if (index === -1) continue;
    const when = day + index;
    for (const id of getAssignedMealIds(key)) {
      if (!usageByMeal.has(id)) usageByMeal.set(id, new Map());
      const byType = usageByMeal.get(id);
      const usage = byType.get(MEAL_TYPES[index]) ?? { count: 0, latest: "" };
      usage.count++;
      if (when > usage.latest) usage.latest = when;
      byType.set(MEAL_TYPES[index], usage);
    }
  }

  const groups = new Map(MEAL_TYPES.map(type => [type, []]));
  const sorted = [...state.meals].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  for (const meal of sorted) {
    let group = "No history yet";
    let best = { count: 0, latest: "" };
    for (const [type, usage] of usageByMeal.get(meal.id) ?? []) {
      if (usage.count > best.count || (usage.count === best.count && usage.latest > best.latest)) {
        best = usage;
        group = type;
      }
    }
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(meal);
  }
  return groups;
}

function setMealsExpanded(expanded) {
  savedMealsContent.hidden = !expanded;
  mealListToggle.setAttribute("aria-expanded", String(expanded));
  mealListToggle.querySelector("span").textContent = expanded ? "−" : "+";
}

mealListToggle?.addEventListener("click", () => {
  if (!savedMealsContent.hidden && !librarySearch.hidden) closeLibrarySearch();
  setMealsExpanded(savedMealsContent.hidden);
});

function renderMeals() {
  mealCount.textContent = `${state.meals.length} saved`;
  mealList.innerHTML = "";

  let matches = 0;
  for (const [group, allMeals] of groupMealsByHistory()) {
    const meals = librarySearch.hidden ? allMeals : allMeals.filter(matchesLibrarySearch);
    if (!librarySearch.hidden && !meals.length) continue;
    matches += meals.length;
    const section = document.createElement("section");
    const heading = document.createElement("h3");
    heading.textContent = group;
    const list = document.createElement("div");
    list.className = "meal-list";
    section.append(heading, list);
    mealList.append(section);
    for (const meal of meals) {
      const card = document.createElement("article");
      card.className = `meal-card${state.expandedMealId === meal.id ? " expanded" : ""}`;
      card.dataset.mealId = meal.id;
      card.innerHTML = `
        <div class="meal-card-content">
          <strong>${escapeHtml(meal.name)}</strong>
          <span class="meal-card-notes">${meal.notes ? linkifyText(meal.notes) : hasRecipeDetails(meal.recipe) ? "" : "No notes saved."}</span>
          ${hasRecipeDetails(meal.recipe) ? '<button type="button" class="text-action view-recipe">View recipe</button>' : ""}
        </div>
        <button class="meal-card-open" type="button" aria-label="Edit ${escapeHtml(meal.name)}"></button>
        <button class="meal-schedule-button" type="button" aria-label="Schedule ${escapeHtml(meal.name)}" title="Schedule meal">+</button>
        <button class="meal-delete-button" type="button" aria-label="Delete ${escapeHtml(meal.name)}" title="Delete">x</button>
      `;
      card.querySelector(".meal-card-open").addEventListener("click", () => openEditMealDialog(meal.id));
      card.querySelector(".view-recipe")?.addEventListener("click", () => openRecipeCard(meal.id));
      card.querySelector(".meal-schedule-button").addEventListener("click", () => openScheduleDialog(meal));
      card.querySelector(".meal-delete-button").addEventListener("click", event => {
        event.stopPropagation();
        openDeleteMealDialog(meal.id);
      });
      list.append(card);
    }
  }
  if (!librarySearch.hidden) {
    mealCount.textContent = `${matches} of ${state.meals.length}`;
    if (!matches) mealList.textContent = "No meals match your search.";
  }
}

function openScheduleDialog(meal) {
  scheduleMealId = meal.id;
  scheduleWeek = state.weekStart;
  scheduleStatus.textContent = "";
  saveRequests.delete(scheduleDialog);
  setSaveError(scheduleDialog);
  renderSchedule();
  scheduleDialog.showModal();
}

function moveScheduleWeek(days) {
  if (state.saving) return;
  scheduleWeek = addDays(scheduleWeek, days);
  scheduleStatus.textContent = "";
  setSaveError(scheduleDialog);
  renderSchedule();
}

document.querySelector("#schedulePrevious").addEventListener("click", () => moveScheduleWeek(-7));
document.querySelector("#scheduleNext").addEventListener("click", () => moveScheduleWeek(7));
document.querySelector("#closeSchedule").addEventListener("click", () => {
  if (!state.saving) scheduleDialog.close();
});
scheduleDialog.addEventListener("close", () => {
  const card = mealList.querySelector(`[data-meal-id="${CSS.escape(scheduleMealId)}"]`);
  card?.querySelector(".meal-schedule-button")?.focus({ preventScroll: true });
  scheduleMealId = null;
});

function renderSchedule() {
  const meal = state.meals.find(item => item.id === scheduleMealId);
  document.querySelector("#scheduleTitle").textContent = meal ? `Schedule ${meal.name}` : "Meal no longer available";
  document.querySelector("#scheduleRange").textContent = `${formatDate(scheduleWeek)} – ${formatDate(addDays(scheduleWeek, 6))}`;
  scheduleGrid.replaceChildren();
  for (const label of ["Day", ...MEAL_TYPES]) appendHeader(label, scheduleGrid);

  DAYS.forEach((day, index) => {
    const date = addDays(scheduleWeek, index);
    const dateKey = toDateKey(date);
    const dateLabel = formatDate(date);
    const today = dateKey === toDateKey(new Date());
    const dayLabel = document.createElement("div");
    dayLabel.className = `day-label${today ? " today-row today-start" : ""}`;
    dayLabel.innerHTML = `<strong>${day}</strong><span>${dateLabel}</span>`;
    scheduleGrid.append(dayLabel);
    for (const mealType of MEAL_TYPES) {
      const key = `${dateKey}:${mealType.toLowerCase()}`;
      const ids = getAssignedMealIds(key);
      const names = ids.map(id => state.meals.find(item => item.id === id)?.name || "Unavailable meal");
      const alreadyAdded = ids.includes(scheduleMealId);
      const available = Boolean(meal) && !alreadyAdded && ids.length < MAX_DISHES_PER_SLOT;
      const slot = document.createElement("button");
      slot.type = "button";
      slot.className = `planner-cell schedule-slot${today ? " today-row" : ""}`;
      slot.dataset.key = key;
      slot.setAttribute("aria-disabled", String(!available));
      const action = alreadyAdded ? "Added" : ids.length >= MAX_DISHES_PER_SLOT ? "Full" : meal ? "+ Add" : "Unavailable";
      slot.setAttribute("aria-label", [day, dateLabel, mealType, ...names, action].join(", "));
      for (const name of names) {
        const label = document.createElement("span");
        label.className = "meal-name";
        label.textContent = name;
        slot.append(label);
      }
      const hint = document.createElement("span");
      hint.className = "schedule-action";
      hint.textContent = action;
      slot.append(hint);
      if (available) slot.addEventListener("click", async () => {
        if (state.saving) return;
        scheduleStatus.textContent = "Saving…";
        const message = `${meal.name} added to ${day}, ${dateLabel} for ${mealType.toLowerCase()}.`;
        const saved = await saveSlotMeals(scheduleDialog, key, [...ids, meal.id], message);
        scheduleStatus.textContent = saved ? message : "";
        const restoreFocus = document.activeElement === slot;
        renderSchedule();
        if (restoreFocus) scheduleGrid.querySelector(`[data-key="${key}"]`).focus({ preventScroll: true });
      });
      scheduleGrid.append(slot);
    }
  });
}

function getReferenceUrl(notes) {
  const rawUrl = String(notes || "").match(/\b(?:https?:\/\/|www\.|youtube\.com\/|youtu\.be\/)\S+/i)?.[0];
  if (!rawUrl) {
    return null;
  }
  const urlText = rawUrl.replace(/[),.!?;:]+$/, "");
  try {
    const url = new URL(/^https?:\/\//i.test(urlText) ? urlText : `https://${urlText}`);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function showMealReference(mealId) {
  if (!librarySearch.hidden) closeLibrarySearch();
  if (savedMealsContent) setMealsExpanded(true);
  state.expandedMealId = mealId;
  renderMeals();
  const card = mealList.querySelector(`[data-meal-id="${CSS.escape(mealId)}"]`);
  if (!card) {
    return;
  }

  card.classList.add("reference-highlight");
  requestAnimationFrame(() => {
    card.scrollIntoView({
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      block: "start",
      inline: "nearest",
    });
    card.querySelector(".meal-card-open")?.focus({ preventScroll: true });
  });
  setTimeout(() => card.classList.remove("reference-highlight"), 2200);
}

function openDeleteMealDialog(mealId) {
  const meal = state.meals.find(item => item.id === mealId);
  if (!meal) {
    return;
  }

  setSaveError(deleteMealDialog);
  saveRequests.delete(deleteMealDialog);
  state.pendingDeleteMealId = mealId;
  updateDeleteMessage(mealId);
  deleteMealDialog.showModal();
}

function updateDeleteMessage(mealId) {
  const meal = state.meals.find(item => item.id === mealId);
  const button = deleteMealForm.querySelector('[value="delete"]');
  button.disabled = !meal;
  if (!meal) {
    deleteMealMessage.textContent = "This meal is already deleted.";
    return;
  }
  const count = Object.keys(state.assignments).filter(slot => getAssignedMealIds(slot).includes(mealId)).length;
  deleteMealMessage.textContent = `Delete "${meal.name}"? This will also remove it from ${count} meal ${count === 1 ? "slot" : "slots"} across all weeks.`;
}

async function deleteMeal(mealId) {
  if (!state.meals.some(meal => meal.id === mealId)) {
    return true;
  }

  const meals = state.meals.filter(item => item.id !== mealId);
  const assignments = { ...state.assignments };
  for (const slotKey of Object.keys(assignments)) {
    setSlotMealIds(assignments, slotKey, getAssignedMealIds(slotKey).filter(id => id !== mealId));
  }
  return saveData(deleteMealDialog, { meals, assignments }, "Meal deleted");
}

function appendHeader(text, grid) {
  const header = document.createElement("div");
  header.className = "planner-header";
  header.textContent = text;
  grid.append(header);
}

function getAssignedMealIds(slotKey, assignments = state.assignments) {
  const value = assignments[slotKey];
  const ids = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  return [...new Set(ids.filter(id => typeof id === "string" && id))].slice(0, MAX_DISHES_PER_SLOT);
}

function setSlotMealIds(assignments, slotKey, ids) {
  if (ids.length === 0) {
    delete assignments[slotKey];
  } else {
    assignments[slotKey] = ids.length === 1 ? ids[0] : ids.slice(0, MAX_DISHES_PER_SLOT);
  }
}

function saveSlotMeals(dialog, slotKey, ids, message, canRetry) {
  const originalIds = getAssignedMealIds(slotKey);
  const buildChanges = planner => {
    const assignments = { ...planner.assignments };
    setSlotMealIds(assignments, slotKey, ids);
    return { meals: planner.meals, assignments };
  };
  const rebase = latest => {
    const currentIds = getAssignedMealIds(slotKey, latest.assignments);
    const sameSlot = originalIds.length === currentIds.length
      && originalIds.every((id, index) => id === currentIds[index]);
    const validMeals = ids.every(id => latest.meals.some(meal => meal.id === id));
    return sameSlot && validMeals && (!canRetry || canRetry(latest)) ? buildChanges(latest) : null;
  };

  return saveData(dialog, buildChanges(state), message, rebase);
}

async function updateSlotMeals(slotKey, ids, message) {
  if (state.saving) return;
  state.assignmentSaving = true;
  renderAssignDialog();
  if (await saveSlotMeals(assignDialog, slotKey, ids, message)) {
    state.mealChoiceId = null;
    mealPickerInput.value = "";
    closeMealOptions();
  }
  state.assignmentSaving = false;
  renderAssignDialog();
}

function availableMealsForSlot() {
  if (!state.selectedSlot) {
    return [];
  }
  const assignedIds = getAssignedMealIds(state.selectedSlot.key);
  return state.meals
    .filter(meal => !assignedIds.includes(meal.id))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

function matchingMealsForPicker() {
  const query = normalizedMealName(mealPickerInput.value);
  return availableMealsForSlot().filter(meal => normalizedMealName(meal.name).includes(query));
}

function renderMealOptions() {
  const matches = matchingMealsForPicker();
  mealOptions.replaceChildren();
  if (state.mealOptionIndex >= matches.length) {
    state.mealOptionIndex = -1;
  }

  if (matches.length === 0) {
    const message = document.createElement("div");
    message.className = "meal-option-empty";
    message.setAttribute("role", "status");
    message.textContent = "No meals match your search.";
    mealOptions.append(message);
  }

  matches.forEach((meal, index) => {
    const option = document.createElement("button");
    option.type = "button";
    option.id = `meal-option-${index}`;
    option.className = "meal-option";
    option.setAttribute("role", "option");
    option.setAttribute("aria-selected", index === state.mealOptionIndex ? "true" : "false");
    option.textContent = meal.name;
    option.addEventListener("click", () => selectMealChoice(meal));
    mealOptions.append(option);
  });

  if (state.mealOptionIndex >= 0) {
    mealPickerInput.setAttribute("aria-activedescendant", `meal-option-${state.mealOptionIndex}`);
  } else {
    mealPickerInput.removeAttribute("aria-activedescendant");
  }
}

function openMealOptions() {
  if (mealPickerInput.disabled || addToSlotControls.hidden) {
    return;
  }
  mealOptions.hidden = false;
  mealPickerInput.setAttribute("aria-expanded", "true");
  mealPickerToggle.setAttribute("aria-expanded", "true");
  renderMealOptions();
}

function closeMealOptions() {
  mealOptions.hidden = true;
  state.mealOptionIndex = -1;
  mealPickerInput.setAttribute("aria-expanded", "false");
  mealPickerToggle.setAttribute("aria-expanded", "false");
  mealPickerInput.removeAttribute("aria-activedescendant");
}

function selectMealChoice(meal) {
  state.mealChoiceId = meal.id;
  mealPickerInput.value = meal.name;
  closeMealOptions();
  updateMealPicker();
  addToSlotButton.focus();
}

function handleMealPickerKeydown(event) {
  if (event.key === "Escape") {
    if (!mealOptions.hidden) {
      event.preventDefault();
      event.stopPropagation();
      closeMealOptions();
    }
    return;
  }
  if (event.key === "Tab") {
    closeMealOptions();
    return;
  }
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    openMealOptions();
    const count = matchingMealsForPicker().length;
    if (count === 0) {
      return;
    }
    state.mealOptionIndex = event.key === "ArrowDown"
      ? (state.mealOptionIndex + 1) % count
      : (state.mealOptionIndex < 0 ? count - 1 : (state.mealOptionIndex - 1 + count) % count);
    renderMealOptions();
    mealOptions.querySelector(`[aria-selected="true"]`)?.scrollIntoView({ block: "nearest" });
    return;
  }
  if (event.key === "Enter" && !mealOptions.hidden) {
    event.preventDefault();
    const matches = matchingMealsForPicker();
    const meal = matches[state.mealOptionIndex >= 0 ? state.mealOptionIndex : 0];
    if (meal) {
      selectMealChoice(meal);
    }
  } else if (event.key === "Enter" && !state.mealChoiceId) {
    event.preventDefault();
  }
}

function updateMealPicker() {
  const slot = state.selectedSlot;
  if (!slot) {
    return;
  }
  const canAdd = getAssignedMealIds(slot.key).length < MAX_DISHES_PER_SLOT && availableMealsForSlot().length > 0;
  addToSlotControls.hidden = !canAdd;
  mealPickerInput.disabled = state.assignmentSaving || !canAdd;
  mealPickerToggle.disabled = state.assignmentSaving || !canAdd;
  addToSlotButton.disabled = state.assignmentSaving || !canAdd || !availableMealsForSlot().some(meal => meal.id === state.mealChoiceId);
  if (!canAdd) {
    closeMealOptions();
  } else if (!mealOptions.hidden) {
    renderMealOptions();
  }
}

function renderAssignDialog() {
  const slot = state.selectedSlot;
  if (!slot) {
    return;
  }

  const assignedIds = getAssignedMealIds(slot.key);
  assignedMeals.replaceChildren();
  updateTransferPreview();

  if (assignedIds.length === 0) {
    const message = document.createElement("p");
    message.className = "slot-message";
    message.textContent = state.meals.length ? "No meals planned for this slot." : "Add a saved meal using the + button first.";
    assignedMeals.append(message);
  }

  assignedIds.forEach(id => {
    const meal = state.meals.find(item => item.id === id);
    const row = document.createElement("div");
    row.className = "assigned-meal-row";
    const name = document.createElement("span");
    name.textContent = meal?.name || "Unavailable meal";
    const removeButton = document.createElement("button");
    removeButton.type = "button";
    removeButton.className = "button danger";
    removeButton.textContent = "Remove";
    removeButton.setAttribute("aria-label", `Remove ${name.textContent} from ${slot.day} ${slot.mealType}`);
    removeButton.disabled = state.assignmentSaving;
    removeButton.addEventListener("click", () => {
      updateSlotMeals(slot.key, getAssignedMealIds(slot.key).filter(value => value !== id), "Meal removed from this day");
    });
    row.append(name, removeButton);
    assignedMeals.append(row);
  });

  if (assignedIds.length >= MAX_DISHES_PER_SLOT) {
    const message = document.createElement("p");
    message.className = "slot-message";
    message.textContent = `All ${MAX_DISHES_PER_SLOT} dishes are planned. Remove one to add another.`;
    assignedMeals.append(message);
  }

  updateMealPicker();
}

function openAssignDialog(slot) {
  saveRequests.delete(assignDialog);
  setSaveError(assignDialog);
  state.selectedSlot = slot;
  resetTransfer(slot);
  assignSlotLabel.textContent = `${slot.day}, ${formatDate(slot.date)} - ${slot.mealType}`;
  state.mealChoiceId = null;
  mealPickerInput.value = "";
  closeMealOptions();
  renderAssignDialog();
  assignDialog.showModal();
  if (!mealPickerToggle.disabled) {
    mealPickerToggle.focus();
    openMealOptions();
  } else {
    const focusTarget = assignedMeals.querySelector("button") || assignDialog.querySelector('[value="cancel"]');
    focusTarget?.focus();
  }
}

function startOfWeek(date) {
  const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = copy.getDay() || 7;
  copy.setDate(copy.getDate() - day + 1);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

function addDays(date, days) {
  const copy = new Date(date);
  copy.setDate(copy.getDate() + days);
  return copy;
}

function toDateKey(date) {
  return `${String(date.getFullYear()).padStart(4, "0")}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function formatDate(date) {
  return toDateKey(date).split("-").reverse().join("-");
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function linkifyText(value) {
  const pattern = /(https?:\/\/[^\s<]+|www\.[^\s<]+|(?:youtube\.com|youtu\.be)\/[^\s<]+)/gi;
  const text = String(value);
  let html = "";
  let lastIndex = 0;
  let match;

  while ((match = pattern.exec(text)) !== null) {
    html += escapeHtml(text.slice(lastIndex, match.index));
    const rawUrl = match[0];
    const trailing = rawUrl.match(/[),.!?;:]+$/)?.[0] || "";
    const urlText = trailing ? rawUrl.slice(0, -trailing.length) : rawUrl;
    const href = /^https?:\/\//i.test(urlText) ? urlText : `https://${urlText}`;

    try {
      const url = new URL(href);
      if (url.protocol !== "http:" && url.protocol !== "https:") {
        html += escapeHtml(rawUrl);
      } else {
        html += `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(urlText)}</a>${escapeHtml(trailing)}`;
      }
    } catch {
      html += escapeHtml(rawUrl);
    }

    lastIndex = pattern.lastIndex;
  }

  html += escapeHtml(text.slice(lastIndex));
  return html;
}

let toastTimer;
function showToast(message) {
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.add("visible");
  toastTimer = setTimeout(() => toast.classList.remove("visible"), 2400);
}

const mealSuggestions = typeof setupMealSuggestions === "function" ? setupMealSuggestions() : null;
setupMealTools();
void syncPlanner();
window.setInterval(syncPlanner, SYNC_INTERVAL_MS);
window.addEventListener("focus", syncPlanner);
window.addEventListener("pageshow", syncPlanner);
window.addEventListener("online", syncPlanner);
document.addEventListener("visibilitychange", syncPlanner);

document.querySelector('#lockPlannerButton').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const response = await fetch('auth.php', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'logout' }),
    });
    if (!response.ok) throw new Error('Could not lock this browser. Please try again.');
    window.location.replace('./');
  } catch (error) {
    showToast(error.message);
    button.disabled = false;
  }
});
