import { clipLength } from '../../lib/library/time';
import { arrangeParts, joinAnd, partWord } from '../../lib/pipeline/parts';
import { stageOf, type Job, type StageState, type Stem, type WorkStage } from '../../lib/pipeline/types';
import { fileSize } from '../../lib/upload/validateClip';

// The words on the processing screen, worked out from the job (DAR-12,
// DAR-20). Kept apart from the component so they can be tested.

/** The rows on the board. Picking a part is the button above, not a row. */
export const ROWS = ['upload', 'extract', 'separate', 'transcribe', 'arrange'] as const;
export type Row = (typeof ROWS)[number];

export const ROW_TITLE: Record<Row, string> = {
  upload: 'Uploaded',
  extract: 'Pulled out the audio',
  separate: 'Separating the parts',
  transcribe: 'Writing out the notes',
  arrange: 'Building your lesson',
};

const DOING: Record<WorkStage, string> = {
  extract: 'pulling out the audio',
  separate: 'separating the instruments',
  transcribe: 'writing out the notes',
  arrange: 'building the lesson',
};

const FAILED_HEADLINE: Record<WorkStage, string> = {
  extract: 'We couldn’t get the audio out of this clip',
  separate: 'We couldn’t split this clip',
  transcribe: 'We couldn’t write out the notes',
  arrange: 'We couldn’t build your lesson',
};

/** Under the failed row: what stopped, that nothing is lost, and what to do. */
export const FAILED_DETAIL: Record<WorkStage, string> = {
  extract: 'Pulling the audio out stopped partway. Your clip is safe, so you can try again or upload it in another format.',
  separate: 'The separation step stopped partway. Your clip is safe, so you can try again or upload a shorter one.',
  transcribe: 'Writing out the notes stopped partway. Your clip and its parts are safe, so you can try again.',
  arrange: 'Building the lesson stopped partway. The notes are safe, so you can try again.',
};

export function tookText(sec: number): string {
  const s = Math.max(1, Math.round(sec));
  if (s < 60) return `Took ${s} ${s === 1 ? 'second' : 'seconds'}`;
  const m = Math.round(s / 60);
  return `Took ${m} ${m === 1 ? 'minute' : 'minutes'}`;
}

export function aboutText(sec: number): string {
  const m = Math.round(sec / 60);
  return m <= 1 ? 'About a minute' : `About ${m} minutes`;
}

function minutesLeft(sec: number): string {
  const m = Math.max(1, Math.ceil(sec / 60));
  return `About ${m} ${m === 1 ? 'minute' : 'minutes'} left. You can close this tab: we’ll keep going, and it’ll be waiting in your Library.`;
}

export type Phase = 'extract' | 'separate' | 'pick' | 'transcribe' | 'arrange' | 'ready' | 'failed';

export function phaseOf(job: Job): Phase {
  if (job.status === 'failed') return 'failed';
  if (job.status === 'needs-pick') return 'pick';
  if (job.status === 'ready') return 'ready';
  const active = job.stages.find((s) => s.status === 'active' || s.status === 'waiting');
  return (active?.id as Phase | undefined) ?? 'extract';
}

export function headline(job: Job, stems: Stem[] | undefined): { title: string; sub: string } {
  const picked = stems?.find((s) => s.id === job.pickedStemId);
  const word = picked ? partWord(picked) : 'guitar';
  switch (phaseOf(job)) {
    case 'failed':
      return {
        title: FAILED_HEADLINE[job.failedStage!],
        sub: `Something went wrong while ${DOING[job.failedStage!]}. Nothing is lost, and it usually works the second time.`,
      };
    case 'pick': {
      const audible = stems ? arrangeParts(stems).audible : null;
      if (!audible) return { title: 'Your clip is split into parts', sub: 'Pick the one you want to learn, and we’ll write out its notes next.' };
      const n = audible.length;
      return {
        title: `Your clip is split into ${n} ${n === 1 ? 'part' : 'parts'}`,
        sub: `${joinAnd(audible.map(partWord))}. Pick the one you want to learn, and we’ll write out its notes next.`,
      };
    }
    case 'transcribe':
      return { title: `Writing out the ${word} part`, sub: minutesLeft(job.etaSec) };
    case 'arrange':
      return { title: `Building your ${word} lesson`, sub: minutesLeft(job.etaSec) };
    case 'ready':
      return { title: 'Your lesson is ready', sub: `The ${word} part is written out, phrase by phrase. Start with the first one.` };
    default:
      return { title: 'Splitting your clip into parts', sub: minutesLeft(job.etaSec) };
  }
}

/** The right-hand words on each row. */
export function rowDetail(job: Job, row: Row, stems: Stem[] | undefined): string {
  const s: StageState = stageOf(job, row);
  if (row === 'upload') return `${clipLength(job.durationSec)} · ${fileSize(job.sizeBytes)}`;
  switch (s.status) {
    case 'failed':
      return `Stopped at ${s.percent}%`;
    case 'active':
      return `${s.percent}%`;
    case 'done':
      if (row === 'separate' && stems) {
        const n = arrangeParts(stems).audible.length;
        return `Found ${n} ${n === 1 ? 'part' : 'parts'}`;
      }
      return tookText(s.tookSec ?? 0);
    case 'waiting':
      if (row === 'transcribe' && !job.pickedStemId) return 'After you pick a part';
      return aboutText(s.etaSec ?? 60);
  }
}

/** The four steps in the header: Upload, Split, Pick a part, Learn. Returns the current one, 0 to 3. */
export function flowStep(job: Job): 1 | 2 | 3 {
  const phase = phaseOf(job);
  if (phase === 'pick') return 2;
  if (job.pickedStemId) return 3;
  return 1;
}
