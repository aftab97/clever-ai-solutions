// Read-only client portal API: /api/portal/:token/*. Public by link (like a booking.com confirmation), GET only,
// no write routes. Every response goes through portal/view.ts, which masks caller details and leaves out
// recordings, costs, sources and anything about how the data was gathered.
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { getCoreActivity, lettings, listDocuments, resolvePortalToken } from "@cas/db";
import { isDemoBusiness, type Business, type PortalSummary } from "@cas/shared";
import { checklistStatus } from "../checklist";
import { config } from "../config";
import { hasHours, isOpen } from "../verticals/core";
import { toActivity, toArticle, toChecklist, toListing, toProfile, toRepair, toStats, toViewing } from "./view";

type Access = { business: Business; expiresAt: string | null };
const access = new WeakMap<FastifyRequest, Access>();

const hits = new Map<string, { n: number; reset: number }>();
function limited(ip: string): boolean {
  const now = Date.now();
  const h = hits.get(ip);
  if (!h || h.reset < now) {
    if (hits.size > 10_000) hits.clear();
    hits.set(ip, { n: 1, reset: now + 60_000 });
    return false;
  }
  return ++h.n > 120;
}

const outOfHoursFor = (b: Business) => (at: Date) => hasHours(b) && !isOpen(b, at);
const isLetting = (b: Business) => b.vertical === "letting_agent";

export async function portalRoutes(app: FastifyInstance) {
  // Only GET is ever registered here. Anything else is refused before it reaches a handler.
  app.addHook("onRequest", async (req: FastifyRequest, reply: FastifyReply) => {
    reply.header("Cache-Control", "no-store").header("X-Robots-Tag", "noindex, nofollow").header("Referrer-Policy", "no-referrer");
    if (req.method !== "GET" && req.method !== "HEAD") return reply.code(405).send({ error: "This page is view-only" });
    if (limited(req.ip)) return reply.code(429).send({ error: "Too many requests, try again in a minute" });
  });
  app.addHook("preHandler", async (req: FastifyRequest, reply: FastifyReply) => {
    const token = (req.params as { token?: string }).token ?? "";
    const r = await resolvePortalToken(token);
    if (!r.ok) {
      return r.reason === "expired"
        ? reply.code(410).send({ error: "expired", businessName: r.businessName })
        : reply.code(404).send({ error: "invalid" });
    }
    access.set(req, { business: r.business, expiresAt: r.expiresAt });
  });
  app.setErrorHandler((err: Error, _req, reply) => {
    app.log.error(err);
    reply.code(500).send({ error: "Something went wrong loading this page" });
  });

  // Explicitly refuse writes (otherwise they'd fall through to a 404). The hook above answers before this runs.
  app.route({ method: ["POST", "PUT", "PATCH", "DELETE"], url: "/*", handler: async (_req, reply) => reply.code(405).send({ error: "This page is view-only" }) });

  const biz = (req: FastifyRequest) => access.get(req)!.business;

  app.get<{ Params: { token: string } }>("/:token", async (req): Promise<PortalSummary> => {
    const b = biz(req);
    const letting = isLetting(b);
    const [activity, viewings, repairs, listings] = await Promise.all([
      getCoreActivity(b.id),
      letting ? lettings.listViewings(b.id) : [],
      letting ? lettings.listTickets(b.id) : [],
      letting ? lettings.listProperties(b.id) : [],
    ]);
    const a = toActivity(activity, outOfHoursFor(b));
    return {
      profile: toProfile(b),
      stats: toStats(a, viewings.length, repairs.length),
      demo: isDemoBusiness(b, config.publicDemoSlug),
      expiresAt: access.get(req)!.expiresAt,
      hasSales: listings.some((p) => p.listing_type === "sale"),
    };
  });

  app.get<{ Params: { token: string } }>("/:token/activity", async (req) => {
    const b = biz(req);
    return toActivity(await getCoreActivity(b.id), outOfHoursFor(b));
  });

  app.get<{ Params: { token: string } }>("/:token/knowledge", async (req) =>
    (await listDocuments(biz(req).id)).filter((d) => d.status === "approved").map(toArticle));

  app.get<{ Params: { token: string } }>("/:token/listings", async (req) =>
    isLetting(biz(req)) ? (await lettings.listProperties(biz(req).id)).filter((p) => p.status !== "withdrawn").map(toListing) : []);

  app.get<{ Params: { token: string } }>("/:token/viewings", async (req) =>
    isLetting(biz(req)) ? (await lettings.listViewingDetails(biz(req).id)).map(toViewing) : []);

  app.get<{ Params: { token: string } }>("/:token/repairs", async (req) =>
    isLetting(biz(req)) ? (await lettings.listTickets(biz(req).id)).map(toRepair) : []);

  app.get<{ Params: { token: string } }>("/:token/checklist", async (req) => toChecklist(await checklistStatus(biz(req))));
}
