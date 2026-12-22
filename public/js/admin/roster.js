import { del, getJson, putJson } from "../api.js";
import { escapeHtml } from "../format.js";
import { openConfirmDialog } from "../components/dialog.js";
import { showToast } from "../components/toast.js";

export function renderRosterView(container) {
  container.innerHTML = `
    <section class="panel">
      <h1 class="section-title" style="margin-bottom:var(--space-2)">Roster totals</h1>
      <p class="muted" style="font-size:var(--text-sm);margin-bottom:var(--space-4)">These counts are the denominators for placement percentages. Use <code>*</code> as the branch for a whole-batch total. Missing rows appear as unavailable rather than as zero.</p>
      <form id="ros-form" class="admin-toolbar">
        <div class="field"><label class="field-label" for="ros-batch">Batch (YYYY-YY)</label><input class="input" id="ros-batch" placeholder="2023-27" required></div>
        <div class="field"><label class="field-label" for="ros-branch">Branch (or *)</label><input class="input" id="ros-branch" placeholder="*" required></div>
        <div class="field"><label class="field-label" for="ros-total">Total students</label><input class="input" id="ros-total" type="number" min="1" step="1" required></div>
        <button type="submit" class="btn btn-primary">Save total</button>
      </form>
      <p id="ros-err" class="text-2" role="alert" style="font-size:var(--text-sm);margin-top:var(--space-2)" hidden></p>
    </section>
    <div id="ros-table" style="margin-top:var(--space-4)"></div>
  `;

  const form = container.querySelector("#ros-form");
  const errEl = container.querySelector("#ros-err");

  async function load() {
    const tbl = container.querySelector("#ros-table");
    try {
      const data = await getJson("/api/admin/roster");
      const rows = (data.items || []).map((r) => `<tr>
        <td class="num">${escapeHtml(r.batch)}</td>
        <td>${escapeHtml(r.branch)}</td>
        <td class="col-num">${r.total_students}</td>
        <td><div class="row-actions">
          <button type="button" class="btn btn-sm" data-ros-edit="${escapeHtml(r.batch)}|${escapeHtml(r.branch)}|${r.total_students}">Edit</button>
          <button type="button" class="btn btn-sm" data-ros-del="${escapeHtml(r.batch)}|${escapeHtml(r.branch)}">Delete</button>
        </div></td>
      </tr>`).join("");
      tbl.innerHTML = `<div class="table-wrap"><table class="data-table"><thead><tr><th>Batch</th><th>Branch</th><th class="col-num">Total students</th><th>Actions</th></tr></thead><tbody>${rows || '<tr><td colspan="4" class="muted">No roster totals configured yet.</td></tr>'}</tbody></table></div>`;

      for (const b of tbl.querySelectorAll("[data-ros-edit]")) {
        b.addEventListener("click", () => {
          const [batch, branch, total] = b.getAttribute("data-ros-edit").split("|");
          container.querySelector("#ros-batch").value = batch;
          container.querySelector("#ros-branch").value = branch;
          container.querySelector("#ros-total").value = total;
          container.querySelector("#ros-total").focus();
        });
      }
      for (const b of tbl.querySelectorAll("[data-ros-del]")) {
        b.addEventListener("click", async () => {
          const [batch, branch] = b.getAttribute("data-ros-del").split("|");
          const ok = await openConfirmDialog({
            title: "Delete roster total",
            message: `Remove roster total for ${batch} / ${branch}?`,
            confirmLabel: "Delete",
            triggerEl: b,
          });
          if (!ok) return;
          try {
            await del("/api/admin/roster", { batch, branch });
            showToast("Roster total removed");
            load();
          } catch (err) { showToast(err.detail || "Delete failed"); }
        });
      }
    } catch (err) {
      tbl.innerHTML = `<div class="error-box" role="alert">${escapeHtml(err.detail || "Unable to load roster totals.")}</div>`;
    }
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    errEl.hidden = true;
    const batch = container.querySelector("#ros-batch").value.trim();
    const branch = container.querySelector("#ros-branch").value.trim();
    const total_students = Number(container.querySelector("#ros-total").value);
    try {
      await putJson("/api/admin/roster", { rows: [{ batch, branch, total_students }] });
      form.reset();
      showToast("Roster total saved");
      load();
    } catch (err) {
      errEl.hidden = false;
      errEl.textContent = err.data?.errors?.map((x) => x.message).join(" · ") || err.detail || "Save failed.";
    }
  });

  load();
  return () => {};
}
