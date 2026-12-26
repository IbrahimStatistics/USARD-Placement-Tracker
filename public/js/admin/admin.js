import { clearToken, getToken, postJson, setToken, setUnauthorizedHandler } from "../api.js";
import { escapeHtml } from "../format.js";
import { themeIconMarkup } from "../components/header.js";
import { renderImportView } from "./import.js";
import { renderPlacementsView } from "./placements.js";
import { renderRosterView } from "./roster.js";
import { renderStudentsView } from "./students.js";
import { renderLogoMapView } from "./logoMap.js";
import { renderAnnouncementsView } from "./announcements.js";
import { renderAgentView } from "./agent.js";

const TABS = [
  { id: "import", label: "Import", render: renderImportView },
  { id: "placements", label: "Placements", render: renderPlacementsView },
  { id: "roster", label: "Roster totals", render: renderRosterView },
  { id: "students", label: "Student roster", render: renderStudentsView },
  { id: "logos", label: "Logos", render: renderLogoMapView },
  { id: "announcements", label: "Announcements", render: renderAnnouncementsView },
  { id: "agent", label: "Agent imports", render: renderAgentView },
];

function ensureAdminCss() {
  if (document.querySelector("link[data-admin-css]")) return null;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = "/css/admin.css";
  link.setAttribute("data-admin-css", "true");
  document.head.appendChild(link);
  return link;
}

function getActiveTab() {
  const view = new URLSearchParams(window.location.search).get("view");
  return TABS.some((t) => t.id === view) ? view : "import";
}

function setActiveTabUrl(tabId) {
  const params = new URLSearchParams(window.location.search);
  params.set("view", tabId);
  params.delete("page");
  window.history.replaceState({}, "", `${window.location.pathname}?${params.toString()}`);
}

export function render(root, { getTheme, onToggleTheme }) {
  const addedCss = ensureAdminCss();
  let viewCleanup = null;
  let noticeMessage = "";

  root.className = "container page-main";

  function clearView() {
    if (typeof viewCleanup === "function") {
      try { viewCleanup(); } catch { /* ignore */ }
      viewCleanup = null;
    }
  }

  function renderLogin() {
    clearView();
    const theme = getTheme();
    root.innerHTML = `
      <div class="admin-header">
        <strong>Placement Administration</strong>
        <button type="button" class="btn btn-icon" data-action="theme" aria-label="Switch to ${theme === "dark" ? "light" : "dark"} theme">${themeIconMarkup(theme)}</button>
      </div>
      <section class="panel admin-login-card">
        <h1 class="section-title">Administrator sign in</h1>
        <p class="muted" style="font-size:var(--text-sm)">Enter the administrator password to manage imports, placement records, roster totals, and timeline announcements.</p>
        <form id="admin-login-form" class="card-list">
          <div class="field">
            <label class="field-label" for="admin-password">Password</label>
            <input class="input" id="admin-password" name="password" type="password" autocomplete="current-password" required>
          </div>
          <p id="login-error" class="text-2" role="alert" style="font-size:var(--text-sm)" ${noticeMessage ? "" : "hidden"}>${escapeHtml(noticeMessage)}</p>
          <button type="submit" class="btn btn-primary" id="login-submit">Sign in</button>
        </form>
      </section>
    `;
    noticeMessage = "";

    const themeBtn = root.querySelector('[data-action="theme"]');
    themeBtn.addEventListener("click", () => {
      onToggleTheme();
      const t = getTheme();
      themeBtn.innerHTML = themeIconMarkup(t);
      themeBtn.setAttribute("aria-label", `Switch to ${t === "dark" ? "light" : "dark"} theme`);
    });

    const form = root.querySelector("#admin-login-form");
    const pwInput = root.querySelector("#admin-password");
    const submitBtn = root.querySelector("#login-submit");
    const errEl = root.querySelector("#login-error");
    pwInput.focus();

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      errEl.hidden = true;
      submitBtn.disabled = true;
      submitBtn.textContent = "Signing in…";
      try {
        const res = await postJson("/api/admin/login", { password: pwInput.value });
        pwInput.value = "";
        setToken(res.token);
        renderWorkspace();
      } catch (err) {
        errEl.hidden = false;
        if (err.status === 401) errEl.textContent = "Wrong password. Please try again.";
        else if (err.status === 429) errEl.textContent = err.detail || "Too many failed attempts. Please wait and retry.";
        else if (err.status === 503) errEl.textContent = "Authentication is not configured on the server.";
        else errEl.textContent = err.detail || "Unable to sign in.";
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = "Sign in";
      }
    });
  }

  function renderWorkspace() {
    clearView();
    const activeTab = getActiveTab();
    const theme = getTheme();
    const tabBtns = TABS.map((t) =>
      `<button type="button" class="pill pill-btn" role="tab" data-tab="${t.id}" aria-selected="${t.id === activeTab ? "true" : "false"}" aria-pressed="${t.id === activeTab ? "true" : "false"}">${escapeHtml(t.label)}</button>`
    ).join("");

    root.innerHTML = `
      <div class="admin-shell">
        <header class="admin-header">
          <strong>Placement Administration</strong>
          <div class="admin-tabs" role="tablist" aria-label="Admin sections">${tabBtns}</div>
          <div class="header-controls">
            <button type="button" class="btn btn-icon" data-action="theme" aria-label="Switch to ${theme === "dark" ? "light" : "dark"} theme">${themeIconMarkup(theme)}</button>
            <button type="button" class="btn btn-sm" data-action="signout">Sign out</button>
          </div>
        </header>
        <div id="admin-tab-panel" role="tabpanel"></div>
      </div>
    `;

    const themeBtn = root.querySelector('[data-action="theme"]');
    themeBtn.addEventListener("click", () => {
      onToggleTheme();
      const t = getTheme();
      themeBtn.innerHTML = themeIconMarkup(t);
      themeBtn.setAttribute("aria-label", `Switch to ${t === "dark" ? "light" : "dark"} theme`);
    });

    root.querySelector('[data-action="signout"]').addEventListener("click", () => {
      clearToken();
      noticeMessage = "You have signed out.";
      renderLogin();
    });

    for (const btn of root.querySelectorAll("[data-tab]")) {
      btn.addEventListener("click", () => {
        const next = btn.getAttribute("data-tab");
        setActiveTabUrl(next);
        renderWorkspace();
      });
    }

    const tabObj = TABS.find((t) => t.id === activeTab) || TABS[0];
    viewCleanup = tabObj.render(root.querySelector("#admin-tab-panel"));
  }

  setUnauthorizedHandler(() => {
    noticeMessage = "Your session expired or was rejected. Please sign in again.";
    renderLogin();
  });

  if (getToken()) renderWorkspace();
  else renderLogin();

  return () => {
    clearView();
    setUnauthorizedHandler(null);
    if (addedCss) addedCss.remove();
  };
}
