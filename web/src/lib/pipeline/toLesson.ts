import type { Lesson, Stage, Waveform } from '../library/types';
import { boardWaveform } from '../library/mock';
import { overallPercent, type Durations } from './machine';
import { arrangeParts, dockTitle, SOURCE_INSTRUMENT } from './parts';
import type { Job, Stem, WorkStage } from './types';

// How a job shows in the Library: a processing card while it runs or after a
// stage fails, a "Pick a part" card once it is split, then an in-progress
// lesson. In the mock the pipeline writes these into the Library store
// itself; with a real back end the lessons API reads them from the jobs table.

const LIBRARY_STAGE: Record<WorkStage, Stage> = {
  extract: 'audio',
  separate: 'separating',
  transcribe: 'notes',
  arrange: 'lesson',
};

/** The Library's cards draw 56 bars. */
export function resample(wave: number[], n = 56): Waveform {
  if (wave.length === 0) return [];
  return Array.from({ length: n }, (_, i) => {
    const from = Math.floor((i * wave.length) / n);
    const to = Math.max(from + 1, Math.floor(((i + 1) * wave.length) / n));
    return Math.max(...wave.slice(from, to));
  });
}

/** Lifts quiet bars a little so a card's waveform reads, as the board's do. */
function forCard(wave: number[] | undefined, seed: number): Waveform {
  if (!wave) return boardWaveform(seed);
  return resample(wave).map((v) => Math.round((0.3 + 0.7 * Math.sqrt(v)) * 1000) / 1000);
}

export function lessonFromJob(job: Job, stems: Stem[], d: Durations): Lesson {
  const base = {
    id: job.id,
    title: job.title,
    uploadedAt: job.createdAt,
    durationSec: job.durationSec,
    waveform: forCard(job.waveform, 0.37),
  };

  if (job.status === 'needs-pick') {
    return {
      ...base,
      status: 'ready',
      parts: arrangeParts(stems).audible.map((s) => ({
        name: s.name,
        instrument: SOURCE_INSTRUMENT[s.source],
        waveform: forCard(s.waveform, 0.5),
      })),
    };
  }

  if (job.status === 'ready') {
    const picked = stems.find((s) => s.id === job.pickedStemId);
    const finished = job.stages.reduce((t, s) => t + (s.tookSec ?? 0), 0);
    return {
      ...base,
      status: 'in-progress',
      part: { name: picked ? dockTitle(picked) : 'Guitar part', instrument: picked ? SOURCE_INSTRUMENT[picked.source] : 'guitar' },
      // The real key and phrases come from transcription (DAR-9, DAR-15).
      key: 'A minor',
      phraseCount: Math.min(12, Math.max(3, Math.round(job.durationSec / 8))),
      phrasesCleared: 0,
      rings: { learn: 0, slow: 0, full: 0 },
      practisedAt: new Date(Date.parse(job.createdAt) + finished * 1000).toISOString(),
    };
  }

  const current = job.failedStage ?? (job.stages.find((s) => s.status === 'active' && s.id !== 'upload' && s.id !== 'pick')?.id as WorkStage | undefined) ?? 'extract';
  return {
    ...base,
    status: 'processing',
    stage: LIBRARY_STAGE[current],
    percent: overallPercent(job, d),
    etaSec: job.etaSec,
    ...(job.status === 'failed' ? { failed: true } : {}),
  };
}
