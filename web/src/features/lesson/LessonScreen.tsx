import { useCallback, useEffect, useMemo, useState } from 'react';
import { PATHS, processingPath } from '../../app/routes';
import { pluck } from '../../lib/audio/pluck';
import { loopAround, type Loop } from '../../lib/lesson/loop';
import { neckFor } from '../../lib/lesson/neck';
import { phraseAt, phraseLoop, startHere } from '../../lib/lesson/phrase';
import { droppedReason } from '../../lib/lesson/describe';
import { tabEnd } from '../../lib/lesson/tab';
import { handAt, indexAt, nextIndex, prevIndex, struckWith } from '../../lib/lesson/timeline';
import { useJob, useLessonTab, useStemUrl } from '../../lib/pipeline/context';
import { STEM_NAME } from '../../lib/pipeline/stems';
import type { Source } from '../../lib/pipeline/types';
import { readPreferences } from '../../lib/preferences';
import { Link, useRouter } from '../../lib/router';
import { AppHeader } from '../shell/AppHeader';
import { LessonStage } from './LessonStage';
import { LoopBar } from './LoopBar';
import { NoteCard } from './NoteCard';
import { PhraseStrip } from './PhraseStrip';
import { useLessonAudio } from './useLessonAudio';

// The lesson player (DAR-13): the arranger's tab, on a fretboard, in time with
// the part the learner picked.
//
// What is here is the stage, the loop and the phrases (DAR-15). The three
// practice rings, the tempo control, the tutor panel and the note corrections
// all hang off this screen and belong to their own tickets (DAR-14, DAR-16 to
// DAR-18), so the places they go are left empty rather than filled with
// something that does not work yet.

export function LessonScreen({ lessonId }: { lessonId: string }) {
  const job = useJob(lessonId);
  const { tab, error, loading } = useLessonTab(job);
  const audioUrl = useStemUrl(job);
  const { navigate } = useRouter();

  // A job that is not finished belongs on the processing screen, which knows
  // how to show a stage running, a part waiting to be picked and a failure.
  const unfinished = job && job.status !== 'ready';
  useEffect(() => {
    if (unfinished) navigate(processingPath(lessonId), { replace: true });
  }, [unfinished, lessonId, navigate]);

  if (job === undefined || loading) return <Waiting />;
  if (job === null) return <Missing />;
  if (unfinished) return <Waiting />;
  if (error || !tab) return <Broken message={error?.message} />;

  return <Player job={job} tab={tab} audioUrl={audioUrl} />;
}

function Player({
  job,
  tab,
  audioUrl,
}: {
  job: NonNullable<ReturnType<typeof useJob>>;
  tab: NonNullable<ReturnType<typeof useLessonTab>['tab']>;
  audioUrl: string | undefined;
}) {
  const [loop, setLoop] = useState<Loop | null>(null);
  const { now, playing, duration, failed, toggle, pause, seek } = useLessonAudio(audioUrl, loop);
  const prefs = useMemo(() => readPreferences(), []);
  const neck = useMemo(() => neckFor(tab, prefs.leftHanded), [tab, prefs.leftHanded]);

  // The tab's own end, until the audio says how long it is. A clip is a little
  // longer than its last note, and the loop bar has to be drawn before the
  // first byte of audio arrives or the screen jumps as it loads.
  const length = duration > 0 ? duration : tabEnd(tab) + 1;
  const notes = tab.notes;
  const current = indexAt(notes, now);
  const chord = useMemo(() => struckWith(notes, current).map((i) => notes[i]), [notes, current]);
  const hand = handAt(notes, now);
  const phrases = tab.phrases;
  const inPhrase = phraseAt(phrases, now);
  const begin = useMemo(() => startHere(phrases), [phrases]);

  /**
   * Moves the playhead onto a note.
   *
   * Onto it exactly, not a hair before. The note under the playhead is the last
   * one to have started, so landing even a millisecond early leaves the screen
   * naming the note before this one and the step appears to do nothing. The
   * pluck is what the learner hears here, and a loop gets its lead-in from
   * loopAround, where a clipped attack would repeat every time round.
   */
  const goTo = useCallback(
    (index: number) => {
      if (index < 0 || index >= notes.length) return;
      seek(notes[index].onset);
      pluck(notes[index].pitch);
    },
    [notes, seek],
  );

  /**
   * Picks up a phrase: loops it and drops the playhead on its first note.
   *
   * Both, not either. A phrase selected but not looped is a seek with extra
   * steps, and looping without moving the playhead leaves the learner watching
   * a phrase they are not in until playback wanders into it.
   *
   * The playhead goes to the phrase's own start, not the loop's. A loop begins
   * a lead-in early so the first pluck is whole on every repeat, and seeking
   * there would leave the playhead a hair before the phrase, which the strip
   * reads as still being in the phrase before it: picking the last phrase lit
   * up the second to last. Playback crosses the lead-in on every lap after
   * this one, so nothing is lost by starting on the note itself.
   */
  const goToPhrase = useCallback(
    (index: number) => {
      const phrase = phrases[index];
      if (!phrase) return;
      setLoop(phraseLoop(phrase, length));
      seek(phrase.start);
    },
    [length, phrases, seek],
  );

  const step = useCallback(
    (forward: boolean) => {
      pause();
      const at = current < 0 ? (forward ? 0 : -1) : forward ? nextIndex(notes, current) : prevIndex(notes, current);
      goTo(at);
    },
    [current, goTo, notes, pause],
  );

  // Space to play, arrows to step. The three keys anyone reaches for without
  // being told, and the whole screen is usable from them.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // The event comes off the window, so the target is sometimes the window
      // itself and has none of an element's methods.
      const target = e.target as Partial<HTMLElement> | null;
      // Typing, and the loop bar's own arrows for scrubbing by the second.
      if (typeof target?.closest === 'function' && target.closest('input, textarea, [contenteditable="true"], [role="slider"]')) {
        return;
      }
      if (e.key === ' ') {
        e.preventDefault();
        toggle();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        step(true);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        step(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [step, toggle]);

  const part = STEM_NAME[tab.stem as Source] ?? STEM_NAME[job.pickedStemId as Source] ?? 'Your part';
  const next = current >= 0 ? nextIndex(notes, current) : 0;

  return (
    <div className="app lesson">
      <AppHeader
        extras={
          <span className="lesson__part">
            {part} · {notes.length} notes
          </span>
        }
      />
      <main className="lesson__main">
        <div className="lesson__titlebar">
          <Link to={PATHS.library} className="lesson__back press">
            Library
          </Link>
          <h1 className="lesson__title">{job.title}</h1>
        </div>

        {failed && (
          <p className="lesson__warning" role="status">
            The audio for this part would not play. The fretboard still works, without the sound.
          </p>
        )}

        <NoteCard
          note={current >= 0 ? notes[current] : null}
          chord={chord}
          before={current > 0 ? notes[prevIndex(notes, current)] ?? null : null}
          next={next >= 0 ? notes[next] : null}
          index={current}
          total={notes.length}
          level={prefs.level}
        />

        <LessonStage
          notes={notes}
          neck={neck}
          now={now}
          hand={hand}
          current={current}
          loop={loop}
          onPickNote={goTo}
        />

        <PhraseStrip phrases={phrases} current={inPhrase} begin={begin} onPick={goToPhrase} />

        <LoopBar
          notes={notes}
          duration={length}
          now={now}
          loop={loop}
          onSeek={seek}
          onLoop={setLoop}
          onLoopHere={() => {
            const from = current >= 0 ? current : 0;
            const made = loopAround(notes, from, length);
            setLoop(made);
            if (made) seek(made.from);
          }}
        />

        <div className="transport glass">
          <button type="button" className="transport__step press" aria-label="Previous note" onClick={() => step(false)}>
            <Chevron back />
          </button>
          <button type="button" className="transport__play press" onClick={toggle} aria-pressed={playing}>
            {playing ? <PauseIcon /> : <PlayIcon />}
            {playing ? 'Pause' : 'Play along'}
          </button>
          <button type="button" className="transport__next press" onClick={() => step(true)}>
            Next note
            <Chevron />
          </button>
        </div>

        <Leftovers tab={tab} />
      </main>
    </div>
  );
}

/**
 * The notes the arranger could not place, counted by reason.
 *
 * A learner is going to hear these in the recording and look for them on the
 * neck, so the screen owns up to them. Most of them are the transcriber
 * hearing one note twice, which is worth saying in those words rather than
 * leaving somebody to wonder what they are missing.
 */
function Leftovers({ tab }: { tab: NonNullable<ReturnType<typeof useLessonTab>['tab']> }) {
  const counts = new Map<string, number>();
  for (const note of tab.dropped) counts.set(note.reason, (counts.get(note.reason) ?? 0) + 1);
  if (counts.size === 0) return null;

  return (
    <details className="leftovers">
      <summary>
        {tab.dropped.length} {tab.dropped.length === 1 ? 'note' : 'notes'} from the recording are not on the neck
      </summary>
      <ul>
        {[...counts].map(([reason, count]) => (
          <li key={reason}>{droppedReason(reason, count)}</li>
        ))}
      </ul>
    </details>
  );
}

function Waiting() {
  return (
    <div className="app">
      <AppHeader />
      <main className="placeholder">
        <div className="placeholder__card">
          <h1 className="display display--sm">Opening your lesson</h1>
          <p className="lede lede--sm">Reading the notes off the neck.</p>
        </div>
      </main>
    </div>
  );
}

function Missing() {
  return (
    <div className="app">
      <AppHeader />
      <main className="placeholder">
        <div className="placeholder__card">
          <h1 className="display display--sm">No lesson with that link</h1>
          <Link to={PATHS.library} className="button button--secondary button--lg press">
            Back to your lessons
          </Link>
        </div>
      </main>
    </div>
  );
}

function Broken({ message }: { message?: string }) {
  return (
    <div className="app">
      <AppHeader />
      <main className="placeholder">
        <div className="placeholder__card">
          <h1 className="display display--sm">This lesson would not open</h1>
          <p className="lede lede--sm">{message ?? 'The notes for this clip could not be read.'}</p>
          <Link to={PATHS.library} className="button button--secondary button--lg press">
            Back to your lessons
          </Link>
        </div>
      </main>
    </div>
  );
}

function Chevron({ back = false }: { back?: boolean }) {
  return (
    <svg width="17" height="17" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d={back ? 'M11 4L6 9l5 5' : 'M7 4l5 5-5 5'} />
    </svg>
  );
}

function PlayIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true">
      <path d="M5.5 3.2v11.6a.8.8 0 001.2.7l9-5.8a.8.8 0 000-1.4l-9-5.8a.8.8 0 00-1.2.7z" />
    </svg>
  );
}

function PauseIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true">
      <rect x="4" y="3" width="3.5" height="12" rx="1" />
      <rect x="10.5" y="3" width="3.5" height="12" rx="1" />
    </svg>
  );
}
