import { ensureDb } from "./lib/db.mjs";
import {
  HttpError,
  errorResponse,
  getHeader,
  getQuery,
  getRawBodyBuffer,
  getRoute,
  json,
  noContent,
  parseJsonBody,
  parseMultipart,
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

    if (route === "/meta") {
      methodCheck(method, ["GET"]);
      return json(200, await getMeta(db));
    }
    if (route === "/stats") {
      methodCheck(method, ["GET"]);
      return json(200, await getStats(db, query));
    }
    if (route === "/students") {
      methodCheck(method, ["GET"]);
      return json(200, await listStudents(db, query));
    }
    if (route === "/students.csv") {
      methodCheck(method, ["GET"]);
      return await exportStudentsCsv(db, query);
    }
    if (route === "/student") {
      methodCheck(method, ["GET"]);
      return json(200, await getStudentDetail(db, query.key));
    }
    if (route === "/batches") {
      methodCheck(method, ["GET"]);
      return json(200, await listBatches(db, query));
    }
    if (route === "/companies") {
      methodCheck(method, ["GET"]);
      return json(200, await listCompanies(db, query));
    }
    if (route === "/breakdown") {
      methodCheck(method, ["GET"]);
      return json(200, await getBreakdown(db, query));
    }
    if (route === "/charts") {
      methodCheck(method, ["GET"]);
      return json(200, await getCharts(db, query));
    }
    if (route === "/announcements") {
      methodCheck(method, ["GET"]);
      return json(200, await listAnnouncements(db, query));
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
      return json(200, await runJsonImport(db, { event, body, via: "agent", token: tok }));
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
      const report = await importWorkbookBuffer({
        db,
        buffer: upload.data,
        filename: upload.filename,
        dryRun,
        duplicatesMode,
      });
      return json(200, report);
    }

    if (route === "/admin/placements.csv") {
      methodCheck(method, ["GET"]);
      return await exportAdminPlacementsCsv(db);
    }

    if (route === "/admin/placements") {
      methodCheck(method, ["GET", "POST"]);
      if (method === "GET") return json(200, await listAdminPlacements(db, query));
      return json(201, await createAdminPlacement(db, parseJsonBody(event)));
    }

    const placementMatch = route.match(/^\/admin\/placements\/([^/]+)$/);
    if (placementMatch) {
      methodCheck(method, ["PATCH", "DELETE"]);
      if (method === "PATCH") {
        return json(200, await updateAdminPlacement(db, placementMatch[1], parseJsonBody(event)));
      }
      await deleteAdminPlacement(db, placementMatch[1]);
      return noContent();
    }

    if (route === "/admin/announcements") {
      methodCheck(method, ["GET", "POST"]);
      if (method === "GET") return json(200, await listAnnouncements(db, query, { includeSearch: true }));
      return json(201, await createAnnouncement(db, parseJsonBody(event)));
    }

    const annMatch = route.match(/^\/admin\/announcements\/([^/]+)$/);
    if (annMatch) {
      methodCheck(method, ["PATCH", "DELETE"]);
      if (method === "PATCH") {
        return json(200, await updateAnnouncement(db, annMatch[1], parseJsonBody(event)));
      }
      await deleteAnnouncement(db, annMatch[1]);
      return noContent();
    }

    if (route === "/admin/roster") {
      methodCheck(method, ["GET", "PUT", "DELETE"]);
      if (method === "GET") return json(200, await listRoster(db));
      if (method === "PUT") return json(200, await upsertRoster(db, parseJsonBody(event)));
      await deleteRoster(db, query);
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
        return json(200, await runWebWorkbookImport(db, {
          buffer: upload.data,
          filename: upload.filename,
          mode: fields.mode,
          source: fields.source,
          note: fields.note,
        }));
      }
      const body = parseJsonBody(event);
      return json(200, await runJsonImport(db, { event, body, via: "web", token: null }));
    }

    throw new HttpError(404, "Not found");
  } catch (err) {
    return errorResponse(err);
  }
}
