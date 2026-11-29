export interface ApiErrorPayload {
  code: string;
  message: string;
  details?: unknown;
}

export type Envelope<T> =
  | {
      success: true;
      data: T;
      meta?: Record<string, unknown>;
    }
  | {
      success: false;
      error: ApiErrorPayload;
      meta?: Record<string, unknown>;
    };

export class ApiError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
}

export interface ListResult<T, M = PaginationMeta> {
  items: T[];
  meta: M;
}

interface RequestOptions extends RequestInit {
  timeoutMs?: number;
}

function buildHeaders(init: RequestInit): HeadersInit {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }
  return headers;
}

function isEnvelope<T>(payload: unknown): payload is Envelope<T> {
  return (
    typeof payload === "object" &&
    payload !== null &&
    "success" in payload &&
    typeof payload.success === "boolean"
  );
}

async function request<T>(
  path: string,
  { timeoutMs = 15_000, signal, ...init }: RequestOptions = {},
): Promise<{ data: T; meta?: Record<string, unknown> }> {
  const controller = new AbortController();
  let timedOut = false;
  const abortFromCaller = () => controller.abort(signal?.reason);
  if (signal?.aborted) abortFromCaller();
  else signal?.addEventListener("abort", abortFromCaller, { once: true });
  const timeout = timeoutMs > 0
    ? setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs)
    : null;

  try {
    const response = await fetch(`/api${path}`, {
      ...init,
      credentials: "include",
      headers: buildHeaders(init),
      signal: controller.signal,
    });
    const text = await response.text();
    let payload: unknown = null;
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = null;
      }
    }

    const envelope = isEnvelope<T>(payload) ? payload : null;
    const failure = envelope?.success === false ? envelope.error : null;
    if (!response.ok || failure) {
      throw new ApiError(
        failure?.code ?? "HTTP_ERROR",
        failure?.message ?? `请求失败（${response.status}）`,
        response.status,
        failure?.details,
      );
    }

    if (envelope?.success === true) {
      return { data: envelope.data, meta: envelope.meta };
    }
    return { data: payload as T };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (signal?.aborted) {
      throw new ApiError("ABORTED", "请求已取消", 0);
    }
    if (timedOut) {
      throw new ApiError("TIMEOUT", "请求超时，请检查网络后重试", 408);
    }
    throw new ApiError(
      "NETWORK_ERROR",
      error instanceof Error && error.message
        ? `网络请求失败：${error.message}`
        : "网络请求失败，请稍后重试",
      0,
    );
  } finally {
    if (timeout) clearTimeout(timeout);
    signal?.removeEventListener("abort", abortFromCaller);
  }
}

export async function apiFetch<T>(
  path: string,
  init: RequestOptions = {},
): Promise<T> {
  const result = await request<T>(path, init);
  return result.data;
}

export async function apiList<T, M = PaginationMeta>(
  path: string,
  init: RequestOptions = {},
): Promise<ListResult<T, M>> {
  const result = await request<T[]>(path, init);
  if (!Array.isArray(result.data)) {
    throw new ApiError("INVALID_LIST_RESPONSE", "列表响应格式不正确", 500);
  }
  return {
    items: result.data,
    meta: (result.meta ?? {}) as M,
  };
}

export function apiUpload<T>(
  path: string,
  file: File,
  init: Omit<RequestOptions, "method" | "body"> = {},
): Promise<T> {
  const formData = new FormData();
  formData.append("file", file);
  return apiFetch<T>(path, { ...init, method: "POST", body: formData });
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "操作失败，请稍后重试";
}
