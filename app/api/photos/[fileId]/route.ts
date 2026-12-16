import { driveRequest } from "@/app/lib/google-storage";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ fileId: string }> }
) {
  try {
    const { fileId } = await context.params;
    if (!/^[a-zA-Z0-9_-]{10,}$/.test(fileId)) {
      return NextResponse.json({ error: "사진 ID가 올바르지 않습니다." }, { status: 400 });
    }

    const range = request.headers.get("range");
    const media = await driveRequest("https://www.googleapis.com/drive/v3/files/" + fileId + "?alt=media&supportsAllDrives=true", {
      headers: range && /^bytes=\d*-\d*$/.test(range) ? { Range: range } : {},
      signal: request.signal,
    });
    const headers = new Headers({
      "Cache-Control": "private, max-age=86400",
      "Accept-Ranges": "bytes",
      "X-Content-Type-Options": "nosniff",
    });
    for (const key of ["content-type", "content-range", "content-length"]) {
      const value = media.headers.get(key);
      if (value && !media.headers.has("content-encoding")) headers.set(key, value);
    }
    if (!media.ok) {
      headers.delete("content-length");
      return new Response(null, { status: media.status === 416 ? 416 : 404, headers });
    }
    if (!/^(image\/(jpeg|png|gif|webp|heic|heif)|video\/(mp4|webm|quicktime))$/i.test(headers.get("content-type") || "")) {
      headers.set("Content-Disposition", "attachment");
    }
    return new Response(media.body, { status: media.status, headers });
  } catch {
    return NextResponse.json({ error: "첨부를 불러오지 못했습니다." }, { status: 502 });
  }
}
