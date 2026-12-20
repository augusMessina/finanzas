import { QueryClient, useMutation, useQuery, useQueryClient, type UseQueryOptions } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { Api, Channel, ChannelArgs, ChannelResults, Events } from '../../../shared/ipc.ts';

export const api: Api = window.api;

export const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: false, retry: false } },
});

/** `useApi('overview', ['2026-11'])` → cached query keyed by channel + args. */
export function useApi<C extends Channel>(
  channel: C,
  args: ChannelArgs<C>,
  opts: Omit<UseQueryOptions<ChannelResults[C]>, 'queryKey' | 'queryFn'> = {},
) {
  return useQuery<ChannelResults[C]>({
    queryKey: [channel, ...args],
    queryFn: () => (api[channel] as (...a: unknown[]) => Promise<ChannelResults[C]>)(...args),
    ...opts,
  });
}

/** Mutation that refetches everything afterwards (data is small and local, so that's cheap). */
export function useApiMutation<C extends Channel>(channel: C) {
  const qc = useQueryClient();
  return useMutation<ChannelResults[C], Error, ChannelArgs<C>>({
    mutationFn: (args) => (api[channel] as (...a: unknown[]) => Promise<ChannelResults[C]>)(...args),
    onSuccess: () => qc.invalidateQueries(),
  });
}

export function useEvent<E extends keyof Events>(event: E, listener: (payload: Events[E]) => void) {
  useEffect(() => api.on(event, listener), [event, listener]);
}
