import { del, getJson, patchJson, postJson } from "../api.js";
import { escapeHtml, formatDate } from "../format.js";
import { openConfirmDialog } from "../components/dialog.js";
import { renderPagination } from "../components/pagination.js";
import { showToast } from "../components/toast.js";

export function renderAnnouncementsView(container) {
  let state = { page: 1, limit: 25, editingId: null };

  container.innerHTML = `
    <section class="panel">
      <h1 class="section-title" style="margin-bottom:var(--space-3)" id="ann-form-title">New announcement</h1>
      <form id="ann-form" class="card-list">
        <div class="form-grid">
          <div class="field"><label class="field-label" for="ann-title">Title</label><input class="input" id="ann-title" required></div>
          <div class="field"><label class="field-label" for="ann-date">Published date (YYYY-MM-DD, DD-MM-YYYY, or MM-YYYY)</label><input class="input" id="ann-date" placeholder="2026-11-01" required></div>
          <div class="field"><label class="field-label" for="ann-batch">Batch (optional, YYYY-YY)</label><input class="input" id="ann-batch" placeholder="2023-27"></div>
          <label class="checkbox-row"><input type="checkbox" id="ann-approx"> Only the month is known</label>
        </div>
        <div class="field"><label class="field-label" for="ann-body">Body</label><textarea class="textarea" id="ann-body" required></textarea></div>
        <p id="ann-err" class="text-2" role="alert" style="font-size:var(--text-sm)" hidden></p>
        <div class="form-actions">
          <button type="submit" class="btn btn-primary" id="ann-save-btn">Publish announcement</button>
          <button type="button" class="btn" id="ann-cancel-btn" hidden>Cancel edit</button>
        </div>
      </form>
    </section>
    <div id="ann-list" style="margin-top:var(--space-4)"></div>
    <div id="ann-pages"></div>
  `;

  const form = container.querySelector("#ann-form");
  const titleEl = container.querySelector("#ann-title");
  const dateEl = container.querySelector("#ann-date");
  const batchEl = container.querySelector("#ann-batch");
  const approxEl = container.querySelector("#ann-approx");
  const bodyEl = container.querySelector("#ann-body");
  const errEl = container.querySelector("#ann-err");
  const headingEl = container.querySelector("#ann-form-title");
  const saveBtn = container.querySelector("#ann-save-btn");
  const cancelBtn = container.querySelector("#ann-cancel-btn");

  function resetForm() {
    state.editingId = null;
    form.reset();
    headingEl.textContent = "New announcement";
    saveBtn.textContent = "Publish announcement";
    cancelBtn.hidden = true;
    errEl.hidden = true;
  }

  cancelBtn.addEventListener("click", resetForm);

  async function load() {
    const listEl = container.querySelector("#ann-list");
    try {
      const data = await getJson("/api/admin/announcements", {
        limit: state.limit,
        offset: (state.page - 1) * state.limit,
      });
      const items = data.items || [];
      const rows = items.map((a) => `<tr>
        <td>${escapeHtml(a.title)}</td>
        <td class="num">${escapeHtml(formatDate(a.published_on, a.date_is_approximate))}</td>
        <td class="num">${a.batch ? escapeHtml(a.batch) : '<span class="muted">—</span>'}</td>
        <td><div class="row-actions">
          <button type="button" class="btn btn-sm" data-ann-edit="${a.id}">Edit</button>
          <button type="button" class="btn btn-sm" data-ann-del="${a.id}">Delete</button>
        </div></td>
      </tr>`).join("");

      listEl.innerHTML = `<div class="table-wrap"><table class="data-table"><thead><tr><th>Title</th><th>Date</th><th>Batch</th><th>Actions</th></tr></thead><tbody>${rows || '<tr><td colspan="4" class="muted">No announcements yet.</td></tr>'}</tbody></table></div>`;

      for (const b of listEl.querySelectorAll("[data-ann-edit]")) {
        b.addEventListener("click", () => {
          const item = items.find((x) => String(x.id) === b.getAttribute("data-ann-edit"));
          if (!item) return;
          state.editingId = item.id;
          titleEl.value = item.title;
          dateEl.value = item.published_on;
          batchEl.value = item.batch || "";
          approxEl.checked = Boolean(item.date_is_approximate);
          bodyEl.value = item.body;
          headingEl.textContent = `Edit announcement #${item.id}`;
          saveBtn.textContent = "Save changes";
          cancelBtn.hidden = false;
          titleEl.focus();
        });
      }

      for (const b of listEl.querySelectorAll("[data-ann-del]")) {
        b.addEventListener("click", async () => {
          const item = items.find((x) => String(x.id) === b.getAttribute("data-ann-del"));
          if (!item) return;
          const ok = await openConfirmDialog({
            title: "Delete announcement",
            message: `Permanently delete "${item.title}"?`,
            confirmLabel: "Delete",
            triggerEl: b,
          });
          if (!ok) return;
          try {
            await del(`/api/admin/announcements/${item.id}`);
            showToast("Announcement deleted");
            if (items.length === 1 && state.page > 1) state.page -= 1;
            load();
          } catch (err) { showToast(err.detail || "Delete failed"); }
        });
      }

      renderPagination(container.querySelector("#ann-pages"), {
        total: data.total, page: state.page, limit: state.limit,
        onPage: (page) => { state.page = page; load(); },
      });
    } catch (err) {
      listEl.innerHTML = `<div class="error-box" role="alert">${escapeHtml(err.detail || "Unable to load announcements.")}</div>`;
    }
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    errEl.hidden = true;
    const payload = {
      title: titleEl.value.trim(),
      body: bodyEl.value.trim(),
      published_on: dateEl.value.trim(),
      date_is_approximate: approxEl.checked ? 1 : 0,
      batch: batchEl.value.trim() || null,
    };
    try {
      if (state.editingId) await patchJson(`/api/admin/announcements/${state.editingId}`, payload);
      else await postJson("/api/admin/announcements", payload);
      showToast(state.editingId ? "Announcement updated" : "Announcement published");
      resetForm();
      load();
    } catch (err) {
      errEl.hidden = false;
      errEl.textContent = err.data?.errors?.map((x) => `${x.field}: ${x.message}`).join(" · ") || err.detail || "Save failed.";
    }
  });

  load();
  return () => {};
}
