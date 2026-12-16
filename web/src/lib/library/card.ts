import { lessonPath, partsPath, processingPath } from '../../app/routes';
import { clipLength, relativeDay, relativeTime, timeLeft } from './time';
import type { Lesson, Stage } from './types';

// The words on a Library card and where it opens, worked out from a lesson.
// Kept apart from the component so the rules can be tested without rendering.

export type CardAction =
  | { kind: 'pick'; label: 'Pick a part'; to: string; ariaLabel: string }
  | { kind: 'open'; label: 'Continue' | 'Replay' | 'View'; to: string; ariaLabel: string };

export type CardText = {
  meta: string;
  status: string;
  when: string;
  action: CardAction;
};

/** Short stage names for the card's status line. */
export const STAGE_LABEL: Record<Stage, string> = {
  audio: 'Getting the audio',
  separating: 'Splitting',
  notes: 'Writing out the notes',
  lesson: 'Building your lesson',
};

/** Longer names, for the progress bar's label. */
export const STAGE_DESCRIPTION: Record<Stage, string> = {
  audio: 'Pulling out the audio',
  separating: 'Splitting the parts',
  notes: 'Writing out the notes',
  lesson: 'Building your lesson',
};

function capitalise(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function cardText(lesson: Lesson, now: number): CardText {
  switch (lesson.status) {
    case 'in-progress':
      return {
        meta: `${lesson.part.name} · ${lesson.key}`,
        status: `${lesson.phrasesCleared} of ${lesson.phraseCount} phrases`,
        when: `Practised ${relativeDay(lesson.practisedAt, now)}`,
        action: { kind: 'open', label: 'Continue', to: lessonPath(lesson.id), ariaLabel: `Continue ${lesson.title}` },
      };
    case 'cleared':
      return {
        meta: `${lesson.part.name} · ${lesson.key}`,
        status: `All ${lesson.phraseCount} phrases cleared`,
        when: `Cleared ${relativeDay(lesson.clearedAt, now)}`,
        action: { kind: 'open', label: 'Replay', to: lessonPath(lesson.id), ariaLabel: `Replay ${lesson.title}` },
      };
    case 'ready':
      return {
        meta: `Split into ${lesson.parts.length} ${lesson.parts.length === 1 ? 'part' : 'parts'} · ${clipLength(lesson.durationSec)}`,
        status: 'Ready for you',
        when: `Uploaded ${relativeDay(lesson.uploadedAt, now)}`,
        action: { kind: 'pick', label: 'Pick a part', to: partsPath(lesson.id), ariaLabel: `Pick a part of ${lesson.title}` },
      };
    case 'processing':
      return {
        meta: `${capitalise(`uploaded ${relativeTime(lesson.uploadedAt, now)}`)} · ${clipLength(lesson.durationSec)}`,
        status: lesson.failed ? `${STAGE_LABEL[lesson.stage]} stopped` : `${STAGE_LABEL[lesson.stage]} · ${timeLeft(lesson.etaSec)}`,
        when: lesson.failed ? 'Your clip is safe. Open it to try again' : 'You can leave, we’ll keep going',
        action: {
          kind: 'open',
          label: 'View',
          to: processingPath(lesson.id),
          ariaLabel: `View progress of ${lesson.title}`,
        },
      };
  }
}
