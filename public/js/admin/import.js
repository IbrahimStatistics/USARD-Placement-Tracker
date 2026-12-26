import { postForm } from "../api.js";
import { escapeHtml, formatDash, formatDate } from "../format.js";
import { openConfirmDialog } from "../components/dialog.js";
import { pillGroupHtml, wirePillGroups } from "../components/pills.js";

function matchLabel(row) {
  switch (row.match_status) {
    case "matched": return row.match_source === "enrollment" ? "Filled (enrollment)" : "Filled (name)";
    case "given": return "In roster";
    case "not_in_roster": return "Not in roster";
    case "ambiguous": return `Ambiguous (${(row.match_candidates || []).length})`;
    case "unmatched": return "Unmatched";
    default: return "";
  }
}

function renderStatsSummary(r) {
  const items = [
    ["Total rows", r.total_rows],
    ["Valid rows", r.valid_rows],
    ["Invalid rows", r.invalid_rows],
    ["Duplicates", r.duplicate_rows],
    ["Insertable", r.insertable_rows],
    ["Inserted", r.inserted_rows],
    ["Month-only dates", r.date_approximated_rows],
    ["Unparsed comp.", r.unparsed_compensation_rows],
  ];
  if (r.roster_checked) {
    items.push(
      ["Roster filled", r.roster_matched_rows],
      ["Unmatched", r.roster_unmatched_rows],
      ["Ambiguous", r.roster_ambiguous_rows]
    );
  }
  return `<div class="summary-grid">${items.map(([k, v]) =>
    `<div class="summary-stat"><div class="field-label">${escapeHtml(k)}</div><div class="summary-stat-val num">${v}</div></div>`
  ).join("")}</div>`;
}

function renderErrorsTable(errors, totalErrors) {
  if (!errors || errors.length === 0) return "";
  const rows = errors.map((e) => `<tr><td class="num">${e.row}</td><td>${escapeHtml(e.column)}</td><td>${formatDash(e.value)}</td><td>${escapeHtml(e.message)}</td></tr>`).join("");
  return `<section class="panel" style="margin-top:var(--space-4)">
    <h3 class="sub-title" style="margin-bottom:var(--space-2)">Errors (${errors.length}${totalErrors > errors.length ? ` of ${totalErrors}` : ""})</h3>
    <div class="table-wrap"><table class="data-table"><thead><tr><th>Excel row</th><th>Column</th><th>Value</th><th>Message</th></tr></thead><tbody>${rows}</tbody></table></div>
  </section>`;
}

function renderWarningsTable(warnings) {
  if (!warnings || warnings.length === 0) return "";
  const rows = warnings.map((w) => `<tr><td class="num">${w.row}</td><td>${escapeHtml(w.column)}</td><td>${formatDash(w.value)}</td><td>${escapeHtml(w.message)}</td></tr>`).join("");
  return `<section class="panel" style="margin-top:var(--space-4)">
    <h3 class="sub-title" style="margin-bottom:var(--space-2)">Warnings (${warnings.length})</h3>
    <div class="table-wrap"><table class="data-table"><thead><tr><th>Excel row</th><th>Column</th><th>Value</th><th>Message</th></tr></thead><tbody>${rows}</tbody></table></div>
  </section>`;
}

function renderDuplicatesTable(dups) {
  if (!dups || dups.length === 0) return "";
  const rows = dups.map((d) => `<tr>
    <td class="num">${d.row}</td>
    <td>${escapeHtml(d.student_key)}</td>
    <td>${escapeHtml(d.company)}</td>
    <td>${formatDash(d.role)}</td>
    <td class="num">${formatDash(formatDate(d.post_date))}</td>
    <td class="num">${d.in_file ? "In file" : formatDash(d.existing_id)}</td>
  </tr>`).join("");
  return `<section class="panel" style="margin-top:var(--space-4)">
    <h3 class="sub-title" style="margin-bottom:var(--space-2)">Duplicates (${dups.length})</h3>
    <div class="table-wrap"><table class="data-table"><thead><tr><th>Excel row</th><th>Student key</th><th>Company</th><th>Role</th><th>Post date</th><th>Existing ID</th></tr></thead><tbody>${rows}</tbody></table></div>
  </section>`;
}

function renderPreviewTable(preview) {
  if (!preview || preview.length === 0) return "";
  const rows = preview.map((p) => `<tr>
    <td class="num">${p.row}</td>
    <td class="num">${formatDash(p.enrollment_no)}</td>
    <td>${escapeHtml(p.name)}</td>
    <td>${formatDash(p.branch)}</td>
    <td class="num">${formatDash(p.batch)}</td>
    <td>${escapeHtml(p.company)}</td>
    <td>${formatDash(p.role)}</td>
    <td class="col-num">${formatDash(p.compensation_raw)}</td>
    <td class="num">${formatDash(formatDate(p.post_date, p.date_is_approximate))}</td>
    <td title="${escapeHtml(p.match_note || "")}">${escapeHtml(matchLabel(p))}</td>
  </tr>`).join("");
  return `<section class="panel" style="margin-top:var(--space-4)">
    <h3 class="sub-title" style="margin-bottom:var(--space-2)">Preview (first ${preview.length} valid rows)</h3>
    <div class="table-wrap"><table class="data-table"><thead><tr><th>Row</th><th>Enrollment</th><th>Name</th><th>Branch</th><th>Batch</th><th>Company</th><th>Role</th><th class="col-num">Comp.</th><th>Date</th><th>Roster match</th></tr></thead><tbody>${rows}</tbody></table></div>
  </section>`;
}

function renderRosterIssues(r) {
  const unmatched = r.roster_unmatched || [];
  const ambiguous = r.roster_ambiguous || [];
  if (!r.roster_checked || (unmatched.length === 0 && ambiguous.length === 0)) return "";
  const unmatchedRows = unmatched.map((u) => `<tr><td class="num">${u.row}</td><td>${escapeHtml(u.name)}</td><td>No roster entry has this name; Enrollment No and Batch stay blank.</td></tr>`).join("");
  const ambiguousRows = ambiguous.map((a) => `<tr><td class="num">${a.row}</td><td>${escapeHtml(a.name)}</td><td>${(a.candidates || []).map((c) => `${escapeHtml(c.enrollment_no)}${c.batch ? ` (${escapeHtml(c.batch)})` : ""}`).join(", ")}</td></tr>`).join("");
  return `<section class="panel" style="margin-top:var(--space-4)">
    <h3 class="sub-title" style="margin-bottom:var(--space-2)">Roster: needs a human</h3>
    <p class="muted" style="font-size:var(--text-sm);margin-bottom:var(--space-3)">These rows were not filled from the roster. Nothing is assumed for them: check the roster, or fill Enrollment No and Batch in the workbook and upload again.</p>
    ${unmatched.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Row</th><th>Name</th><th>Why</th></tr></thead><tbody>${unmatchedRows}</tbody></table></div>` : ""}
    ${ambiguous.length ? `<div class="table-wrap" style="margin-top:var(--space-3)"><table class="data-table"><thead><tr><th>Row</th><th>Name</th><th>Roster candidates</th></tr></thead><tbody>${ambiguousRows}</tbody></table></div>` : ""}
  </section>`;
}

function renderHeaderDiff(data) {
  const expected = (data.expected || []).map((h) => `<li>${escapeHtml(h)}</li>`).join("");
  const opt = data.optional_last ? `<li>${escapeHtml(data.optional_last)} (optional last)</li>` : "";
  const actual = (data.actual || []).map((h) => `<li>${escapeHtml(h || "(blank)")}</li>`).join("");
  return `<div class="error-box" role="alert">
    <strong>Header mismatch — nothing was imported</strong>
    <div class="header-diff" style="width:100%">
      <div><div class="field-label">Expected</div><ol>${expected}${opt}</ol></div>
      <div><div class="field-label">Found in workbook</div><ol>${actual}</ol></div>
    </div>
  </div>`;
}

export function renderImportView(container) {
  let lastDryRun = null;
  let lastSignature = "";
  let duplicatesMode = "skip";

  container.innerHTML = `
    <section class="panel">
      <h1 class="section-title" style="margin-bottom:var(--space-3)">Import workbook</h1>
      <p class="muted" style="font-size:var(--text-sm);margin-bottom:var(--space-4)">Upload an .xlsx workbook. Run a dry run first; Import unlocks only after a clean dry run of the selected file and duplicate mode.</p>
      <div class="admin-toolbar">
        <div class="field">
          <label class="field-label" for="imp-file">Excel workbook (.xlsx)</label>
          <input class="input" id="imp-file" type="file" accept=".xlsx">
        </div>
        ${pillGroupHtml({
          name: "duplicates",
          label: "Duplicates",
          items: [
            { value: "skip", label: "Skip duplicates" },
            { value: "include", label: "Include duplicates" },
          ],
          selected: "skip",
          hideAll: true,
          allowDeselect: false,
        })}
        <div class="form-actions">
          <button type="button" class="btn" id="imp-dry-btn">Dry run</button>
          <button type="button" class="btn btn-primary" id="imp-commit-btn" disabled>Import</button>
        </div>
      </div>
    </section>
    <div id="imp-output" aria-live="polite"></div>
  `;

  const fileInput = container.querySelector("#imp-file");
  const dryBtn = container.querySelector("#imp-dry-btn");
  const commitBtn = container.querySelector("#imp-commit-btn");
  const outEl = container.querySelector("#imp-output");

  function signature() {
    const f = fileInput.files?.[0];
    return f ? `${f.name}|${f.size}|${f.lastModified}|${duplicatesMode}` : "";
  }

  function syncCommitState() {
    const ready = lastDryRun && lastDryRun.total_errors === 0 && lastSignature === signature() && signature() !== "";
    commitBtn.disabled = !ready;
  }

  fileInput.addEventListener("change", () => { lastDryRun = null; syncCommitState(); });
  const offPills = wirePillGroups(container, (_name, val) => {
    duplicatesMode = val;
    lastDryRun = null;
    syncCommitState();
  });

  function renderReport(report, banner = "") {
    outEl.innerHTML = `
      <section class="panel" style="margin-top:var(--space-4)">
        <p style="margin-bottom:var(--space-3)"><strong>${escapeHtml(banner || report.message)}</strong></p>
        ${renderStatsSummary(report)}
      </section>
      ${renderRosterIssues(report)}
      ${renderErrorsTable(report.errors, report.total_errors)}
      ${renderWarningsTable(report.warnings)}
      ${renderDuplicatesTable(report.duplicates)}
      ${renderPreviewTable(report.preview)}
    `;
  }

  async function runImport(dryRun) {
    const file = fileInput.files?.[0];
    if (!file) {
      outEl.innerHTML = `<div class="error-box" style="margin-top:var(--space-4)" role="alert">Choose an .xlsx file first.</div>`;
      return null;
    }
    const sig = signature();
    const formData = new FormData();
    formData.append("file", file);
    formData.append("dry_run", dryRun ? "true" : "false");
    formData.append("duplicates", duplicatesMode);

    dryBtn.disabled = true;
    commitBtn.disabled = true;
    try {
      const report = await postForm("/api/admin/import", formData);
      if (dryRun) {
        lastDryRun = report;
        lastSignature = sig;
        renderReport(report);
      } else {
        renderReport(report, `Imported ${report.inserted_rows} row(s), skipped ${report.skipped_duplicate_rows} duplicate(s). Re-checking with dry run…`);
        const followUpForm = new FormData();
        followUpForm.append("file", file);
        followUpForm.append("dry_run", "true");
        followUpForm.append("duplicates", duplicatesMode);
        try {
          const recheck = await postForm("/api/admin/import", followUpForm);
          lastDryRun = recheck;
          lastSignature = sig;
          renderReport(recheck, `Committed: inserted ${report.inserted_rows}, skipped ${report.skipped_duplicate_rows}. Re-check dry run shows ${recheck.duplicate_rows} duplicate(s) and ${recheck.insertable_rows} insertable.`);
        } catch { /* ignore recheck error */ }
      }
      return report;
    } catch (err) {
      if (err.data?.expected && err.data?.actual) {
        outEl.innerHTML = `<div style="margin-top:var(--space-4)">${renderHeaderDiff(err.data)}</div>`;
      } else if (err.data?.errors && Array.isArray(err.data.errors) && err.data.total_rows !== undefined) {
        renderReport(err.data, err.detail);
      } else {
        outEl.innerHTML = `<div class="error-box" style="margin-top:var(--space-4)" role="alert"><strong>${escapeHtml(err.detail || "Import failed")}</strong></div>`;
      }
      return null;
    } finally {
      dryBtn.disabled = false;
      syncCommitState();
    }
  }

  dryBtn.addEventListener("click", () => runImport(true));
  commitBtn.addEventListener("click", async () => {
    if (!lastDryRun) return;
    const ok = await openConfirmDialog({
      title: "Confirm import",
      message: `Import ${lastDryRun.insertable_rows} row(s) (${lastDryRun.skipped_duplicate_rows} duplicate(s) skipped)?`,
      confirmLabel: "Import now",
      triggerEl: commitBtn,
    });
    if (ok) runImport(false);
  });

  return () => offPills();
}
