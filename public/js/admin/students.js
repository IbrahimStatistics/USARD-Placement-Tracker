import { del, getJson, postForm } from "../api.js";
import { escapeHtml } from "../format.js";
import { openConfirmDialog } from "../components/dialog.js";
import { pillGroupHtml, wirePillGroups } from "../components/pills.js";
import { showToast } from "../components/toast.js";

/**
 * Student roster: the per-student list an import matches names against. The CSV is uploaded
 * here once (and again whenever the college sends a new export); nothing about it lives in
 * the repo.
 */
export function renderStudentsView(container) {
  let mode = "upsert";
  let q = "";

  container.innerHTML = `
    <section class="panel">
      <h1 class="section-title" style="margin-bottom:var(--space-2)">Student roster</h1>
      <p class="muted" style="font-size:var(--text-sm);margin-bottom:var(--space-4)">Upload the college roster as a CSV with the columns <code>Enrollment No, Name, Branch, Batch</code>. Imports use it to fill Enrollment No and Batch from a name. A name that matches nothing, or more than one student, is left blank and shown in the import preview instead of being guessed.</p>
      <form id="stu-form" class="admin-toolbar">
        <div class="field">
          <label class="field-label" for="stu-file">Roster CSV</label>
          <input class="input" id="stu-file" type="file" accept=".csv,text/csv" required>
        </div>
        ${pillGroupHtml({
          name: "mode",
          label: "Mode",
          items: [
            { value: "upsert", label: "Add and update" },
            { value: "replace", label: "Replace all" },
          ],
          selected: "upsert",
          hideAll: true,
          allowDeselect: false,
        })}
        <div class="form-actions">
          <button type="submit" class="btn btn-primary">Upload roster</button>
        </div>
      </form>
      <p id="stu-err" class="text-2" role="alert" style="font-size:var(--text-sm);margin-top:var(--space-2)" hidden></p>
      <div id="stu-summary" style="margin-top:var(--space-4)"></div>
    </section>
    <section class="panel" style="margin-top:var(--space-4)">
      <div class="admin-toolbar">
        <div class="field"><label class="field-label" for="stu-q">Search roster</label><input class="input" id="stu-q" type="search" placeholder="Name or enrollment number"></div>
        <div class="form-actions"><button type="button" class="btn btn-sm" id="stu-clear-batch">Clear a batch…</button></div>
      </div>
      <div id="stu-table" style="margin-top:var(--space-3)"></div>
    </section>
  `;

  const form = container.querySelector("#stu-form");
  const errEl = container.querySelector("#stu-err");
  const fileInput = container.querySelector("#stu-file");
  const summaryEl = container.querySelector("#stu-summary");
  const tableEl = container.querySelector("#stu-table");
  const searchInput = container.querySelector("#stu-q");

  const offPills = wirePillGroups(container, (name, val) => { if (name === "mode") mode = val; });

  function renderSummary(data) {
    const batches = (data.by_batch || []).map((b) => `${escapeHtml(b.batch)}: ${b.students}`).join(" · ");
    const branches = (data.by_branch || []).map((b) => `${escapeHtml(b.branch || "(blank)")}: ${b.students}`).join(" · ");
    summaryEl.innerHTML = `
      <div class="summary-grid">
        <div class="summary-stat"><div class="field-label">Students on roster</div><div class="summary-stat-val num">${data.roster_count ?? data.total ?? 0}</div></div>
      </div>
      <p class="muted" style="font-size:var(--text-sm);margin-top:var(--space-2)">${batches || "No batches yet."}</p>
      <p class="muted" style="font-size:var(--text-sm)">${branches || ""}</p>
    `;
  }

  async function load() {
    try {
      const data = await getJson("/api/admin/students-roster", { q, limit: 50 });
      renderSummary(data);
      const rows = (data.items || []).map((r) => `<tr>
        <td class="num">${escapeHtml(r.enrollment_no)}</td>
        <td>${escapeHtml(r.name)}</td>
        <td>${escapeHtml(r.branch || "")}</td>
        <td class="num">${escapeHtml(r.batch || "")}</td>
      </tr>`).join("");
      tableEl.innerHTML = `<div class="table-wrap"><table class="data-table"><thead><tr><th>Enrollment</th><th>Name</th><th>Branch</th><th>Batch</th></tr></thead><tbody>${rows || '<tr><td colspan="4" class="muted">No students on the roster yet. Upload a CSV above.</td></tr>'}</tbody></table></div>
        <p class="muted" style="font-size:var(--text-sm);margin-top:var(--space-2)">Showing ${(data.items || []).length} of ${data.total ?? 0}.</p>`;
    } catch (err) {
      tableEl.innerHTML = `<div class="error-box" role="alert">${escapeHtml(err.detail || "Unable to load the roster.")}</div>`;
    }
  }

  let debounce = null;
  searchInput.addEventListener("input", () => {
    q = searchInput.value.trim();
    clearTimeout(debounce);
    debounce = setTimeout(load, 250);
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    errEl.hidden = true;
    const file = fileInput.files?.[0];
    if (!file) {
      errEl.hidden = false;
      errEl.textContent = "Choose a CSV file first.";
      return;
    }
    if (mode === "replace") {
      const ok = await openConfirmDialog({
        title: "Replace the whole roster",
        message: "This deletes every student already on the roster before loading this CSV. Continue?",
        confirmLabel: "Replace roster",
        triggerEl: form.querySelector("button[type=submit]"),
      });
      if (!ok) return;
    }
    const fd = new FormData();
    fd.append("file", file);
    fd.append("mode", mode);
    const submitBtn = form.querySelector("button[type=submit]");
    submitBtn.disabled = true;
    try {
      const report = await postForm("/api/admin/students-roster", fd);
      showToast(`Roster saved: ${report.written_rows} row(s), ${report.roster_count} on roster`);
      fileInput.value = "";
      await load();
    } catch (err) {
      errEl.hidden = false;
      const detail = err.data?.errors?.slice(0, 6).map((x) => x.message).join(" · ");
      errEl.textContent = detail || err.detail || "Upload failed.";
    } finally {
      submitBtn.disabled = false;
    }
  });

  container.querySelector("#stu-clear-batch").addEventListener("click", async () => {
    const batch = window.prompt("Which batch should be removed from the roster? (YYYY-YY)");
    if (!batch) return;
    const ok = await openConfirmDialog({
      title: "Remove batch from roster",
      message: `Delete every roster row for ${batch}?`,
      confirmLabel: "Delete",
      triggerEl: container.querySelector("#stu-clear-batch"),
    });
    if (!ok) return;
    try {
      await del("/api/admin/students-roster", { batch });
      showToast("Roster rows removed");
      load();
    } catch (err) { showToast(err.detail || "Delete failed"); }
  });

  load();
  return () => {
    clearTimeout(debounce);
    offPills();
  };
}
