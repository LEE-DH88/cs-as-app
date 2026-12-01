import { createHmac, timingSafeEqual } from "node:crypto";
import { cleanExpiredReturnPhotos } from "@/app/lib/google-storage";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  const key = process.env.GPT_ACTION_API_KEY?.trim();
  const token = request.headers.get("authorization")?.replace(/^Bearer /, "") || "";
  if (!key || !/^[a-f0-9]{64}$/.test(token) ||
    !timingSafeEqual(Buffer.from(token, "hex"), createHmac("sha256", key).update("cs-as-app:expired-photos:v1").digest())) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    return Response.json(await cleanExpiredReturnPhotos(new URL(request.url).searchParams.get("dryRun") === "1"));
  } catch {
    return Response.json({ error: "Photo cleanup failed" }, { status: 500 });
  }
}
