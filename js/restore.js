
/* =====================================================
   THE LITTLE BAKEBOOK
   Restore Backup - validation and preview
===================================================== */

(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);

  let selectedBackup = null;

  function clearPreview() {
    selectedBackup = null;
    $("restore-preview-area").classList.add("hidden");
    $("restore-start").disabled = true;
    $("restore-confirm").checked = false;
    $("restore-counts").textContent = "";
    $("restore-warnings").textContent = "";
    $("restore-warnings").classList.add("hidden");
  }

  function showWarnings(messages) {
    const element = $("restore-warnings");

    if (!messages.length) {
      element.textContent = "No validation warnings found.";
    } else {
      element.textContent = messages.join("\n\n");
    }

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
  }

  function normalise(value) {
    return String(value || "").trim().toLowerCase();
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
      const zip = await window.JSZip.loadAsync(file);
      const backupFile = zip.file("backup.json");

      if (!backupFile) {
        throw new Error("The ZIP does not contain backup.json.");
      }

      const backup = JSON.parse(await backupFile.async("string"));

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
          String(existing.baked_on || "") === String(recipe.baked_on || "")
        )
      );

      const availablePhotos = backup.photos.filter(photo =>
        Boolean(photo.backup_file && zip.file(photo.backup_file))
      );

      const missingPhotos = backup.photos.length - availablePhotos.length;
      const warnings = [];

      if (duplicates.length) {
        warnings.push(
          `${duplicates.length} possible duplicate recipe(s) found. ` +
          "They will be listed for your review. No existing recipes will be overwritten."
        );
      }

      if (missingPhotos) {
        warnings.push(
          `${missingPhotos} photo(s) have no image file in the ZIP. ` +
          "Their photo records cannot be restored without the original image."
        );
      }

      if ((backup.photo_download_failures || []).length) {
        warnings.push(
          `${backup.photo_download_failures.length} photo download failure(s) were recorded when this backup was created.`
        );
      }

      if (!warnings.length) {
        warnings.push("No possible duplicates or missing photo files were found.");
      }

      selectedBackup = { zip, backup };

      $("restore-counts").textContent =
        `Recipes: ${backup.recipes.length}\n` +
        `Reviews: ${backup.reviews.length}\n` +
        `Photo records: ${backup.photos.length}\n` +
        `Photo files available: ${availablePhotos.length}\n` +
        `Possible duplicate recipes: ${duplicates.length}`;

      showWarnings(warnings);
      $("restore-preview-area").classList.remove("hidden");

    } catch (error) {
      clearPreview();
      showWarnings(["Could not read this backup: " + error.message]);
    } finally {
      button.disabled = false;
      button.textContent = "Preview backup";
    }
  }

  function updateConfirmation() {
    $("restore-start").disabled =
      !selectedBackup || !$("restore-confirm").checked;
  }

  document.addEventListener("DOMContentLoaded", () => {
    $("restore-preview").addEventListener("click", previewBackup);
    $("restore-confirm").addEventListener("change", updateConfirmation);
    $("restore-zip").addEventListener("change", clearPreview);
  });
})();
