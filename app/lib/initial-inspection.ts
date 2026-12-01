import type { AppPhoto } from "./google-storage";

export const WASHER_NAME = "올스텐 젖병세척기";
export const inspectionStatuses = ["미검수", "검수 중", "검수 완료"] as const;
export const inspectionOutcomes = ["정상", "리퍼", "불량"] as const;
export const attachmentTypes = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/heic", "video/mp4", "video/quicktime", "video/webm"];
export const attachmentMaxBytes = 4 * 1024 * 1024;
export const defaultInspectionItems = ["오염", "사용감", "소음"];
export const inspectionChecklistLimit = 30 + defaultInspectionItems.length;
export const defectCauseLimit = 6000;

export type InitialInspection = {
  revision: string;
  status: (typeof inspectionStatuses)[number];
  outcome: (typeof inspectionOutcomes)[number] | "";
  checklist: { label: string; checked: boolean }[];
  defectCause: string;
  attachments: (AppPhoto | { url: string; filename: string })[];
};

export type InspectionRecord = {
  id: string;
  createdAt: string;
  orderNumber: string;
  invoiceNumber: string;
  customerName: string;
  productName: string;
  returnType: string;
  inspection: InitialInspection;
};

export function isAllStainlessWasher(name: string) {
  const compact = name.replace(/[^가-힣a-z0-9]/gi, "");
  return compact.includes("올스텐") && /젖병(?:살균|소독)?세척기/.test(compact);
}

export function isInitialInspectionTarget(record: { productName: string; returnType: string }) {
  return isAllStainlessWasher(record.productName) &&
    (record.returnType === "일반반품" || record.returnType === "변심반품");
}

export function emptyInspection(): InitialInspection {
  return { revision: "", status: "미검수", outcome: "", checklist: withDefaultInspectionItems([]), defectCause: "", attachments: [] };
}

export function withDefaultInspectionItems(checklist: InitialInspection["checklist"]) {
  return [
    ...defaultInspectionItems.map((label) => ({
      label,
      checked: checklist.some((item) => item.label === label && item.checked),
    })),
    ...checklist.filter(({ label }) => !defaultInspectionItems.includes(label)),
  ];
}

export function updateInspectionChecklist(inspection: InitialInspection, checklist: InitialInspection["checklist"]): InitialInspection {
  const checkedLabels = (items: InitialInspection["checklist"]) =>
    new Set(items.filter(({ checked, label }) => checked && label.trim()).map(({ label }) => label.trim()));
  const oldLabels = checkedLabels(inspection.checklist);
  const newLabels = checkedLabels(checklist);
  const causes = inspection.defectCause.split(",");
  const remaining = causes.filter((cause) => !oldLabels.has(cause.trim()) || newLabels.has(cause.trim()));
  let defectCause = remaining.length === causes.length ? inspection.defectCause : remaining.join(",").trim();
  for (const label of newLabels) {
    if (oldLabels.has(label) || remaining.some((cause) => cause.trim() === label)) continue;
    defectCause = defectCause.trim() ? `${defectCause.trimEnd()}, ${label}` : label;
  }
  return { ...inspection, checklist, defectCause };
}

export function driveAttachmentUrl(value: string) {
  const match = value.trim().match(/^https:\/\/drive\.google\.com\/file\/d\/([\w-]{10,120})(?:\/(?:view|preview|edit))?\/?(\?[^#]*)?(?:#.*)?$/);
  if (!match) return "";
  const resourceKey = new URLSearchParams(match[2]).get("resourcekey");
  const url = `https://drive.google.com/file/d/${match[1]}/view`;
  return resourceKey && /^[\w-]{1,120}$/.test(resourceKey) ? `${url}?resourcekey=${resourceKey}` : url;
}
