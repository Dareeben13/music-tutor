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
  const spots: (Spot & { onset: number; pitch: number; pass: number })[] = [];
  let hand = 5;

  for (let i = 0; i * NOTE_SPACING_SEC < durationSec; i++) {
    const pitch = GUITAR_RIFF[(i + seed) % GUITAR_RIFF.length];
    if (pitch === null) continue;
    const spot = spotFor(pitch, hand);
    if (!spot) continue;
    if (spot.fret > 0) hand = Math.round(hand * 0.5 + spot.fret * 0.5);
    spots.push({
      ...spot,
      pitch,
      onset: Number((i * NOTE_SPACING_SEC).toFixed(4)),
      // Which time round the riff this note is. The riff is sixteen steps and
      // then starts again, and where a loop turns over is where a phrase ends.
      //
      // Counted from the start of the clip rather than from the seeded offset
      // into the riff. Using the offset made the first and last phrases as
      // short as the seed happened to leave them, so a mock lesson could open
      // on a phrase of three notes, which is not what any of this is for.
      pass: Math.floor(i / GUITAR_RIFF.length),
    });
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
    phrases: mockPhrases(notes, spots.map((s) => s.pass)),
    dropped: [
      { pitch: 90, onset: 1.2, duration: 0.2, reason: 'out_of_range' },
      { pitch: 69, onset: 2.5, duration: 0.2, reason: 'octave_double' },
    ],
  });
}

/**
 * Phrases for the mock riff, in the shape the pipeline writes them.
 *
 * Cut where the riff turns over, because that is the only real boundary this
 * material has: sixteen steps with one eighth rest in them, and the rest is far
 * too short for the real splitter to cut on. Which is the point of saying so
 * here rather than pretending the rule is the same one.
 *
 * The real thing is pipeline/musictutor/phrasing.py: it cuts on rests, on a
 * run turning around and on the hand moving, and it rates difficulty from four
 * things rather than two. This exists so the player has phrases to navigate
 * before a Supabase project is configured, and it is wrong in the same way the
 * layout above it is wrong.
 */
function mockPhrases(
  notes: { onset: number; duration: number; confidence: number; fret: number }[],
  passes: number[],
) {
  const starts = notes.map((_, i) => i).filter((i) => i === 0 || passes[i] !== passes[i - 1]);

  const phrases = starts.map((first, i) => {
    const stop = starts[i + 1] ?? notes.length;
    const held = notes.slice(first, stop);
    const last = held[held.length - 1];
    const span = last.onset + last.duration - held[0].onset;
    const fretted = held.filter((n) => n.fret > 0).map((n) => n.fret);
    const reach = fretted.length ? Math.max(...fretted) - Math.min(...fretted) : 0;
    const speed = Math.min(1, Math.max(0, (held.length / span - 2) / 8));
    const stretch = Math.min(1, Math.max(0, (reach - 4) / 8));
    const difficulty = Number((speed * 0.6 + stretch * 0.4).toFixed(2));
    const why = [`${held.length} notes over ${span.toFixed(1)} seconds.`];
    if (reach > 4) why.push(`The hand covers ${reach} frets.`);
    return {
      index: i,
      first,
      count: held.length,
      start: held[0].onset,
      end: Number((last.onset + last.duration).toFixed(3)),
      starts_on: i === 0 ? 'start' : 'turn',
      difficulty,
      band: difficulty < 0.3 ? 'easy' : difficulty < 0.6 ? 'moderate' : 'hard',
      practice_tempo: Number((Math.round((1 - 0.6 * difficulty) / 0.05) * 0.05).toFixed(2)),
      confidence: Number((held.reduce((t, n) => t + n.confidence, 0) / held.length).toFixed(2)),
      why,
    };
  });

  const order = [...phrases].sort((a, b) => a.difficulty - b.difficulty || a.start - b.start);
  return phrases.map((phrase) => ({
    ...phrase,
    order: order.findIndex((p) => p.index === phrase.index) + 1,
  }));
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
