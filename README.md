# Telemark.one

Run a dance competition in the browser: categories, couples, judges, numbers,
heats, judging on tablets, skating system results, print-outs and a public
results page. Many organizers can use one server; each sees only their own
tournaments. It also runs on a venue laptop without internet.

## Run

```bash
npm install
npm start                 # http://localhost:4000
npm test
```

Without `DATABASE_URL` the data is kept in `./data` (an embedded Postgres).
With it the server uses that Postgres database, schema `telemark`. All settings
are described in `.env.example`.

`TEST_DATABASE_URL` runs the tests against a real Postgres. It empties the
`telemark` schema there, so never point it at a database you need.

## Website and app

- The **website** (`/`) is for organizers: register, create a tournament, run it, print and publish the results.
- The **app** (`/judge`) is for judges only: enter the code and judge. It installs from the browser to the home
  screen. `npm run app` puts the same pages into the Android project; the website is not part of it.

## A studio tournament (the simple way)

The page `/studio.html` has four steps. A tournament is created with its name, date and the questions of the registration form.

1. **Categories**: solo or couples, WDSF age group, dances. Birth years follow from the year of the tournament
   (`public/programme.js`, WDSF Competition Rules, Rule E.2). A ready-made programme creates many at once; day, time and
   entry fee are filled in on one sheet, and `/print/programme` prints it all. Dancers can also be added here by hand.
2. **Registration**: open it and share the link (`/r/...`). Dancers fill in `/register.html`; the organizer chooses what it
   asks (`src/core/registration.js`). Closing it, by hand or after the last day, gives everyone a number; a dancer in
   several categories keeps one number.
3. **Judges**: each judge and the chairman gets a 6-digit code such as `482 915`, to type in the app (`/judge`) or open from a link or QR code.
4. **Competition**: every category has one button for its next step: start, count, next round, results.
   Judges only mark and confirm; there is no signing, and they stay signed in between rounds.

The system is chosen per category: `skating` (places), `js3.0` (points) or `grading` (festival).

One category runs at a time. `/scrutineer.html` ("Advanced mode") opens the same tournament with every setting.

## A large tournament, step by step

1. **Organizer** registers on `/`, opens "Advanced mode", creates a tournament, categories, couples and judges.
2. The categories are confirmed (by the chairman, or by the organizer when asked) and numbers are generated.
3. **Judges** open `/judge` and enter their 6-digit code, or scan their printed QR code.
4. The scrutineer starts the round and opens each dance; judges mark, confirm and sign.
5. Recall, next round, final. The **chairman** (`/chairman.html`, tournament code and PIN) follows and decides ties.
6. With "Public results" on, anyone with the link sees `/results.html?t=...`.

## Database

SQL files in `db/postgres` are applied in order. An embedded database gets them
by itself; on a hosted one run them once, then give the role `telemark_app` a
login password and use it in `DATABASE_URL`. The role reaches only the
`telemark` schema.

## Hosting

The server keeps WebSocket connections open, so it needs a host that runs it
all the time, such as Render (`render.yaml`) or Railway. Vercel functions do
not fit.

## Layout

```
index.js             entry point
src/server.js        REST, access checks, WebSocket
src/db.js            Postgres / embedded Postgres, transactions, audit
src/core/
  tournament.js      tournaments and categories
  studio.js          the simple mode
  registration.js    the form dancers fill in
  security.js        accounts, sessions, PINs, lock
  skating.js         rules 1-11 (final, multi-dance, recall)
  numbering.js       start numbers
  draw.js            heats and seeding
  judging.js         marks, checksum, confirm, sign
  results.js         marks -> placings
  printouts.js       A4 pages
  backup.js          one tournament as JSON
src/sync/            dancesport.ge and WDSF export (administrator only)
public/session.js    sign-in state shared by the pages
public/              pages: scrutineer, judge, chairman, results, ...
```

## WDSF certification coverage

- Section 1 (security): chairman PIN, protected reopen, lock, backup download.
- Section 2 (calculation): skating rules 1-11, multi-dance, recall, redance flag.
- Section 3 (print-outs): couples, draw by heats, judging sheets,
  checksum report (3 signed copies), results + skating table, officials,
  missing/excused — all in Latin.
- Section 4 (export): WDSF payload + send, missing couples, HTML export,
  dancesport.ge result push.
- Section 5 (general): draw modes, recall count, seeding, missing/excused.
- Section 7 (tablets): heat-by-heat marking, confirm per dance, on-device
  checksum, helpmarks, judge signature, lock after confirm.

## Remaining for live certification

1. WDSF MIN: confirm the athletes table field and attach min1/min2 at sync
   (payload already carries the slot).
2. Real credentials: dancesport.ge service key + WDSF API endpoint/key.
3. Run the official WDSF test cases against `placeFinal` /
   `placeMultiDanceFinal` to certify rule output.
4. Confirm the full `tournaments` table columns (the export looked truncated).
```
