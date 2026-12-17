"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  attachmentMaxBytes, chunkBytes, videoMaxBytes,
  attachmentTypes,
  defaultInspectionItems,
  defectCauseLimit,
  driveAttachmentUrl,
  initialInspectionReturnTypes,
  inspectionChecklistLimit,
  inspectionOutcomes,
  inspectionStatuses,
  legacyInspectionOutcomes,
  updateInspectionChecklist,
  type InitialInspection,
  type InspectionRecord,
} from "@/app/lib/initial-inspection";
import type { AppPhoto } from "@/app/lib/google-storage";

const endpoint = "/api/initial-inspection";

async function request<T>(options?: RequestInit, path = endpoint): Promise<T> {
  const response = await fetch(path, { cache: "no-store", ...options });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error || "요청에 실패했습니다. 다시 시도해 주세요.");
  return result;
}

export default function InitialInspectionPage() {
  const [records, setRecords] = useState<InspectionRecord[]>([]);
  const [uninspectedOnly, setUninspectedOnly] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const [draft, setDraft] = useState<InitialInspection | null>(null);
  const [driveLink, setDriveLink] = useState("");
  const [busy, setBusy] = useState("불러오는 중");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [ready, setReady] = useState(false);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const selectedOrderButton = useRef<HTMLButtonElement>(null);
  const uninspectedFilterButton = useRef<HTMLButtonElement>(null);
  const visibleRecords = records
    .map((record, index) => ({ record, number: index + 1 }))
    .filter(({ record }) => !uninspectedOnly || record.inspection.status === "미검수")
    .reverse();
  const selected = records.find(({ id }) => id === selectedId);
  const dirty = Boolean(draft && selected && JSON.stringify(draft) !== JSON.stringify(selected.inspection));

  useEffect(() => {
    let ignore = false;
    request<{ records: InspectionRecord[] }>().then(
      ({ records }) => { if (!ignore) { setRecords(records); setReady(true); } },
      (error: Error) => { if (!ignore) setError(error.message); },
    ).finally(() => { if (!ignore) setBusy(""); });
    return () => { ignore = true; };
  }, []);

  function select(record?: InspectionRecord) {
    setSelectedId(record?.id || "");
    setDraft(record?.inspection || null);
    setDriveLink("");
  }

  function openDetail(record: InspectionRecord) {
    if (record.id !== selectedId) {
      if (!canDiscard()) return;
      select(record);
      setError("");
      setNotice("");
    }
    if (detailHeading.current?.parentElement?.parentElement) detailHeading.current.parentElement.parentElement.scrollTop = 0;
    if (window.matchMedia("(min-width: 64rem)").matches) return;

    window.requestAnimationFrame(() => {
      detailHeading.current?.focus({ preventScroll: true });
      detailHeading.current?.scrollIntoView({ block: "start", behavior: "instant" });
    });
  }

  async function run(label: string, action: () => Promise<void>) {
    setBusy(label);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (error) {
      setError(error instanceof Error ? error.message : "처리 중 오류가 발생했습니다.");
    } finally {
      setBusy("");
    }
  }

  function canDiscard() {
    return !dirty || window.confirm("저장하지 않은 변경 내용이 있습니다. 변경 내용을 버릴까요?");
  }

  function refresh() {
    if (!canDiscard()) return;
    void run("불러오는 중", async () => {
      const { records } = await request<{ records: InspectionRecord[] }>();
      setRecords(records);
      setReady(true);
      select(records.find(({ id }) => id === selectedId));
    });
  }

  function downloadExcel() {
    void run("엑셀 파일 준비 중", async () => {
      const response = await fetch(`${endpoint}/export`, { cache: "no-store" });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        throw new Error(result?.error || "엑셀 파일을 내려받지 못했습니다.");
      }
      const filename = response.headers.get("content-disposition")?.split("''")[1];
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = filename ? decodeURIComponent(filename) : "올스텐_초기검수_정리.xlsx";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }

  function save(inspection: InitialInspection) {
    void run("저장 중", async () => {
      const result = await request<{ inspection: InitialInspection }>({
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: selectedId, inspection }),
      });
      setRecords((current) => current.map((record) =>
        record.id === selectedId ? { ...record, inspection: result.inspection } : record));
      setDraft(result.inspection);
      setNotice("공유 검수 기록에 저장했습니다.");
    });
  }

  function upload(file: File, inspection: InitialInspection) {
    if (file.type.startsWith("video/")) {
      if (!file.size || file.size > videoMaxBytes) {
        setError("영상은 파일당 200MB까지 첨부할 수 있습니다.");
        return;
      }
      void run("영상 업로드 0%", async () => {
        const path = endpoint + "/video";
        const { session } = await request<{ session: string }>({
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: file.name, type: file.type, size: file.size }),
        }, path);
        for (let start = 0; start < file.size; start += chunkBytes) {
          const result = await request<AppPhoto | { next: number }>({
            method: "PUT", headers: { "X-Session": session, "X-Offset": String(start) },
            body: file.slice(start, start + chunkBytes),
          }, path);
          if ("next" in result) {
            setBusy("영상 업로드 " + Math.floor(result.next / file.size * 100) + "%");
          } else {
            setDraft({ ...inspection, attachments: [...inspection.attachments, result] });
            setNotice("영상 업로드 완료. ‘검수 저장’을 누르면 팀원이 볼 수 있습니다.");
            return;
          }
        }
        throw new Error("영상 저장을 확인하지 못했습니다.");
      });
      return;
    }
    if (file.size > attachmentMaxBytes) {
      setError("4MB를 넘는 파일은 팀에 공유된 Google Drive의 파일 링크로 추가해 주세요.");
      return;
    }
    void run("첨부 올리는 중", async () => {
      const body = new FormData();
      body.append("file", file);
      const attachment = await request<AppPhoto>({ method: "POST", body });
      setDraft({ ...inspection, attachments: [...inspection.attachments, attachment] });
      setNotice("첨부를 올렸습니다. ‘검수 저장’을 누르면 팀원이 볼 수 있습니다.");
    });
  }

  function addDriveLink(inspection: InitialInspection) {
    const url = driveAttachmentUrl(driveLink);
    if (!url) {
      setError("Google Drive의 파일 공유 링크를 입력해 주세요.");
      return;
    }
    if (inspection.attachments.some((item) => item.url === url)) return;
    setDraft({ ...inspection, attachments: [...inspection.attachments, { url, filename: "Drive 사진·영상" }] });
    setDriveLink("");
    setError("");
  }

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8 text-slate-900 sm:px-8">
      <div className="mx-auto max-w-7xl space-y-5">
        <Link href="/return-record" className="text-sm font-semibold text-cyan-800" onClick={(event) => {
          if (busy || !canDiscard()) event.preventDefault();
        }}>← 반품 검사/수리 기록</Link>
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-black sm:text-3xl">올스텐 젖병세척기 초기 검수</h1>
            <p className="mt-2 text-sm text-slate-600">{initialInspectionReturnTypes.join("·")} {ready ? (uninspectedOnly ? `${visibleRecords.length}건 / 전체 ${records.length}건` : `${records.length}건`) : ""}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" ref={uninspectedFilterButton} variant={uninspectedOnly ? "default" : "outline"}
              aria-pressed={uninspectedOnly} aria-controls="initial-inspection-list"
              onClick={() => setUninspectedOnly((current) => !current)}>미검수만 보기</Button>
            <Button onClick={downloadExcel} disabled={Boolean(busy) || !records.length}
              className="bg-cyan-800 text-white hover:bg-cyan-900">엑셀 다운로드</Button>
            <Button variant="outline" onClick={refresh} disabled={Boolean(busy)}>최신 기록 불러오기</Button>
          </div>
        </header>

        {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        {(busy || notice) && <p role="status" className="rounded-xl bg-cyan-50 p-3 text-sm text-cyan-900">{busy || notice}</p>}

        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
          <section id="initial-inspection-list" aria-label="검수 대상" className="overflow-x-auto rounded-2xl border bg-white">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-100 text-slate-700">
                <tr>
                  {["순번", "주문번호 / 송장번호 / 고객명", "반품 유형", "검수 상태", "결과"].map((label) =>
                    <th key={label} scope="col" className="whitespace-nowrap px-3 py-3">{label}</th>)}
                </tr>
              </thead>
              <tbody>
                {visibleRecords.map(({ record, number }) => (
                  <tr key={record.id} className={record.id === selectedId ? "border-t bg-cyan-50" : "border-t"}>
                    <td className="px-3 py-3 tabular-nums">{number}</td>
                    <td className="px-3 py-3">
                      <button type="button" className="cursor-pointer font-semibold text-cyan-800 underline underline-offset-4 hover:text-cyan-950 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-wait" disabled={Boolean(busy)}
                        ref={record.id === selectedId ? selectedOrderButton : undefined}
                        aria-current={record.id === selectedId ? "true" : undefined}
                        aria-label={record.orderNumber ? `주문번호 ${record.orderNumber} 검수 상세` : "주문번호 없는 기록의 검수 상세"}
                        onClick={() => openDetail(record)}
                      >{record.orderNumber || "—"}</button>
                      {record.orderNumber.trim() && (
                        <a className="ml-2 inline-block whitespace-nowrap rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                          href={"/initial-inspection/notion?id=" + encodeURIComponent(record.id)}
                          target="_blank" rel="noreferrer" aria-label={record.orderNumber + " 노션 새 창에서 열기"}>
                          노션 ↗
                        </a>
                      )}
                      <p className="mt-1 text-xs text-slate-600">{record.invoiceNumber || "—"}</p>
                      <p className="mt-1 text-xs text-slate-600">{record.customerName || "—"}</p>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">{record.returnType}</td>
                    <td className="whitespace-nowrap px-3 py-3">{record.inspection.status}</td>
                    <td className="whitespace-nowrap px-3 py-3">{record.inspection.outcome || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!visibleRecords.length && <p className="p-5 text-sm text-slate-600">
              {ready
                ? (uninspectedOnly ? "미검수 건이 없습니다." : "검수 대상 반품이 없습니다.")
                : error ? "최신 기록 불러오기로 다시 시도해 주세요." : "기록을 불러오는 중입니다."}
            </p>}
          </section>

          <section aria-labelledby="inspection-detail" className="rounded-2xl border bg-white p-5 sm:p-6 lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2rem)] lg:overflow-y-auto">
            <div className="flex items-center justify-between gap-3">
              <h2 id="inspection-detail" ref={detailHeading} tabIndex={-1} className="scroll-mt-5 text-lg font-bold">검수 상세</h2>
              {selected && (
                <Button type="button" variant="outline" className="lg:hidden" onClick={() => {
                  const button = selectedOrderButton.current ?? uninspectedFilterButton.current;
                  if (!button?.isConnected) return;
                  button.focus({ preventScroll: true });
                  button.scrollIntoView({ block: "center", behavior: "instant" });
                }}>목록으로</Button>
              )}
            </div>
            {selected && draft ? (
              <form className="mt-3" onSubmit={(event) => { event.preventDefault(); save(draft); }}>
                <p className="mb-4 text-sm text-slate-600">{selected.productName} · {selected.returnType}{selected.orderNumber && ` · ${selected.orderNumber}`}</p>
                <fieldset disabled={Boolean(busy)} className="min-w-0 space-y-5">
                  {draft.attachments.length > 0 && (
                    <ul aria-label="사진·영상 미리보기" className="flex snap-x gap-3 overflow-x-auto pb-2">
                      {draft.attachments.map((item, index) => {
                        const drive = driveAttachmentUrl(item.url);
                        const video = ("contentType" in item && item.contentType?.startsWith("video/")) || /\.(mov|mp4|webm)$/i.test(item.filename);
                        return (
                          <li key={item.url + index} className="w-64 max-w-full shrink-0 snap-start rounded-xl border p-2 text-sm">
                            {drive ? (
                              <iframe title={item.filename} src={drive.replace("/view", "/preview")} className="h-40 w-full rounded-lg" allowFullScreen />
                            ) : video ? (
                              <video className="h-40 w-full rounded-lg bg-black" controls playsInline preload="metadata" src={item.url} />
                            ) : (
                              <a href={item.url} target="_blank" rel="noreferrer">
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={item.url} alt={item.filename} className="h-40 w-full rounded-lg bg-slate-50 object-contain" loading="lazy" />
                              </a>
                            )}
                            <div className="mt-2 flex items-center gap-2">
                              <a className="min-w-0 flex-1 truncate text-cyan-800 underline" href={item.url} target="_blank" rel="noreferrer">{item.filename}</a>
                              <Button type="button" variant="outline" onClick={() => setDraft({ ...draft, attachments: draft.attachments.filter((_, i) => i !== index) })}>제거</Button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block space-y-2 text-sm font-semibold">
                      <span>검수 상태</span>
                      <select className="block w-full rounded-md border border-slate-300 bg-white p-2"
                        value={draft.status} onChange={(event) => setDraft({ ...draft, status: event.target.value as InitialInspection["status"] })}>
                        <option value="">미선택</option>
                        {inspectionStatuses.map((status) => <option key={status}>{status}</option>)}
                      </select>
                    </label>
                    <label className="block space-y-2 text-sm font-semibold">
                      <span>결과</span>
                      <select className="block w-full rounded-md border border-slate-300 bg-white p-2"
                        value={draft.outcome} onChange={(event) => setDraft({ ...draft, outcome: event.target.value as InitialInspection["outcome"] })}>
                        <option value="">미선택</option>
                        {legacyInspectionOutcomes.some((outcome) => outcome === draft.outcome) &&
                          <option value={draft.outcome} disabled>{draft.outcome} (기존 결과)</option>}
                        {inspectionOutcomes.map((outcome) => <option key={outcome} value={outcome}>{outcome}</option>)}
                      </select>
                      {draft.outcome === "기타" && <span className="block text-xs font-normal text-slate-600">기록보기의 검사결과와 이동/처리는 그대로 유지됩니다.</span>}
                    </label>
                  </div>
                  <div className="space-y-2">
                    <h3 className="text-sm font-semibold">체크리스트</h3>
                    {draft.checklist.map((item, index) => {
                      const isDefault = index < defaultInspectionItems.length;
                      const checkbox = (
                        <input type="checkbox" className="cursor-pointer" aria-label={item.label || `항목 ${index + 1} 확인`} checked={item.checked}
                          onChange={(event) => setDraft(updateInspectionChecklist(draft, draft.checklist.map((entry, i) =>
                            i === index ? { ...entry, checked: event.target.checked } : entry)))} />
                      );
                      return isDefault ? (
                        <label key={index} className="flex min-h-8 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm">
                          {checkbox}
                          {item.label}
                        </label>
                      ) : (
                        <div key={index} className="flex items-center gap-2">
                          {checkbox}
                          <Input aria-label={`검수 항목 ${index + 1}`} placeholder="검수 항목" value={item.label} maxLength={120} required
                            onChange={(event) => setDraft(updateInspectionChecklist(draft, draft.checklist.map((entry, i) =>
                              i === index ? { ...entry, label: event.target.value } : entry)))} />
                          <Button type="button" variant="outline" onClick={() => setDraft(updateInspectionChecklist(draft, draft.checklist.filter((_, i) => i !== index)))}>삭제</Button>
                        </div>
                      );
                    })}
                    <Button type="button" variant="outline" disabled={draft.checklist.length >= inspectionChecklistLimit}
                      onClick={() => setDraft({ ...draft, checklist: [...draft.checklist, { label: "", checked: false }] })}>항목 추가</Button>
                  </div>
                  <label className="block space-y-2 text-sm font-semibold">
                    <span>불량 원인</span>
                    <Textarea value={draft.defectCause} maxLength={defectCauseLimit} placeholder="확인 결과 또는 추가 확인이 필요한 사항을 기록하세요."
                      onChange={(event) => setDraft({ ...draft, defectCause: event.target.value })} />
                  </label>
                  <div className="space-y-2">
                    <h3 className="text-sm font-semibold">사진·영상</h3>
                    {busy && <p role="status">{busy}</p>}
                    {error && <p className="text-sm text-red-700">{error}</p>}
                    <Input type="file" aria-label="사진·영상 파일 선택" accept={attachmentTypes.join(",")} disabled={draft.attachments.length >= 20}
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        if (file) upload(file, draft);
                      }} />
                    <p className="text-xs text-slate-600">사진 4MB · 영상 200MB까지 (MP4, MOV, WebM). 업로드 후 검수 저장을 눌러 주세요.</p>
                    <div className="flex gap-2">
                      <Input aria-label="Google Drive 파일 공유 링크" placeholder="Google Drive 파일 공유 링크" value={driveLink}
                        onChange={(event) => setDriveLink(event.target.value)} />
                      <Button type="button" variant="outline" disabled={!driveLink.trim() || draft.attachments.length >= 20}
                        onClick={() => addDriveLink(draft)}>링크 추가</Button>
                    </div>
                  </div>
                  <Button type="submit" disabled={!dirty} className="bg-cyan-800 text-white hover:bg-cyan-900">검수 저장</Button>
                </fieldset>
              </form>
            ) : <p className="mt-3 text-sm text-slate-600">목록에서 주문번호를 선택하세요.</p>}
          </section>
        </div>
      </div>
    </main>
  );
}
