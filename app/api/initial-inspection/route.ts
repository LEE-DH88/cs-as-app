import { listInitialInspections, saveInitialInspection, uploadDriveFile } from "@/app/lib/google-storage";
import {
  attachmentMaxBytes, videoMaxBytes,
  attachmentTypes,
  defectCauseLimit,
  driveAttachmentUrl,
  inspectionChecklistLimit,
  inspectionOutcomes,
  inspectionStatuses,
  legacyInspectionOutcomes,
  withDefaultInspectionItems,
  type InitialInspection,
} from "@/app/lib/initial-inspection";

export const runtime = "nodejs";

export async function GET() {
  try {
    return Response.json({ records: await listInitialInspections() }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "공유 검수 기록을 불러오지 못했습니다." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const body = await request.json().catch(() => null);
  const draft = body?.inspection as Parameters<typeof saveInitialInspection>[1] | undefined;
  if (
    typeof body?.id !== "string" || !draft || typeof draft.revision !== "string" ||
    (draft.status !== "" && !inspectionStatuses.includes(draft.status)) ||
    (draft.outcome !== undefined && draft.outcome !== "" &&
      ![...inspectionOutcomes, ...legacyInspectionOutcomes].some((outcome) => outcome === draft.outcome)) ||
    typeof draft.defectCause !== "string" || draft.defectCause.length > defectCauseLimit ||
    !Array.isArray(draft.checklist) || draft.checklist.length > inspectionChecklistLimit ||
    !draft.checklist.every((item) => item && typeof item.label === "string" &&
      item.label.trim().length > 0 && item.label.length <= 120 && typeof item.checked === "boolean") ||
    !Array.isArray(draft.attachments) || draft.attachments.length > 20
  ) {
    return Response.json({ error: "검수 입력 내용을 확인해 주세요." }, { status: 400 });
  }

  const attachments: InitialInspection["attachments"] = [];
  for (const item of draft.attachments) {
    if (!item || typeof item.url !== "string" || typeof item.filename !== "string" || item.filename.length > 250) {
      return Response.json({ error: "첨부 정보를 확인해 주세요." }, { status: 400 });
    }
    const driveUrl = driveAttachmentUrl(item.url);
    if (driveUrl) {
      attachments.push({ url: driveUrl, filename: item.filename });
      continue;
    }
    const file = item.url.match(/^\/api\/photos\/([\w-]{10,120})$/);
    if (!file || !("contentType" in item) || !attachmentTypes.includes(item.contentType || "") ||
      typeof item.size !== "number" || !Number.isInteger(item.size) || item.size < 1 || item.size > (item.contentType?.startsWith("video/") ? videoMaxBytes : attachmentMaxBytes)) {
      return Response.json({ error: "첨부 정보를 확인해 주세요." }, { status: 400 });
    }
    attachments.push({ url: file[0], driveFileId: file[1], filename: item.filename, size: item.size, contentType: item.contentType });
  }

  try {
    const result = await saveInitialInspection(body.id, {
      revision: draft.revision,
      status: draft.status,
      outcome: draft.outcome,
      checklist: withDefaultInspectionItems(draft.checklist.map(({ label, checked }) => ({ label: label.trim(), checked }))),
      defectCause: draft.defectCause.trim(),
      attachments,
    });
    if (result === "missing") return Response.json({ error: "검수 대상 기록이 없습니다." }, { status: 404 });
    if (result === "invalid-outcome") return Response.json({ error: "새 검수 결과 항목을 선택해 주세요." }, { status: 400 });
    if (result === "sync-pending") {
      return Response.json({ error: "검수 상세는 저장됐습니다. 다시 저장하여 반품 기록에 반영해 주세요." }, { status: 503 });
    }
    if (result === "conflict") {
      return Response.json({ error: "다른 팀원이 먼저 저장했습니다. 최신 기록을 불러와 내용을 확인해 주세요." }, { status: 409 });
    }
    return Response.json({ inspection: result });
  } catch {
    return Response.json({ error: "공유 검수 기록을 저장하지 못했습니다." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const file = (await request.formData()).get("file");
    if (!(file instanceof File) || !attachmentTypes.includes(file.type)) {
      return Response.json({ error: "지원되는 사진 또는 영상 파일을 선택해 주세요." }, { status: 400 });
    }
    if (!file.size || file.size > attachmentMaxBytes || file.name.length > 250) {
      return Response.json({ error: "파일은 4MB 이하로 첨부해 주세요." }, { status: 400 });
    }
    return Response.json(await uploadDriveFile(file));
  } catch {
    return Response.json({ error: "첨부를 Google Drive에 올리지 못했습니다." }, { status: 500 });
  }
}
