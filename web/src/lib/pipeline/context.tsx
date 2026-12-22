import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, type ReactNode } from 'react';
import type { Tab } from '../lesson/tab';
import type { Job, PipelineClient, Stem, WorkStage } from './types';

// The screens' data layer, on React Query.
//
// A job is read by polling rather than pushed. The pipeline's stages run in
// detached Modal functions that write to a row when they finish, so there is no
// socket to listen on, and the table is the only thing that knows. Polling a row
// that five stages write to is also less to get wrong than Supabase realtime,
// which would need the table published and a channel per job.
//
// React Query is what makes polling cheap to live with: two screens watching the
// same job share one request, a refetch does not blank the screen, and the
// interval stops on its own once a job has nothing left to do.

const PipelineContext = createContext<PipelineClient | null>(null);

export function PipelineProvider({ client, children }: { client: PipelineClient; children: ReactNode }) {
  return <PipelineContext.Provider value={client}>{children}</PipelineContext.Provider>;
}

export function usePipeline(): PipelineClient {
  const v = useContext(PipelineContext);
  if (!v) throw new Error('usePipeline needs a <PipelineProvider> above it');
  return v;
}

export const jobKey = (id: string) => ['job', id] as const;
export const stemsKey = (id: string) => ['stems', id] as const;
export const tabKey = (id: string) => ['tab', id] as const;

/** How often to read a running job, when the client has no opinion. */
const DEFAULT_POLL_MS = 1_200;

/**
 * How long until this job is worth reading again, or false to stop.
 *
 * Only a running job is still moving. A job waiting on a pick, a finished one
 * and a failed one all stay as they are until the learner does something, and
 * whatever they do invalidates this query itself.
 */
function pollFor(job: Job | null | undefined, pollMs: number): number | false {
  if (job === null) return false;
  if (job === undefined) return pollMs;
  return job.status === 'running' ? pollMs : false;
}

/** The job, kept up to date. undefined while loading, null if there is none. */
export function useJob(id: string): Job | null | undefined {
  const client = usePipeline();
  const pollMs = client.pollMs ?? DEFAULT_POLL_MS;
  const { data } = useQuery({
    queryKey: jobKey(id),
    queryFn: () => client.getJob(id),
    refetchInterval: ({ state }) => pollFor(state.data, pollMs),
    // A job's stage bars are worked out partly from the clock, so a cached
    // answer is stale the moment it lands and every read should be a real one.
    staleTime: 0,
    // Losing the network mid-job should not empty the screen. The last known
    // state stays up and the next poll either confirms it or moves it along.
    retry: 2,
    // The tab coming back into focus is the one moment a stale bar is most
    // obvious, so take the free refetch.
    refetchOnWindowFocus: true,
  });
  return data;
}

/** The job's stems, loaded once the split is done. */
export function useStems(job: Job | null | undefined): Stem[] | undefined {
  const client = usePipeline();
  const split = job?.stages.find((s) => s.id === 'separate')?.status === 'done';
  const id = job?.id;
  const { data, isError } = useQuery({
    queryKey: stemsKey(id ?? ''),
    queryFn: () => client.listStems(id!),
    enabled: Boolean(id) && split,
    // Stems are written once and never change, so there is nothing to refetch.
    staleTime: Infinity,
  });
  if (!split) return undefined;
  // An empty list rather than nothing: the picker can say it found no parts, but
  // it cannot say anything at all while it is still waiting to be told.
  return isError ? [] : data;
}

/**
 * The lesson's tab, once the job is ready (DAR-13).
 *
 * Loaded rather than polled: the arranger writes the file once and the row's
 * status is what says it is there, so this query waits on the row and then
 * never asks again. The error is handed back rather than swallowed, because a
 * lesson that cannot be opened has to say so instead of showing a blank neck.
 */
export function useLessonTab(job: Job | null | undefined): {
  tab: Tab | undefined;
  error: Error | null;
  loading: boolean;
} {
  const client = usePipeline();
  const ready = job?.status === 'ready';
  const id = job?.id;
  const { data, error, isPending } = useQuery({
    queryKey: tabKey(id ?? ''),
    queryFn: () => client.lessonTab(id!),
    enabled: Boolean(id) && ready,
    staleTime: Infinity,
    // A tab this build cannot read will not become readable on the third try.
    retry: 1,
  });
  return { tab: data, error: error as Error | null, loading: ready && isPending };
}

/**
 * A URL for the part this job is a lesson of.
 *
 * The lesson plays the isolated stem rather than the original clip, because
 * the whole point of the separation step was to leave the learner hearing only
 * the part they are learning.
 */
export function useStemUrl(job: Job | null | undefined): string | undefined {
  const client = usePipeline();
  const id = job?.id;
  const stem = job?.pickedStemId;
  const { data } = useQuery({
    queryKey: ['stem-url', id ?? '', stem ?? ''],
    queryFn: () => client.stemAudioUrl(id!, stem!),
    enabled: Boolean(id) && Boolean(stem),
    // Signed for an hour. Long enough for any sitting, and asking again would
    // swap the element's src mid-lesson for no reason.
    staleTime: 50 * 60 * 1000,
  });
  return data;
}

/**
 * Sends the picked part on. Resolves when the pipeline has it, so the caller
 * can navigate, and rejects so the caller can offer to try again.
 */
export function usePickStem() {
  const client = usePipeline();
  const queries = useQueryClient();
  const { mutateAsync } = useMutation({
    mutationFn: ({ jobId, stemId }: { jobId: string; stemId: string }) => client.pickStem(jobId, stemId),
    onSuccess: (_result, { jobId }) => queries.invalidateQueries({ queryKey: jobKey(jobId) }),
  });
  return (jobId: string, stemId: string) => mutateAsync({ jobId, stemId });
}

/** Runs a failed stage again. */
export function useRetryStage() {
  const client = usePipeline();
  const queries = useQueryClient();
  const { mutateAsync } = useMutation({
    mutationFn: ({ jobId, stage }: { jobId: string; stage: WorkStage }) => client.retryStage(jobId, stage),
    // Whether it worked or not, the row is the authority on what happens next.
    onSettled: (_result, _error, { jobId }) => queries.invalidateQueries({ queryKey: jobKey(jobId) }),
  });
  return (jobId: string, stage: WorkStage) => mutateAsync({ jobId, stage });
}
