import { parseTab, type Tab } from '../lesson/tab';
import { GUITAR_RIFF, NOTE_SPACING_SEC, PREVIEW_SEC } from './synth';

// A tab for the mock pipeline's generated audio, so the lesson player has
// something to play against before a Supabase project is configured.
//
// It places the same riff the synth plucks, at the same moments, because a
// fretboard that disagrees with what is coming out of the speakers is worse
// than no fretboard. Nothing here is the arranger: that lives in
// pipeline/musictutor/arrangement.py and is a search over the whole phrase.
// This is a greedy walk that keeps the hand near where it was, which is enough
// for a riff that stays in one key and would be wrong on real music.

const OPEN = [64, 59, 55, 50, 45, 40];
const MAX_FRET = 20;
/** How far either side a note looks to work out where the hand is sitting. */
const HAND_WINDOW = 3;

type Spot = { string: number; fret: number };

/** Every place a pitch can be played, nearest the hand first. */
function spotFor(pitch: number, hand: number): Spot | null {
  let best: Spot | null = null;
  let bestCost = Infinity;
  for (let string = 1; string <= 6; string++) {
    const fret = pitch - OPEN[string - 1];
    if (fret < 0 || fret > MAX_FRET) continue;
    // An open string is free of fingers and breaks the shape, same as it does
    // in the real arranger, so it only wins when the hand is already at the nut.
    const cost = fret === 0 ? Math.abs(hand) + 2 : Math.abs(fret - hand);
    if (cost < bestCost) {
      bestCost = cost;
      best = { string, fret };
    }
  }
  return best;
}

/** A mock lesson's tab: the synth's riff, laid out on the neck. */
export function mockTab(seed: number, durationSec = PREVIEW_SEC): Tab {
  const spots: (Spot & { onset: number; pitch: number })[] = [];
  let hand = 5;

  for (let i = 0; i * NOTE_SPACING_SEC < durationSec; i++) {
    const pitch = GUITAR_RIFF[(i + seed) % GUITAR_RIFF.length];
    if (pitch === null) continue;
    const spot = spotFor(pitch, hand);
    if (!spot) continue;
    if (spot.fret > 0) hand = Math.round(hand * 0.5 + spot.fret * 0.5);
    spots.push({ ...spot, pitch, onset: Number((i * NOTE_SPACING_SEC).toFixed(4)) });
  }

  const notes = spots.map((spot, i) => {
    // The hand sits on the lowest fret it is playing nearby, so the index
    // finger anchors there and the rest follow it. Same rule the arranger uses.
    const near = spots.slice(Math.max(0, i - HAND_WINDOW), i + HAND_WINDOW + 1).filter((s) => s.fret > 0);
    const seat = near.length ? Math.min(...near.map((s) => s.fret)) : spot.fret;
    return {
      pitch: spot.pitch,
      onset: spot.onset,
      duration: NOTE_SPACING_SEC * 0.9,
      // A couple of unsure notes, because every real transcription has them
      // and the screens that handle them (DAR-18) need to see one.
      confidence: i % 7 === 3 ? 0.55 : 0.92,
      string: spot.string,
      fret: spot.fret,
      finger: spot.fret === 0 ? 0 : Math.min(4, Math.max(1, spot.fret - seat + 1)),
      ...(i % 11 === 5 ? { bend: 2 } : {}),
    };
  });

  return parseTab({
    model: 'mock',
    tuning: OPEN,
    max_fret: 24,
    stem: 'guitar',
    shifts: countShifts(spots),
    notes,
    dropped: [
      { pitch: 90, onset: 1.2, duration: 0.2, reason: 'out_of_range' },
      { pitch: 69, onset: 2.5, duration: 0.2, reason: 'octave_double' },
    ],
  });
}

function countShifts(spots: Spot[]): number {
  let held: number | null = null;
  let shifts = 0;
  for (const spot of spots) {
    if (spot.fret === 0) continue;
    if (held !== null && Math.abs(spot.fret - held) > 4) shifts += 1;
    held = spot.fret;
  }
  return shifts;
}
