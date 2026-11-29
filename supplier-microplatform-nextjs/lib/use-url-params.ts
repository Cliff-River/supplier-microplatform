"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback } from "react";

export function useUrlParams() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const updateParams = useCallback(
    (
      updates: Record<string, string | number | null | undefined>,
      method: "push" | "replace" = "replace",
    ) => {
      const params = new URLSearchParams(searchParams.toString());
      Object.entries(updates).forEach(([key, value]) => {
        if (value === null || value === undefined || value === "") {
          params.delete(key);
        } else {
          params.set(key, String(value));
        }
      });
      const query = params.toString();
      const href = query ? `${pathname}?${query}` : pathname;
      const current = searchParams.toString()
        ? `${pathname}?${searchParams.toString()}`
        : pathname;
      if (href === current) return;
      router[method](href, { scroll: false });
    },
    [pathname, router, searchParams],
  );

  return { searchParams, updateParams };
}

export function pageFromParams(
  searchParams: { get(name: string): string | null },
  key = "page",
) {
  const parsed = Number(searchParams.get(key) ?? "1");
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 1;
}
