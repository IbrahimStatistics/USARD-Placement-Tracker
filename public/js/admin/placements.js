import { del, getBlob, getJson, patchJson, postJson } from "../api.js";
import { escapeHtml, formatDash, formatDate } from "../format.js";
import { openConfirmDialog, openDialog } from "../components/dialog.js";
import { renderPagination } from "../components/pagination.js";
import { sortableHeaderHtml, wireSortButtons } from "../components/table.js";
import { pillGroupHtml, wirePillGroups } from "../components/pills.js";
import { mountCompanyCombobox } from "../components/combobox.js";
import { showToast } from "../components/toast.js";

function formField(id, label, value, type = "text", required = false) {
  return `<div class="field">
    <label class="field-label" for="${id}">${escapeHtml(label)}</label>
    <input class="input" id="${id}" name="${id.replace(/^pl-/, "")}" type="${type}" value="${escapeHtml(value ?? "")}"${required ? " required" : ""}>
  </div>`;
}

export function renderPlacementsView(container) {
  let state = { q: "", batch: "", branch: "", company: "", needs_check: "", sort: "updated_at", dir: "desc", page: 1, limit: 25 };
  let meta = { batches: [], branches: [], companies: [], company_counts: {} };
  let debounce = null;
  let lastItems = [];
  let comboCtrl = null;
  let offFilterPills = null;
  let activeCtrl = null;

  container.innerHTML = `
    <section class="panel">
      <div class="panel-head">
        <h1 class="section-title">Placements</h1>
        <div class="form-actions">
          <button type="button" class="btn btn-sm" id="pl-export-btn">Export CSV</button>
          <button type="button" class="btn btn-primary btn-sm" id="pl-add-btn">Add placement</button>
        </div>
      </div>
      <div class="admin-toolbar">
        <div class="field"><label class="field-label" for="pl-q">Search</label><input class="input" id="pl-q" type="search" placeholder="Name, enrollment, company, role"></div>
        <div class="combo-slot" id="pl-company-slot" style="min-width:210px;flex:1 1 220px"></div>
      </div>
      <div class="admin-filter-pills" id="pl-filter-pills" style="margin-top:var(--space-3);display:flex;flex-wrap:wrap;gap:var(--space-3)"></div>
    </section>
    <div id="pl-table" style="margin-top:var(--space-4)"></div>
    <div id="pl-pages"></div>
  `;

  function renderFilterControls() {
    if (comboCtrl) comboCtrl.destroy();
    if (offFilterPills) offFilterPills();
    comboCtrl = mountCompanyCombobox(container.querySelector("#pl-company-slot"), {
      label: "Company",
      allLabel: "All companies",
      companies: meta.companies || [],
      counts: meta.company_counts || {},
      selected: state.company,
      onSelect: (val) => { state.company = val; state.page = 1; load(); },
    });
    const pillsHost = container.querySelector("#pl-filter-pills");
    pillsHost.innerHTML = [
      pillGroupHtml({ name: "batch", label: "Batch", allLabel: "All batches", items: meta.batches || [], selected: state.batch }),
      pillGroupHtml({ name: "branch", label: "Branch", allLabel: "All branches", items: meta.branches || [], selected: state.branch }),
      pillGroupHtml({
        name: "needs_check",
        label: "Needs check",
        allLabel: "All rows",
        items: [{ value: "1", label: "Flagged only" }, { value: "0", label: "Not flagged" }],
        selected: state.needs_check,
      }),
    ].join("");
    offFilterPills = wirePillGroups(pillsHost, (name, val) => {
      state[name] = val;
      state.page = 1;
      load();
    });
  }

  function openPlacementForm(existing = null, triggerEl = null) {
    const isEdit = Boolean(existing);
    let offerTypeValue = existing?.offer_type || "";
    const body = document.createElement("form");
    body.className = "card-list";
    body.innerHTML = `
      <div class="form-grid">
        ${formField("pl-enrollment_no", "Enrollment No (9–11 digits)", existing?.enrollment_no)}
        ${formField("pl-name", "Name", existing?.name, "text", true)}
        ${formField("pl-branch", "Branch", existing?.branch)}
        ${formField("pl-batch", "Batch (YYYY-YY)", existing?.batch)}
        ${formField("pl-company", "Company", existing?.company, "text", true)}
        ${formField("pl-role", "Role", existing?.role)}
        ${formField("pl-compensation_raw", "Expected Compensation", existing?.compensation_raw)}
        ${formField("pl-confidence", "Confidence", existing?.confidence)}
        ${formField("pl-compensation_source", "Compensation Source", existing?.compensation_source)}
        ${formField("pl-post_date", "Post Date (YYYY-MM-DD, DD-MM-YYYY, or MM-YYYY)", existing?.post_date)}
      </div>
      ${pillGroupHtml({
        name: "offer_type",
        label: "Offer Type",
        allLabel: "Unspecified",
        items: ["Full-time", "Internship", "PPO"],
        selected: offerTypeValue,
        allowDeselect: false,
      })}
      <div class="form-actions">
        <label class="checkbox-row"><input type="checkbox" name="date_is_approximate"${existing?.date_is_approximate ? " checked" : ""}> Month-only approximate date</label>
        <label class="checkbox-row"><input type="checkbox" name="needs_check"${existing?.needs_check ? " checked" : ""}> Needs check</label>
      </div>
      <p id="pl-roster-hint" class="muted" style="font-size:var(--text-sm)" hidden></p>
      <p id="pl-form-err" class="text-2" role="alert" style="font-size:var(--text-sm)" hidden></p>
      <div class="form-actions">
        <button type="submit" class="btn btn-primary">${isEdit ? "Save changes" : "Create placement"}</button>
        <button type="button" class="btn" data-cancel>Cancel</button>
      </div>
    `;

    const offFormPills = wirePillGroups(body, (_name, val) => { offerTypeValue = val; });
    let lookupTimer = null;
    const { close } = openDialog({
      title: isEdit ? `Edit #${existing.id}` : "Add placement",
      contentEl: body,
      triggerEl,
      onClose: () => {
        clearTimeout(lookupTimer);
        offFormPills();
      },
    });
    body.querySelector("[data-cancel]").addEventListener("click", close);
    const errEl = body.querySelector("#pl-form-err");
    const hintEl = body.querySelector("#pl-roster-hint");

    // Look the name up in the student roster and fill only what is still blank. A name that
    // matches nothing, or more than one student, fills nothing: the form keeps the fields
    // empty so the missing enrollment number is visible instead of assumed.
    body.querySelector("#pl-name").addEventListener("input", () => {
      clearTimeout(lookupTimer);
      hintEl.hidden = true;
      lookupTimer = setTimeout(async () => {
        const name = body.querySelector("#pl-name").value.trim();
        const enrEl = body.querySelector("#pl-enrollment_no");
        if (name.length < 3 || enrEl.value.trim()) return;
        try {
          const res = await getJson("/api/admin/students-roster/lookup", { name });
          if (res.status === "matched" && res.candidates?.length === 1) {
            const hit = res.candidates[0];
            enrEl.value = hit.enrollment_no || "";
            const batchEl = body.querySelector("#pl-batch");
            const branchEl = body.querySelector("#pl-branch");
            if (!batchEl.value.trim() && hit.batch) batchEl.value = hit.batch;
            if (!branchEl.value.trim() && hit.branch) branchEl.value = hit.branch;
            hintEl.hidden = false;
            hintEl.textContent = `Filled from the roster: ${hit.enrollment_no}${hit.batch ? `, ${hit.batch}` : ""}.`;
          } else if (res.status === "ambiguous") {
            hintEl.hidden = false;
            hintEl.textContent = `This name matches ${res.candidates.length} roster entries (${res.candidates.map((c) => c.enrollment_no).join(", ")}). Pick the enrollment number yourself.`;
          }
        } catch { /* the roster lookup is a convenience; saving still works without it */ }
      }, 350);
    });


    body.addEventListener("submit", async (e) => {
      e.preventDefault();
      errEl.hidden = true;
      const fd = new FormData(body);
      const payload = {
        enrollment_no: fd.get("enrollment_no") || null,
        name: String(fd.get("name") || "").trim(),
        branch: fd.get("branch") || null,
        batch: fd.get("batch") || null,
        company: String(fd.get("company") || "").trim(),
        role: fd.get("role") || null,
        compensation_raw: fd.get("compensation_raw") || null,
        confidence: fd.get("confidence") || null,
        compensation_source: fd.get("compensation_source") || null,
        offer_type: offerTypeValue || null,
        post_date: fd.get("post_date") || null,
        date_is_approximate: body.querySelector('[name="date_is_approximate"]').checked ? 1 : 0,
        needs_check: body.querySelector('[name="needs_check"]').checked ? 1 : 0,
      };
      try {
        if (isEdit) await patchJson(`/api/admin/placements/${existing.id}`, payload);
        else await postJson("/api/admin/placements", payload);
        close();
        showToast(isEdit ? "Placement updated" : "Placement created");
        load();
      } catch (err) {
        errEl.hidden = false;
        errEl.textContent = err.data?.errors?.length
          ? err.data.errors.map((x) => `${x.field}: ${x.message}`).join(" · ")
          : (err.detail || "Save failed.");
      }
    });
  }

  async function load() {
    if (activeCtrl) activeCtrl.abort();
    activeCtrl = new AbortController();
    const tbl = container.querySelector("#pl-table");
    try {
      const data = await getJson("/api/admin/placements", {
        q: state.q, batch: state.batch, branch: state.branch, company: state.company,
        needs_check: state.needs_check, sort: state.sort, dir: state.dir,
        limit: state.limit, offset: (state.page - 1) * state.limit,
      }, activeCtrl.signal);
      lastItems = data.items || [];
      const head = `<tr>
        ${sortableHeaderHtml({ key: "id", label: "ID", currentSort: state.sort, currentDir: state.dir, align: "right" })}
        ${sortableHeaderHtml({ key: "enrollment_no", label: "Enrollment", currentSort: state.sort, currentDir: state.dir })}
        ${sortableHeaderHtml({ key: "name", label: "Name", currentSort: state.sort, currentDir: state.dir })}
        <th>Branch</th><th>Batch</th>
        ${sortableHeaderHtml({ key: "company", label: "Company", currentSort: state.sort, currentDir: state.dir })}
        <th>Role</th><th class="col-num">Comp.</th>
        ${sortableHeaderHtml({ key: "post_date", label: "Date", currentSort: state.sort, currentDir: state.dir })}
        ${sortableHeaderHtml({ key: "needs_check", label: "Flag", currentSort: state.sort, currentDir: state.dir })}
        <th>Actions</th>
      </tr>`;

      const rows = lastItems.map((p) => `<tr>
        <td class="col-num">${p.id}</td>
        <td class="num">${formatDash(p.enrollment_no)}</td>
        <td>${escapeHtml(p.name)}</td>
        <td>${formatDash(p.branch)}</td>
        <td class="num">${formatDash(p.batch)}</td>
        <td>${escapeHtml(p.company)}</td>
        <td>${formatDash(p.role)}</td>
        <td class="col-num">${formatDash(p.compensation_raw)}</td>
        <td class="num">${formatDash(formatDate(p.post_date, p.date_is_approximate))}</td>
        <td>${p.needs_check ? '<span class="badge badge-soft">Check</span>' : '<span class="muted">—</span>'}</td>
        <td><div class="row-actions">
          <button type="button" class="btn btn-sm" data-edit="${p.id}">Edit</button>
          <button type="button" class="btn btn-sm" data-del="${p.id}">Delete</button>
        </div></td>
      </tr>`).join("");

      tbl.innerHTML = `<div class="table-wrap"><table class="data-table"><thead>${head}</thead><tbody>${rows || '<tr><td colspan="11" class="muted">No placements match.</td></tr>'}</tbody></table></div>`;
      wireSortButtons(tbl, state.sort, state.dir, (sort, dir) => { state.sort = sort; state.dir = dir; state.page = 1; load(); });

      for (const b of tbl.querySelectorAll("[data-edit]")) {
        b.addEventListener("click", () => {
          const item = lastItems.find((x) => String(x.id) === b.getAttribute("data-edit"));
          if (item) openPlacementForm(item, b);
        });
      }
      for (const b of tbl.querySelectorAll("[data-del]")) {
        b.addEventListener("click", async () => {
          const item = lastItems.find((x) => String(x.id) === b.getAttribute("data-del"));
          if (!item) return;
          const ok = await openConfirmDialog({
            title: "Delete placement",
            message: `Permanently delete ${item.name}'s offer from ${item.company}?`,
            confirmLabel: "Delete",
            triggerEl: b,
          });
          if (!ok) return;
          try {
            await del(`/api/admin/placements/${item.id}`);
            showToast("Placement deleted");
            if (lastItems.length === 1 && state.page > 1) state.page -= 1;
            load();
          } catch (err) { showToast(err.detail || "Delete failed"); }
        });
      }

      renderPagination(container.querySelector("#pl-pages"), {
        total: data.total, page: state.page, limit: state.limit,
        onPage: (page) => { state.page = page; load(); },
        onLimit: (limit) => { state.limit = limit; state.page = 1; load(); },
      });
    } catch (err) {
      if (err?.name === "AbortError") return;
      tbl.innerHTML = `<div class="error-box" role="alert">${escapeHtml(err.detail || "Unable to load placements.")}</div>`;
    }
  }

  container.querySelector("#pl-add-btn").addEventListener("click", (e) => openPlacementForm(null, e.currentTarget));
  container.querySelector("#pl-export-btn").addEventListener("click", async () => {
    try {
      const { blob, disposition } = await getBlob("/api/admin/placements.csv");
      const m = disposition.match(/filename="([^"]+)"/i);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = m ? m[1] : "placements-admin.csv";
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
    } catch (err) { showToast(err.detail || "Export failed"); }
  });

  container.querySelector("#pl-q").addEventListener("input", (e) => {
    clearTimeout(debounce);
    debounce = setTimeout(() => { state.q = e.target.value.trim(); state.page = 1; load(); }, 300);
  });

  (async () => {
    try { meta = await getJson("/api/meta"); } catch { /* ignore */ }
    renderFilterControls();
    load();
  })();

  return () => {
    clearTimeout(debounce);
    if (activeCtrl) activeCtrl.abort();
    if (comboCtrl) comboCtrl.destroy();
    if (offFilterPills) offFilterPills();
  };
}
