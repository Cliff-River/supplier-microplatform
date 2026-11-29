export type AuthKind = "internal" | "supplier";

export const AUTH_CACHE_RESET_EVENT = "supplier-platform:auth-cache-reset";

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  username: string;
  role?: "ADMIN" | "MEMBER";
  supplierId?: string;
  isActive?: boolean;
  mustChangePassword?: boolean;
}

export interface Session {
  user: SessionUser;
  session?: { id: string; expiresAt: string };
}

export interface SignInResult {
  user: SessionUser;
  token?: string;
  redirect?: boolean;
}

export class AuthError extends Error {
  constructor(
    message: string,
    public readonly code?: string,
  ) {
    super(message);
    this.name = "AuthError";
  }
}

function notifyCacheReset() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(AUTH_CACHE_RESET_EVENT));
  }
}

async function parseError(response: Response): Promise<AuthError> {
  const text = await response.text();
  try {
    const payload = JSON.parse(text) as {
      code?: string;
      message?: string;
      error?: { code?: string; message?: string };
    };
    const message =
      payload.message ?? payload.error?.message ?? `请求失败（${response.status}）`;
    return new AuthError(message, payload.code ?? payload.error?.code);
  } catch {
    return new AuthError(text || `请求失败（${response.status}）`);
  }
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw await parseError(response);
  }
  const text = await response.text();
  return (text ? JSON.parse(text) : null) as T;
}

export async function getSession(
  kind: AuthKind,
  signal?: AbortSignal,
): Promise<Session | null> {
  try {
    const response = await fetch(`/api/auth/${kind}/get-session`, {
      credentials: "include",
      cache: "no-store",
      signal,
    });
    if (!response.ok) return null;
    const text = await response.text();
    if (!text) return null;
    const data = JSON.parse(text) as Session | null;
    return data?.user ? data : null;
  } catch {
    return null;
  }
}

export function signIn(
  kind: AuthKind,
  username: string,
  password: string,
): Promise<SignInResult> {
  return post(`/api/auth/${kind}/sign-in/username`, { username, password });
}

export async function signOut(kind: AuthKind): Promise<unknown> {
  try {
    return await post(`/api/auth/${kind}/sign-out`, {});
  } finally {
    notifyCacheReset();
  }
}

export function requestPasswordReset(
  kind: AuthKind,
  email: string,
  redirectTo: string,
): Promise<unknown> {
  return post(`/api/auth/${kind}/request-password-reset`, {
    email,
    redirectTo,
  });
}

export async function resetPassword(
  kind: AuthKind,
  token: string,
  newPassword: string,
): Promise<unknown> {
  const result = await post(`/api/auth/${kind}/reset-password`, {
    token,
    newPassword,
  });
  notifyCacheReset();
  return result;
}

export async function changePassword(
  kind: AuthKind,
  currentPassword: string,
  newPassword: string,
): Promise<unknown> {
  const result = await post(`/api/auth/${kind}/change-password`, {
    currentPassword,
    newPassword,
    revokeOtherSessions: true,
  });
  notifyCacheReset();
  return result;
}

export function loginPath(kind: AuthKind): string {
  return kind === "internal" ? "/login" : "/supplier/login";
}

export function changePasswordPath(kind: AuthKind): string {
  return kind === "internal" ? "/change-password" : "/supplier/change-password";
}
