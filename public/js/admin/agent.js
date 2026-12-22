import { getJson, postForm, postJson } from "../api.js";
import { escapeHtml, formatDash, formatDateTimeAsDate } from "../format.js";
import { openConfirmDialog, openDialog } from "../components/dialog.js";
import { renderPagination } from "../components/pagination.js";
import { pillGroupHtml, wirePillGroups } from "../components/pills.js";
import { showToast } from "../components/toast.js";

const SAMPLE_CURL = `curl -X POST https://<host>/api/agent/import \\
  -H "Authorization: Bearer <token>" \\
  -H "Content-Type: application/json" \\
  -d '{
    "mode": "dry_run",
    "source": "https://example.edu/notice.pdf",
    "note": "Fujitec, 3 USAR students, 22-12-2026",
    "rows": [{
      "enrollment_no": "01519051723",
      "name": "Aman Kumar",
      "branch": "IIoT",
      "batch": "2023-27",
      "company": "Fujitec",
      "role": "Not stated",
      "expected_compensation": "Not found",
      "confidence": "None",
      "compensation_source": "Result notice",
      "post_date": "22-12-2026",
      "offer_type": "Full-time"
    }]
  }'`;

function formatTs(ts) {
  if (!ts) return null;
  const d = formatDateTimeAsDate(ts);
  const t = String(ts).match(/T(\d{2}:\d{2})/);
  return d ? (t ? `${d} ${t[1]}` : d) : String(ts);
}

function sourceHtml(src) {
  if (!src) return formatDash(null);
  const safe = escapeHtml(src);
  if (/^https?:\/\//i.test(src)) return `<a href="${safe}" target="_blank" rel="noopener noreferrer">${safe}</a>`;
  return safe;
}

function renderResultBlock(r, banner = "") {
  const counts = [["Total", r.total_rows], ["Valid", r.valid_rows], ["Invalid", r.invalid_rows], ["Duplicates", r.duplicate_rows], ["Insertable", r.insertable_rows], ["Inserted", r.inserted_rows]];
  const msgList = (title, items) => !items?.length ? "" : `<div style="margin-top:var(--space-3)"><strong style="font-size:var(--text-sm)">${escapeHtml(title)} (${items.length})</strong><div class="table-wrap" style="margin-top:var(--space-1)"><table class="data-table"><thead><tr><th>Row</th><th>Field</th><th>Message</th></tr></thead><tbody>${items.map((x) => `<tr><td class="num">${escapeHtml(x.row)}</td><td>${escapeHtml(x.field)}</td><td>${escapeHtml(x.message)}</td></tr>`).join("")}</tbody></table></div></div>`;
  return `<div class="panel" style="margin-top:var(--space-3)">
    <p style="margin-bottom:var(--space-3)"><strong>${escapeHtml(banner || `${r.mode === "dry_run" ? "Dry run" : "Commit"} complete — batch ${r.batch_id}`)}</strong></p>
    <div class="summary-grid">${counts.map(([k, v]) => `<div class="summary-stat"><div class="field-label">${escapeHtml(k)}</div><div class="summary-stat-val num">${v ?? 0}</div></div>`).join("")}</div>
    ${msgList("Warnings", r.warnings)}
    ${msgList("Errors", r.errors)}
  </div>`;
}

export function renderAgentView(container) {
  let tokens = [];
  let logState = { mode: "", token_id: "", page: 1, limit: 25, expandedId: null };
  let inputKind = "json";
  let offFilterPills = null;
  let offInputPills = null;

  container.innerHTML = `
    <section class="panel">
      <div class="panel-head"><h1 class="section-title">Tokens</h1><button type="button" class="btn btn-primary btn-sm" id="ag-create-btn">Create token</button></div>
      <div id="ag-once-slot" aria-live="polite"></div>
      <div id="ag-tokens-table"></div>
    </section>
    <section class="panel" style="margin-top:var(--space-4)">
      <div class="panel-head"><h2 class="section-title">Activity log</h2></div>
      <div id="ag-log-filters" style="display:flex;flex-wrap:wrap;gap:var(--space-3);margin-bottom:var(--space-3)"></div>
      <div id="ag-log-table"></div>
      <div id="ag-log-pages"></div>
    </section>
    <section class="panel" style="margin-top:var(--space-4)">
      <div class="panel-head"><h2 class="section-title">How to call it</h2><button type="button" class="btn btn-sm" id="ag-copy-example">Copy example</button></div>
      <p class="muted" style="font-size:var(--text-sm);margin-bottom:var(--space-2)">Pass the token in the <code>Authorization: Bearer &lt;token&gt;</code> header.</p>
      <pre class="code-block"><code>${escapeHtml(SAMPLE_CURL)}</code></pre>
      <p class="muted" style="font-size:var(--text-xs);margin-top:var(--space-2)">Row fields: <code>enrollment_no</code>, <code>name</code>, <code>branch</code>, <code>batch</code>, <code>company</code>, <code>role</code>, <code>expected_compensation</code>, <code>confidence</code>, <code>compensation_source</code>, <code>post_date</code>, <code>offer_type</code>.</p>
    </section>
    <section class="panel" style="margin-top:var(--space-4)">
      <h2 class="section-title" style="margin-bottom:var(--space-3)">Run an import from this screen</h2>
      <div id="ag-input-mode" style="margin-bottom:var(--space-3)"></div>
      <div class="form-grid">
        <div class="field"><label class="field-label" for="ag-run-source">Source (required)</label><input class="input" id="ag-run-source" placeholder="https://www.ipu.ac.in/... or notice reference"></div>
        <div class="field"><label class="field-label" for="ag-run-note">Note (optional, max 500 chars)</label><input class="input" id="ag-run-note" maxlength="500" placeholder="Short summary"></div>
      </div>
      <div class="field" id="ag-json-wrap" style="margin-top:var(--space-3)"><label class="field-label" for="ag-run-json">JSON rows array</label><textarea class="textarea" id="ag-run-json" placeholder='[{"enrollment_no":"01519051723","name":"Aman Kumar","company":"Fujitec","post_date":"22-12-2026"}]'></textarea></div>
      <div class="field" id="ag-file-wrap" style="margin-top:var(--space-3)" hidden><label class="field-label" for="ag-run-file">Excel workbook (.xlsx)</label><input class="input" id="ag-run-file" type="file" accept=".xlsx"></div>
      <div class="form-actions" style="margin-top:var(--space-3)">
        <button type="button" class="btn" id="ag-dry-btn">Dry run</button>
        <button type="button" class="btn btn-primary" id="ag-commit-btn">Commit</button>
      </div>
      <div id="ag-run-output" aria-live="polite"></div>
    </section>
  `;

  function showTokenOnce(created) {
    const slot = container.querySelector("#ag-once-slot");
    let rawToken = created.token;
    slot.innerHTML = `<div class="token-once-panel">
      <strong>Token created for "${escapeHtml(created.label)}"</strong>
      <p class="text-2" style="font-size:var(--text-sm)">This token will not be shown again.</p>
      <pre class="code-block"><code>${escapeHtml(rawToken)}</code></pre>
      <div class="form-actions">
        <button type="button" class="btn btn-primary btn-sm" data-copy-tok>Copy token</button>
        <button type="button" class="btn btn-sm" data-close-tok>Done</button>
      </div>
    </div>`;
    slot.querySelector("[data-copy-tok]").addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(rawToken); showToast("Token copied"); }
      catch { showToast("Select and copy the token manually"); }
    });
    slot.querySelector("[data-close-tok]").addEventListener("click", () => {
      rawToken = "";
      slot.innerHTML = "";
    });
  }

  function renderLogFilters() {
    if (offFilterPills) offFilterPills();
    const host = container.querySelector("#ag-log-filters");
    const tokenItems = [{ value: "web", label: "admin (web)" }, ...tokens.map((t) => ({ value: t.id, label: t.label }))];
    host.innerHTML = [
      pillGroupHtml({ name: "mode", label: "Mode", allLabel: "All modes", items: ["dry_run", "commit"], selected: logState.mode }),
      pillGroupHtml({ name: "token_id", label: "Token", allLabel: "All tokens", items: tokenItems, selected: logState.token_id }),
    ].join("");
    offFilterPills = wirePillGroups(host, (name, val) => { logState[name] = val; logState.page = 1; loadLog(); });
  }

  async function loadTokens() {
    const host = container.querySelector("#ag-tokens-table");
    try {
      const data = await getJson("/api/admin/agent/tokens");
      tokens = data.items || [];
      if (tokens.length === 0) {
        host.innerHTML = `<p class="muted" style="font-size:var(--text-sm)">No agent tokens created yet.</p>`;
      } else {
        const rows = tokens.map((t) => {
          const rev = Boolean(t.revoked_at);
          return `<tr class="${rev ? "token-row-revoked" : ""}">
            <td>${escapeHtml(t.label)}</td>
            <td class="num"><code>${escapeHtml(t.token_prefix)}</code></td>
            <td>${escapeHtml(t.scope)}</td>
            <td class="num">${formatDash(formatTs(t.created_at))}</td>
            <td class="num">${formatDash(formatTs(t.last_used_at))}</td>
            <td>${rev ? `Revoked ${escapeHtml(formatTs(t.revoked_at))}` : `<span class="badge badge-soft">Active</span>`}</td>
            <td>${rev ? `<span class="muted">—</span>` : `<button type="button" class="btn btn-sm" data-revoke-id="${escapeHtml(t.id)}" data-revoke-label="${escapeHtml(t.label)}">Revoke</button>`}</td>
          </tr>`;
        }).join("");
        host.innerHTML = `<div class="table-wrap"><table class="data-table"><thead><tr><th>Label</th><th>Prefix</th><th>Scope</th><th>Created</th><th>Last used</th><th>Status</th><th>Action</th></tr></thead><tbody>${rows}</tbody></table></div>`;
        for (const b of host.querySelectorAll("[data-revoke-id]")) {
          b.addEventListener("click", async () => {
            const label = b.getAttribute("data-revoke-label");
            const ok = await openConfirmDialog({ title: "Revoke token", message: `Revoke token "${label}"? Calls using it will immediately receive 401.`, confirmLabel: "Revoke", triggerEl: b });
            if (!ok) return;
            try { await postJson(`/api/admin/agent/tokens/${b.getAttribute("data-revoke-id")}/revoke`, {}); showToast("Token revoked"); loadTokens(); }
            catch (err) { showToast(err.detail || "Revoke failed"); }
          });
        }
      }
      renderLogFilters();
    } catch (err) {
      host.innerHTML = `<div class="error-box" role="alert">${escapeHtml(err.detail || "Unable to load tokens.")}</div>`;
    }
  }

  async function loadLog() {
    const host = container.querySelector("#ag-log-table");
    try {
      const data = await getJson("/api/admin/agent/log", { mode: logState.mode, token_id: logState.token_id, limit: logState.limit, offset: (logState.page - 1) * logState.limit });
      const items = data.items || [];
      if (items.length === 0) {
        host.innerHTML = `<div class="empty-box" role="status"><p class="muted">No automated import has run yet.</p></div>`;
        container.querySelector("#ag-log-pages").innerHTML = "";
        return;
      }
      const rows = items.map((r) => {
        const exp = logState.expandedId === r.id;
        const skipped = Math.max(0, r.duplicate_rows);
        const detail = exp ? `<tr><td colspan="8"><div class="log-detail-box">
          <div class="num">Batch: <code>${escapeHtml(r.batch_id)}</code> · Total: ${r.total_rows} · Valid: ${r.valid_rows} · Invalid: ${r.invalid_rows} · Duplicates: ${r.duplicate_rows} · Inserted: ${r.inserted_rows}</div>
          ${r.warnings?.length ? `<div><strong>Warnings:</strong> ${r.warnings.map((w) => `Row ${w.row} (${escapeHtml(w.field)}): ${escapeHtml(w.message)}`).join(" · ")}</div>` : ""}
          ${r.errors?.length ? `<div><strong>Errors:</strong> ${r.errors.map((e) => `Row ${e.row} (${escapeHtml(e.field)}): ${escapeHtml(e.message)}`).join(" · ")}</div>` : ""}
        </div></td></tr>` : "";
        return `<tr class="is-clickable" data-log-id="${escapeHtml(r.id)}" tabindex="0" aria-expanded="${exp ? "true" : "false"}">
          <td class="num">${escapeHtml(formatTs(r.ts))}</td>
          <td><span class="badge">${escapeHtml(r.mode)}</span></td>
          <td class="source-cell">${sourceHtml(r.source)}</td>
          <td>${formatDash(r.note)}</td>
          <td class="col-num">${r.total_rows}</td>
          <td class="col-num">${r.inserted_rows}</td>
          <td class="col-num">${skipped}</td>
          <td>${escapeHtml(r.token_label)}</td>
        </tr>${detail}`;
      }).join("");
      host.innerHTML = `<div class="table-wrap"><table class="data-table"><thead><tr><th>When</th><th>Mode</th><th>Source</th><th>Note</th><th class="col-num">Total</th><th class="col-num">Inserted</th><th class="col-num">Skipped</th><th>Token</th></tr></thead><tbody>${rows}</tbody></table></div>`;
      for (const tr of host.querySelectorAll("[data-log-id]")) {
        const toggle = (e) => { if (e.target.closest("a")) return; const id = tr.getAttribute("data-log-id"); logState.expandedId = logState.expandedId === id ? null : id; loadLog(); };
        tr.addEventListener("click", toggle);
        tr.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(e); } });
      }
      renderPagination(container.querySelector("#ag-log-pages"), { total: data.total, page: logState.page, limit: logState.limit, onPage: (p) => { logState.page = p; loadLog(); }, onLimit: (l) => { logState.limit = l; logState.page = 1; loadLog(); } });
    } catch (err) {
      host.innerHTML = `<div class="error-box" role="alert">${escapeHtml(err.detail || "Unable to load log.")}</div>`;
    }
  }

  container.querySelector("#ag-create-btn").addEventListener("click", (e) => {
    const form = document.createElement("form");
    form.className = "card-list";
    form.innerHTML = `<div class="field"><label class="field-label" for="ag-tok-lbl">Token label (max 60 characters)</label><input class="input" id="ag-tok-lbl" maxlength="60" required placeholder="e.g. Nightly notice importer"></div>
      <p class="text-2" id="ag-tok-err" role="alert" style="font-size:var(--text-sm)" hidden></p>
      <div class="form-actions"><button type="submit" class="btn btn-primary">Create</button><button type="button" class="btn" data-cancel>Cancel</button></div>`;
    const { close } = openDialog({ title: "Create agent token", contentEl: form, triggerEl: e.currentTarget });
    form.querySelector("[data-cancel]").addEventListener("click", close);
    form.querySelector("#ag-tok-lbl").focus();
    form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const errEl = form.querySelector("#ag-tok-err");
      errEl.hidden = true;
      try { const created = await postJson("/api/admin/agent/tokens", { label: form.querySelector("#ag-tok-lbl").value.trim() }); close(); showTokenOnce(created); loadTokens(); }
      catch (err) { errEl.hidden = false; errEl.textContent = err.detail || "Could not create token."; }
    });
  });

  container.querySelector("#ag-copy-example").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(SAMPLE_CURL); showToast("Example copied"); } catch { showToast("Copy the code block manually"); }
  });

  const inputModeHost = container.querySelector("#ag-input-mode");
  inputModeHost.innerHTML = pillGroupHtml({ name: "input_kind", label: "Input", items: [{ value: "json", label: "Paste JSON rows" }, { value: "xlsx", label: "Upload .xlsx workbook" }], selected: "json", hideAll: true, allowDeselect: false });
  offInputPills = wirePillGroups(inputModeHost, (_n, val) => {
    inputKind = val;
    container.querySelector("#ag-json-wrap").hidden = val !== "json";
    container.querySelector("#ag-file-wrap").hidden = val !== "xlsx";
  });

  async function runWebImport(mode) {
    const out = container.querySelector("#ag-run-output");
    const source = container.querySelector("#ag-run-source").value.trim();
    const note = container.querySelector("#ag-run-note").value.trim();
    try {
      let res;
      if (inputKind === "xlsx") {
        const file = container.querySelector("#ag-run-file").files?.[0];
        if (!file) { out.innerHTML = `<div class="error-box" style="margin-top:var(--space-3)" role="alert">Choose an .xlsx file first.</div>`; return; }
        const fd = new FormData();
        fd.append("file", file); fd.append("mode", mode); fd.append("source", source); fd.append("note", note);
        res = await postForm("/api/admin/agent/import", fd);
      } else {
        let rows;
        try { rows = JSON.parse(container.querySelector("#ag-run-json").value || "[]"); }
        catch { out.innerHTML = `<div class="error-box" style="margin-top:var(--space-3)" role="alert">JSON rows could not be parsed.</div>`; return; }
        res = await postJson("/api/admin/agent/import", { mode, source, note, rows });
      }
      out.innerHTML = renderResultBlock(res);
      loadLog();
    } catch (err) {
      if (err.data?.total_rows !== undefined) out.innerHTML = renderResultBlock(err.data, err.detail);
      else out.innerHTML = `<div class="error-box" style="margin-top:var(--space-3)" role="alert"><strong>${escapeHtml(err.detail || "Import failed")}</strong></div>`;
      loadLog();
    }
  }
  container.querySelector("#ag-dry-btn").addEventListener("click", () => runWebImport("dry_run"));
  container.querySelector("#ag-commit-btn").addEventListener("click", () => runWebImport("commit"));

  loadTokens();
  loadLog();
  return () => { if (offFilterPills) offFilterPills(); if (offInputPills) offInputPills(); };
}
