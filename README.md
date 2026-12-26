
# USARD Placement Tracker

An unofficial, read-only archive of placement activity at the **University School of Artificial Intelligence, Robotics and Digital Technologies (USARD, formerly USAR)**, Guru Gobind Singh Indraprastha University.

**Live Website:** https://usard-placement-tracker.netlify.app/

Built and maintained by a student, for students.

> [!IMPORTANT]
> This is an independent student project. It is **not an official publication** of the university or its Training and Placement Cell. Please read the [Data Accuracy and Disclaimer](#data-accuracy-and-disclaimer) section before relying on any information presented here.

---

## Table of Contents

- [Overview](#overview)
- [What It Does](#what-it-does)
- [Data Coverage](#data-coverage)
- [Data Limitations](#data-limitations)
- [Technology Stack](#technology-stack)
- [Repository Structure](#repository-structure)
- [Running Locally](#running-locally)
- [Environment Variables](#environment-variables)
- [Deployment](#deployment)
- [Admin Panel](#admin-panel)
- [Machine Import API](#machine-import-api)
- [Data Accuracy and Disclaimer](#data-accuracy-and-disclaimer)

---

## Overview

Placement information is often scattered across notices and announcements. This project brings that information together into a searchable, structured archive.

The goal is to answer questions that individual placement notices often don't:

- Which companies hired from which branches and batches?
- How many students did each company recruit?
- What did the reported or estimated packages look like?
- Which students were placed at which companies?
- How has placement activity changed over time?

The public-facing website is entirely **read-only**, with a separate password-protected administration interface for maintaining the underlying data.

## What It Does

The website is divided into several sections:

### 1. Overview

A dashboard containing:

- Headline placement statistics.
- Package and compensation statistics.
- Company rankings.
- Offers by batch.
- A branch-by-batch placement grid.
- Interactive charts.

### 2. Students

A searchable, filterable, sortable, and paginated student directory.

Clicking a student row opens a pop-up card displaying every offer associated with that student, without navigating away from the table.

### 3. Companies

A recruiter-wise view displaying:

- Total offers.
- Number of students placed.
- Roles.
- Placement dates.

Each company entry can be expanded to display the students placed at that organization.

### 4. Timeline

A chronological archive of publicly available placement announcements.

### 5. About This Data

An explanation of the data sources, methodology, limitations, and compensation estimates.

### 6. Print

A printer-friendly list of placed students.

### Additional Features

- Light and dark themes.
- Responsive layouts for both mobile and desktop.
- No frontend framework or build step.

---

## Data Coverage

The archive organizes publicly available placement information across different batches, branches, companies, students, and recruitment drives.

The dataset includes information such as:

- Student and enrollment details, where publicly available.
- Company and recruiter information.
- Placement roles and dates.
- Published and estimated compensation figures.
- Multiple offers associated with individual students.
- Publicly available placement announcements.

The available information depends on what has been published by the university and its Training and Placement Cell.

## Data Limitations

The project intentionally preserves missing information rather than inventing values.

- Some placement notices do not include enrollment numbers.
- Certain placement dates are published only at the month level.
- Some companies do not publicly disclose compensation figures.
- Certain placement drives may not have publicly available announcements.

Missing information is explicitly identified wherever possible.

### Compensation Estimates

Not every company publishes compensation figures.

Where an official figure is unavailable, the package is estimated using publicly available sources.

Every estimated figure includes:

- A confidence level.
- A named reference source.

Estimates are clearly identified wherever they appear on the website. They should not be interpreted as confirmed salaries or contractual offers.

---

## Technology Stack

| Component | Technology |
|---|---|
| Frontend | HTML, CSS, JavaScript ES Modules |
| Backend | Netlify Functions |
| Runtime | Node.js 20 |
| Database | Turso (libSQL) |
| Database Client | `@libsql/client/web` |
| Hosting | Netlify |
| Testing | Node.js built-in `node:test` |

### Architectural Choices

**Frontend:** Plain HTML, CSS, and JavaScript ES Modules inside `public/`. No framework, bundler, or build step.

**Backend:** A single Netlify Function (`api.mjs`) routes all `/api/*` requests.

**Database:** Turso (libSQL), accessed over HTTP using `@libsql/client/web`.

**Hosting:** Netlify, deployed directly from this GitHub repository.

Pushing to the `main` branch triggers deployment.

The absence of a build step is deliberate: there is nothing to compile, no framework dependencies to maintain, and the application is small enough to load quickly on mobile devices.

---

## Repository Structure

```text
.
├── public/
│   ├── index.html
│   ├── css/
│   └── js/
│       ├── pages/             # One module per screen
│       ├── components/        # Table, dialog, combobox, pills,
│       │                      # filter bar, pagination, etc.
│       └── charts/            # Hand-written SVG chart builders
│
├── netlify/
│   └── functions/
│       ├── api.mjs            # Single API routing function
│       └── lib/
│           ├── db/            # Database utilities
│           ├── import/        # Import pipeline
│           ├── stats/         # Statistics
│           ├── auth/          # Authentication
│           ├── csv/           # CSV utilities
│           ├── roster/        # Roster totals and the student roster
│           └── agent/         # Machine import functionality
│
├── scripts/                   # Migration, seeding, reconciliation
├── tests/                     # Node.js test suites
├── data/                      # Local workbook (gitignored)
│
├── .env.example
├── netlify.toml
├── package.json
└── README.md
```

---

## Running Locally

### Prerequisites

- Node.js 20 or newer.
- npm.
- A Turso database (optional if using the local SQLite fallback).
- The placement workbook required for seeding.

### 1. Clone the Repository

```bash
git clone <repository-url>
cd <repository-directory>
```

### 2. Install Dependencies

```bash
npm install
```

### 3. Configure Environment Variables

Copy the example environment file:

```bash
cp .env.example .env
```

Fill in the required configuration values.

### 4. Run Database Migrations

```bash
npm run migrate
```

### 5. Seed the Database

```bash
npm run seed -- --file data/placements-master.xlsx
```

### 6. Verify the Dataset

```bash
npm run check:data
```

This command prints a reconciliation table against the expected dataset counts.

All measures should report `MATCH`.

### 7. Start the Development Server

```bash
npm run dev
```

---

## Environment Variables

| Variable | Purpose |
|---|---|
| `TURSO_DATABASE_URL` | Turso database URL (`libsql://...`). Leave empty to use the local database file. |
| `TURSO_AUTH_TOKEN` | Authentication token required when connecting to a remote Turso database. |
| `LOCAL_DB_URL` | Local database fallback. Defaults to `file:local.db`. |
| `ADMIN_PASSWORD` | Password used to access `/admin`. |
| `SESSION_SECRET` | At least 32 random characters, used to sign admin sessions. |

> [!NOTE]
> If `TURSO_DATABASE_URL` is empty, database operations use the local file fallback. Make sure your environment is configured correctly before seeding or deploying.

---

## Deployment

The project is designed to deploy directly through Netlify.

### 1. Create a Turso Database

Create a database on Turso and obtain:

- The database URL.
- A read-write authentication token.

### 2. Create a Netlify Site

Import this GitHub repository into Netlify.

Use the following configuration:

| Setting | Value |
|---|---|
| Build command | Empty |
| Publish directory | `public` |

The repository's `netlify.toml` already contains the deployment configuration.

### 3. Configure Environment Variables

Add all five environment variables listed in the [Environment Variables](#environment-variables) section to your Netlify site settings.

### 4. Initialize the Remote Database

On your local machine, ensure `.env` points to the Turso database.

Then run:

```bash
npm run migrate
npm run seed -- --file data/placements-master.xlsx
```

### 5. Deploy and Verify

Deploy the site and verify the following:

- `/api/health` responds successfully.
- The public website loads correctly.
- Placement data is visible.

> [!WARNING]
> **Important deployment detail:** If `TURSO_DATABASE_URL` is empty when you run the seed command, the data will be written to a local database file instead of Turso. The live Netlify website will then appear empty because it connects to the remote database.

---

## Admin Panel

The `/admin` route provides the only writable interface in the application.

It is password-protected and contains five main sections.

### 1. Import

- Upload placement workbooks.
- Perform dry runs before committing.
- Review row-level validation errors.
- Commit valid imports.
- Detect duplicate rows.

Re-importing the same file identifies existing rows as duplicates rather than inserting them again.

### 2. Placements

- Search and filter placement records.
- Add new placements.
- Edit existing records.
- Delete records.
- Export placement data.

### 3. Roster totals

Maintains student totals by batch and branch.

These figures act as denominators when calculating placement percentages.

### 4. Student roster

The per-student list, uploaded as a CSV from the admin page. Columns, exactly:

| Column | Notes |
| --- | --- |
| `Enrollment No` | 9 to 11 digits; 9- and 10-digit values are left-padded with zeros to 11 |
| `Name` | Student name as the college writes it |
| `Branch` | Optional in practice, but keep the column |
| `Batch` | `YYYY-YY`, e.g. `2023-27` |

Header aliases are accepted (`Enrollment Number`, `Student Name`, `Programme`, `Passing Batch`).
Two modes: **Add and update** (upsert, the default) and **Replace all** (clears the table first).

The roster is what an import matches names against. For each row with a blank Enrollment No:

- exactly one roster student with that name: Enrollment No, Batch and (if blank) Branch are filled in, and the preview marks the row `Filled (name)`;
- no match: nothing is filled, and the preview marks the row `Unmatched`;
- more than one match: nothing is filled, and the preview lists the candidates as `Ambiguous`.

A row that already carries an Enrollment No keeps it; the roster only fills blanks, and a
supplied number that is not on the roster is marked `Not in roster`. Nothing is ever assumed.

`npm run seed` still seeds roster totals from `data/roster-totals.csv`; the student roster is
only loaded through the admin upload, because it holds names and enrollment numbers.

### 5. Company logos

The company -> logo file mapping lives in Turso (`company_logo_map`), not in git. To add a
logo for a new company:

1. open **Logos** in the admin panel and upload the image (stored in `company_logos`);
2. type the company name exactly as the site shows it and the file name, then save.

`GET /logos/manifest.json` serves the mapping (same shape and URL as the old static file) and
`GET /logos/<file>` serves the image. A company with no mapping shows its initials.
The old static file is kept as `scripts/logo-manifest-seed.json` for the one-time seed
(`npm run seed:logos`); re-running it never overwrites a mapping edited in the admin panel.

### 6. Announcements

Manage the entries displayed in the public placement timeline.

### 7. Agent

- Create and revoke machine-import tokens.
- View the import log.
- Run imports manually.

The public-facing website does not reference or expose the admin interface.

---

## Machine Import API

Placement records can also be submitted programmatically without using a browser.

### Endpoint

```http
POST /api/agent/import
```

### Authentication

The endpoint requires a bearer token.

```http
Authorization: Bearer <YOUR_TOKEN>
```

### Request Format

The endpoint accepts a JSON array of placement rows and supports a `dry_run` mode.

### Capabilities and Restrictions

Machine-import tokens are deliberately restricted.

They can:

- Insert placement records.
- Perform dry-run imports.
- Record import activity in the import log.

They cannot:

- Edit existing placements.
- Delete placements.
- Modify roster totals or the student roster.
- Modify logo mappings.
- Modify announcements.

Tokens are created and revoked through the admin panel. Only a hash of each token is stored.

Every API call is recorded in the import log.

---

## Data Accuracy and Disclaimer

### Unofficial Project

This is an independently developed student project.

It is not affiliated with, endorsed by, or published by:

- Guru Gobind Singh Indraprastha University.
- University School of Artificial Intelligence, Robotics and Digital Technologies (USARD).
- The university's Training and Placement Cell.

### Data Sources

The dataset is independently compiled from publicly available information, including:

- University placement result notices.
- Public posts and announcements from the Training and Placement Cell.

The data is compiled, not directly supplied by the university.

Where the original sources do not provide information, the website explicitly indicates that information is unavailable rather than filling gaps with assumptions.

### Accuracy and Completeness

The information may be incomplete, incorrect, or out of date.

- Counts reflect the placement notices available when the dataset was last updated.
- The last-updated date is displayed on the website.
- Some placement drives are never publicly announced.
- Consequently, the totals shown here may be lower than the university's internal placement records.

### Compensation Figures

Compensation figures may be estimates rather than officially published numbers.

They are:

- Not confirmed salary figures.
- Not contractual offers.
- Not guarantees of compensation.
- Not representations of any individual's actual employment agreement.

Estimated figures include confidence levels and source references wherever applicable.

### No Warranty or Liability

The website is provided **as-is and for informational purposes only**.

No warranty is provided regarding the accuracy, completeness, or reliability of the information.

The maintainer accepts no responsibility for decisions made based on the information presented here.

Please verify anything important against the original placement notice or directly with the Training and Placement Cell.

### Student Information and Privacy

Student names and enrollment numbers appear because they are published in the university's own placement notices.

If you are a student and would like an entry corrected or removed, please open a GitHub issue or contact the maintainer. Such requests will be handled.

### Code and Dataset Licensing

The source code is freely available to read, study, and learn from.

However, the underlying placement data is compiled from third-party university publications and is not the maintainer's to independently license.

---

**Built with care, for the USARD student community.**
