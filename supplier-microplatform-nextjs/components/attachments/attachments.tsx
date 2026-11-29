"use client";

import { useEffect, useRef, useState } from "react";
import { errorMessage, apiUpload } from "@/lib/api-client";
import { downloadAttachment } from "@/lib/download";
import { settleWithConcurrency } from "@/lib/upload";
import { labelClass, smallButtonClass } from "@/components/ui/form";

export interface UploadedFile {
  id: string;
  fileName: string;
  size?: number;
}

export interface AttachmentRow {
  id: string;
  fileName: string;
  size?: number | null;
  createdAt?: string;
}

interface PendingUpload {
  key: string;
  file: File;
  status: "uploading" | "failed";
  error?: string;
}

export function AttachmentField({
  files,
  onChange,
  label = "附件（可选）",
  accept,
}: {
  files: UploadedFile[];
  onChange: (files: UploadedFile[]) => void;
  label?: string;
  accept?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const filesRef = useRef(files);
  const [pending, setPending] = useState<PendingUpload[]>([]);
  const uploading = pending.some((item) => item.status === "uploading");

  useEffect(() => {
    filesRef.current = files;
  }, [files]);

  async function uploadBatch(items: PendingUpload[]) {
    setPending((current) => [
      ...current.filter((item) => !items.some((next) => next.key === item.key)),
      ...items.map((item) => ({ ...item, status: "uploading" as const, error: undefined })),
    ]);
    const results = await settleWithConcurrency(items, 3, async (item) => {
      try {
        return await apiUpload<{ id: string; fileName: string; size: number }>(
          "/files",
          item.file,
        );
      } catch (error) {
        setPending((current) =>
          current.map((row) =>
            row.key === item.key
              ? { ...row, status: "failed", error: errorMessage(error) }
              : row,
          ),
        );
        throw error;
      }
    });
    const uploaded = results.flatMap((result) =>
      result.status === "fulfilled"
        ? [{ id: result.value.id, fileName: result.value.fileName, size: result.value.size }]
        : [],
    );
    setPending((current) =>
      current.filter(
        (item) =>
          !items.some(
            (candidate, index) =>
              candidate.key === item.key && results[index]?.status === "fulfilled",
          ),
      ),
    );
    if (uploaded.length > 0) onChange([...filesRef.current, ...uploaded]);
  }

  async function handleSelect(event: React.ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (selected.length === 0) return;
    const batchId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    await uploadBatch(
      selected.map((file, index) => ({
        key: `${batchId}-${index}`,
        file,
        status: "uploading",
      })),
    );
  }

  return (
    <div className="min-w-0 space-y-2">
      <span className={labelClass}>{label}</span>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={smallButtonClass}
          disabled={uploading}
          onClick={() => inputRef.current?.click()}
        >
          {uploading ? "上传中…" : "选择文件"}
        </button>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={accept}
          aria-label={`${label}文件选择`}
          className="hidden"
          onChange={(event) => void handleSelect(event)}
        />
        <span className="text-xs text-slate-400">
          单个文件不超过 20MB，最多同时上传 3 个文件
        </span>
      </div>
      <p className="sr-only" aria-live="polite">
        {uploading ? "附件正在上传" : "附件上传已结束"}
      </p>
      {pending.length > 0 ? (
        <ul className="space-y-1" aria-label="上传队列">
          {pending.map((item) => (
            <li
              key={item.key}
              className="flex min-w-0 items-center justify-between gap-3 rounded-lg border border-slate-200 px-3 py-2 text-xs"
            >
              <div className="min-w-0">
                <p className="truncate text-slate-700" title={item.file.name}>
                  {item.file.name}
                </p>
                {item.status === "uploading" ? (
                  <p className="mt-0.5 text-slate-500" role="status">上传中…</p>
                ) : (
                  <p className="mt-0.5 text-red-600" role="alert">
                    上传失败：{item.error}
                  </p>
                )}
              </div>
              {item.status === "failed" ? (
                <button
                  type="button"
                  className={`${smallButtonClass} shrink-0`}
                  disabled={uploading}
                  aria-label={`重试上传 ${item.file.name}`}
                  onClick={() => void uploadBatch([item])}
                >
                  重试
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {files.length > 0 ? (
        <ul className="space-y-1">
          {files.map((file) => (
            <li
              key={file.id}
              className="flex min-w-0 items-center justify-between gap-3 rounded-lg border border-slate-200 px-3 py-2 text-xs"
            >
              <span className="truncate text-slate-700" title={file.fileName}>
                {file.fileName}
              </span>
              <button
                type="button"
                className={`${smallButtonClass} shrink-0 border-transparent text-red-700`}
                aria-label={`移除附件 ${file.fileName}`}
                onClick={() => onChange(files.filter((row) => row.id !== file.id))}
              >
                移除
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function AttachmentList({
  attachments,
  emptyText = "暂无附件",
}: {
  attachments: AttachmentRow[];
  emptyText?: string;
}) {
  const [error, setError] = useState<string | null>(null);
  if (attachments.length === 0) {
    return <p className="text-xs text-slate-400">{emptyText}</p>;
  }
  return (
    <div className="min-w-0 space-y-1">
      {error ? <p className="text-xs text-red-600" role="alert">{error}</p> : null}
      <ul className="space-y-1">
        {attachments.map((file) => (
          <li
            key={file.id}
            className="flex min-w-0 items-center justify-between gap-3 rounded-lg border border-slate-200 px-3 py-2 text-xs"
          >
            <span className="truncate text-slate-700" title={file.fileName}>
              {file.fileName}
            </span>
            <button
              type="button"
              className={`${smallButtonClass} shrink-0 border-transparent text-blue-700`}
              aria-label={`下载附件 ${file.fileName}`}
              onClick={() => {
                setError(null);
                downloadAttachment(file.id).catch((downloadError) =>
                  setError(errorMessage(downloadError)),
                );
              }}
            >
              下载
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
