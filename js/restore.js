
/* =====================================================
   THE LITTLE BAKEBOOK
   Restore Backup - validation and duplicate preview
===================================================== */

(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);

  let selectedBackup = null;
  let hasDuplicates = false;

  function clearPreview() {
    selectedBackup = null;
    hasDuplicates = false;

    $("restore-preview-area").classList.add("hidden");
    $("restore-duplicates").classList.add("hidden");
    $("restore-duplicates-list").replaceChildren();

    $("restore-start").disabled = true;
    $("restore-confirm").checked = false;
    $("restore-allow-duplicates").checked = false;

    $("restore-counts").textContent = "";
    $("restore-warnings").textContent = "";
    $("restore-warnings").classList.add("hidden");
  }

  function showWarnings(messages) {
    const element = $("restore-warnings");
    element.textContent = messages.join("\n\n");
    element.classList.remove("hidden");
  }

  function validateBackup(backup, zip) {
    if (!backup || typeof backup !== "object") {
      throw new Error("Invalid backup.json file.");
    }

    for (const key of ["recipes", "reviews", "photos"]) {
      if (!Array.isArray(backup[key])) {
        throw new Error(`The backup is missing its ${key} list.`);
      }
    }

    const recipeIds = new Set();

    for (const recipe of backup.recipes) {
      if (!recipe || !recipe.id || !recipe.name) {
        throw new Error("A recipe is missing its ID or name.");
      }

      if (recipeIds.has(String(recipe.id))) {
        throw new Error("The backup contains duplicate recipe IDs.");
      }

      recipeIds.add(String(recipe.id));
    }

    for (const review of backup.reviews) {
      if (!review || !recipeIds.has(String(review.recipe_id))) {
        throw new Error("A review refers to a recipe that is missing.");
      }
    }

    for (const photo of backup.photos) {
      if (!photo || !recipeIds.has(String(photo.recipe_id))) {
        throw new Error("A photo refers to a recipe that is missing.");
      }

      if (photo.backup_file && !zip.file(photo.backup_file)) {
        throw new Error(
          `A photo file is missing: ${photo.backup_file}`
        );
      }
    }

    const reviewedRecipeIds = new Set();

    for (const review of backup.reviews) {
      const id = String(review.recipe_id);

      if (reviewedRecipeIds.has(id)) {
        throw new Error(
          "The backup contains more than one review for a recipe."
        );
      }

      reviewedRecipeIds.add(id);
    }
  }

  function normalise(value) {
    return String(value || "").trim().toLowerCase();
  }

  function recipeDescription(recipe) {
    const category = recipe.category || "Other";
    const date = recipe.baked_on || "No date recorded";

    return `${recipe.name} — ${category} — ${date}`;
  }

  function displayDuplicates(duplicates) {
    const area = $("restore-duplicates");
    const list = $("restore-duplicates-list");

    list.replaceChildren();

    if (!duplicates.length) {
      area.classList.add("hidden");
      return;
    }

    for (const recipe of duplicates) {
      const item = document.createElement("li");
      item.textContent = recipeDescription(recipe);
      list.appendChild(item);
    }

    area.classList.remove("hidden");
  }

  async function previewBackup() {
    clearPreview();

    const file = $("restore-zip").files[0];

    if (!file) {
      showWarnings(["Please select a ZIP backup first."]);
      return;
    }

    if (!file.name.toLowerCase().endsWith(".zip")) {
      showWarnings(["Please select a ZIP file."]);
      return;
    }

    const button = $("restore-preview");
    button.disabled = true;
    button.textContent = "Checking backup...";

    try {
      if (!window.JSZip) {
        throw new Error("The ZIP library did not load.");
      }

      const zip = await window.JSZip.loadAsync(file);
      const backupFile = zip.file("backup.json");

      if (!backupFile) {
        throw new Error("The ZIP does not contain backup.json.");
      }

      const backup = JSON.parse(
        await backupFile.async("string")
      );

      validateBackup(backup, zip);

      const bridge = window.BakebookRestore;
      const client = bridge?.getClient();
      const user = bridge?.getCurrentUser();

      if (!client || !user) {
        throw new Error("Please sign in before restoring a backup.");
      }

      const { data: existingRecipes, error } = await client
        .from("recipes")
        .select("name, category, baked_on")
        .eq("user_id", user.id);

      if (error) throw error;

      const duplicates = backup.recipes.filter(recipe =>
        (existingRecipes || []).some(existing =>
          normalise(existing.name) === normalise(recipe.name) &&
          normalise(existing.category) === normalise(recipe.category) &&
          String(existing.baked_on || "") ===
            String(recipe.baked_on || "")
        )
      );

      const availablePhotos = backup.photos.filter(photo =>
        Boolean(photo.backup_file && zip.file(photo.backup_file))
      );

      const missingPhotos =
        backup.photos.length - availablePhotos.length;

      const warnings = [];

      if (duplicates.length) {
        warnings.push(
          `${duplicates.length} possible duplicate recipe(s) found. ` +
          "Review the list before continuing. Existing recipes will not be overwritten."
        );
      }

      if (missingPhotos) {
        warnings.push(
          `${missingPhotos} photo(s) have no image file in the ZIP. ` +
          "Those photos cannot be restored."
        );
      }

      if ((backup.photo_download_failures || []).length) {
        warnings.push(
          `${backup.photo_download_failures.length} photo download failure(s) were recorded when this backup was created.`
        );
      }

      if (!warnings.length) {
        warnings.push(
          "No possible duplicates or missing photo files were found."
        );
      }

      selectedBackup = { zip, backup };
      hasDuplicates = duplicates.length > 0;

      $("restore-counts").textContent =
        `Recipes: ${backup.recipes.length}\n` +
        `Reviews: ${backup.reviews.length}\n` +
        `Photo records: ${backup.photos.length}\n` +
        `Photo files available: ${availablePhotos.length}\n` +
        `Possible duplicate recipes: ${duplicates.length}`;

      displayDuplicates(duplicates);
      showWarnings(warnings);

      $("restore-preview-area").classList.remove("hidden");
      updateConfirmation();

    } catch (error) {
      clearPreview();
      showWarnings([
        "Could not read this backup: " +
        (error.message || "Unknown error.")
      ]);
    } finally {
      button.disabled = false;
      button.textContent = "Check backup";
    }
  }

  function updateConfirmation() {
    const generalConfirmed = $("restore-confirm").checked;
    const duplicatesConfirmed =
      $("restore-allow-duplicates").checked;

    $("restore-start").disabled =
      !selectedBackup ||
      !generalConfirmed ||
      (hasDuplicates && !duplicatesConfirmed);
  }

  document.addEventListener("DOMContentLoaded", () => {
    $("restore-preview").addEventListener("click", previewBackup);

    $("restore-confirm").addEventListener(
      "change",
      updateConfirmation
    );

    $("restore-allow-duplicates").addEventListener(
      "change",
      updateConfirmation
    );

    $("restore-zip").addEventListener("change", clearPreview);
  });
})();
