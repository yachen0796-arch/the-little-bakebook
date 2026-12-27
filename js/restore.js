/* =====================================================
   THE LITTLE BAKEBOOK
   Restore a full ZIP backup. This only ADDS records.
   It never updates or deletes anything.
===================================================== */

(() => {
  "use strict";

  const TYPES = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif",
    webp: "image/webp", heic: "image/heic", heif: "image/heif", avif: "image/avif", bmp: "image/bmp" };

  let selected = null;

  // The same old ID always gives the same new ID for this account,
  // so running a restore twice cannot import anything twice.
  async function newId(oldId) {
    const bytes = new TextEncoder().encode(`${currentUser.id}:${oldId}`);
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)))
      .map(b => b.toString(16).padStart(2, "0")).join("");
    return [hash.slice(0, 8), hash.slice(8, 12), hash.slice(12, 16), hash.slice(16, 20), hash.slice(20, 32)].join("-");
  }

  const key = r => [r.name, r.category || "Other", r.baked_on || ""]
    .map(v => String(v).trim().toLowerCase()).join("|");

  const pick = (row, columns) => Object.fromEntries(
    columns.filter(c => row[c] !== undefined && row[c] !== null).map(c => [c, row[c]])
  );

  const status = text => { $("restore-progress-text").textContent = text; };

  function reset() {
    selected = null;
    $("restore-preview-area").classList.add("hidden");
    $("restore-duplicates").classList.add("hidden");
    $("restore-duplicates-list").replaceChildren();
    $("restore-report").replaceChildren();
    $("restore-confirm").checked = false;
    $("restore-start").disabled = true;
    $("restore-progress").classList.add("hidden");
    status("");
  }

  async function readBackup(file) {
    const zip = await window.JSZip.loadAsync(file);
    const json = zip.file("backup.json");
    if (!json) throw new Error("The ZIP does not contain backup.json.");

    const backup = JSON.parse(await json.async("string"));
    backup.recipe_attempts = backup.recipe_attempts || [];

    for (const list of ["recipes", "reviews", "photos", "recipe_attempts"]) {
      if (!Array.isArray(backup[list])) throw new Error(`The backup is missing its ${list} list.`);
      if (backup[list].some(row => !row || !row.id)) throw new Error(`A record in ${list} has no ID.`);
    }

    const ids = new Set(backup.recipes.map(r => r.id));
    if (ids.size !== backup.recipes.length) throw new Error("The backup repeats a recipe ID.");
    if (backup.recipes.some(r => !r.name)) throw new Error("A recipe has no name.");
    for (const list of ["reviews", "photos", "recipe_attempts"]) {
      if (backup[list].some(row => !ids.has(row.recipe_id))) {
        throw new Error(`A record in ${list} belongs to a recipe that is not in the backup.`);
      }
    }
    return { zip, backup };
  }

  async function preview() {
    reset();
    const file = $("restore-zip").files[0];
    if (!file) return status("Please choose a ZIP backup first.");

    status("Checking backup…");
    try {
      const { zip, backup } = await readBackup(file);
      const existing = await fetchAllRows("recipes");
      const existingIds = new Set(existing.map(r => r.id));
      const existingKeys = new Set(existing.map(key));
      let resumed = 0;
      const duplicates = [];

      for (const recipe of backup.recipes) {
        if (existingIds.has(await newId(recipe.id))) resumed += 1;
        else if (existingIds.has(recipe.id) || existingKeys.has(key(recipe))) duplicates.push(recipe);
      }

      for (const recipe of duplicates) {
        const item = document.createElement("li");
        const label = document.createElement("label");
        const box = document.createElement("input");
        box.type = "checkbox";
        box.value = recipe.id;
        label.append(box, ` ${recipe.name} (${recipe.category || "Other"}, ${recipe.baked_on || "no date"})`);
        item.append(label);
        $("restore-duplicates-list").append(item);
      }
      $("restore-duplicates").classList.toggle("hidden", !duplicates.length);

      const missing = backup.photos.filter(p => !p.backup_file || !zip.file(p.backup_file)).length;
      $("restore-counts").textContent =
        `Recipes: ${backup.recipes.length}\n` +
        `Reviews: ${backup.reviews.length}\n` +
        `Attempts: ${backup.recipe_attempts.length}\n` +
        `Photos: ${backup.photos.length} (${missing} with no image file, which will be skipped)\n` +
        `Possible duplicates: ${duplicates.length}\n` +
        `Already restored earlier: ${resumed} (only missing items will be added)`;

      selected = { zip, backup, duplicates: new Set(duplicates.map(r => r.id)) };
      $("restore-preview-area").classList.remove("hidden");
      status("");
    } catch (error) {
      status("Could not read this backup: " + error.message);
    }
  }

  async function restore() {
    if (!selected || !$("restore-confirm").checked) return;

    const { zip, backup, duplicates } = selected;
    const chosen = new Set(Array.from(document.querySelectorAll("#restore-duplicates-list input:checked"), b => b.value));
    const added = { recipes: 0, reviews: 0, attempts: 0, photos: 0 };
    const failures = [];
    let already = 0;
    const controls = [$("restore-start"), $("restore-preview"), $("restore-zip")];
    const warn = event => { event.preventDefault(); event.returnValue = ""; };

    controls.forEach(c => { c.disabled = true; });
    window.addEventListener("beforeunload", warn);
    $("restore-report").replaceChildren();

    try {
      const now = await fetchBackupData();
      const have = table => new Set(now[table].map(row => row.id));
      const recipeIds = have("recipes");
      const attemptIds = have("recipe_attempts");
      const photoIds = have("photos");
      const reviewed = new Set(now.reviews.map(r => r.recipe_id));

      const recipeMap = new Map();
      const attemptMap = new Map();
      const total = backup.recipes.length + backup.reviews.length + backup.recipe_attempts.length + backup.photos.length;
      let done = 0;
      $("restore-progress").classList.remove("hidden");

      const step = async (label, work) => {
        status(`Restoring ${done + 1} of ${total}…`);
        try { await work(); }
        catch (error) { failures.push(`${label}: ${error.message}`); }
        done += 1;
        $("restore-progress").value = Math.round(done / total * 100);
      };

      const insert = async (table, row) => {
        const { error } = await supabaseClient.from(table).insert({ ...row, user_id: currentUser.id });
        if (error) throw error;
      };

      for (const recipe of backup.recipes) {
        await step(`Recipe "${recipe.name}"`, async () => {
          const id = await newId(recipe.id);
          if (recipeIds.has(id)) {
            already += 1;
          } else {
            if (duplicates.has(recipe.id) && !chosen.has(recipe.id)) return;
            await insert("recipes", { id, ...pick(recipe, ["name", "category", "difficulty", "baked_on",
              "source", "ingredients", "instructions", "created_at"]) });
            added.recipes += 1;
          }
          recipeMap.set(recipe.id, id);
        });
      }

      // Records of skipped or failed recipes are left out.
      for (const review of backup.reviews) {
        await step("A review", async () => {
          const recipeId = recipeMap.get(review.recipe_id);
          if (!recipeId) return;
          if (reviewed.has(recipeId)) { already += 1; return; }
          await insert("reviews", { id: await newId(review.id), recipe_id: recipeId,
            ...pick(review, ["rating", "review", "next_time", "created_at"]) });
          added.reviews += 1;
        });
      }

      for (const attempt of backup.recipe_attempts) {
        await step(`Attempt on ${attempt.made_on || "unknown date"}`, async () => {
          const recipeId = recipeMap.get(attempt.recipe_id);
          if (!recipeId) return;
          const id = await newId(attempt.id);
          if (attemptIds.has(id)) {
            already += 1;
          } else {
            await insert("recipe_attempts", { id, recipe_id: recipeId,
              ...pick(attempt, ["made_on", "rating", "notes", "created_at"]) });
            added.attempts += 1;
          }
          attemptMap.set(attempt.id, id);
        });
      }

      for (const photo of backup.photos) {
        const name = String(photo.backup_file || photo.storage_path || "photo").split("/").pop();
        await step(`Photo ${name}`, async () => {
          const recipeId = recipeMap.get(photo.recipe_id);
          if (!recipeId) return;
          const id = await newId(photo.id);
          if (photoIds.has(id)) { already += 1; return; }

          const entry = photo.backup_file && zip.file(photo.backup_file);
          if (!entry) throw new Error("no image file in the backup");
          if (photo.attempt_id && !attemptMap.has(photo.attempt_id)) throw new Error("its attempt was not restored");
          const type = TYPES[name.split(".").pop().toLowerCase()];
          if (!type) throw new Error("not a recognised image type");

          const file = new Blob([await entry.async("arraybuffer")], { type });
          const path = `${currentUser.id}/${recipeId}/${id}-${name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
          const { error } = await supabaseClient.storage.from(BUCKET)
            .upload(path, file, { contentType: type, upsert: false });
          // "Already exists" means an interrupted run uploaded this file.
          if (error && !/exists|duplicate/i.test(error.message)) throw error;

          await insert("photos", { id, recipe_id: recipeId, attempt_id: attemptMap.get(photo.attempt_id) || null,
            storage_path: path, ...pick(photo, ["caption", "created_at"]) });
          added.photos += 1;
        });
      }

      await loadAllData();
      const skipped = [...duplicates].filter(id => !recipeMap.has(id)).length;
      status(`${failures.length ? `Restore finished with ${failures.length} failure(s).` : "Restore finished successfully."} ` +
        `Added: ${added.recipes} recipes, ${added.reviews} reviews, ${added.attempts} attempts, ${added.photos} photos. ` +
        `Already there: ${already}. Duplicate recipes skipped: ${skipped}.`);
      for (const failure of failures) {
        const item = document.createElement("li");
        item.textContent = failure;
        $("restore-report").append(item);
      }
    } catch (error) {
      status("Restore stopped: " + error.message + " You can safely run it again.");
    } finally {
      window.removeEventListener("beforeunload", warn);
      controls.forEach(c => { c.disabled = false; });
      $("restore-confirm").checked = false;
      $("restore-start").disabled = true;
    }
  }

  $("restore-zip").addEventListener("change", reset);
  $("restore-preview").addEventListener("click", preview);
  $("restore-start").addEventListener("click", restore);
  $("restore-confirm").addEventListener("change", () => {
    $("restore-start").disabled = !selected || !$("restore-confirm").checked;
  });
})();
