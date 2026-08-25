import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const SPREADSHEET_ID = process.env.GOOGLE_SHEETS_ID;
const SHEET_NAME = "반품기록";
const ALLOWED_FIELDS = [
  "등록일시", "송장번호", "주문번호", "고객명", "제품명",
  "반품유형", "검사결과", "이동/처리", "비고",
] as const;

async function getAccessToken() {
  const clientId = process.env.GOOGLE_STORAGE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_STORAGE_CLIENT_SECRET;
  const refreshToken = process.env.GOOGLE_STORAGE_REFRESH_TOKEN;
  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error("Google Sheets 조회 환경변수가 없습니다.");
  }
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Google 인증 갱신에 실패했습니다.");
  const data = (await response.json()) as { access_token?: string };
  if (!data.access_token) throw new Error("Google 접근 토큰이 없습니다.");
  return data.access_token;
}

export async function GET() {
  try {
    if (!SPREADSHEET_ID) throw new Error("GOOGLE_SHEETS_ID가 없습니다.");
    const accessToken = await getAccessToken();
    const range = encodeURIComponent(`${SHEET_NAME}!A:M`);
    const response = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(SPREADSHEET_ID)}/values/${range}?valueRenderOption=FORMATTED_VALUE`,
      { headers: { Authorization: `Bearer ${accessToken}` }, cache: "no-store" },
    );
    if (!response.ok) throw new Error("반품기록을 읽지 못했습니다.");

    const data = (await response.json()) as { values?: string[][] };
    const [headers = [], ...rows] = data.values ?? [];
    const headerIndex = new Map(headers.map((header, index) => [header.trim(), index]));
    const getValue = (row: string[], field: string) => {
      const index = headerIndex.get(field);
      return index === undefined ? "" : row[index] ?? "";
    };
    const records = rows
      .filter((row) => getValue(row, "프로그램 ID") && !getValue(row, "삭제일시"))
      .map((row) => Object.fromEntries(ALLOWED_FIELDS.map((field) => [field, getValue(row, field)])));

    return NextResponse.json(
      { updatedAt: new Date().toISOString(), records },
      { headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  } catch (error) {
    console.error("return lookup API failed", error);
    return NextResponse.json({ error: "반품기록 조회에 실패했습니다." }, { status: 500 });
  }
}
