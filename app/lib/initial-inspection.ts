import type { AppPhoto } from "./google-storage";

export const WASHER_NAME = "꿈비 올스텐 안심건조 젖병소독세척기";
export const inspectionStatuses = ["미검수", "검수 중", "검수 완료"] as const;
export const initialInspectionReturnTypes = ["일반반품", "변심반품", "불량교환", "불량반품"];
export const inspectionOutcomes = ["리턴", "리퍼(AS)", "리퍼(기부)", "재생불가", "기타"] as const;
export const legacyInspectionOutcomes = ["리퍼", "불량"] as const;
const returnUpdatesByOutcome = {
  "리턴": ["안성물류이동", "정상확인"],
  "리퍼(AS)": ["안성물류이동", "리퍼"],
  "리퍼(기부)": ["안성물류이동", "리퍼"],
  "재생불가": ["안성물류폐기이동", "불량판정"],
  "기타": undefined,
} satisfies Record<(typeof inspectionOutcomes)[number], [string, string] | undefined>;
export const attachmentTypes = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/heic", "video/mp4", "video/quicktime", "video/webm"];
export const videoMaxBytes = 200 * 1024 * 1024;
export const chunkBytes = 3 * 1024 * 1024;
export const attachmentMaxBytes = 4 * 1024 * 1024;
export const defaultInspectionItems = [
  "오염", "사용감", "소음", "외관 손상", "구성품 누락", "누수", "전원·버튼 이상", "작동 중 멈춤·오류 표시",
];
export const inspectionChecklistLimit = 30 + defaultInspectionItems.length;
export const defectCauseLimit = 6000;

export type InitialInspection = {
  revision: string;
  updatedAt?: string;
  completedAt?: string;
  syncDefectCause?: boolean;
  status: (typeof inspectionStatuses)[number] | "";
  outcome: (typeof inspectionOutcomes)[number] | (typeof legacyInspectionOutcomes)[number] | "";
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
  processAction?: string;
  inspection: InitialInspection;
};

export function getCompletedInspectionReturnUpdate(inspection: InitialInspection) {
  const outcome = inspectionOutcomes.find((value) => value === inspection.outcome);
  return inspection.status === "검수 완료" && outcome ? returnUpdatesByOutcome[outcome] : undefined;
}

export function isAllStainlessWasher(name: string) {
  const compact = name.replace(/[^가-힣a-z0-9]/gi, "");
  return compact.includes("올스텐") && /젖병(?:살균|소독)?세척기/.test(compact);
}

export function isInitialInspectionTarget(record: { productName: string; returnType: string }) {
  return isAllStainlessWasher(record.productName) &&
    initialInspectionReturnTypes.includes(record.returnType);
}

export function emptyInspection(inspectionResult = ""): InitialInspection {
  const result = inspectionResult.replace(/\s/g, "");
  const normal = result === "정상확인" || result === "정상화완료" || result === "정상";
  const defective = result === "불량판정" || result === "불량";
  return {
    revision: "",
    status: normal ? "검수 완료" : defective ? "" : "미검수",
    outcome: normal ? "리턴" : "",
    checklist: withDefaultInspectionItems([]),
    defectCause: "",
    attachments: [],
  };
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
