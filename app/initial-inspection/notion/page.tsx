import { redirect } from "next/navigation";
import { listInitialInspections } from "@/app/lib/google-storage";

const source = "2308bca2-d219-80ed-8d7e-000be570b99b";
function notionLink(id: string) {
  return "https://app.notion.com/p/bizmekacom/" + id.replaceAll("-", "") +
    "?v=3958bca2d21980d89a55000c9332364b&source=copy_link";
}

type Match = { id: string; created_time: string };

async function findPages(order: string): Promise<Match[]> {
  const token = process.env.NOTION_API_TOKEN;
  if (!token) throw new Error("configuration");
  const response = await fetch("https://api.notion.com/v1/data_sources/" + source + "/query", {
    method: "POST",
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
    headers: {
      Authorization: "Bearer " + token,
      "Notion-Version": "2026-03-11",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      filter: { property: "주문번호", rich_text: { equals: order } },
      sorts: [{ timestamp: "created_time", direction: "descending" }],
    }),
  });
  if (!response.ok) {
    console.warn("Inspection Notion query status", response.status);
    throw new Error(String(response.status));
  }
  const data = await response.json();
  return data.results.map(({ id, created_time }: Match) => ({ id, created_time }));
}

export default async function InspectionNotion({ searchParams }: {
  searchParams: Promise<{ id?: string }>;
}) {
  const { id } = await searchParams;
  let order = "";
  let pages: Match[] = [];
  let message = "주문번호를 확인할 수 없습니다.";
  try {
    const record = id && (await listInitialInspections()).find((item) => item.id === id);
    order = record ? record.orderNumber.trim() : "";
    if (order) {
      pages = await findPages(order);
      message = pages.length ? "같은 주문번호로 여러 건이 등록되어 있습니다. 등록일을 확인하고 선택해 주세요." : "주문번호가 일치하는 노션 기록이 없습니다.";
    }
  } catch (error) {
    message = error instanceof Error && ["401", "403", "404", "configuration"].includes(error.message)
      ? "앱의 노션 연결 권한을 확인해 주세요."
      : "조회에 실패했습니다. 잠시 후 다시 시도해 주세요.";
  }
  if (pages.length === 1) redirect(notionLink(pages[0].id));
  return (
    <main className="mx-auto max-w-lg space-y-4 p-6">
      <h1 className="text-xl font-bold">노션 주문 조회</h1>
      {order && <p className="select-all font-semibold">{order}</p>}
      <p>{message}</p>
      {pages.map((page, i) => (
        <a className="block rounded-lg border p-3 text-cyan-800 underline" key={page.id}
          href={notionLink(page.id)} rel="noreferrer">
          {i + 1}. {new Date(page.created_time).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })} 등록 ↗
        </a>
      ))}
      <a className="block text-cyan-800 underline" href={notionLink("2308bca2d21980d6aaecc3140f8923e3")} rel="noreferrer">노션 목록 열기 ↗</a>
    </main>
  );
}
