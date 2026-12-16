import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { driveRequest, startVideoUpload } from "@/app/lib/google-storage";
import { attachmentTypes, chunkBytes, videoMaxBytes } from "@/app/lib/initial-inspection";

function key() {
  const secret = process.env.GOOGLE_STORAGE_CLIENT_SECRET;
  if (!secret) throw new Error("Missing configuration");
  return createHash("sha256").update("inspection-video:" + secret).digest();
}

function failure(status = 400) {
  return Response.json({ error: "영상 업로드에 실패했습니다. 파일을 다시 선택해 주세요." }, { status });
}

export async function POST(request: Request) {
  try {
    const { name, type, size } = await request.json();
    if (typeof name !== "string" || !name || name.length > 250 ||
        !attachmentTypes.includes(type) || !type.startsWith("video/") ||
        !Number.isSafeInteger(size) || size < 1 || size > videoMaxBytes) return failure();
    const url = await startVideoUpload(name, type, size);
    // Keep Drive's resumable URL private across stateless function calls.
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key(), iv);
    const data = JSON.stringify({ url, name, type, size, expires: Date.now() + 3600000 });
    const session = Buffer.concat([iv, cipher.update(data), cipher.final(), cipher.getAuthTag()]).toString("base64url");
    return Response.json({ session });
  } catch {
    return failure(502);
  }
}

export async function PUT(request: Request) {
  try {
    const raw = Buffer.from(request.headers.get("x-session") || "", "base64url");
    const cipher = createDecipheriv("aes-256-gcm", key(), raw.subarray(0, 12));
    cipher.setAuthTag(raw.subarray(-16));
    const { url, name, type, size, expires } = JSON.parse(Buffer.concat([
      cipher.update(raw.subarray(12, -16)), cipher.final(),
    ]).toString());
    const start = Number(request.headers.get("x-offset") ?? -1);
    if (Date.now() > expires || !Number.isSafeInteger(start) || start < 0 || start >= size || start % chunkBytes) return failure();
    const end = Math.min(start + chunkBytes, size);
    const body = await request.arrayBuffer();
    if (body.byteLength !== end - start) return failure();
    const response = await driveRequest(url, {
      method: "PUT", body,
      headers: { "Content-Type": type, "Content-Range": "bytes " + start + "-" + (end - 1) + "/" + size },
    });
    if (response.status === 308 && response.headers.get("range") === "bytes=0-" + (end - 1) && end < size) {
      return Response.json({ next: end });
    }
    if (!response.ok || end !== size) return failure(502);
    const file = await response.json();
    if (!file.id || Number(file.size) !== size) return failure(502);
    return Response.json({ url: "/api/photos/" + file.id, driveFileId: file.id, filename: name, contentType: type, size });
  } catch {
    return failure();
  }
}
