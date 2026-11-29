import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfirmDialog } from "./confirm-dialog";

afterEach(cleanup);

function Harness({ loading = false }: { loading?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        删除项目
      </button>
      <ConfirmDialog
        open={open}
        title="删除项目"
        description="删除后不可恢复"
        loading={loading}
        onClose={() => setOpen(false)}
        onConfirm={() => setOpen(false)}
      />
    </>
  );
}

describe("ConfirmDialog", () => {
  it("设置初始焦点、循环 Tab 并在关闭后还原焦点", async () => {
    render(<Harness />);
    const trigger = screen.getByRole("button", { name: "删除项目" });
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.getAttribute("aria-labelledby")).toBeTruthy();
    expect(dialog.getAttribute("aria-describedby")).toBeTruthy();
    const cancel = screen.getByRole("button", { name: "取消" });
    const confirm = screen.getByRole("button", { name: "确认" });
    const close = screen.getByRole("button", { name: "关闭" });
    await waitFor(() => expect(document.activeElement).toBe(cancel));

    confirm.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(confirm);

    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(document.activeElement).toBe(trigger);
  });

  it("遮罩点击与 Escape 行为一致", async () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "删除项目" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(dialog.parentElement!);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  it("确认中禁止重复操作且不允许 Escape 关闭", async () => {
    const onClose = vi.fn();
    const onConfirm = vi.fn();
    render(
      <ConfirmDialog
        open
        title="停用账号"
        description="停用后会话失效"
        loading
        onClose={onClose}
        onConfirm={onConfirm}
      />,
    );

    expect(screen.getByRole("button", { name: "取消" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "处理中…" })).toHaveProperty("disabled", true);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog")).toBeDefined();
  });
});
