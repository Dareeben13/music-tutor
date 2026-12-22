import { useCallback, useEffect, useRef, useState } from 'react';
import { wrap, type Loop } from '../../lib/lesson/loop';

// Playback for the lesson player: one isolated stem, a clock the stage can
// draw against, and the loop (DAR-13).
//
// The clock is read from the audio element rather than counted up from a
// timer. An interval drifts against the sound within a few seconds, and a
// fretboard that is a beat ahead of what you can hear is worse than useless,
// because the learner trusts it and plays late.
//
// Changing the speed without changing the pitch is DAR-14 and not here.

const reducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export type LessonAudio = {
  /** Seconds into the clip. Follows the audio while playing, the seek when not. */
  now: number;
  playing: boolean;
  /** How long the audio is, once it has loaded enough to say. */
  duration: number;
  ready: boolean;
  failed: boolean;
  play: () => void;
  pause: () => void;
  toggle: () => void;
  seek: (seconds: number) => void;
};

export function useLessonAudio(src: string | undefined, loop: Loop | null): LessonAudio {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [now, setNow] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  // Read inside the frame loop, which must not be torn down and rebuilt every
  // time a loop edge moves: that would stutter the playhead while dragging.
  const loopRef = useRef(loop);
  loopRef.current = loop;

  useEffect(() => {
    if (!src) return;
    // Audio is not available in the test environment, and a lesson that throws
    // on mount is worse than one that cannot make a sound.
    const element = typeof Audio === 'undefined' ? null : new Audio(src);
    audio.current = element;
    if (!element) return;

    element.preload = 'auto';
    const onLoaded = () => {
      setDuration(Number.isFinite(element.duration) ? element.duration : 0);
      setReady(true);
    };
    const onEnded = () => setPlaying(false);
    const onError = () => {
      setFailed(true);
      setPlaying(false);
    };
    element.addEventListener('loadedmetadata', onLoaded);
    element.addEventListener('ended', onEnded);
    element.addEventListener('error', onError);
    return () => {
      element.pause();
      element.removeEventListener('loadedmetadata', onLoaded);
      element.removeEventListener('ended', onEnded);
      element.removeEventListener('error', onError);
      audio.current = null;
      setPlaying(false);
      setReady(false);
    };
  }, [src]);

  // Follow the audio, and keep it inside the loop.
  //
  // The loop is enforced here rather than on a timeupdate event because
  // timeupdate fires about four times a second, which would overrun the end of
  // a loop by up to a quarter of a second: long enough to hear the note after
  // the one you are trying to learn, every single time round.
  useEffect(() => {
    const element = audio.current;
    if (!playing || !element) return;

    const read = () => {
      const t = element.currentTime;
      const target = wrap(t, loopRef.current);
      if (target !== null) {
        element.currentTime = target;
        setNow(target);
        return;
      }
      setNow(t);
    };

    if (reducedMotion()) {
      element.addEventListener('timeupdate', read);
      return () => element.removeEventListener('timeupdate', read);
    }
    let frame = 0;
    const loopFrame = () => {
      read();
      frame = requestAnimationFrame(loopFrame);
    };
    frame = requestAnimationFrame(loopFrame);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const seek = useCallback((seconds: number) => {
    const at = Math.max(0, seconds);
    setNow(at);
    const element = audio.current;
    if (element) element.currentTime = at;
  }, []);

  const play = useCallback(() => {
    const element = audio.current;
    if (!element) return;
    // Starting play outside the loop is the common way in: the learner draws a
    // loop while paused somewhere else, then presses play.
    const target = wrap(element.currentTime, loopRef.current);
    if (target !== null) {
      element.currentTime = target;
      setNow(target);
    }
    setFailed(false);
    setPlaying(true);
    void element.play().catch(() => {
      setPlaying(false);
      setFailed(true);
    });
  }, []);

  const pause = useCallback(() => {
    audio.current?.pause();
    setPlaying(false);
  }, []);

  const toggle = useCallback(() => {
    if (playing) pause();
    else play();
  }, [play, pause, playing]);

  return { now, playing, duration, ready, failed, play, pause, toggle, seek };
}
