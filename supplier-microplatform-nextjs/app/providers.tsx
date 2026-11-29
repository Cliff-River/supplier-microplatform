"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { ApiError } from "@/lib/api-client";
import { AUTH_CACHE_RESET_EVENT } from "@/lib/auth";

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: (failureCount, error) =>
              error instanceof ApiError && error.status >= 500 && failureCount < 2,
            refetchOnWindowFocus: false,
            staleTime: 15_000,
            gcTime: 5 * 60_000,
          },
        },
      }),
  );

  useEffect(() => {
    const clearCache = () => queryClient.clear();
    window.addEventListener(AUTH_CACHE_RESET_EVENT, clearCache);
    return () => window.removeEventListener(AUTH_CACHE_RESET_EVENT, clearCache);
  }, [queryClient]);

  return (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}
