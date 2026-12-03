import { createHmac, timingSafeEqual } from "node:crypto";

export const feedScope = "cs-as-app:inspection-feed:v1";

export function authorizeInspectionFeed(request: Request) {
  const key = process.env.GPT_ACTION_API_KEY?.trim();
  const value = request.headers.get("authorization")?.match(/^Bearer ([a-f0-9]{64})$/i)?.[1];
  return Boolean(key && value && timingSafeEqual(
    Buffer.from(value, "hex"), createHmac("sha256", key).update(feedScope).digest(),
  ));
}

export function inspectionSince(value: string | null) {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const midnight = Date.parse(`${value}T00:00:00Z`);
    if (!Number.isFinite(midnight) || new Date(midnight).toISOString().slice(0, 10) !== value) return null;
    return new Date(midnight - 9 * 3600000).toISOString();
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return null;
  if (!inspectionSince(value.slice(0, 10))) return null;
  return timeStamp(value);
}

export function timeStamp(value?: string) {
  if (!value?.includes("T")) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

export function isCompletedReturnResult(value?: string) {
  return ["정상", "정상확인", "정상화완료", "불량", "불량판정", "리퍼"].includes((value || "").replace(/\s/g, ""));
}

function looksLikeContactNumber(value: string) {
  return /^0(?:1[016789]\d{7,8}|[2-6]\d{7,9}|70\d{8})$/.test(value.replace(/-/g, ""));
}

export function feedOrderNumbers(value: string) {
  return [...new Set(value.split(/[\s,;/|]+/).filter(part =>
    /^(?:[A-Z]{0,5}\d{6,24})(?:-\d{1,12})?$/i.test(part) && !looksLikeContactNumber(part),
  ))];
}

export function feedTrackingNumber(value: string) {
  return /^[\d-]+$/.test(value) && /^\d{9,15}$/.test(value.replace(/-/g, "")) &&
    !looksLikeContactNumber(value) ? value : null;
}

const safeNotes = new Set([
  "미개봉 새상품", "정상화 완료", "사용감", "오염", "외관 손상", "구성품 누락", "누수", "소음",
  "전원불량", "전원·버튼 이상", "작동 중 멈춤·오류 표시", "충전불량", "회전불량", "수분유입", "이물질",
]);

export function inspectionFeedNote(...values: string[]) {
  return [...new Set(values.flatMap(value => value.split(/[,;\r\n]+/).map(part => part.trim()))
    .filter(part => safeNotes.has(part)))].join(", ") || null;
}
