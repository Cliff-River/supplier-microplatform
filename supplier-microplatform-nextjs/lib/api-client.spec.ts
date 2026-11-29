import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiFetch, apiList } from "./api-client";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("apiFetch", () => {
  it("解析成功包络并保留请求配置", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ success: true, data: { id: "p1" } }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      apiFetch<{ id: string }>("/projects/p1", {
        method: "PATCH",
        body: JSON.stringify({ name: "项目" }),
      }),
    ).resolves.toEqual({ id: "p1" });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/projects/p1");
    expect(init.credentials).toBe("include");
    expect(init.headers.get("Content-Type")).toBe("application/json");
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("保留服务端错误码、状态和详情", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse(
          {
            success: false,
            error: {
              code: "PASSWORD_CHANGE_REQUIRED",
              message: "请先修改密码",
              details: { field: "password" },
            },
          },
          403,
        ),
      ),
    );

    const error = await apiFetch("/projects").catch((reason) => reason);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      code: "PASSWORD_CHANGE_REQUIRED",
      message: "请先修改密码",
      status: 403,
      details: { field: "password" },
    });
  });

  it("默认 15 秒超时并返回可读错误", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          );
        }),
      ),
    );

    const promise = apiFetch("/slow");
    const assertion = expect(promise).rejects.toMatchObject({
      code: "TIMEOUT",
      status: 408,
      message: "请求超时，请检查网络后重试",
    });
    await vi.advanceTimersByTimeAsync(14_999);
    await vi.advanceTimersByTimeAsync(1);
    await assertion;
  });

  it("支持调用方取消且不误报为超时", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          );
        }),
      ),
    );

    const promise = apiFetch("/slow", { signal: controller.signal });
    const assertion = expect(promise).rejects.toMatchObject({ code: "ABORTED" });
    controller.abort();
    await assertion;
  });
});

describe("apiList", () => {
  it("分别返回类型化 items 与 meta", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse({
          success: true,
          data: [{ id: "p1" }],
          meta: { page: 2, pageSize: 20, total: 21 },
        }),
      ),
    );

    await expect(apiList<{ id: string }>("/projects")).resolves.toEqual({
      items: [{ id: "p1" }],
      meta: { page: 2, pageSize: 20, total: 21 },
    });
  });

  it("拒绝把非数组单体响应当作列表", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse({ success: true, data: { id: "p1" } }),
      ),
    );

    await expect(apiList("/projects/p1")).rejects.toMatchObject({
      code: "INVALID_LIST_RESPONSE",
    });
  });
});
