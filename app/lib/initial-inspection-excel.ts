import * as XLSX from "xlsx";
import { driveAttachmentUrl, type InspectionRecord } from "./initial-inspection";
import { getProcessActionDisplayName } from "./return-process-action";

export function buildInitialInspectionWorkbook(records: InspectionRecord[], origin: string) {
  const headers = ["주문번호", "송장번호", "고객명", "반품 유형", "검수 상태", "결과", "불량 원인", "사진", "이동/처리"];
  const linkHeaders = ["주문번호", "송장번호", "파일명", "사진·영상 링크"];
  const linkRows: string[][] = [];
  const rows = [...records].reverse().map((record) => {
    const links = new Set<string>();
    for (const item of record.inspection.attachments) {
      const url = /^\/api\/photos\/[\w-]+$/.test(item.url)
        ? new URL(item.url, origin).href
        : driveAttachmentUrl(item.url);
      if (!url || links.has(url)) continue;
      links.add(url);
      linkRows.push([record.orderNumber, record.invoiceNumber, item.filename, url]);
    }
    return [
      record.orderNumber,
      record.invoiceNumber,
      record.customerName,
      record.returnType,
      record.inspection.status,
      record.inspection.outcome,
      record.inspection.defectCause,
      [...links].join("\n"),
      getProcessActionDisplayName(record.processAction),
    ];
  });

  const worksheet = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  worksheet["!cols"] = [24, 19, 14, 13, 14, 15, 40, 55, 18].map(wch => ({ wch }));
  worksheet["!autofilter"] = { ref: `A1:I${rows.length + 1}` };
  rows.forEach((row, index) => {
    const firstLink = row[7].split("\n")[0];
    if (firstLink) worksheet[`H${index + 2}`].l = { Target: firstLink };
  });

  const linkSheet = XLSX.utils.aoa_to_sheet([linkHeaders, ...linkRows]);
  linkSheet["!cols"] = [24, 19, 36, 75].map(wch => ({ wch }));
  linkSheet["!autofilter"] = { ref: `A1:D${linkRows.length + 1}` };
  linkRows.forEach((row, index) => {
    linkSheet[`D${index + 2}`].l = { Target: row[3], Tooltip: row[2] };
  });

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "초기 검수");
  XLSX.utils.book_append_sheet(workbook, linkSheet, "사진 링크");
  return workbook;
}

export function downloadInitialInspectionExcel(records: InspectionRecord[], origin: string) {
  const date = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());
  XLSX.writeFile(buildInitialInspectionWorkbook(records, origin), `올스텐_초기검수_${date}.xlsx`);
}
