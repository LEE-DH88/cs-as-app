import { listInitialInspections } from "@/app/lib/google-storage";
import { buildInitialInspectionWorkbook } from "@/app/lib/initial-inspection-excel";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const records = await listInitialInspections();
    if (!records.length) return Response.json({ error: "다운로드할 검수 기록이 없습니다." }, { status: 404 });
    const workbook = buildInitialInspectionWorkbook(records, new URL(request.url).origin);
    const data = await workbook.xlsx.writeBuffer();
    const date = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());
    const filename = encodeURIComponent(`올스텐_초기검수_${date}_정리.xlsx`);
    return new Response(new Uint8Array(data), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename*=UTF-8''${filename}`,
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return Response.json({ error: "엑셀 파일을 만들지 못했습니다." }, { status: 500 });
  }
}
