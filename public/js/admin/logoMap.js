import { del, getJson, postJson, putJson } from "../api.js";
import { escapeHtml } from "../format.js";
import { openConfirmDialog } from "../components/dialog.js";
import { showToast } from "../components/toast.js";

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || "").split(",")[1] || "");
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

/**
 * Company logos without git: upload the image here, then point the company at it here. Both
 * live in Turso, so a new logo is two clicks and no deploy.
 */
export function renderLogoMapView(container) {
  container.innerHTML = `
    <section class="panel">
      <h1 class="section-title" style="margin-bottom:var(--space-2)">Company logos</h1>
      <p class="muted" style="font-size:var(--text-sm);margin-bottom:var(--space-4)">Upload the image, then map the company name to the file. A company with no mapping shows its initials instead. File names are lowercase letters, digits and dashes, ending .webp, .png, .svg or .jpg.</p>
      <div class="admin-toolbar">
        <div class="field">
          <label class="field-label" for="lg-files">Logo files</label>
          <input class="input" id="lg-files" type="file" accept=".webp,.png,.svg,.jpg,image/*" multiple>
        </div>
        <div class="form-actions"><button type="button" class="btn" id="lg-upload">Upload files</button></div>
      </div>
      <p id="lg-upload-msg" class="muted" style="font-size:var(--text-sm);margin-top:var(--space-2)" hidden></p>
    </section>
    <section class="panel" style="margin-top:var(--space-4)">
      <h2 class="sub-title" style="margin-bottom:var(--space-2)">Map a company</h2>
      <form id="lg-form" class="admin-toolbar">
        <div class="field"><label class="field-label" for="lg-company">Company name (exactly as the site shows it)</label><input class="input" id="lg-company" required></div>
        <div class="field"><label class="field-label" for="lg-file">Logo file</label><input class="input" id="lg-file" list="lg-file-options" placeholder="accenture.webp" required></div>
        <datalist id="lg-file-options"></datalist>
        <div class="form-actions"><button type="submit" class="btn btn-primary">Save mapping</button></div>
      </form>
      <p id="lg-err" class="text-2" role="alert" style="font-size:var(--text-sm);margin-top:var(--space-2)" hidden></p>
    </section>
    <div id="lg-table" style="margin-top:var(--space-4)"></div>
  `;

  const uploadInput = container.querySelector("#lg-files");
  const uploadBtn = container.querySelector("#lg-upload");
  const uploadMsg = container.querySelector("#lg-upload-msg");
  const form = container.querySelector("#lg-form");
  const errEl = container.querySelector("#lg-err");
  const tableEl = container.querySelector("#lg-table");
  const datalist = container.querySelector("#lg-file-options");

  async function load() {
    try {
      const data = await getJson("/api/admin/logo-map");
      datalist.innerHTML = (data.files || []).map((f) => `<option value="${escapeHtml(f.name)}"></option>`).join("");
      const rows = (data.items || []).map((r) => `<tr>
        <td>${escapeHtml(r.company)}</td>
        <td class="num">${escapeHtml(r.file)}</td>
        <td class="num">${escapeHtml(r.updated_at || "")}</td>
        <td><div class="row-actions">
          <button type="button" class="btn btn-sm" data-lg-edit="${escapeHtml(r.company)}|${escapeHtml(r.file)}">Change</button>
          <button type="button" class="btn btn-sm" data-lg-del="${escapeHtml(r.company)}">Remove</button>
        </div></td>
      </tr>`).join("");
      tableEl.innerHTML = `<section class="panel">
        <h2 class="sub-title" style="margin-bottom:var(--space-2)">Mappings (${data.count || 0})</h2>
        <div class="table-wrap"><table class="data-table"><thead><tr><th>Company</th><th>File</th><th>Updated</th><th>Actions</th></tr></thead><tbody>${rows || '<tr><td colspan="4" class="muted">No mappings yet.</td></tr>'}</tbody></table></div>
        <p class="muted" style="font-size:var(--text-sm);margin-top:var(--space-2)">${(data.missing_files || []).length ? `Mapped but not uploaded: ${(data.missing_files || []).map(escapeHtml).join(", ")}.` : ""}</p>
        <p class="muted" style="font-size:var(--text-sm)">${(data.unmapped_files || []).length ? `Uploaded but unmapped: ${(data.unmapped_files || []).map(escapeHtml).join(", ")}.` : ""}</p>
      </section>`;

      for (const b of tableEl.querySelectorAll("[data-lg-edit]")) {
        b.addEventListener("click", () => {
          const [company, file] = b.getAttribute("data-lg-edit").split("|");
          container.querySelector("#lg-company").value = company;
          container.querySelector("#lg-file").value = file;
          container.querySelector("#lg-company").focus();
        });
      }
      for (const b of tableEl.querySelectorAll("[data-lg-del]")) {
        b.addEventListener("click", async () => {
          const company = b.getAttribute("data-lg-del");
          const ok = await openConfirmDialog({
            title: "Remove mapping",
            message: `Remove the logo mapping for ${company}? The uploaded file stays.`,
            confirmLabel: "Remove",
            triggerEl: b,
          });
          if (!ok) return;
          try {
            await del("/api/admin/logo-map", { company });
            showToast("Mapping removed");
            load();
          } catch (err) { showToast(err.detail || "Remove failed"); }
        });
      }
    } catch (err) {
      tableEl.innerHTML = `<div class="error-box" role="alert">${escapeHtml(err.detail || "Unable to load logo mappings.")}</div>`;
    }
  }

  uploadBtn.addEventListener("click", async () => {
    const files = Array.from(uploadInput.files || []);
    uploadMsg.hidden = true;
    if (files.length === 0) {
      uploadMsg.hidden = false;
      uploadMsg.textContent = "Choose one or more image files first.";
      return;
    }
    uploadBtn.disabled = true;
    try {
      const payload = [];
      for (const file of files) payload.push({ name: file.name.toLowerCase(), data: await fileToBase64(file) });
      const res = await postJson("/api/admin/logos", { files: payload });
      uploadMsg.hidden = false;
      uploadMsg.textContent = `Uploaded ${res.stored_count}; rejected ${res.rejected_count}${res.rejected_count ? ` (${res.rejected.map((r) => `${r.name}: ${r.reason}`).join("; ")})` : ""}.`;
      uploadInput.value = "";
      load();
    } catch (err) {
      uploadMsg.hidden = false;
      uploadMsg.textContent = err.detail || "Upload failed.";
    } finally {
      uploadBtn.disabled = false;
    }
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    errEl.hidden = true;
    const company = container.querySelector("#lg-company").value.trim();
    const file = container.querySelector("#lg-file").value.trim().toLowerCase();
    try {
      const res = await putJson("/api/admin/logo-map", { items: [{ company, file }] });
      form.reset();
      showToast("Mapping saved");
      if ((res.missing_files || []).includes(file)) showToast(`${file} is mapped but not uploaded yet`);
      load();
    } catch (err) {
      errEl.hidden = false;
      errEl.textContent = err.data?.errors?.map((x) => x.message).join(" · ") || err.detail || "Save failed.";
    }
  });

  load();
  return () => {};
}
