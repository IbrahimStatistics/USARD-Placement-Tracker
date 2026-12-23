export function renderAbout(root) {
  root.className = "container page-main";
  root.innerHTML = `
    <div class="page-header">
      <h1 class="page-title">About this data</h1>
    </div>
    <section class="panel prose">
      <h2>What a placement row represents</h2>
      <p>Each row in the database represents one placement offer, never one student. A student who receives three offers has three rows in the archive.</p>

      <h2>How students are counted</h2>
      <p>Students are counted by a composite student key. When an enrollment number is present, the key uses that enrollment number. When an enrollment number is absent, the key uses the trimmed, lowercased student name so the student is still counted rather than dropped.</p>

      <h2>Enrollment numbers, branches, and batches</h2>
      <p>Where an enrollment number was printed on an announcement post, it is recorded exactly as printed. Otherwise enrollment numbers were matched by student name against roll lists. Nine- and ten-digit numbers are left-padded with leading zeros to eleven digits. Batch and branch come from the roll list where matched, and otherwise from the announcement post.</p>

      <h2>Expected compensation and confidence</h2>
      <p>Expected compensation figures are company- and role-level estimates derived from public and cell records, not each individual student's confirmed offer letter salary. Confidence values (High, Medium-High, Medium, Low-Medium, and Low) indicate how directly the estimate reflects verified evidence for that company and role.</p>

      <h2>Package statistics</h2>
      <p>Average, median, highest, and lowest package figures cover verified annual packages only. Average and median use the range midpoint; highest uses the upper bound and lowest uses the lower bound. Monthly stipends, unknown periods, and rows flagged for review are excluded from all four figures.</p>

      <h2>Placement share denominators</h2>
      <p>Placement share divides distinct placed students by the configured total students for that batch (or batch and branch pair). When a denominator has not been entered, the share is shown as unavailable rather than as zero or a guessed estimate.</p>

      <h2>Sources and known limits</h2>
      <p>Records come from the Training and Placement Cell's LinkedIn posts, older Instagram posts, and the official USARD Placement Report 2025. Some multi-student announcement posts truncate their lists, so certain names are not visible. Count-only posts that do not name students are not added as rows. Dates for the November 2026 announcements are approximate and are displayed as month and year (mm-yyyy) where only the month is known.</p>

      <h2>Access</h2>
      <p>This archive is read-only for everyone. Only the site administrator can upload workbooks or edit records. It is built and maintained by a student and is not an official publication of the university or the Training and Placement Cell.</p>
    </section>
  `;
  return () => {};
}
