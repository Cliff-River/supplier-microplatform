"use client";

import { Button } from "@heroui/react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { AuthField, focusAuthError, focusAuthField } from "@/components/auth/auth-field";
import { resetPassword, type AuthKind } from "@/lib/auth";

export function ResetPasswordForm({ kind }: { kind: AuthKind }) {
  const [token, setToken] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<{
    password?: string;
    confirm?: string;
    form?: string;
  }>({});
  const [done, setDone] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const loginHref = kind === "internal" ? "/login" : "/supplier/login";

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    // 从浏览器地址读取一次性 token，属于外部系统同步。
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setToken(params.get("token"));
  }, []);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setErrors({});
    if (!token) {
      setErrors({ form: "重置链接无效，请重新申请" });
      focusAuthError(form);
      return;
    }
    if (password.length < 12 || password.length > 256) {
      setErrors({ password: "新密码长度须为 12 至 256 个字符" });
      focusAuthField(form, "password");
      return;
    }
    if (password !== confirm) {
      setErrors({ confirm: "两次输入的密码不一致" });
      focusAuthField(form, "confirm");
      return;
    }
    setSubmitting(true);
    try {
      await resetPassword(kind, token, password);
      setDone(true);
    } catch (submitError) {
      setErrors({
        form:
          submitError instanceof Error ? submitError.message : "重置失败，请重试",
      });
      focusAuthError(form);
    } finally {
      setSubmitting(false);
    }
  }

  if (done) {
    return (
      <div className="space-y-5">
        <div
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700"
        >
          密码已重置，请使用新密码登录。
        </div>
        <Link
          href={loginHref}
          className="block text-center text-sm font-medium text-blue-700"
        >
          前往登录
        </Link>
      </div>
    );
  }

  if (token === null) {
    return <p className="text-sm text-slate-500">正在校验重置链接…</p>;
  }

  return (
    <form className="space-y-5" onSubmit={handleSubmit} noValidate>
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
        {submitting ? "提交中…" : "重置密码"}
      </Button>

      <Link
        href={loginHref}
        className="block text-center text-xs font-medium text-slate-600"
      >
        返回登录
      </Link>
    </form>
  );
}
