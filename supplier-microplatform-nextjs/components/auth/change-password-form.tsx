"use client";

import { Button } from "@heroui/react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { AuthField, focusAuthError, focusAuthField } from "@/components/auth/auth-field";
import {
  changePassword,
  getSession,
  loginPath,
  type AuthKind,
} from "@/lib/auth";

export function ChangePasswordForm({ kind }: { kind: AuthKind }) {
  const router = useRouter();
  const [currentPassword, setCurrentPassword] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<{
    currentPassword?: string;
    password?: string;
    confirm?: string;
    form?: string;
  }>({});
  const [checking, setChecking] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    getSession(kind, controller.signal).then((session) => {
      if (controller.signal.aborted) return;
      if (!session) {
        router.replace(loginPath(kind));
        return;
      }
      setChecking(false);
    });
    return () => controller.abort();
  }, [kind, router]);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setErrors({});
    if (!currentPassword) {
      setErrors({ currentPassword: "请输入当前密码" });
      focusAuthField(form, "currentPassword");
      return;
    }
    if (password.length < 12 || password.length > 256) {
      setErrors({ password: "新密码长度须为 12 至 256 个字符" });
      focusAuthField(form, "password");
      return;
    }
    if (password !== confirm) {
      setErrors({ confirm: "两次输入的新密码不一致" });
      focusAuthField(form, "confirm");
      return;
    }
    setSubmitting(true);
    try {
      await changePassword(kind, currentPassword, password);
      router.replace(kind === "internal" ? "/dashboard" : "/supplier/dashboard");
      router.refresh();
    } catch (submitError) {
      setErrors({
        form:
          submitError instanceof Error ? submitError.message : "修改失败，请重试",
      });
      focusAuthError(form);
    } finally {
      setSubmitting(false);
    }
  }

  if (checking) {
    return <p className="text-sm text-slate-500">正在加载…</p>;
  }

  return (
    <form className="space-y-5" onSubmit={handleSubmit} noValidate>
      <AuthField
        label="当前密码"
        name="currentPassword"
        type="password"
        autoComplete="current-password"
        placeholder="首次登录请输入邮件中的初始密码"
        value={currentPassword}
        onChange={setCurrentPassword}
        error={errors.currentPassword}
      />
      <AuthField
        label="新密码"
        name="password"
        type="password"
        autoComplete="new-password"
        placeholder="12 至 256 个字符"
        description="密码长度须为 12 至 256 个字符。"
        value={password}
        onChange={setPassword}
        error={errors.password}
      />
      <AuthField
        label="确认新密码"
        name="confirm"
        type="password"
        autoComplete="new-password"
        placeholder="再次输入新密码"
        value={confirm}
        onChange={setConfirm}
        error={errors.confirm}
      />

      {errors.form ? (
        <p
          role="alert"
          tabIndex={-1}
          className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 outline-none"
        >
          {errors.form}
        </p>
      ) : null}

      <Button
        type="submit"
        variant="primary"
        className="w-full"
        isDisabled={submitting}
      >
        {submitting ? "保存中…" : "修改密码"}
      </Button>
      <p className="text-center text-xs text-slate-500">
        修改成功前无法访问其他功能。
      </p>
    </form>
  );
}
