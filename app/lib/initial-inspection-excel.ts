import { Workbook, type Cell, type Worksheet } from "exceljs";
import { driveAttachmentUrl, type InspectionRecord } from "./initial-inspection";
import { getProcessActionDisplayName } from "./return-process-action";

const headers = ["주문번호", "송장번호", "고객명", "반품 유형", "검수 상태", "결과", "불량 원인", "사진", "이동/처리"];
const widths = [24, 18, 13, 14, 14, 16, 44, 34, 17];
const navy = "FF17365B";
const groupColors = {
  "확인 필요": "FFB76A13",
  "리턴": "FF1C7560",
  "리퍼(AS)": "FF255E91",
  "리퍼(기부)": "FF755598",
  "재생불가": "FF9E4141",
  "기타": "FF526477",
};

function setLink(cell: Cell, label: string, url: string) {
  cell.value = { text: label, hyperlink: url };
  cell.font = { name: "맑은 고딕", size: 10, color: { argb: "FF176491" }, underline: true };
}

function colorRow(sheet: Worksheet, row: number, columns: number, argb: string) {
  for (let column = 1; column <= columns; column++) {
    sheet.getCell(row, column).fill = { type: "pattern", pattern: "solid", fgColor: { argb } };
  }
}

function addTable(workbook: Workbook, name: string, labels: string[], columnWidths: number[], rows: string[][], color: string) {
  const sheet = workbook.addWorksheet(name, {
    properties: { tabColor: { argb: color } },
    views: [{ state: "frozen", ySplit: 1, showGridLines: false }],
  });
  columnWidths.forEach((width, i) => { sheet.getColumn(i + 1).width = width; });
  sheet.addRows([labels, ...rows]);
  sheet.autoFilter = { from: "A1", to: { row: rows.length + 1, column: labels.length } };
  sheet.getRow(1).height = 24;
  sheet.getRow(1).font = { name: "맑은 고딕", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
  sheet.getRow(1).alignment = { vertical: "middle" };
  colorRow(sheet, 1, labels.length, color);
  rows.forEach((_, index) => {
    const n = index + 2;
    sheet.getRow(n).font = { name: "맑은 고딕", size: 10 };
    sheet.getRow(n).alignment = { vertical: "middle" };
    if (n % 2 === 0) colorRow(sheet, n, labels.length, "FFF0F5FA");
  });
  return sheet;
}

function addDetails(workbook: Workbook, name: string, rows: string[][], color: string) {
  const sheet = addTable(workbook, name, headers, widths, rows, color);
  sheet.getColumn(7).alignment = { vertical: "middle", wrapText: true };
  rows.forEach((row, index) => {
    const n = index + 2;
    const lines = row[6].split("\n").reduce((count, line) => count + Math.max(1, Math.ceil(line.length / 25)), 0);
    sheet.getRow(n).height = Math.min(390, Math.max(18, lines * 15));
    if (name !== "초기 검수") {
      for (const column of [5, 6]) {
        sheet.getCell(n, column).font = { name: "맑은 고딕", size: 10, bold: true, color: { argb: color } };
      }
    }
    const firstLink = row[7].split("\n")[0];
    if (firstLink) setLink(sheet.getCell(n, 8), row[7], firstLink);
  });
}

export function buildInitialInspectionWorkbook(records: InspectionRecord[], origin: string) {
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

  const groups = Object.entries(groupColors).map(([name, color]) => ({
    name, color,
    rows: rows.filter((row) => name === "확인 필요"
      ? row[4] !== "검수 완료" || !Object.hasOwn(groupColors, row[5]) || row[5] === "확인 필요"
      : row[4] === "검수 완료" && row[5] === name),
  }));
  const workbook = new Workbook();
  const summary = workbook.addWorksheet("검수 요약", { views: [{ showGridLines: false }], properties: { tabColor: { argb: navy } } });
  [24, 13, 18].forEach((width, index) => { summary.getColumn(index + 1).width = width; });
  summary.mergeCells("A1:C1");
  summary.getCell("A1").value = "올스텐 젖병세척기 초기 검수";
  summary.getCell("A1").font = { name: "맑은 고딕", size: 16, bold: true, color: { argb: "FFFFFFFF" } };
  summary.getCell("A1").alignment = { vertical: "middle" };
  summary.getRow(1).height = 33;
  colorRow(summary, 1, 3, navy);
  summary.getRow(3).values = ["구분", "건수", "시트"];
  [...groups, { name: "전체", rows, color: navy }].forEach((group, index) => {
    const row = index + 4;
    summary.getRow(row).values = [group.name, group.rows.length];
    summary.getCell(row, 1).font = { name: "맑은 고딕", size: 11, bold: true, color: { argb: group.color } };
    setLink(summary.getCell(row, 3), "열기", `#'${group.name === "전체" ? "초기 검수" : group.name}'!A1`);
  });
  const totalRow = groups.length + 4;
  for (const row of [3, totalRow]) {
    colorRow(summary, row, 3, "FFDDE8F3");
    summary.getCell(row, 2).font = { name: "맑은 고딕", size: 11, bold: true };
  }
  for (let row = 3; row <= totalRow; row++) {
    summary.getRow(row).height = 25;
    summary.getRow(row).alignment = { vertical: "middle" };
  }

  addDetails(workbook, "초기 검수", rows, navy);
  groups.forEach((group) => addDetails(workbook, group.name, group.rows, group.color));
  const linkSheet = addTable(workbook, "사진 링크", ["주문번호", "송장번호", "파일명", "사진·영상 링크"],
    [24, 18, 38, 78], linkRows, "FF35667A");
  linkRows.forEach((row, index) => setLink(linkSheet.getCell(index + 2, 4), row[3], row[3]));
  return workbook;
}
