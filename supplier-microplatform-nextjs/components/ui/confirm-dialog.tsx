"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Modal } from "@/components/ui/modal";
import {
  dangerButtonClass,
  primaryButtonClass,
  secondaryButtonClass,
} from "@/components/ui/form";

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "danger" | "primary";
  loading?: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "确认",
  cancelLabel = "取消",
  tone = "danger",
  loading = false,
  onClose,
  onConfirm,
}: ConfirmDialogProps) {
  return (
    <Modal
      open={open}
      title={title}
      description={description}
      role="alertdialog"
      closeDisabled={loading}
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            data-autofocus
            className={secondaryButtonClass}
            disabled={loading}
            onClick={onClose}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className={tone === "danger" ? dangerButtonClass : primaryButtonClass}
            disabled={loading}
            onClick={onConfirm}
          >
            {loading ? "处理中…" : confirmLabel}
          </button>
        </>
      }
    >
      {null}
    </Modal>
  );
}

interface ConfirmOptions {
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "danger" | "primary";
  action?: () => unknown | Promise<unknown>;
}

export function useConfirmDialog() {
  const [request, setRequest] = useState<ConfirmOptions | null>(null);
  const [loading, setLoading] = useState(false);
  const resolverRef = useRef<((confirmed: boolean) => void) | null>(null);

  const confirm = useCallback((options: ConfirmOptions) => {
    resolverRef.current?.(false);
    return new Promise<boolean>((resolve) => {
      resolverRef.current = resolve;
      setRequest(options);
    });
  }, []);

  const close = useCallback(() => {
    if (loading) return;
    resolverRef.current?.(false);
    resolverRef.current = null;
    setRequest(null);
  }, [loading]);

  const handleConfirm = useCallback(async () => {
    if (!request || loading) return;
    setLoading(true);
    try {
      await request.action?.();
      resolverRef.current?.(true);
    } catch {
      // 页面 mutation 的 onError 负责展示错误，确认框不制造未处理拒绝。
      resolverRef.current?.(false);
    } finally {
      resolverRef.current = null;
      setRequest(null);
      setLoading(false);
    }
  }, [loading, request]);

  useEffect(
    () => () => {
      resolverRef.current?.(false);
    },
    [],
  );

  const confirmDialog = (
    <ConfirmDialog
      open={Boolean(request)}
      title={request?.title ?? "确认操作"}
      description={request?.description ?? ""}
      confirmLabel={request?.confirmLabel}
      cancelLabel={request?.cancelLabel}
      tone={request?.tone}
      loading={loading}
      onClose={close}
      onConfirm={() => void handleConfirm()}
    />
  );

  return { confirm, confirmDialog };
}
