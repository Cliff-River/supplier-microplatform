"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef } from "react";
import { ApiError } from "@/lib/api-client";
import {
  changePasswordPath,
  getSession,
  loginPath,
  type AuthKind,
} from "@/lib/auth";

export function sessionQueryKey(kind: AuthKind) {
  return ["session", kind] as const;
}

export function useSession(kind: AuthKind) {
  return useQuery({
    queryKey: sessionQueryKey(kind),
    queryFn: ({ signal }) => getSession(kind, signal),
    staleTime: 60_000,
    gcTime: 5 * 60_000,
    retry: false,
  });
}

export function useAuthErrorRedirect(kind: AuthKind) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const redirectedRef = useRef(false);

  const handleError = useCallback(
    (error: unknown) => {
      if (!(error instanceof ApiError) || redirectedRef.current) return;
      const unauthorized = error.status === 401;
      const passwordChangeRequired = error.code === "PASSWORD_CHANGE_REQUIRED";
      if (!unauthorized && !passwordChangeRequired) return;
      redirectedRef.current = true;
      queryClient.clear();
      router.replace(
        passwordChangeRequired ? changePasswordPath(kind) : loginPath(kind),
      );
    },
    [kind, queryClient, router],
  );

  useEffect(() => {
    const unsubscribeQuery = queryClient.getQueryCache().subscribe((event) => {
      if (event.type === "updated") handleError(event.query.state.error);
    });
    const unsubscribeMutation = queryClient.getMutationCache().subscribe((event) => {
      if (event.type === "updated") handleError(event.mutation.state.error);
    });
    return () => {
      unsubscribeQuery();
      unsubscribeMutation();
    };
  }, [handleError, queryClient]);
}
