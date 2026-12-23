// The Training & Placement Cell's official placement reports, kept as a module so
// they ship with the site and never collide with the gitignored data/ folder.
//
// 2025-26 (batch 2022-26): https://www.ipu.ac.in/Pubinfo2026/USARPlacrep2526.pdf
//   Report of placement (2025-26), 2 pages: 30 companies, 252 students, a package
//   figure per company, no student names.
// 2024-25 (batch 2021-25): https://www.ipu.ac.in/Pubinfo2025/usarplcrep2025260725.pdf
//   Placement & Internship Records for Placement session 2025, 8 pages: Table 1
//   highlights, Table 2 program-wise figures, Table 3 sectors, Table 4 companies.
//   It publishes no student names either.
export const OFFICIAL_2025_26 = {
  "session": "2025-26",
  "batch": "2022-26",
  "source": "https://www.ipu.ac.in/Pubinfo2026/USARPlacrep2526.pdf",
  "source_label": "USARD Training & Placement Cell, Report of placement (2025-26), uploaded 21-12-2026",
  "note": "The cell publishes how many students each company took and the package, never which students they are. Where the tracker has no student on record for a company, that is because the public record does not name them.",
  "total_students": 252,
  "average_package": 6.66,
  "average_package_basis": "computed",
  "average_package_note": "The 2025-26 report gives a package figure per company and no overall average. This figure is the student-weighted mean of its 30 company figures (6.6555 LPA unrounded), with each range or list of figures read at its own mean.",
  "companies": [
    { "company": "PB Partners", "students": 3, "package": "7.5 LPA", "tracker_company": "PB Partners" },
    { "company": "Gladify Edutech", "students": 12, "package": "6 LPA", "tracker_company": null },
    { "company": "Unlox Academy", "students": 13, "package": "4 - 8 LPA", "tracker_company": null },
    { "company": "Infosys", "students": 105, "package": "3.6 / 6.25 / 9.5 / 11 LPA", "tracker_company": "Infosys" },
    { "company": "Accenture", "students": 50, "package": "4.90 / 7.01 LPA", "tracker_company": null },
    { "company": "Info Edge", "students": 1, "package": "10 LPA", "tracker_company": "Info Edge India Ltd" },
    { "company": "RelX Group", "students": 2, "package": "8.35 LPA", "tracker_company": null },
    { "company": "Uneecops Tech. Ltd.", "students": 1, "package": "5 LPA", "tracker_company": "Uneecops" },
    { "company": "IndiGo", "students": 2, "package": "5 LPA", "tracker_company": "IndiGo" },
    { "company": "IBM Consulting", "students": 1, "package": "4.5 LPA", "tracker_company": null },
    { "company": "NetoAI", "students": 1, "package": "5 LPA", "tracker_company": "NetoAI" },
    { "company": "Nagarro", "students": 3, "package": "6 LPA", "tracker_company": "Nagarro" },
    { "company": "OSTTRA", "students": 3, "package": "10.38 LPA", "tracker_company": "OSTTRA" },
    { "company": "Career Plan B", "students": 5, "package": "3.6 - 7 / 7 / 9.5 / 3.6 / 7 LPA", "tracker_company": "Career Plan B" },
    { "company": "Coding Ninjas", "students": 9, "package": "8 LPA", "tracker_company": "Coding Ninjas" },
    { "company": "Capgemini", "students": 4, "package": "4.25 LPA", "tracker_company": "Capgemini" },
    { "company": "Anzocontrols", "students": 2, "package": "4 LPA", "tracker_company": "Anzo Controls" },
    { "company": "AutoZone", "students": 1, "package": "10 LPA", "tracker_company": "AutoZone" },
    { "company": "Terafac", "students": 2, "package": "10 LPA", "tracker_company": "Terafac" },
    { "company": "SoftAge", "students": 3, "package": "6 LPA", "tracker_company": "SoftAge" },
    { "company": "Culture Circle", "students": 3, "package": "3.6, 5.5 - 8.2 LPA", "tracker_company": "Culture Circle" },
    { "company": "i2V Systems", "students": 1, "package": "5 - 6 LPA", "tracker_company": "i2V Systems" },
    { "company": "Hireyy", "students": 5, "package": "4 - 5 LPA", "tracker_company": "Hireyy" },
    { "company": "L&T", "students": 2, "package": "6.57 LPA", "tracker_company": "L&T" },
    { "company": "Appvin", "students": 1, "package": "5 LPA", "tracker_company": null },
    { "company": "Alforra", "students": 12, "package": "3.8 LPA", "tracker_company": null },
    { "company": "BitQit", "students": 1, "package": "4.5 LPA", "tracker_company": null },
    { "company": "Planet C", "students": 1, "package": "5 LPA", "tracker_company": null },
    { "company": "SunTech Global", "students": 1, "package": "6 LPA", "tracker_company": null },
    { "company": "Cog Culture", "students": 2, "package": "4.8 LPA", "tracker_company": null }
  ]
};

// Session 2024-25, the year the 2021-25 batch passed out. Table 1 of the report
// gives the headline figures, Table 2 the same figures per branch.
export const OFFICIAL_2024_25 = {
  "session": "2024-25",
  "batch": "2021-25",
  "source": "https://www.ipu.ac.in/Pubinfo2025/usarplcrep2025260725.pdf",
  "source_label": "USAR Training & Placement Cell, Placement & Internship Records, session 2025 (8 pages)",
  "note": "The cell publishes its counts and package figures, never which students they are.",
  "total_students": 501,
  "participated_students": 251,
  "placed_students": 115,
  "placement_percentage": 45.81,
  "companies_offered": 26,
  "offers": 99,
  "ppo": 11,
  "internships": 5,
  "average_package": 6.11,
  "median_package": 6,
  "highest_package": 27,
  "average_package_basis": "published",
  "average_package_note": "Table 1 of the 2024-25 report gives the average annual package CTC as 6.11 LPA.",
  "branches": [
    { "branch": "AI-DS", "report_label": "AI & Data Science", "students": 132, "participated": 75, "placed": 36, "placement_percentage": 48, "average_package": 6.33, "median_package": 6.35, "highest_package": 12 },
    { "branch": "AI-ML", "report_label": "AI & Machine Learning", "students": 131, "participated": 69, "placed": 30, "placement_percentage": 43.48, "average_package": 6.16, "median_package": 6, "highest_package": 12 },
    { "branch": "IIoT", "report_label": "Industrial Internet of Things", "students": 127, "participated": 66, "placed": 33, "placement_percentage": 50, "average_package": 5.88, "median_package": 4.5, "highest_package": 27 },
    { "branch": "A&R", "report_label": "Automation & Robotics", "students": 111, "participated": 41, "placed": 16, "placement_percentage": 39.02, "average_package": 5.95, "median_package": 6, "highest_package": 8 }
  ]
};

export const OFFICIAL_REPORTS = [OFFICIAL_2025_26, OFFICIAL_2024_25];

export function officialReportForBatch(batch) {
  if (!batch) return null;
  return OFFICIAL_REPORTS.find((report) => report.batch === batch) || null;
}

// The average package the report gives for a batch, or for one branch of it, and
// null when no report covers the selection. Everything else the overview shows is
// computed from the site's own rows.
export function officialAveragePackage(batch, branch = "") {
  const report = officialReportForBatch(batch);
  if (!report) return null;
  if (branch) {
    const row = (report.branches || []).find((entry) => entry.branch === branch);
    if (!row || row.average_package === null || row.average_package === undefined) return null;
    return {
      value: row.average_package,
      note: `${branch} figure`,
      title: `${report.session} report, Table 2: average annual package for ${row.report_label} is ${row.average_package} LPA across ${row.placed} students placed.`,
    };
  }
  if (report.average_package === null || report.average_package === undefined) return null;
  return {
    value: report.average_package,
    note: report.average_package_basis === "published" ? "Report figure" : "Computed from report figures",
    title: report.average_package_note,
  };
}
