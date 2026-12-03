import { listInspectionFeed } from "@/app/lib/google-storage";
import { authorizeInspectionFeed, inspectionSince } from "@/app/lib/inspection-feed";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function reply(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET(request: Request) {
  if (!authorizeInspectionFeed(request)) return reply({ error: "Unauthorized" }, 401);
  const startedAt = new Date();
  const until = startedAt.toISOString();
  const since = inspectionSince(new URL(request.url).searchParams.get("since"));
  if (!since || since > until) return reply({ error: "since must be a date or ISO timestamp, up to now" }, 400);
  const overlapSince = new Date(startedAt.getTime() - 60_000).toISOString();
  const nextSince = since > overlapSince ? since : overlapSince;

  try {
    return reply({ inspections: await listInspectionFeed(since, until), nextSince });
  } catch {
    return reply({ error: "Inspection feed unavailable" }, 503);
  }
}
