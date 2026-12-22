# Music Tutor

Upload a video of someone playing, pick the part you want to learn, and an AI tutor teaches it to you phrase by phrase. Planning lives in Linear under the AI Music Tutor MVP project.

## Layout

* `web/` React + TypeScript SPA, built with Rsbuild. Talks to Supabase directly and to the pipeline through its Modal endpoints.
* `pipeline/` Python package deployed to Modal. GPU pipeline stages (stem separation, transcription), the FastAPI web endpoints, and the tutor's LLM calls.
* `supabase/migrations/` SQL for the jobs table, row-level security, and the media storage bucket.

## Running the web app

```sh
cd web
cp ../.env.example .env.local   # fill in the PUBLIC_ values
pnpm install
pnpm dev
```

## Running the pipeline

Needs a Modal account and `pip install modal && modal setup` once.

```sh
cd pipeline
pip install -e ".[dev]"
modal serve musictutor/app.py   # temporary API, torn down on Ctrl-C
```

`modal serve` prints a URL ending `-music-tutor-api-dev.modal.run`. Put it in
`web/.env.local` as `PUBLIC_API_BASE_URL` and the web app starts talking to a
real pipeline instead of the mock. It is a new URL each run, so it goes back in
the file each time; `modal deploy` is the version that keeps its name.

All the endpoints sit under that one URL as paths, `/health`, `/create_job`,
`/start_job`, `/pick_stem` and `/retry_job`. There is no endpoint for the
stages in between:
each one starts the next. The browser is only involved where a person is, which
is twice, once to put a file somewhere and once to choose a part out of it.
They are a single FastAPI app (`musictutor/api.py`) rather than
one Modal function each, because a function each means a hostname each, and the
browser needs CORS configured anyway.

Secrets live in Modal, not in files: `modal secret create supabase SUPABASE_URL=... SUPABASE_SERVICE_KEY=... WEB_ORIGINS=...` and the same pattern for `anthropic`. The Supabase service key is labelled "Secret key" in the dashboard and starts with `sb_secret_`. `WEB_ORIGINS` is the comma-separated list of origins the browser may call from, and it can be left out until the web app is hosted: unset, it allows the dev server on `localhost:3000`.

## Signing in

Supabase Auth emails a one-time link. There are no passwords. The link lands on
`/auth/callback` with the tokens in the URL fragment, which the app reads once
and then wipes from the address bar.

Two things have to be set in the Supabase dashboard, under Authentication, or
every link comes back as expired:

* **Site URL**: where the link should land, `http://localhost:3000` while you
  develop.
* **Redirect URLs**: add every origin you sign in from, including the deployed
  one. Supabase refuses to redirect anywhere not on this list.

While the beta is closed, turn off **Allow new users to sign up** and add testers
by email. The invite code on the sign-in screen is a speed bump, not a gate: the
bundle is public, so anybody can read the code out of it.

With no `PUBLIC_SUPABASE_URL` set, a development build falls back to a mock
sign-in client that accepts any email, which is how the dev state bar reaches
every designed screen. `PUBLIC_AUTH_MOCK=1` asks for the mock even with a
project configured, for working on the screens without waiting on an email each
time. A production build refuses to start with no project, and ignores
`PUBLIC_AUTH_MOCK`, because a mock sign-in is a front door with no lock on it.

## Who can call the endpoints

Every endpoint that does work wants the signed-in user's Supabase access token:

```sh
curl -X POST -H "Authorization: Bearer $ACCESS_TOKEN" "$ENDPOINT"
```

The pipeline checks that signature against the project's public JWKS, so it
keeps no shared secret for this and the service key stays out of the request
path. Anything without a valid token gets a 401, including the publishable key
and the secret key, neither of which is a user. Endpoints read the user id from
the token and never from the request body, so a caller cannot name another
account. `health` is open on purpose: it returns a fixed string and does no work.

Signing in is not a rate limit. The GPU function is capped at two containers so
one account cannot start an unbounded row of T4s, but per-user request limits
are still open (DAR-25).

## How an upload travels

The clip never passes through Modal. Routing it there would mean paying for the
bytes twice and holding a request open for the length of an upload, so instead:

1. `POST /create_job` writes the job row, picks the one storage path its upload
   may go to, and hands back a signed URL for it. The browser contributes a
   filename and a size, nothing else, and never sees the bucket or the path.
2. The browser PUTs the file straight to that URL. It carries no session token:
   storage checks an Authorization header only once it has read the whole body,
   so a five minute upload started with a minute of token left is refused at the
   end with every byte already sent. A signed URL lasts two hours instead. The
   path inside it still decides access, because the storage policies compare its
   first folder against `auth.uid()`.
3. `POST /start_job` checks the file arrived, then starts extraction detached
   and answers immediately. Everything after that is written to the job row.
4. Extraction starts the split, and the split leaves the job at `awaiting_pick`
   with a stem per instrument it found.
5. `POST /pick_stem` records the part the learner chose and starts transcription
   in the same request. The two are one decision: a row that says a part was
   picked, with nothing reading it, is how this stage looked before DAR-9.

Transcription writes two files, `notes.json` and `notes.mid`. The JSON is the
canonical one, because MIDI has nowhere to put the per-note confidence that the
correction screen and the tutor both read. The row keeps only their paths and a
count: it is re-read every couple of seconds while a job runs, and a busy solo
is a few hundred kilobytes of notes.

Transcription then starts the arranger itself, which writes `tab.json` and
leaves the job `ready`. That is the end of the pipeline.

## Where the notes go on the neck

A pitch is one number and a guitar sounds most pitches in four or five places,
so `pipeline/musictutor/arrangement.py` is a search over a whole phrase rather
than a rule applied per note. Choosing one note at a time cannot work: the cost
of a spelling is paid by the notes after it, and the usual complaint about
generated tabs is a hand left somewhere the next note cannot be reached from.

The search is a dynamic program over hand positions, one position per event,
paying for how far the hand moves and how little time it has to move in. Three
things fall out of it:

- An event whose notes are nothing but octaves of each other is a ghost. Basic
  Pitch names the right pitch class in two registers at once on about 13% of
  notes at the settings we use, and DAR-28 measured octave substitution at under
  1%, so the quieter copy is almost never the real note. The pair goes in as one
  thing to play and reachability picks the spelling. An event with more than one
  pitch class is a chord and keeps its octaves: a bare E, its octave and its
  double octave are three of the six notes of an open E major.
- A note that slides a semitone or two into the next one is one pluck, and
  Basic Pitch's own per-frame pitch contour is what says so. Those thresholds
  are reasoned from its units and have not been scored against playing where the
  bends are known, so the pass is set to fire rarely rather than often.
- Every note it could not place is written into the file with a reason, rather
  than quietly dropped. There are three: `octave_double` is the dedup working,
  `out_of_range` is a note under the low E or past the last fret, and
  `unreachable` is a chord with no string left for it.

Each stretch of the phrase played at one hand position is then slid up onto the
lowest fret it actually uses, and the finger numbers come off that. The search
has no reason to prefer one position to another once both reach every note, and
the cost of being up the neck makes it take the lowest, so a run living on frets
5, 7 and 8 came back as a hand at the 4th with nothing under the index finger.
Same notes, wrong shape, and the shape is what gets taught.

Standard tuning is assumed. Reading a capo or an alternate tuning off the
uploader's own description is DAR-30, and until then a clip in drop D comes back
with its lowest notes marked out of range, which at least says something
happened. Rhythm is assumed too: nothing here quantises or estimates tempo, so
the tab has onsets in seconds and no bars (DAR-11).

The arranger runs in its own container on the API's image, which costs a second
cold start for a few milliseconds of search. That is worth paying because a
stage that retries on its own is one a learner can get unstuck without paying
for the model again, and because the note-correction screen (DAR-18) exists to
change notes and re-arrange them without transcribing the audio over.

One limit lives outside the repository: the global file size limit under
Storage settings in the Supabase dashboard. It is the only one that can
actually stop an upload, and it has to be at least `MAX_UPLOAD_BYTES`
(`web/src/lib/upload/validateClip.ts`). A free project caps it at 50 MB.

## Playing the tab back

`web/src/features/lesson/` is the lesson player (DAR-13): the tab on a
fretboard, in time with the isolated part the learner picked.

The arithmetic is in `web/src/lib/lesson/`, away from the components, because
it is the part worth being able to argue with. `neck.ts` knows that fret
spacing is not even, which is the single thing that makes a drawn fretboard
look wrong to anyone who plays. `timeline.ts` answers what is under the
playhead and where the hand is. `loop.ts` is the loop, which is not a feature
beside playback so much as most of what playback is for: the thing a learner
does more than anything else is play four seconds over and over.

The clock is read off the audio element rather than counted up from a timer.
An interval drifts against the sound within seconds, and a fretboard a beat
ahead of what you can hear is worse than none, because the learner trusts it
and plays late. The loop is enforced on the animation frame for the same
reason: `timeupdate` fires about four times a second, which would overrun the
end of a loop by up to a quarter of a second, every single time round.

The one claim this screen makes about technique is a bend, and only because the
arranger measured one. A hammer-on, a pull-off and a slide are about how a note
was struck, and nothing in a transcription records that. The design board marks
hammer-ons; putting that word on screen would be a coin toss dressed up as
teaching, so it is not there.

`web/src/lib/lesson/realTab.test.ts` reads a tab written by the real arranger,
from `pipeline/tests/fixtures/tab.json`. The two halves of this pipeline are
written in different languages and ship separately, so that fixture is the only
thing keeping them agreeing about the file. Regenerate it with
`.venv/bin/python tests/fixtures/make_tab.py` from `pipeline/`.

What is not here yet, and has its own tickets: the tempo control (DAR-14), the
three practice rings, the per-phrase lesson the tutor writes (DAR-16), the
tutor panel (DAR-17), correcting a wrong note (DAR-18) and the tab and sheet
music views (DAR-11). The places they go are left empty rather than filled with
something that does not work.

## Splitting a solo into phrases

Handing a learner three hundred notes and a play button is handing them a tab.
Teaching is handing them eight bars, saying what is hard about those eight bars
and telling them which to start with, which is what
`pipeline/musictutor/phrasing.py` produces (DAR-15).

Three signals end a phrase, in descending order of how much they can be
trusted. A rest, measured against the clip's own pace as well as an absolute
floor, because a third of a second is a chasm in a sixteenth-note run and
nothing at all in a slow blues. A turn, where a run that climbed for four notes
starts falling, the top note belonging to the climb that reached it. And the
hand moving five frets or more, which the arranger has already fought to avoid,
so one that survived is there because the music demanded it.

Bar lines are not among them, and the ticket asks for them. There are no bars:
nothing estimates tempo or quantises yet, and inventing a downbeat to cut on
would put every cut in the wrong place rather than some of them. That is
DAR-11, and when it lands a bar line belongs above the turn and below the rest.

Difficulty is a weighted sum of four things a guitarist would name if you asked
them why a passage is hard: how fast it goes, how far it jumps, how far the
hand stretches, and how much of it is bent rather than plucked. Speed is
counted in events rather than notes, because a strummed chord is one pluck and
counting its six notes separately read a chord as twenty-five notes a second.
The weights are guesses in the same sense every number in the arranger is a
guess, and they are named and in one place so a musician who says a rating is
wrong is telling us which one to move.

The phrases ride in `tab.json` rather than a file of their own, because a
phrase is a pair of indices into the notes and two files could disagree where
one cannot. The browser recomputes those indices from onsets anyway
(`web/src/lib/lesson/phrase.ts`): the parser drops notes it cannot read, and
one unreadable note would otherwise slide every phrase after it onto the wrong
notes. `realTab.test.ts` checks the two sides still agree about which notes are
in which phrase.

## When a stage stops without saying so

A stage that raises writes `failed` and a reason. A stage whose container is
killed writes nothing: Modal preempts it, the timeout fires, or `modal serve`
reloads on a file change, and the process is gone before any handler runs. The
row keeps saying `separating` forever.

So a stage that has not written to its row in several times as long as it has
ever taken is presumed dead, and `POST /retry_job` runs it again. Which stage
that is comes from the outputs the row has, never from its status: a status is
what some container last managed to write, the outputs are what happened.

A retry is refused while the stage could still legitimately be working, because
two containers on one stage is the same bytes paid for twice. The threshold is
in `pipeline/musictutor/recovery.py` and mirrored in `fromRow.ts`, which is what
decides when the screen stops promising progress. The two have to agree, or the
screen offers a button that is always turned down.

The honest version of this is storing Modal's call id on the row and cancelling
it before a retry, instead of guessing from a clock. That is a bigger change and
is not done.

The web app reads that row directly, on a poll, and works out the stage bars
from `status` and `updated_at` (`web/src/lib/pipeline/fromRow.ts`). The bars
between stages are estimates and say so in the code; nothing decides anything on
them, and a stage is finished only when the row says it is.

Uploads are the one thing in the web app not using ky. Progress events need
XMLHttpRequest: ky can report them, but only where the browser supports request
streams, which Safari and Firefox do not. On an iPhone every browser is Safari
underneath, and a phone upload is the normal case here, so the bytes go through
XHR and everything else goes through ky.

## Checks

CI runs these on every push:

```sh
cd web && pnpm check && pnpm test && pnpm build
cd pipeline && ruff check . && pytest
```

## Setting up your own copy

The shared services are already running, so this only applies to a fresh environment.

* Point at a Supabase project and apply every file in `supabase/migrations/` in order.
* Copy `.env.example` to `web/.env.local` and fill in the project URL and publishable key.
* Set the Site URL and Redirect URLs for sign-in, as above.
* Run `modal setup`, then create the `supabase` secret above.
* Set the `anthropic` secret before starting the tutor tickets.
