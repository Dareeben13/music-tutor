import { useCallback, useEffect, useRef, useState } from 'react';
import type { PipelineClient } from '../../lib/pipeline/types';

// Plays one stem at a time for the picker's Listen buttons. `position` is how
// far through it is, 0 to 1, for the waveform's playhead.

const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export function useStemPlayer(client: PipelineClient, jobId: string) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const [position, setPosition] = useState(0);
  const [failed, setFailed] = useState<string | null>(null);
  const request = useRef(0);

  const stop = useCallback(() => {
    request.current += 1;
    audio.current?.pause();
    setPlaying(null);
    setPosition(0);
  }, []);

  const toggle = useCallback(
    async (stemId: string) => {
      if (playing === stemId) return stop();
      stop();
      const mine = request.current;
      // Made before `playing` changes, so the effect below has an element to follow.
      const a = (audio.current ??= new Audio());
      setFailed(null);
      setPlaying(stemId);
      try {
        const url = await client.stemAudioUrl(jobId, stemId);
        if (request.current !== mine) return;
        a.src = url;
        a.currentTime = 0;
        await a.play();
      } catch {
        if (request.current !== mine) return;
        setPlaying(null);
        setFailed(stemId);
      }
    },
    [client, jobId, playing, stop],
  );

  // Follow the audio: every frame for a smooth playhead, or on timeupdate with reduced motion.
  useEffect(() => {
    const a = audio.current;
    if (!playing || !a) return;
    const read = () => setPosition(a.duration > 0 ? a.currentTime / a.duration : 0);
    const ended = () => {
      setPlaying(null);
      setPosition(0);
    };
    a.addEventListener('timeupdate', read);
    a.addEventListener('ended', ended);
    let frame = 0;
    if (!reducedMotion()) {
      const loop = () => {
        read();
        frame = requestAnimationFrame(loop);
      };
      frame = requestAnimationFrame(loop);
    }
    return () => {
      a.removeEventListener('timeupdate', read);
      a.removeEventListener('ended', ended);
      cancelAnimationFrame(frame);
    };
  }, [playing]);

  useEffect(() => () => audio.current?.pause(), []);

  return { playing, position, failed, toggle, stop };
}
