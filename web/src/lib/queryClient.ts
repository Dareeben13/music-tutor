import type { QueryClientConfig } from '@tanstack/react-query';

/**
 * How React Query behaves across the app. One place, so the test harness and
 * the browser agree.
 *
 * Nothing here is about jobs in particular; the job and stem queries set their
 * own intervals in lib/pipeline/context.tsx. These are the defaults everything
 * else inherits.
 */
export const queryClientOptions: QueryClientConfig = {
  defaultOptions: {
    queries: {
      // Everything this app reads is either a job working through the pipeline
      // or a lesson someone is part way through, so a cached answer is worth
      // showing immediately and worth checking straight after.
      staleTime: 0,
      // The window regaining focus is a good moment to catch up, the network
      // coming back is a better one.
      refetchOnWindowFocus: true,
      refetchOnReconnect: true,
      retry: 2,
    },
    mutations: {
      // Picking a part and retrying a stage both change something, so neither
      // gets repeated on our own initiative. The screens offer to try again.
      retry: 0,
    },
  },
};
