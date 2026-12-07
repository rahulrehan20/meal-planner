const librarySearch = document.querySelector("#librarySearch");
const libraryQuery = document.querySelector("#libraryQuery");
const libraryMinutes = document.querySelector("#libraryMinutes");
const recipeDetails = document.querySelector("#recipeDetails");
const recipeFields = document.querySelector("#recipeFields");
const recipeCard = document.querySelector("#recipeCard");
let recipeCardMealId;
const ingredientRows = document.querySelector("#ingredientRows");
const shoppingDialog = document.querySelector("#shoppingDialog");
const transferDetails = document.querySelector("#transferDetails");
const transferAction = document.querySelector("#transferAction");
const transferDateText = document.querySelector("#transferDateText");
const transferDate = document.querySelector("#transferDate");
const transferType = document.querySelector("#transferType");
const transferApply = document.querySelector("#transferApply");

const aislePatterns = new Map([
  ["Produce", /\b(onions?|tomato(?:es)?|potato(?:es)?|carrots?|spinach|palak|ginger|garlic|lotus stem|lemons?|limes?|apples?|bananas?|peas|peppers?|capsicum|cabbage|cauliflower|cilantro|coriander leaves|mint|cucumber|brinjal|bhindi|greens)\b/i],
  ["Dairy & eggs", /\b(milk|eggs?|yogurt|yoghurt|curd|paneer|cream|butter|cheese|dahi)\b/i],
  ["Grains & pulses", /\b(rice|flour|atta|oats|pasta|lentils?|beans?|rajma|dal|daal|chana|chickpeas?|poha|quinoa|besan|sooji|semolina)\b/i],
  ["Spices & oils", /\b(oil|ghee|salt|masala|cumin|jeera|turmeric|haldi|peppercorns?|cinnamon|paprika|chilli powder|coriander powder|garam)\b/i],
  ["Meat & fish", /\b(chicken|fish|salmon|prawns?|lamb|mutton|beef)\b/i],
  ["Bakery", /\b(bread|buns?|rolls?|baguette|tortillas?)\b/i],
  ["Frozen", /\bfrozen\b/i],
  ["Pantry & other", null],
]);

function emptyRecipe(recipe = {}) {
  return { servings: recipe.servings ?? null, servingsEstimated: recipe.servingsEstimated === true, prepMinutes: recipe.prepMinutes ?? null,
    steps: recipe.steps ?? "", ingredients: recipe.ingredients ?? [],
    personallyEdited: recipe.personallyEdited ?? Boolean((recipe.steps || recipe.ingredients?.length)
      && !recipe.ingredientSource && !recipe.methodSource),
    ingredientSource: recipe.ingredientSource ?? "", methodSource: recipe.methodSource ?? "" };
}

function hasRecipeDetails(recipe) {
  return Boolean(recipe && (recipe.ingredients?.length || recipe.steps || recipe.servings || recipe.prepMinutes != null));
}

function householdLimit(name) {
  const dish = normalizedMealName(name);
  const eggFree = /\b(?:eggless|egg[- ]free|vegan|no[- ]eggs?)\b/.test(dish);
  const eggDish = /\b(?:eggs?|anda|ande|ome?lettes?|omelets?|omlettes?|frittatas?|shakshuka|huevos|quiches?|french toast)\b/.test(dish);
  return !eggFree && eggDish ? 3 : 4;
}

function scaleMeasures(text, ratio) {
  const fractions = {"¼": 1/4, "½": 1/2, "¾": 3/4, "⅓": 1/3, "⅔": 2/3, "⅛": 1/8, "⅜": 3/8, "⅝": 5/8, "⅞": 7/8};
  const tokens = /\d+\s*(?:&\s*|\s+)(?:\d+\/\d+|[¼½¾⅓⅔⅛⅜⅝⅞])|\d+[¼½¾⅓⅔⅛⅜⅝⅞]|\d+\/\d+|\d+(?:\.\d+)?|[¼½¾⅓⅔⅛⅜⅝⅞]/g;
  return text.replace(tokens, token => {
    const parts = token.replace(/(\d)([¼½¾⅓⅔⅛⅜⅝⅞])/, "$1 $2").split(/[\s&]+/);
    let total = 0;
    for (const part of parts) {
      const [a, b] = part.split("/");
      total += fractions[part] ?? Number(a) / Number(b ?? 1);
    }
    return Number.isFinite(total) ? String(Number((total * ratio).toFixed(3))) : token;
  });
}

function householdRecipe(meal) {
  const original = emptyRecipe(meal.recipe ?? {});
  const limit = householdLimit(meal.name);
  const servings = original.servings ? Math.min(original.servings, limit) : null;
  const ratio = servings ? servings / original.servings : 1;
  const round = value => Number(value.toFixed(4));
  const ingredients = original.ingredients.map(row => {
    if (!servings) return { ...row, amount: null, unit: "" };
    if (ratio === 1) return row;
    // This water steams the eggs in the appliance independently of their number.
    if (/pressure cooker/i.test(original.steps) && /\bboiled eggs?\b/i.test(meal.name)
        && /^water$/i.test(row.name)) return row;
    const unit = row.unit ? row.unit.replace(/\+.*/, part => scaleMeasures(part, ratio)) : "";
    const amount = row.amount == null ? null : round(row.amount * ratio);
    // Imports can keep weight ranges and mixed measures in the text (e.g. "oil (1 & ½ tbsp)").
    const name = row.name
      .replace(/^\+?\s*[\d¼½¾⅓⅔⅛⅜⅝⅞][\d\s./¼½¾⅓⅔⅛⅜⅝⅞&–-]*(?=\s+\w)/, part => scaleMeasures(part, ratio))
      .replace(/\(\s*[\d¼½¾⅓⅔⅛⅜⅝⅞][^()]*\)/g, part => /\bper\b/i.test(part) ? part : scaleMeasures(part, ratio));
    return { ...row, name, unit, amount };
  });
  return { ...original, servings, ingredients, limit, scaled: ratio < 1 };
}

function renderServingHint() {
  const hint = document.querySelector("#householdPortions");
  if (!hint) return;
  const n = document.querySelector("#recipeServings").valueAsNumber;
  const limit = householdLimit(mealNameInput.value);
  hint.textContent = Number.isInteger(n) && n > limit
    ? `Enter amounts for ${n} people. The card and shopping list scale them to ${limit}.`
    : `Household limit: ${limit} people. Enter the number the listed amounts serve.`;
}

function openRecipeCard(id) {
  recipeCardMealId = id;
  renderRecipeCard();
  recipeCard.showModal();
}

function renderRecipeCard() {
  const meal = state.meals.find(item => item.id === recipeCardMealId);
  const body = document.querySelector("#recipeCardBody");
  body.replaceChildren();
  document.querySelector("#recipeCardTitle").textContent = meal?.name ?? "Recipe no longer available";
  document.querySelector("#editRecipeCard").disabled = !meal;
  if (!meal) return;
  const recipe = householdRecipe(meal);
  const portions = recipe.servings ? `${recipe.servingsEstimated ? "About " : "Serves "}${recipe.servings}${recipe.servingsEstimated ? " people" : ""}`
    : `Plan for up to ${recipe.limit}`;
  const meta = [portions, recipe.prepMinutes !== null ? `${recipe.prepMinutes} min prep` : ""].filter(Boolean);
  function block(tag, text) {
    const element = document.createElement(tag);
    element.textContent = text;
    body.append(element);
    return element;
  }
  if (meta.length) block("p", meta.join(" · "));
  if (recipe.ingredients.length) {
    block("h3", "Ingredients");
    const list = block("ul", "");
    for (const ingredient of recipe.ingredients) {
      const li = document.createElement("li");
      li.textContent = [ingredient.amount == null ? null : Number(ingredient.amount.toFixed(3)), ingredient.unit, ingredient.name].filter(v => v != null && v !== "").join(" ");
      list.append(li);
    }
  }
  if (recipe.scaled && /\b\d+(?:[./]\d+)?\s*(?:cups?|tbsp|tsp|tablespoons?|teaspoons?|g|grams?|ml|oz|eggs?|onions?|potatoes)\b/i.test(recipe.steps)) {
    block("p", `Use the ingredient amounts above. Quantities written into the steps are for the original batch.`);
  }
  if (recipe.steps) { block("h3", "Cooking steps"); block("p", recipe.steps); }
  if (meal.notes) { block("h3", "Notes"); block("p", "").innerHTML = linkifyText(meal.notes); }
}

function addIngredientRow(ingredient = {}) {
  const row = document.createElement("div");
  row.className = "ingredient-row";
  row.innerHTML = `<div class="ingredient-top"><label>Ingredient<input class="ingredient-name" maxlength="100" required></label>
    <button class="icon-button subtle" type="button" aria-label="Remove ingredient">×</button></div>
    <div class="tool-row"><label>Quantity<input class="ingredient-amount" type="number" step="any" min="0.000001" max="1000000" inputmode="decimal"></label>
    <label>Unit<input class="ingredient-unit" maxlength="32" placeholder="e.g. cups"></label></div>
    <label>Aisle<select class="ingredient-aisle"></select></label>`;
  const name = row.querySelector(".ingredient-name");
  name.value = ingredient.name ?? "";
  row.querySelector(".ingredient-amount").value = ingredient.amount ?? "";
  row.querySelector(".ingredient-unit").value = ingredient.unit ?? "";
  const select = row.querySelector("select");
  select.add(new Option("Choose automatically", ""));
  for (const aisle of aislePatterns.keys()) select.add(new Option(aisle, aisle));
  if (ingredient.aisle && !aislePatterns.has(ingredient.aisle)) select.add(new Option(ingredient.aisle, ingredient.aisle));
  select.value = ingredient.aisle ?? "";
  row.querySelector("button").addEventListener("click", () => {
    row.remove();
    document.querySelector("#addIngredient").focus();
  });
  ingredientRows.append(row);
  return name;
}

let recipeInEditor;

function fillRecipeFields(recipe) {
  const value = emptyRecipe(recipe);
  recipeInEditor = value;
  recipeFields.dataset.ingredientSource = value.ingredientSource;
  recipeFields.dataset.methodSource = value.methodSource;
  document.querySelector("#recipeMinutes").value = value.prepMinutes ?? "";
  document.querySelector("#recipeServings").value = value.servings ?? "";
  document.querySelector("#recipeSteps").value = value.steps;
  ingredientRows.replaceChildren();
  value.ingredients.forEach(addIngredientRow);
  renderServingHint();
}

function loadRecipeForm(recipe) {
  resetRecipeLookup();
  fillRecipeFields(recipe);
  recipeDetails.open = hasRecipeDetails(recipe);
}

function readRecipeForm() {
  const number = input => input.value === "" ? null : input.valueAsNumber;
  const draft = { servings: number(document.querySelector("#recipeServings")), prepMinutes: number(document.querySelector("#recipeMinutes")),
    steps: document.querySelector("#recipeSteps").value.trim(),
    ingredientSource: recipeFields.dataset.ingredientSource || "", methodSource: recipeFields.dataset.methodSource || "",
    ingredients: Array.from(ingredientRows.children, row => ({
      name: row.querySelector(".ingredient-name").value.trim(),
      amount: number(row.querySelector(".ingredient-amount")),
      unit: row.querySelector(".ingredient-unit").value.trim(), aisle: row.querySelector("select").value,
    })) };
  draft.servingsEstimated = recipeInEditor.servingsEstimated && draft.servings === recipeInEditor.servings;
  const changedIngredients = draft.ingredients.some(row => row.name)
    && JSON.stringify(draft.ingredients) !== JSON.stringify(recipeInEditor.ingredients);
  draft.personallyEdited = Boolean((draft.steps || draft.ingredients.some(row => row.name))
    && (recipeInEditor.personallyEdited || (draft.steps && draft.steps !== recipeInEditor.steps) || changedIngredients));
  return draft;
}

function mergeRecipe(draft, original, saved) {
  const base = emptyRecipe(original), current = emptyRecipe(saved);
  const value = { ...current }, conflicts = [];
  for (const field of Object.keys(base)) {
    const edit = JSON.stringify(draft[field]), before = JSON.stringify(base[field]), latest = JSON.stringify(current[field]);
    if (edit === before) continue;
    if (latest !== before && latest !== edit) conflicts.push(field);
    value[field] = draft[field];
  }
  return { value, conflicts };
}

function matchesLibrarySearch(meal) {
  const recipe = emptyRecipe(meal.recipe);
  if (libraryMinutes.value && (recipe.prepMinutes === null || recipe.prepMinutes > Number(libraryMinutes.value))) return false;
  const text = normalizedMealName([meal.name, meal.notes, ...recipe.ingredients.map(i => i.name),
    recipe.prepMinutes === null ? "" : `${recipe.prepMinutes} minutes`].join(" "));
  return normalizedMealName(libraryQuery.value).split(" ").every(word => text.includes(word));
}

function closeLibrarySearch() {
  librarySearch.hidden = true;
  libraryQuery.value = libraryMinutes.value = "";
  document.querySelector("#searchButton").setAttribute("aria-expanded", "false");
  renderMeals();
}

function resetTransfer(slot) {
  transferDetails.open = false;
  transferAction.value = "move";
  transferType.value = slot.mealType;
  const tomorrow = addDays(slot.date, 1);
  transferDate.value = toDateKey(tomorrow);
  if (transferDateText) transferDateText.value = formatDate(tomorrow);
}

function transferPlan(planner) {
  const from = state.selectedSlot.key;
  const to = transferDate.value + ":" + transferType.value.toLowerCase();
  const action = transferAction.value;
  const src = getAssignedMealIds(from, planner.assignments), dst = getAssignedMealIds(to, planner.assignments);
  if (!src.length) return { error: "There are no dishes to transfer." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(transferDate.value)) return { error: "Enter a valid date in DD-MM-YYYY format." };
  if (from === to) return { error: "Choose a different destination slot." };
  const next = action === "swap" ? src : [...new Set([...dst, ...src])];
  if (next.length > MAX_DISHES_PER_SLOT) return { error: "Those dishes would exceed the four-dish limit. Choose another slot or swap." };
  if (action === "copy" && next.length === dst.length) return { error: "These dishes are already in that slot." };
  const assignments = { ...planner.assignments };
  setSlotMealIds(assignments, to, next);
  if (action !== "copy") setSlotMealIds(assignments, from, action === "swap" ? dst : []);
  return { from, to, src, dst, next, assignments };
}

function updateTransferPreview() {
  transferDetails.hidden = !getAssignedMealIds(state.selectedSlot.key).length;
  const plan = transferPlan(state);
  const names = ids => ids.map(id => state.meals.find(m => m.id === id)?.name ?? "Unavailable dish").join(", ") || "Empty";
  const sourceAfter = transferAction.value === "swap" ? plan.dst : transferAction.value === "copy" ? plan.src : [];
  document.querySelector("#transferPreview").textContent = plan.error ||
    `Destination: ${names(plan.dst)} → ${names(plan.next)}. Original slot: ${names(sourceAfter)}.`;
  transferApply.textContent = transferAction.selectedOptions[0].textContent;
  transferApply.disabled = Boolean(plan.error) || state.assignmentSaving;
  document.querySelector("#transferFields").disabled = state.assignmentSaving;
}

async function applyTransfer() {
  if (state.saving) return;
  const plan = transferPlan(state);
  if (plan.error) return;
  const changes = { meals: state.meals, assignments: plan.assignments };
  const message = { move: "Dishes moved", copy: "Dishes copied", swap: "Slots swapped" }[transferAction.value];
  state.assignmentSaving = true;
  renderAssignDialog();
  const saved = await saveData(assignDialog, changes, message, latest => {
    const updated = transferPlan(latest);
    if (updated.error || JSON.stringify(updated.src) !== JSON.stringify(plan.src)
      || JSON.stringify(updated.dst) !== JSON.stringify(plan.dst)) return null;
    return { meals: latest.meals, assignments: updated.assignments };
  });
  state.assignmentSaving = false;
  renderAssignDialog();
  if (saved) assignDialog.close();
}

function groceryAisle(name) {
  if (/\bfrozen\b/i.test(name)) return "Frozen";
  for (const [aisle, pattern] of aislePatterns) if (pattern?.test(name)) return aisle;
  return "Pantry & other";
}

function groceryUnit(unit) {
  const text = normalizedMealName(unit);
  const aliases = { cups: "cup", grams: "g", gram: "g", kilograms: "kg", kilogram: "kg",
    litres: "l", liters: "l", tablespoons: "tbsp", tablespoon: "tbsp", teaspoons: "tsp", teaspoon: "tsp",
    pieces: "piece", cloves: "clove" };
  return Object.hasOwn(aliases, text) ? aliases[text] : text;
}

function weeklyGroceries() {
  const items = new Map(), missing = new Set();
  const meals = new Map(state.meals.map(meal => [meal.id, meal]));
  for (let i = 0; i < 7; i++) {
    const day = toDateKey(addDays(state.weekStart, i));
    for (const type of MEAL_TYPES) {
      for (const id of getAssignedMealIds(day + ":" + type.toLowerCase())) {
        const meal = meals.get(id);
        if (!meal) continue;
        if (!meal.recipe?.ingredients?.length) missing.add(meal.name);
        for (const ingredient of householdRecipe(meal).ingredients) {
          const key = normalizedMealName(ingredient.name);
          const item = items.get(key) ?? { key, name: ingredient.name, aisle: "", amounts: new Map(), unspecified: false };
          if (!item.aisle && ingredient.aisle) item.aisle = ingredient.aisle;
          const unit = groceryUnit(ingredient.unit);
          if (ingredient.amount === null) item.unspecified = true;
          else item.amounts.set(unit, (item.amounts.get(unit) ?? 0) + ingredient.amount);
          items.set(key, item);
        }
      }
    }
  }
  for (const item of items.values()) item.aisle ||= groceryAisle(item.name);
  return { items: [...items.values()].sort((a,b) => a.aisle.localeCompare(b.aisle) || a.name.localeCompare(b.name)), missing };
}

function renderShopping() {
  const list = document.querySelector("#shoppingItems");
  list.replaceChildren();
  const week = toDateKey(state.weekStart);
  document.querySelector("#shoppingRange").textContent = `${formatDate(state.weekStart)} – ${formatDate(addDays(state.weekStart, 6))}`;
  const { items, missing } = weeklyGroceries();
  if (!items.length) list.textContent = missing.size ? "Add ingredients to the scheduled recipes to build this list." : "No dishes planned for this week.";
  document.querySelector("#shoppingMissing").textContent = missing.size ? "Recipes without ingredients: " + [...missing].sort().join(", ") : "";
  let lastAisle;
  const format = new Intl.NumberFormat(undefined, { maximumFractionDigits: 6 });
  for (const item of items) {
    if (item.aisle !== lastAisle) {
      const title = document.createElement("h3");
      title.textContent = lastAisle = item.aisle;
      list.append(title);
    }
    const label = document.createElement("label"), check = document.createElement("input"), text = document.createElement("span");
    label.className = "shopping-item";
    check.type = "checkbox";
    check.checked = state.shoppingChecked?.[week]?.[item.key] === true;
    const amounts = [...item.amounts].map(([unit, total]) => (format.format(total) + " " + unit).trim());
    if (item.unspecified && amounts.length) amounts.push("as needed");
    text.textContent = item.name + (amounts.length ? " · " + amounts.join(" + ") : "");
    check.addEventListener("change", async () => {
      if (state.saving) { renderShopping(); return; }
      const changes = { shoppingCheck: { week, item: item.key, checked: check.checked } };
      list.querySelectorAll("input").forEach(input => { input.disabled = true; });
      await saveData(shoppingDialog, changes, "Shopping list updated", () => changes);
      renderShopping();
    });
    label.append(check, text);
    list.append(label);
  }
}

let activeLookup;
function resetRecipeLookup() {
  if (!document.querySelector("#recipeAutofill")) return;
  activeLookup?.abort();
  document.querySelector("#recipeLookupChoices").replaceChildren();
  document.querySelector("#recipeLookupStatus").textContent = "";
  document.querySelector("#recipeAutofill").disabled = false;
}

function savedVideoId(notes) {
  for (const match of notes.matchAll(/(?:https?:\/\/)?(?:www\.|m\.)?(?:youtu\.be|youtube\.com)\/[^\s<>]+/gi)) {
    try {
      const url = new URL(/^https?:/i.test(match[0]) ? match[0] : "https://" + match[0]);
      const id = url.hostname.endsWith("youtu.be") ? url.pathname.slice(1) :
        url.pathname === "/watch" ? url.searchParams.get("v") : url.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)/)?.[1];
      if (/^[\w-]{11}$/.test(id || "")) return id;
    } catch { /* Continue with other links in the notes. */ }
  }
  return "";
}

function addRecipeFields(current, incoming) {
  const added = [];
  if (!current.ingredients.some(item => item.name || item.amount || item.unit) && incoming.ingredients.length) {
    current.ingredients = incoming.ingredients; current.ingredientSource = incoming.sourceUrl; added.push("ingredients");
  }
  if (!current.steps && incoming.steps) {current.steps = incoming.steps; current.methodSource = incoming.sourceUrl; added.push("steps");}
  for (const key of ["servings","prepMinutes"]) if (current[key] === null && incoming[key] !== null) {
    current[key] = incoming[key];
    if (key === "servings") current.servingsEstimated = incoming.servingsEstimated === true;
    added.push(key === "prepMinutes" ? "prep time" : "servings");
  }
  return added;
}

async function autofillNewMeal(meal) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch("recipe-lookup.php", {method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({action: "auto", name: meal.name, video: savedVideoId(meal.notes)}), signal: controller.signal});
    const data = await response.json();
    if (!response.ok || data.error) return "Meal saved. Recipe lookup unavailable.";
    if (!data.recipe) return "Meal saved. No matching recipe found.";
    addRecipeFields(meal.recipe, data.recipe);
    fillRecipeFields(meal.recipe);
    return data.recipe.steps ? "Meal and recipe saved" : "Meal and ingredients saved";
  } catch {
    return "Meal saved. Recipe lookup unavailable.";
  } finally {
    clearTimeout(timeout);
  }
}

async function lookupRecipe(params) {
  resetRecipeLookup();
  const status = document.querySelector("#recipeLookupStatus"), choices = document.querySelector("#recipeLookupChoices");
  const button = document.querySelector("#recipeAutofill");
  const controller = new AbortController();
  activeLookup = controller;
  const dish = mealNameInput.value.trim(), notes = mealNotesInput.value;
  function option(label, request) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "text-action"; b.style.display = "block"; b.textContent = label;
    b.addEventListener("click", () => lookupRecipe(request)); choices.append(b);
  }
  status.textContent = params.action === "video" ? "Reading the linked YouTube recipe…" : "Looking up recipes…";
  button.disabled = true;
  try {
    const response = await fetch("recipe-lookup.php", {method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify(params), signal:controller.signal});
    const data = await response.json();
    if (controller.signal.aborted || !mealDialog.open || state.mealSaving) return;
    if (dish !== mealNameInput.value.trim() || notes !== mealNotesInput.value) { status.textContent = "Dish or link changed. Run autofill again."; return; }
    if (!response.ok || data.error) throw new Error(data.error || "Recipe lookup failed.");
    if (data.choices) {
      status.textContent = data.choices.length ? "Choose the recipe that matches your dish." : "No matching recipes found. Try a more specific dish name.";
      for (const row of data.choices) option(row.title + " · " + new URL(row.url).hostname.replace(/^www\./,""), {action:"import",url:row.url});
      return;
    }
    const current = readRecipeForm(), incoming = data.recipe;
    const added = addRecipeFields(current, incoming);
    fillRecipeFields(current);
    status.textContent = added.length ? "Filled " + added.join(", ") + ". Review and save." : "Your existing fields are already filled.";
    if (params.action === "video" && !current.steps) {
      status.textContent += " The description has no written method.";
      option("Find a written method", {action:"search",name:dish});
    }
  } catch (error) {
    if (controller.signal.aborted) return;
    status.textContent = error.message || "Unable to load the recipe.";
    if (params.action === "video") option("Find a written recipe", {action:"search",name:dish});
  } finally { if (activeLookup === controller) button.disabled = false; }
}

function setupMealTools() {
  mealNameInput.addEventListener("input", renderServingHint);
  document.querySelector("#recipeServings").addEventListener("input", renderServingHint);
  document.querySelector("#recipeAutofill")?.addEventListener("click", () => {
    const video = savedVideoId(mealNotesInput.value);
    if (!mealNameInput.value.trim()) {mealNameInput.focus(); return;}
    lookupRecipe(video ? {action:"video",video} : {action:"search",name:mealNameInput.value.trim()});
  });
  mealDialog.addEventListener("close", resetRecipeLookup);
  document.querySelector("#closeRecipeCard").addEventListener("click", () => recipeCard.close());
  document.querySelector("#editRecipeCard").addEventListener("click", () => { recipeCard.close(); openEditMealDialog(recipeCardMealId); });
  document.querySelector("#searchButton").addEventListener("click", event => {
    if (!librarySearch.hidden) { closeLibrarySearch(); return; }
    librarySearch.hidden = false;
    event.currentTarget.setAttribute("aria-expanded", "true");
    setMealsExpanded(true);
    renderMeals();
    libraryQuery.focus();
  });
  libraryQuery.addEventListener("input", renderMeals);
  libraryMinutes.addEventListener("change", renderMeals);
  document.querySelector("#addIngredient").addEventListener("click", () => {
    if (ingredientRows.children.length < 100) addIngredientRow().focus();
  });
  transferDateText?.addEventListener("input", () => {
    const digits = transferDateText.value.replace(/^(\d{2})(\d{2})(\d{4})$/, "$1-$2-$3");
    const match = /^(\d{2})-(\d{2})-(\d{4})$/.exec(digits);
    transferDate.value = "";
    if (match) {
      const [, day, month, year] = match;
      // The native input rejects impossible dates, including invalid leap days.
      transferDate.value = `${year}-${month}-${day}`;
      if (transferDate.value) transferDateText.value = formatDate(new Date(transferDate.value + "T12:00:00"));
    }
    updateTransferPreview();
  });
  transferDate.addEventListener("input", () => {
    if (transferDateText) transferDateText.value = transferDate.value ? formatDate(new Date(transferDate.value + "T12:00:00")) : "";
    updateTransferPreview();
  });
  for (const input of [transferAction, transferType]) input.addEventListener("input", updateTransferPreview);
  transferDetails.addEventListener("toggle", () => { if (transferDetails.open) closeMealOptions(); });
  transferApply.addEventListener("click", applyTransfer);
  document.querySelector("#shoppingButton").addEventListener("click", () => {
    renderShopping();
    setSaveError(shoppingDialog);
    shoppingDialog.showModal();
  });
  document.querySelector("#closeShopping").addEventListener("click", () => { if (!state.saving) shoppingDialog.close(); });
  shoppingDialog.addEventListener("cancel", event => { if (state.saving) event.preventDefault(); });
}
