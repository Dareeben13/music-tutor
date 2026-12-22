import { useCallback, useRef, useState } from 'react';
import { clock } from '../../lib/lesson/describe';
import { MIN_LOOP_SEC, loopFromDrag, notesInLoop, snapLoop, type Loop } from '../../lib/lesson/loop';
import type { TabNote } from '../../lib/lesson/tab';

// The clip end to end, and the loop drawn across it (DAR-13).
//
// Looping a few seconds over and over is most of what practice is, so this is
// not a scrubber with a loop bolted on: dragging across it makes a loop, and a
// tap moves the playhead. Both are also reachable from the keyboard, because a
// control you can only drag is one a lot of people cannot use at all.

type Props = {
  notes: readonly TabNote[];
  duration: number;
  now: number;
  loop: Loop | null;
  onSeek: (seconds: number) => void;
  onLoop: (loop: Loop | null) => void;
  /** Loops the handful of notes around wherever the playhead is. */
  onLoopHere: () => void;
};

export function LoopBar({ notes, duration, now, loop, onSeek, onLoop, onLoopHere }: Props) {
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<{ from: number; moved: boolean } | null>(null);
  const [preview, setPreview] = useState<Loop | null>(null);

  const timeAt = useCallback(
    (clientX: number) => {
      const box = track.current?.getBoundingClientRect();
      if (!box || box.width === 0) return 0;
      return Math.min(duration, Math.max(0, ((clientX - box.left) / box.width) * duration));
    },
    [duration],
  );

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (duration <= 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { from: timeAt(e.clientX), moved: false };
    setPreview(null);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const started = drag.current;
    if (!started) return;
    const to = timeAt(e.clientX);
    if (Math.abs(to - started.from) >= MIN_LOOP_SEC / 4) started.moved = true;
    setPreview(loopFromDrag(started.from, to, duration));
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const started = drag.current;
    drag.current = null;
    setPreview(null);
    if (!started) return;
    const to = timeAt(e.clientX);
    const drawn = loopFromDrag(started.from, to, duration);

    // A drag too short to be a loop is a tap, which means "play from here".
    // Getting this the other way round would leave a stray click silently
    // trapping playback in a tenth of a second.
    if (!drawn || !started.moved) {
      onLoop(null);
      onSeek(to);
      return;
    }
    const snapped = snapLoop(drawn, notes, duration);
    onLoop(snapped);
    onSeek(snapped.from);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 10 : 1;
    if (e.key === 'ArrowRight') onSeek(Math.min(duration, now + step));
    else if (e.key === 'ArrowLeft') onSeek(Math.max(0, now - step));
    else if (e.key === 'Home') onSeek(loop ? loop.from : 0);
    else if (e.key === 'End') onSeek(loop ? loop.to : duration);
    else return;
    e.preventDefault();
  };

  const shown = preview ?? loop;
  const pct = (t: number) => (duration > 0 ? (t / duration) * 100 : 0);
  const looped = loop ? notesInLoop(notes, loop).length : 0;

  return (
    <div className="loopbar">
      <div
        ref={track}
        className="loopbar__track"
        role="slider"
        tabIndex={0}
        aria-label="Clip position. Drag across to loop a stretch."
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(now)}
        aria-valuetext={`${clock(now)} of ${clock(duration)}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={onKeyDown}
      >
        {notes.map((note, i) => (
          <span
            key={i}
            className="loopbar__tick"
            style={{ left: `${pct(note.onset)}%`, background: `var(--finger-${note.finger || 1})` }}
          />
        ))}
        {shown && (
          <span
            className={`loopbar__selection${preview ? ' loopbar__selection--drawing' : ''}`}
            style={{ left: `${pct(shown.from)}%`, width: `${pct(shown.to - shown.from)}%` }}
          />
        )}
        <span className="loopbar__head" style={{ left: `${pct(now)}%` }} />
      </div>

      <div className="loopbar__row">
        <span className="loopbar__clock num">
          {clock(now)} <span className="faint">/ {clock(duration)}</span>
        </span>
        <span className="loopbar__state">
          {loop
            ? `Looping ${clock(loop.from)} to ${clock(loop.to)} · ${looped} ${looped === 1 ? 'note' : 'notes'}`
            : 'Drag across the bar to loop a stretch'}
        </span>
        {loop ? (
          <button type="button" className="chip-button press" onClick={() => onLoop(null)}>
            Clear the loop
          </button>
        ) : (
          <button type="button" className="chip-button press" onClick={onLoopHere}>
            Loop from here
          </button>
        )}
      </div>
    </div>
  );
}
