"use client";

import { Button } from "@heroui/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { AuthField, focusAuthError, focusAuthField } from "@/components/auth/auth-field";
import { changePasswordPath, signIn, type AuthKind } from "@/lib/auth";

interface LoginFormProps {
  kind: AuthKind;
}

export function LoginForm({ kind }: LoginFormProps) {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<{
    username?: string;
    password?: string;
    form?: string;
  }>({});
  const [submitting, setSubmitting] = useState(false);

  const isSupplier = kind === "supplier";

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setErrors({});
    if (!username.trim() || !password) {
      const nextErrors = {
        username: username.trim() ? undefined : "请输入用户名或邮箱",
        password: password ? undefined : "请输入密码",
      };
      setErrors(nextErrors);
      focusAuthField(form, username.trim() ? "password" : "username");
      return;
    }
    setSubmitting(true);
    try {
      const result = await signIn(kind, username.trim(), password);
      if (result.user.mustChangePassword) {
        router.replace(changePasswordPath(kind));
      } else {
        router.replace(isSupplier ? "/supplier/dashboard" : "/dashboard");
      }
      router.refresh();
    } catch (submitError) {
      setErrors({
        form:
          submitError instanceof Error ? submitError.message : "登录失败，请重试",
      });
      focusAuthError(form);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="space-y-5" onSubmit={handleSubmit} noValidate>
      <AuthField
        label="用户名或邮箱"
        name="username"
        autoComplete="username"
        placeholder={isSupplier ? "请输入供应商账号" : "请输入内部账号"}
        value={username}
        onChange={setUsername}
        error={errors.username}
        spellCheck={false}
      />

      <div className="space-y-2">
        <div className="flex justify-end">
          <Link
            href={isSupplier ? "/supplier/forgot-password" : "/forgot-password"}
            className="text-xs font-medium text-blue-700 hover:text-blue-800"
          >
            忘记密码？
          </Link>
        </div>
        <AuthField
          label="密码"
          name="password"
          type="password"
          autoComplete="current-password"
          placeholder="请输入密码"
          value={password}
          onChange={setPassword}
          error={errors.password}
        />
      </div>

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
        {submitting ? "登录中…" : "登录"}
      </Button>

      <p className="text-center text-xs text-slate-500">
        {isSupplier ? (
          <>
            内部员工请前往{" "}
            <Link href="/login" className="font-medium text-blue-700">
              内部登录
            </Link>
          </>
        ) : (
          <>
            供应商请前往{" "}
            <Link href="/supplier/login" className="font-medium text-blue-700">
              供应商登录
            </Link>
          </>
        )}
      </p>
    </form>
  );
}
