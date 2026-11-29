import { describe, expect, it } from "vitest";
import { settleWithConcurrency } from "./upload";

describe("settleWithConcurrency", () => {
  it("最多并行 3 个任务，失败不阻塞其他文件", async () => {
    let active = 0;
    let maxActive = 0;
    const started: number[] = [];

    const results = await settleWithConcurrency([0, 1, 2, 3, 4], 3, async (index) => {
      started.push(index);
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 5 + index));
      active -= 1;
      if (index === 1) throw new Error("第二个文件失败");
      return `file-${index}`;
    });

    expect(maxActive).toBe(3);
    expect(started.slice(0, 3)).toEqual([0, 1, 2]);
    expect(results).toHaveLength(5);
    expect(results[1]).toMatchObject({ status: "rejected" });
    expect(results.map((result) => result.status)).toEqual([
      "fulfilled",
      "rejected",
      "fulfilled",
      "fulfilled",
      "fulfilled",
    ]);
  });

  it("单文件重试可以独立成功", async () => {
    let attempts = 0;
    const run = () =>
      settleWithConcurrency(["retry-file"], 3, async (name) => {
        attempts += 1;
        if (attempts === 1) throw new Error("临时故障");
        return name;
      });

    const failed = await run();
    expect(failed[0].status).toBe("rejected");
    const retried = await run();
    expect(retried[0]).toEqual({ status: "fulfilled", value: "retry-file" });
  });
});
