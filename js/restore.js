
/* =====================================================
   THE LITTLE BAKEBOOK
   Restore full ZIP backups
===================================================== */

(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);

  let selectedBackup = null;

  function showWarning(message) {
    const element = $("restore-warnings");
    element.textContent = message;
    element.classList.remove("hidden");
  }

  function clearPreview() {
    selectedBackup = null;
    $("restore-preview-area").classList.add("hidden");
    $("restore-start").disabled = true;
    $("restore-confirm").checked = false;
    $("restore-counts").textContent = "";
    $("restore-warnings").textContent = "";
    $("restore-warnings").classList.add("hidden");
  }

  function validateBackup(backup, zip) {
    if (!backup || typeof backup !== "object") {
      throw new Error("backup.json is not a valid object.");
    }

    if (!Array.isArray(backup.recipes)) {
      throw new Error("The backup is missing its recipes list.");
    }

    if (!Array.isArray(backup.reviews)) {
      throw new Error("The backup is missing its reviews list.");
    }

    if (!Array.isArray(backup.photos)) {
      throw new Error("The backup is missing its photos list.");
    }

    for (const recipe of backup.recipes) {
      if (!recipe || !recipe.id || !recipe.name) {
        throw new Error("A recipe record is missing its ID or name.");
      }
    }

    for (const review of backup.reviews) {
      if (!review || !review.recipe_id) {
        throw new Error("A review record is missing its recipe ID.");
      }
    }

    for (const photo of backup.photos) {
      if (!photo || !photo.recipe_id) {
        throw new Error("A photo record is missing its recipe ID.");
      }

      if (photo.backup_file !== null &&
          photo.backup_file !== undefined &&
          !zip.file(photo.backup_file)) {
        throw new Error(
          `A photo file is missing from the ZIP: ${photo.backup_file}`
        );
      }
    }

    return true;
  }

  async function previewBackup() {
    clearPreview();

    const file = $("restore-zip").files[0];

    if (!file) {
      showWarning("Please choose a ZIP backup first.");
      return;
    }

    if (!file.name.toLowerCase().endsWith(".zip")) {
      showWarning("Please select a ZIP file.");
      return;
    }

    const button = $("restore-preview");
    button.disabled = true;
    button.textContent = "Checking backup...";

    try {
      const zip = await window.JSZip.loadAsync(file);

      const backupFile = zip.file("backup.json");

      if (!backupFile) {
        throw new Error("This ZIP does not contain backup.json.");
      }

      const backup = JSON.parse(await backupFile.async("string"));

      validateBackup(backup, zip);

      const missingPhotos = backup.photos.filter(photo =>
        !photo.backup_file
      ).length;

      const usablePhotos = backup.photos.length - missingPhotos;

      selectedBackup = { zip, backup };

      $("restore-counts").textContent =
        `Recipes: ${backup.recipes.length}\n` +
        `Reviews: ${backup.reviews.length}\n` +
        `Photos: ${backup.photos.length}\n` +
        `Photos available to restore: ${usablePhotos}`;

      if (missingPhotos || (backup.photo_download_failures || []).length) {
        showWarning(
          `${missingPhotos} photo record(s) have no image in the ZIP. ` +
          `They can be restored as records only if their image is unavailable.`
        );
      }

      $("restore-preview-area").classList.remove("hidden");
      $("restore-confirm").checked = false;
      $("restore-start").disabled = true;

    } catch (error) {
      clearPreview();
      showWarning("Could not read this backup: " + error.message);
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

