"use client";

import { Button } from "@heroui/react";
import Link from "next/link";
import { useState } from "react";
import { AuthField, focusAuthError, focusAuthField } from "@/components/auth/auth-field";
import { requestPasswordReset, type AuthKind } from "@/lib/auth";

export function ForgotPasswordForm({ kind }: { kind: AuthKind }) {
  const [email, setEmail] = useState("");
  const [errors, setErrors] = useState<{ email?: string; form?: string }>({});
  const [sent, setSent] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const loginHref = kind === "internal" ? "/login" : "/supplier/login";

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setErrors({});
    if (!email.trim()) {
      setErrors({ email: "请输入邮箱" });
      focusAuthField(form, "email");
      return;
    }
    setSubmitting(true);
    try {
      await requestPasswordReset(
        kind,
        email.trim(),
        `${window.location.origin}${
          kind === "internal" ? "/reset-password" : "/supplier/reset-password"
        }`,
      );
      setSent(true);
    } catch (submitError) {
      setErrors({
        form:
          submitError instanceof Error ? submitError.message : "发送失败，请重试",
      });
      focusAuthError(form);
    } finally {
      setSubmitting(false);
    }
  }

  if (sent) {
    return (
      <div className="space-y-5">
        <div
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700"
        >
          如果该邮箱已注册，我们已发送重置密码链接，请查收邮件（30 分钟内有效）。
        </div>
        <Link
          href={loginHref}
          className="block text-center text-sm font-medium text-blue-700"
        >
          返回登录
        </Link>
      </div>
    );
  }

  return (
    <form className="space-y-5" onSubmit={handleSubmit} noValidate>
      <AuthField
        label="邮箱"
        name="email"
        type="email"
        autoComplete="email"
        placeholder="请输入账号绑定邮箱"
        value={email}
        onChange={setEmail}
        error={errors.email}
        spellCheck={false}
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
        {submitting ? "发送中…" : "发送重置链接"}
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
