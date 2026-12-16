import { google } from "googleapis";
import { Readable } from "node:stream";
import { createHash } from "node:crypto";
import { feedOrderNumbers, feedTrackingNumber, inspectionFeedNote, inspectionSince, isCompletedReturnResult, timeStamp } from "./inspection-feed";
import { emptyInspection, getCompletedInspectionReturnUpdate, isInitialInspectionTarget, legacyInspectionOutcomes, withDefaultInspectionItems, type InitialInspection, type InspectionRecord } from "./initial-inspection";

export type AppPhoto = {
  url: string;
  filename: string;
  size: number;
  contentType?: string;
  driveFileId?: string;
};

export type AppReturnRecord = {
  id: string;
  createdAt: string;
  invoiceNumber: string;
  orderNumber: string;
  customerName: string;
  returnType: string;
  productName: string;
  processAction?: string;
  inspectionResult: string;
  note: string;
  invoicePhotos: AppPhoto[];
  productPhotos: AppPhoto[];
  inspectionAttachments?: InitialInspection["attachments"];
  refurbishmentOutcome?: "리퍼(기부)" | "리퍼(AS)";
};

const RECORDS_SHEET_NAME = "반품기록";
const SETTINGS_SHEET_NAME = "설정";

const RECORD_HEADERS = [
  "프로그램 ID",
  "등록일시",
  "송장번호",
  "주문번호",
  "고객명",
  "반품유형",
  "제품명",
  "이동/처리",
  "검사결과",
  "비고",
  "송장 사진 JSON",
  "제품 사진 JSON",
  "삭제일시",
];

const SETTINGS_HEADERS = ["설정명", "값"];

function getRequiredEnv(value: string | undefined, name: string) {
  if (!value) throw new Error(`${name} 환경변수가 누락되었습니다.`);
  return value;
}

function getGoogleClients() {
  const auth = new google.auth.OAuth2(
    getRequiredEnv(process.env.GOOGLE_STORAGE_CLIENT_ID, "GOOGLE_STORAGE_CLIENT_ID"),
    getRequiredEnv(process.env.GOOGLE_STORAGE_CLIENT_SECRET, "GOOGLE_STORAGE_CLIENT_SECRET")
  );
  auth.setCredentials({
    refresh_token: getRequiredEnv(process.env.GOOGLE_STORAGE_REFRESH_TOKEN, "GOOGLE_STORAGE_REFRESH_TOKEN"),
  });

  return {
    auth,
    sheets: google.sheets({ version: "v4", auth }),
    drive: google.drive({ version: "v3", auth }),
  };
}

function spreadsheetId() {
  return getRequiredEnv(process.env.GOOGLE_SHEETS_ID, "GOOGLE_SHEETS_ID");
}

function driveFolderId() {
  return getRequiredEnv(process.env.GOOGLE_DRIVE_FOLDER_ID, "GOOGLE_DRIVE_FOLDER_ID");
}

function normalized(value: unknown) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function dateOnly(value: string) {
  if (/^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10);
}

function photoUrl(fileId: string) {
  return `/api/photos/${encodeURIComponent(fileId)}`;
}

function parsePhotos(value: unknown): AppPhoto[] {
  if (!value) return [];

  try {
    const parsed = JSON.parse(String(value));
    if (!Array.isArray(parsed)) return [];
    const photos: AppPhoto[] = [];
    for (const photo of parsed) {
      const driveFileId = normalized(photo?.driveFileId);
      if (!driveFileId) continue;
      const contentType = normalized(photo?.contentType);
      photos.push({
        url: photoUrl(driveFileId),
        filename: normalized(photo?.filename) || "반품 사진",
        size: Number(photo?.size) || 0,
        ...(contentType ? { contentType } : {}),
        driveFileId,
      });
    }
    return photos;
  } catch {
    return [];
  }
}

function stringifyPhotos(photos: AppPhoto[]) {
  return JSON.stringify(
    photos
      .filter((photo) => photo.driveFileId)
      .map((photo) => ({
        driveFileId: photo.driveFileId,
        filename: photo.filename,
        size: photo.size,
        contentType: photo.contentType || "",
      }))
  );
}

function recordToRow(record: AppReturnRecord, deletedAt = "") {
  return [
    record.id,
    record.createdAt,
    record.invoiceNumber,
    record.orderNumber,
    record.customerName,
    record.returnType,
    record.productName,
    record.processAction || "미선택",
    record.inspectionResult,
    record.note,
    stringifyPhotos(record.invoicePhotos),
    stringifyPhotos(record.productPhotos),
    deletedAt,
  ];
}

function rowToRecord(row: string[]): AppReturnRecord | null {
  const id = normalized(row[0]);
  if (!id || normalized(row[12])) return null;

  return {
    id,
    createdAt: normalized(row[1]),
    invoiceNumber: normalized(row[2]),
    orderNumber: normalized(row[3]),
    customerName: normalized(row[4]),
    returnType: normalized(row[5]),
    productName: normalized(row[6]),
    processAction: normalized(row[7]) || "미선택",
    inspectionResult: normalized(row[8]),
    note: row[9]?.trim() || "",
    invoicePhotos: parsePhotos(row[10]),
    productPhotos: parsePhotos(row[11]),
  };
}

async function getValues(range: string) {
  const { sheets } = getGoogleClients();
  const response = await sheets.spreadsheets.values.get({
    spreadsheetId: spreadsheetId(),
    range,
  });
  return (response.data.values || []).map((row) => row.map((cell) => String(cell ?? "")));
}

async function appendRow(range: string, values: string[]) {
  const { sheets } = getGoogleClients();
  await sheets.spreadsheets.values.append({
    spreadsheetId: spreadsheetId(),
    range,
    valueInputOption: "RAW",
    insertDataOption: "INSERT_ROWS",
    requestBody: { values: [values] },
  });
}

async function updateRow(range: string, values: string[]) {
  const { sheets } = getGoogleClients();
  await sheets.spreadsheets.values.update({
    spreadsheetId: spreadsheetId(),
    range,
    valueInputOption: "RAW",
    requestBody: { values: [values] },
  });
}

async function recordsWithRowNumbers(lastColumn: "M" | "N" | "P" = "M") {
  const values = await getValues(`'${RECORDS_SHEET_NAME}'!A:${lastColumn}`);
  if (values.length === 0) {
    throw new Error("Google Sheets에 '반품기록' 시트가 없습니다. 설정 안내의 초기화 단계를 먼저 진행해주세요.");
  }

  return values.slice(1).map((row, index) => ({ row, rowNumber: index + 2 }));
}

function inspectionFromRow(row: string[]): InitialInspection {
  if (!row[13]) return emptyInspection(row[8]);
  const inspection = JSON.parse(row[13]) as Omit<InitialInspection, "outcome"> & { outcome?: InitialInspection["outcome"] | "정상" };
  return { ...inspection, outcome: inspection.outcome === "정상" ? "리턴" : inspection.outcome ?? "", checklist: withDefaultInspectionItems(inspection.checklist) };
}

export async function listInitialInspections(): Promise<InspectionRecord[]> {
  return (await recordsWithRowNumbers("N")).flatMap(({ row }) => {
    const record = rowToRecord(row);
    if (!record || !isInitialInspectionTarget(record)) return [];
    const { id, createdAt, orderNumber, invoiceNumber, customerName, productName, returnType, processAction } = record;
    return [{ id, createdAt, orderNumber, invoiceNumber, customerName, productName, returnType, processAction, inspection: inspectionFromRow(row) }];
  }).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

export async function listInspectionFeed(since: string, until: string) {
  const returnTypes = new Set(["일반반품", "변심반품", "불량반품", "불량교환"]);
  return (await recordsWithRowNumbers("P")).flatMap(({ row }) => {
    if (!row[0] || row[12] || !returnTypes.has(normalized(row[5]))) return [];
    const orderNumbers = feedOrderNumbers(normalized(row[3]));
    const trackingNumber = feedTrackingNumber(normalized(row[2]));
    if (!orderNumbers.length && !trackingNumber) return [];
    const initial = isInitialInspectionTarget({ returnType: normalized(row[5]), productName: normalized(row[6]) })
      ? inspectionFromRow(row)
      : null;
    const updatedAt = [inspectionSince(row[1] || null), timeStamp(row[14]), timeStamp(initial?.updatedAt)]
      .filter((value): value is string => value !== null).sort().at(-1);
    if (!updatedAt || updatedAt < since || updatedAt >= until) return [];

    const result = normalized(row[8]);
    const completed = initial
      ? initial.status === "검수 완료" && Boolean(initial.outcome)
      : isCompletedReturnResult(result);
    const inspectionResult = completed
      ? (initial?.outcome === "리턴" ? "정상" : initial?.outcome || result)
      : (result === "검사 대기" || result === "후속 확인 필요" ? result : null);
    const completedAt = completed ? timeStamp(initial ? initial.completedAt : row[15]) : null;
    return [{ orderNumbers, trackingNumber, inspectionResult, inspectionCompleted: completed, completedAt,
      note: inspectionFeedNote(row[9] || "", initial?.defectCause || ""), updatedAt }];
  }).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
}

let inspectionWrites: Promise<unknown> = Promise.resolve();

async function syncInitialInspectionToReturn(id: string) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const entry = (await recordsWithRowNumbers("N")).find(({ row }) => row[0] === id);
    const record = entry && rowToRecord(entry.row);
    if (!entry || !record || !isInitialInspectionTarget(record)) return;
    const inspection = inspectionFromRow(entry.row);
    const update = getCompletedInspectionReturnUpdate(inspection);
    const updateResult = update && (entry.row[7] !== update[0] || entry.row[8] !== update[1]);
    const updateNote = inspection.syncDefectCause && (entry.row[9] || "") !== inspection.defectCause;
    if (!updateResult && !updateNote) return;

    const values = updateResult ? [...update] : [];
    if (updateNote) values.push(inspection.defectCause);
    const n = entry.rowNumber;
    const range = updateResult ? `H${n}:${updateNote ? "J" : "I"}${n}` : `J${n}`;
    try {
      await updateRow(`'${RECORDS_SHEET_NAME}'!${range}`, values);
    } catch (error) {
      if (attempt === 2) throw error;
      continue;
    }
    const latest = (await recordsWithRowNumbers("N")).find(({ row }) => row[0] === id);
    if (latest?.row[13] === entry.row[13]) return;
  }
  throw new Error("반품 기록을 최신 검수 상세에 맞추지 못했습니다.");
}

async function finishSavedInitialInspection(id: string, inspection: InitialInspection) {
  if (inspection.syncDefectCause || getCompletedInspectionReturnUpdate(inspection)) {
    try {
      await syncInitialInspectionToReturn(id);
    } catch {
      return "sync-pending" as const;
    }
  }
  return inspection;
}

export function saveInitialInspection(id: string, draft: Omit<InitialInspection, "outcome"> & Partial<Pick<InitialInspection, "outcome">>) {
  const write = inspectionWrites.then(async () => {
    const existing = (await recordsWithRowNumbers("N")).find(({ row }) => row[0] === id);
    const record = existing && rowToRecord(existing.row);
    if (!existing || !record || !isInitialInspectionTarget(record)) return "missing";
    const current = inspectionFromRow(existing.row);
    const revision = createHash("sha256").update(JSON.stringify([id, draft])).digest("hex");
    if (current.revision === revision) return finishSavedInitialInspection(id, current);
    if (current.revision !== draft.revision) return "conflict";
    if (legacyInspectionOutcomes.some((outcome) => outcome === draft.outcome) && draft.outcome !== current.outcome) return "invalid-outcome";

    const updatedAt = new Date().toISOString();
    const completedAt = draft.status !== "검수 완료" ? undefined
      : current.status === "검수 완료" && current.outcome ? current.completedAt
      : updatedAt;
    const syncDefectCause = draft.defectCause !== current.defectCause;
    const inspection = { ...draft, outcome: draft.outcome ?? current.outcome, revision, updatedAt, completedAt, syncDefectCause };
    const serialized = JSON.stringify(inspection);
    if (!existing.row[13]) {
      await updateRow(`'${RECORDS_SHEET_NAME}'!N${existing.rowNumber}`, [serialized]);
      return finishSavedInitialInspection(id, inspection);
    }

    const { sheets } = getGoogleClients();
    const book = await sheets.spreadsheets.get({ spreadsheetId: spreadsheetId(), fields: "sheets(properties(sheetId,title))" });
    const sheetId = book.data.sheets?.find(({ properties }) => properties?.title === RECORDS_SHEET_NAME)?.properties?.sheetId;
    if (sheetId == null) throw new Error("반품기록 시트를 찾지 못했습니다.");
    const result = await sheets.spreadsheets.batchUpdate({
      spreadsheetId: spreadsheetId(),
      requestBody: {
        requests: [{
          findReplace: {
            find: existing.row[13],
            replacement: serialized,
            matchCase: true,
            matchEntireCell: true,
            range: { sheetId, startRowIndex: existing.rowNumber - 1, endRowIndex: existing.rowNumber, startColumnIndex: 13, endColumnIndex: 14 },
          },
        }],
      },
    });
    if (result.data.replies?.[0]?.findReplace?.occurrencesChanged !== 1) return "conflict";
    return finishSavedInitialInspection(id, inspection);
  });
  inspectionWrites = write.catch(() => undefined);
  return write;
}

export async function listReturnRecords(options?: { startDate?: string; endDate?: string; includeInitialInspectionDetails?: boolean }) {
  const records = (await recordsWithRowNumbers(options?.includeInitialInspectionDetails ? "N" : "M"))
    .map(({ row }) => {
      const record = rowToRecord(row);
      if (!record || !row[13] || !isInitialInspectionTarget(record)) return record;
      try {
        const { attachments, outcome } = inspectionFromRow(row);
        const refurbishmentOutcome = record.inspectionResult === "리퍼" && (outcome === "리퍼(기부)" || outcome === "리퍼(AS)")
          ? outcome
          : undefined;
        return {
          ...record,
          ...(attachments.length ? { inspectionAttachments: attachments } : {}),
          ...(refurbishmentOutcome ? { refurbishmentOutcome } : {}),
        };
      } catch {
        return record;
      }
    })
    .filter((record): record is AppReturnRecord => record !== null)
    .filter((record) => {
      const date = dateOnly(record.createdAt);
      if (options?.startDate && date < options.startDate) return false;
      if (options?.endDate && date > options.endDate) return false;
      return true;
    });

  return records.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export async function saveReturnRecord(record: AppReturnRecord) {
  const rows = await recordsWithRowNumbers("P");
  const existing = rows.find(({ row }) => normalized(row[0]) === record.id);
  const now = new Date().toISOString();
  const columns = recordToRow(record);
  const completedAt = !isCompletedReturnResult(record.inspectionResult) ? ""
    : existing && isCompletedReturnResult(existing.row[8]) ? existing.row[15] || ""
    : now;

  if (existing) {
    const range = `'${RECORDS_SHEET_NAME}'!`;
    const n = existing.rowNumber;
    const changed = [2, 3, 5, 6, 8, 9].some(index => normalized(existing.row[index]) !== normalized(columns[index]));
    const { sheets } = getGoogleClients();
    await sheets.spreadsheets.values.batchUpdate({
      spreadsheetId: spreadsheetId(),
      requestBody: {
        valueInputOption: "RAW",
        data: [
          { range: `${range}A${n}:M${n}`, values: [columns] },
          ...(changed ? [{ range: `${range}O${n}:P${n}`, values: [[now, completedAt]] }] : []),
        ],
      },
    });
  } else {
    const inspection = isInitialInspectionTarget(record) ? emptyInspection(record.inspectionResult) : null;
    await appendRow(`'${RECORDS_SHEET_NAME}'!A:P`, [
      ...columns,
      inspection ? JSON.stringify({ ...inspection, completedAt: inspection.status === "검수 완료" ? now : undefined }) : "",
      now, completedAt,
    ]);
  }

  return record;
}

export async function saveReturnRecords(records: AppReturnRecord[]) {
  for (const record of records) {
    await saveReturnRecord(record);
  }
}

export async function trashReturnRecord(record: AppReturnRecord) {
  const rows = await recordsWithRowNumbers();
  const existing = rows.find(({ row }) => normalized(row[0]) === record.id);

  if (!existing) throw new Error("삭제할 Google Sheets 기록을 찾지 못했습니다.");

  const photoIds = [...record.invoicePhotos, ...record.productPhotos]
    .map((photo) => photo.driveFileId)
    .filter((id): id is string => Boolean(id));

  const { drive } = getGoogleClients();
  await Promise.all(
    photoIds.map(async (fileId) => {
      try {
        await drive.files.delete({ fileId, supportsAllDrives: true });
      } catch (error) {
        const code = (error as { code?: number })?.code;
        if (code !== 404) throw error;
      }
    })
  );

  await updateRow(
    `'${RECORDS_SHEET_NAME}'!A${existing.rowNumber}:M${existing.rowNumber}`,
    recordToRow(record, new Date().toISOString())
  );
}

export async function cleanExpiredReturnPhotos(dryRun = false) {
  const rows = (await recordsWithRowNumbers("N")).filter(({ row }) => row[0] && !row[12]);
  const today = Date.parse(new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10));
  const cutoff = today - 90 * 86400000;
  const expired = (row: string[]) => Date.parse(dateOnly(row[1])) < cutoff;
  const expiredCells: { rowNumber: number; column: number; raw: string; photos: AppPhoto[] }[] = [];
  const protectedIds = new Set<string>();
  for (const { row, rowNumber } of rows) {
    for (const column of [10, 11]) {
      const photos = parsePhotos(row[column]);
      if (expired(row) && photos.length) {
        expiredCells.push({ rowNumber, column, raw: row[column], photos });
      } else {
        for (const photo of photos) if (photo.driveFileId) protectedIds.add(photo.driveFileId);
      }
    }
    // Initial inspection attachments have a separate lifecycle, even when a file is shared.
    for (const attachment of inspectionFromRow(row).attachments) {
      const id = attachment.url.match(/^(?:\/api\/photos\/|https:\/\/drive\.google\.com\/file\/d\/)([\w-]+)/)?.[1];
      if (id) protectedIds.add(id);
    }
  }
  const ids = new Set(expiredCells.flatMap(({ photos }) => photos.flatMap(({ driveFileId }) =>
    driveFileId && !protectedIds.has(driveFileId) ? [driveFileId] : [])));
  if (!ids.size) return { eligible: 0, processed: 0, remaining: 0, skipped: 0, failed: 0 };

  const { drive, sheets } = getGoogleClients();
  const managed = new Map<string, { trashed: boolean; canTrash: boolean }>();
  let pageToken: string | undefined;
  do {
    const page = await drive.files.list({
      q: `'${driveFolderId()}' in parents`,
      fields: "nextPageToken,files(id,mimeType,trashed,capabilities(canTrash))",
      pageSize: 1000,
      pageToken,
      supportsAllDrives: true,
      includeItemsFromAllDrives: true,
    });
    for (const file of page.data.files || []) {
      if (file.id && ids.has(file.id) && file.mimeType?.startsWith("image/")) {
        managed.set(file.id, { trashed: file.trashed === true, canTrash: file.capabilities?.canTrash === true });
      }
    }
    pageToken = page.data.nextPageToken || undefined;
  } while (pageToken);

  const eligible = [...managed].filter(([, file]) => file.trashed || file.canTrash);
  const skipped = ids.size - eligible.length;
  if (dryRun || !eligible.length) return { eligible: eligible.length, processed: 0, remaining: eligible.length, skipped, failed: 0 };

  const book = await sheets.spreadsheets.get({ spreadsheetId: spreadsheetId(), fields: "sheets(properties(sheetId,title))" });
  const sheetId = book.data.sheets?.find(({ properties }) => properties?.title === RECORDS_SHEET_NAME)?.properties?.sheetId;
  if (sheetId == null) throw new Error("반품기록 시트를 찾지 못했습니다.");

  const batch = eligible.slice(0, 75);
  const trashed = new Set<string>();
  for (let index = 0; index < batch.length; index += 8) {
    await Promise.all(batch.slice(index, index + 8).map(async ([fileId, file]) => {
      try {
        if (!file.trashed) {
          const response = await drive.files.update({
            fileId, supportsAllDrives: true, fields: "trashed", requestBody: { trashed: true },
          });
          if (!response.data.trashed) return;
        }
        trashed.add(fileId);
      } catch {
        // Keep the link so the next run can retry.
      }
    }));
  }

  const requests = expiredCells.flatMap(({ rowNumber, column, raw, photos }) => {
    const kept = photos.filter(({ driveFileId }) => !driveFileId || !trashed.has(driveFileId));
    if (kept.length === photos.length) return [];
    return [{
      findReplace: {
        find: raw, replacement: stringifyPhotos(kept), matchCase: true, matchEntireCell: true,
        range: { sheetId, startRowIndex: rowNumber - 1, endRowIndex: rowNumber, startColumnIndex: column, endColumnIndex: column + 1 },
      },
    }];
  });
  let conflicts = 0;
  if (requests.length) {
    const result = await sheets.spreadsheets.batchUpdate({ spreadsheetId: spreadsheetId(), requestBody: { requests } });
    conflicts = requests.length - (result.data.replies || []).filter((reply) => reply.findReplace?.occurrencesChanged === 1).length;
  }
  return {
    eligible: eligible.length, processed: trashed.size,
    remaining: eligible.length - trashed.size + conflicts, skipped, failed: batch.length - trashed.size + conflicts,
  };
}

export async function uploadDriveFile(file: File) {
  const { drive } = getGoogleClients();
  const buffer = Buffer.from(await file.arrayBuffer());
  const response = await drive.files.create({
    supportsAllDrives: true,
    requestBody: {
      name: file.name || "return-photo.jpg",
      mimeType: file.type || "image/jpeg",
      parents: [driveFolderId()],
    },
    media: {
      mimeType: file.type || "image/jpeg",
      body: Readable.from(buffer),
    },
    fields: "id,name,mimeType,size",
  });

  const driveFileId = normalized(response.data.id);
  if (!driveFileId) throw new Error("Google Drive 사진 ID를 받지 못했습니다.");

  return {
    url: photoUrl(driveFileId),
    filename: normalized(response.data.name) || file.name || "return-photo.jpg",
    size: Number(response.data.size) || file.size,
    contentType: normalized(response.data.mimeType) || file.type || "image/jpeg",
    driveFileId,
  } satisfies AppPhoto;
}

export async function driveRequest(url: string, init: RequestInit) {
  const { auth } = getGoogleClients();
  const { token } = await auth.getAccessToken();
  const headers = new Headers(init.headers);
  headers.set("Authorization", "Bearer " + token);
  return fetch(url, { ...init, headers, cache: "no-store", redirect: "manual" });
}

export async function startVideoUpload(name: string, mimeType: string, size: number) {
  const result = await driveRequest("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,size", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Upload-Content-Type": mimeType, "X-Upload-Content-Length": String(size) },
    body: JSON.stringify({ name, mimeType, parents: [driveFolderId()] }),
  });
  const url = result.headers.get("location");
  if (!result.ok || !url || new URL(url).origin !== "https://www.googleapis.com") throw new Error("Drive session failed");
  return url;
}

async function settingsWithRowNumbers() {
  const values = await getValues(`'${SETTINGS_SHEET_NAME}'!A:B`);
  if (values.length === 0) {
    throw new Error("Google Sheets에 '설정' 시트가 없습니다. 설정 안내의 초기화 단계를 먼저 진행해주세요.");
  }

  return values.slice(1).map((row, index) => ({ row, rowNumber: index + 2 }));
}

export async function readStringArrayConfig(name: string) {
  const found = (await settingsWithRowNumbers()).find(({ row }) => normalized(row[0]) === name);
  if (!found) return [];

  try {
    const value = JSON.parse(found.row[1] || "[]");
    return Array.isArray(value) ? value.map((item) => normalized(item)).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export async function writeStringArrayConfig(name: string, values: string[]) {
  const normalizedValues = Array.from(new Set(values.map(normalized).filter(Boolean)));
  const rows = await settingsWithRowNumbers();
  const found = rows.find(({ row }) => normalized(row[0]) === name);
  const nextRow = [name, JSON.stringify(normalizedValues)];

  if (found) {
    await updateRow(`'${SETTINGS_SHEET_NAME}'!A${found.rowNumber}:B${found.rowNumber}`, nextRow);
  } else {
    await appendRow(`'${SETTINGS_SHEET_NAME}'!A:B`, nextRow);
  }

  return normalizedValues;
}

export const GOOGLE_STORAGE_SHEET_HEADERS = {
  records: RECORD_HEADERS,
  settings: SETTINGS_HEADERS,
};
