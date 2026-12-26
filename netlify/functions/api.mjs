import { ensureDb } from "./lib/db.mjs";
import {
  HttpError,
  ValidationError,
  applyPublicCache,
  errorResponse,
  getHeader,
  getQuery,
  getRawBodyBuffer,
  getRoute,
  json,
  noContent,
  parseJsonBody,
  parseMultipart,
  purgeCacheTags,
  purgePlacementsCache,
} from "./lib/http.mjs";
import {
  checkLoginThrottle,
  clearLoginFailures,
  mintToken,
  recordLoginFailure,
  requireAdmin,
  requireConfiguredSecrets,
  verifyPassword,
} from "./lib/auth.mjs";
import { getMeta, getStats } from "./lib/stats.mjs";
import { getStudentDetail, listStudents } from "./lib/students.mjs";
import { listCompanies } from "./lib/companies.mjs";
import { listBatches } from "./lib/batches.mjs";
import { getBreakdown } from "./lib/breakdown.mjs";
import { getCharts } from "./lib/charts.mjs";
import { getPlacementTimeline } from "./lib/timeline.mjs";
import {
  createAnnouncement,
  deleteAnnouncement,
  listAnnouncements,
  updateAnnouncement,
} from "./lib/announcements.mjs";
import {
  createAdminPlacement,
  deleteAdminPlacement,
  listAdminPlacements,
  updateAdminPlacement,
} from "./lib/adminPlacements.mjs";
import { deleteRoster, listRoster, upsertRoster } from "./lib/roster.mjs";
import { importWorkbookBuffer } from "./lib/import.mjs";
import {
  agentWhoami,
  createAgentToken,
  listAgentLog,
  listAgentTokens,
  requireAgentToken,
  revokeAgentToken,
  runJsonImport,
  runWebWorkbookImport,
} from "./lib/agent.mjs";
import { exportAdminPlacementsCsv, exportStudentsCsv } from "./lib/exportCsv.mjs";
import { MAX_LOGO_BODY_BYTES, listLogos, logoResponse, uploadLogos } from "./lib/logos.mjs";
import {
  MANIFEST_CACHE_TAG,
  deleteLogoMapEntry,
  listLogoMap,
  manifestResponse,
  setLogoMapEntries,
} from "./lib/logoMap.mjs";
import {
  deleteStudentRoster,
  importStudentRoster,
  listStudentRoster,
  loadRosterIndex,
  lookupRosterByName,
} from "./lib/studentsRoster.mjs";

export const config = { region: "sin" };

function methodCheck(actual, allowed) {
  if (!allowed.includes(actual)) {
    throw new HttpError(405, "Method not allowed", { allow: allowed.join(", ") });
  }
}

export async function handler(event) {
  try {
    const route = getRoute(event);
    const method = (event.httpMethod || "GET").toUpperCase();
    const query = getQuery(event);
    if (method === "OPTIONS") return noContent();

    if (route === "/health") {
      methodCheck(method, ["GET"]);
      try {
        const db = await ensureDb();
        await db.execute("SELECT 1");
        return json(200, { status: "ok", database: "ok" });
      } catch {
        return json(503, { detail: "Database unavailable" });
      }
    }

    const db = await ensureDb();

    // The company -> logo file mapping. This URL used to be a static file in public/logos;
    // it is served from the company_logo_map table now, at the same path and with the same
    // shape ({ "Company": "file.webp" }), so the frontend needed no new request.
    if (route === "/logos/manifest.json") {
      methodCheck(method, ["GET", "HEAD"]);
      return await manifestResponse(db, { method, ifNoneMatch: getHeader(event, "if-none-match") });
    }

    // Company logos: /logos/<file> is rewritten here by netlify.toml and served straight
    // from the company_logos table, so the grid never touches Blobs or the filesystem.
    const logoMatch = route.match(/^\/logos\/([^/]+)$/);
    if (logoMatch) {
      methodCheck(method, ["GET", "HEAD"]);
      let file = logoMatch[1];
      try {
        file = decodeURIComponent(file);
      } catch {
        throw new HttpError(400, "Invalid logo file name");
      }
      return await logoResponse(db, file, {
        method,
        ifNoneMatch: getHeader(event, "if-none-match"),
      });
    }

    if (route === "/meta") {
      methodCheck(method, ["GET"]);
      return applyPublicCache(json(200, await getMeta(db)), route, method, query);
    }
    if (route === "/stats") {
      methodCheck(method, ["GET"]);
      const [stats, charts] = await Promise.all([getStats(db, query), getCharts(db, query)]);
      return applyPublicCache(json(200, { ...stats, charts }), route, method, query);
    }
    if (route === "/students") {
      methodCheck(method, ["GET"]);
      return applyPublicCache(json(200, await listStudents(db, query)), route, method, query);
    }
    if (route === "/students.csv") {
      methodCheck(method, ["GET"]);
      return applyPublicCache(await exportStudentsCsv(db, query), route, method, query);
    }
    if (route === "/student") {
      methodCheck(method, ["GET"]);
      return applyPublicCache(json(200, await getStudentDetail(db, query.key)), route, method, query);
    }
    if (route === "/batches") {
      methodCheck(method, ["GET"]);
      return applyPublicCache(json(200, await listBatches(db, query)), route, method, query);
    }
    if (route === "/companies") {
      methodCheck(method, ["GET"]);
      return applyPublicCache(json(200, await listCompanies(db, query)), route, method, query);
    }
    if (route === "/breakdown") {
      methodCheck(method, ["GET"]);
      return applyPublicCache(json(200, await getBreakdown(db, query)), route, method, query);
    }
    if (route === "/charts") {
      methodCheck(method, ["GET"]);
      return applyPublicCache(json(200, await getCharts(db, query)), route, method, query);
    }
    if (route === "/announcements") {
      methodCheck(method, ["GET"]);
      return applyPublicCache(json(200, await listAnnouncements(db, query)), route, method, query);
    }
    if (route === "/timeline") {
      methodCheck(method, ["GET"]);
      return applyPublicCache(json(200, await getPlacementTimeline(db, query)), route, method, query);
    }

    if (route === "/agent/whoami") {
      if (method !== "GET") {
        await requireAgentToken(db, event);
        throw new HttpError(403, "Scope does not allow this");
      }
      return json(200, await agentWhoami(db, event));
    }

    if (route === "/agent/import") {
      const tok = await requireAgentToken(db, event);
      if (method !== "POST") throw new HttpError(403, "Scope does not allow this");
      const ct = (getHeader(event, "content-type") || "").toLowerCase();
      if (ct.includes("multipart/form-data")) {
        throw new HttpError(415, "Agent import accepts JSON rows only");
      }
      if (getRawBodyBuffer(event).length > 1024 * 1024) {
        throw new HttpError(413, "Request body exceeds the 1 MB limit");
      }
      const body = parseJsonBody(event);
      const report = await runJsonImport(db, { event, body, via: "agent", token: tok });
      if (report.inserted_rows > 0) await purgePlacementsCache();
      return json(200, report);
    }

    if (route.startsWith("/agent/")) {
      await requireAgentToken(db, event);
      throw new HttpError(403, "Scope does not allow this");
    }

    if (route === "/admin/login") {
      methodCheck(method, ["POST"]);
      requireConfiguredSecrets();
      const ip = checkLoginThrottle(event);
      const body = parseJsonBody(event);
      if (!verifyPassword(body.password)) {
        recordLoginFailure(ip);
        throw new HttpError(401, "Unauthorized", { "www-authenticate": "Bearer" });
      }
      clearLoginFailures(ip);
      return json(200, mintToken());
    }

    if (route.startsWith("/admin/")) {
      requireAdmin(event);
    }

    if (route === "/admin/import") {
      methodCheck(method, ["POST"]);
      const { fields, files } = parseMultipart(event);
      const upload = files.file;
      if (!upload) throw new HttpError(400, "Missing file field in multipart upload");
      const dryRun = String(fields.dry_run ?? "true").toLowerCase() !== "false";
      const duplicatesMode = String(fields.duplicates ?? "skip").toLowerCase();
      const rosterIndex = await loadRosterIndex(db);
      const report = await importWorkbookBuffer({
        db,
        buffer: upload.data,
        filename: upload.filename,
        dryRun,
        duplicatesMode,
        rosterIndex: rosterIndex.total > 0 ? rosterIndex : null,
      });
      if (!dryRun && report.inserted_rows > 0) await purgePlacementsCache();
      return json(200, report);
    }

    if (route === "/admin/placements.csv") {
      methodCheck(method, ["GET"]);
      return await exportAdminPlacementsCsv(db);
    }

    if (route === "/admin/placements") {
      methodCheck(method, ["GET", "POST"]);
      if (method === "GET") return json(200, await listAdminPlacements(db, query));
      const created = await createAdminPlacement(db, parseJsonBody(event));
      await purgePlacementsCache();
      return json(201, created);
    }

    const placementMatch = route.match(/^\/admin\/placements\/([^/]+)$/);
    if (placementMatch) {
      methodCheck(method, ["PATCH", "DELETE"]);
      if (method === "PATCH") {
        const updated = await updateAdminPlacement(db, placementMatch[1], parseJsonBody(event));
        await purgePlacementsCache();
        return json(200, updated);
      }
      await deleteAdminPlacement(db, placementMatch[1]);
      await purgePlacementsCache();
      return noContent();
    }

    if (route === "/admin/announcements") {
      methodCheck(method, ["GET", "POST"]);
      if (method === "GET") return json(200, await listAnnouncements(db, query, { includeSearch: true }));
      const created = await createAnnouncement(db, parseJsonBody(event));
      await purgePlacementsCache();
      return json(201, created);
    }

    const annMatch = route.match(/^\/admin\/announcements\/([^/]+)$/);
    if (annMatch) {
      methodCheck(method, ["PATCH", "DELETE"]);
      if (method === "PATCH") {
        const updated = await updateAnnouncement(db, annMatch[1], parseJsonBody(event));
        await purgePlacementsCache();
        return json(200, updated);
      }
      await deleteAnnouncement(db, annMatch[1]);
      await purgePlacementsCache();
      return noContent();
    }

    if (route === "/admin/logos") {
      methodCheck(method, ["GET", "POST"]);
      if (method === "GET") return json(200, await listLogos(db));
      if (getRawBodyBuffer(event).length > MAX_LOGO_BODY_BYTES) {
        throw new HttpError(413, `Logo upload exceeds the ${MAX_LOGO_BODY_BYTES / (1024 * 1024)} MB request limit`);
      }
      return json(200, await uploadLogos(db, parseJsonBody(event)));
    }

    if (route === "/admin/roster") {
      methodCheck(method, ["GET", "PUT", "DELETE"]);
      if (method === "GET") return json(200, await listRoster(db));
      if (method === "PUT") {
        const saved = await upsertRoster(db, parseJsonBody(event));
        await purgePlacementsCache();
        return json(200, saved);
      }
      await deleteRoster(db, query);
      await purgePlacementsCache();
      return noContent();
    }

    if (route === "/admin/logo-map") {
      methodCheck(method, ["GET", "PUT", "DELETE"]);
      if (method === "GET") return json(200, await listLogoMap(db));
      if (method === "PUT") {
        const saved = await setLogoMapEntries(db, parseJsonBody(event));
        await purgeCacheTags([MANIFEST_CACHE_TAG]);
        return json(200, saved);
      }
      const removed = await deleteLogoMapEntry(db, query);
      await purgeCacheTags([MANIFEST_CACHE_TAG]);
      return json(200, removed);
    }

    if (route === "/admin/students-roster/lookup") {
      methodCheck(method, ["GET"]);
      return json(200, await lookupRosterByName(db, query.name));
    }

    if (route === "/admin/students-roster") {
      methodCheck(method, ["GET", "POST", "DELETE"]);
      if (method === "GET") return json(200, await listStudentRoster(db, query));
      if (method === "POST") {
        const ct = (getHeader(event, "content-type") || "").toLowerCase();
        if (ct.includes("multipart/form-data")) {
          const { fields, files } = parseMultipart(event);
          const upload = files.file;
          if (!upload) throw new HttpError(400, "Missing file field in multipart upload");
          const mode = String(fields.mode || "upsert").toLowerCase();
          const report = await importStudentRoster(db, { buffer: upload.data, mode });
          return json(200, report);
        }
        const body = parseJsonBody(event);
        const mode = String(body.mode || "upsert").toLowerCase();
        let csvText = typeof body.csv === "string" ? body.csv : null;
        if (!csvText && Array.isArray(body.rows)) {
          const escape = (v) => {
            const str = v === null || v === undefined ? "" : String(v);
            return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
          };
          csvText = [
            "Enrollment No,Name,Branch,Batch",
            ...body.rows.map((r) => [r?.enrollment_no, r?.name, r?.branch, r?.batch].map(escape).join(",")),
          ].join("\n");
        }
        if (!csvText) {
          throw new ValidationError([{ field: "file", message: "Upload a CSV file, or send { csv } or { rows }" }]);
        }
        const report = await importStudentRoster(db, { csvText, mode });
        return json(200, report);
      }
      await deleteStudentRoster(db, query);
      return noContent();
    }

    if (route === "/admin/agent/tokens") {
      methodCheck(method, ["GET", "POST"]);
      if (method === "GET") return json(200, await listAgentTokens(db));
      return json(201, await createAgentToken(db, parseJsonBody(event)));
    }

    const revokeMatch = route.match(/^\/admin\/agent\/tokens\/([^/]+)\/revoke$/);
    if (revokeMatch) {
      methodCheck(method, ["POST"]);
      return json(200, await revokeAgentToken(db, revokeMatch[1]));
    }

    if (route === "/admin/agent/log") {
      methodCheck(method, ["GET"]);
      return json(200, await listAgentLog(db, query));
    }

    if (route === "/admin/agent/import") {
      methodCheck(method, ["POST"]);
      const ct = (getHeader(event, "content-type") || "").toLowerCase();
      if (ct.includes("multipart/form-data")) {
        const { fields, files } = parseMultipart(event);
        const upload = files.file;
        if (!upload) throw new HttpError(400, "Missing file field in multipart upload");
        const report = await runWebWorkbookImport(db, {
          buffer: upload.data,
          filename: upload.filename,
          mode: fields.mode,
          source: fields.source,
          note: fields.note,
        });
        if (report.inserted_rows > 0) await purgePlacementsCache();
        return json(200, report);
      }
      const body = parseJsonBody(event);
      const report = await runJsonImport(db, { event, body, via: "web", token: null });
      if (report.inserted_rows > 0) await purgePlacementsCache();
      return json(200, report);
    }

    throw new HttpError(404, "Not found");
  } catch (err) {
    return errorResponse(err);
  }
}
