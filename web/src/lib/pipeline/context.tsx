import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Job, PipelineClient, Stem } from './types';

const PipelineContext = createContext<PipelineClient | null>(null);

export function PipelineProvider({ client, children }: { client: PipelineClient; children: ReactNode }) {
  return <PipelineContext.Provider value={client}>{children}</PipelineContext.Provider>;
}

export function usePipeline(): PipelineClient {
  const v = useContext(PipelineContext);
  if (!v) throw new Error('usePipeline needs a <PipelineProvider> above it');
  return v;
}

/** The job, kept up to date. undefined while loading, null if there is none. */
export function useJob(id: string): Job | null | undefined {
  const client = usePipeline();
  const [job, setJob] = useState<Job | null | undefined>(undefined);
  useEffect(() => client.subscribe(id, setJob), [client, id]);
  return job;
}

/** The job's stems, loaded once the split is done. */
export function useStems(job: Job | null | undefined): Stem[] | undefined {
  const client = usePipeline();
  const split = job?.stages.find((s) => s.id === 'separate')?.status === 'done';
  const id = job?.id;
  const [stems, setStems] = useState<Stem[] | undefined>(undefined);
  useEffect(() => {
    if (!id || !split) return;
    let live = true;
    client.listStems(id).then(
      (s) => live && setStems(s),
      () => live && setStems([]),
    );
    return () => {
      live = false;
    };
  }, [client, id, split]);
  return split ? stems : undefined;
}
