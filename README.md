# Sports Resource Management System (SportsHub)

UCS503P Software Engineering Project, TIET Patiala (2026-27 ODD)

**Team**

| Name | Roll number | Work |
|---|---|---|
| Soumya Smita Sahoo | 1024240041 | Backend |
| Himasri Chadalavada | 1024240038 | Frontend |
| Gaganpreet Kaur | 1024240044 | Diagrams and report |

**Faculty**: Ms. Anushka

## About

SportsHub manages a college sports department. It runs in the browser and on
Android. It covers:

- equipment issue and return, with fines for late, damaged or lost items;
- facility booking with slot rules and blocking;
- teams, auditions and invitations;
- repair jobs for maintenance staff;
- notifications and feedback.

It has five roles: student, coach, sports officer, maintenance staff and
admin.

## Live demo

- App: <https://relaxed-maamoul-c2e4cc.netlify.app>
- API health check: <https://srms-api-s04q.onrender.com/api/health>

The API runs on a free Render instance. After the API has been idle, the
first request can take up to a minute.

## Tech stack

| Part | Technology |
|---|---|
| Frontend | Flutter (web and Android), Riverpod, go_router, Dio |
| Backend | Node.js, Express 5, Zod validation, JWT with rotating refresh tokens, bcrypt, node-cron jobs |
| Database | PostgreSQL (Neon in production) |
| Tests | Jest and Supertest (backend), Postman collection |
| Hosting | Netlify (app), Render (API, see `render.yaml`), Neon (database) |

## Repository layout

| Folder | Contents |
|---|---|
| `code/` | Backend: `src/`, `db/` (migrations, seed, demo data), `tests/`, `postman/` |
| `code/mobile/` | Flutter app |
| `code/docs/` | API reference, design decisions, ER diagram, demo accounts |
| `project-proposal/` | Project proposal |
| `project-report-prototype-stage/` | Prototype-stage report |
| `project-report-final/` | Final project report (PDF) |
| `journals/` | Weekly journals of each team member |
| `docs/` | Documentation site (MkDocs) and the SRS |

## Running locally

You need Node.js 20+, PostgreSQL and Flutter.

``` shell
cd code
cp .env.example .env      # then fill in the database settings
npm install
npm run db:create
npm run db:migrate
npm run db:demo           # loads the demo data
npm run dev               # API on http://localhost:3000
```

Then, in a second terminal:

``` shell
cd code/mobile
flutter pub get
flutter run -d chrome
```

On Windows, `code/start-demo.bat` starts both with one double-click.

Every demo account uses the password `Password@123`. The full list is in
`code/docs/demo-accounts.md`.

## Tests

``` shell
cd code
npm test
```

The tests use a separate test database (`DB_NAME_TEST` in `.env`)
and wipe it on each run.

## Documentation site

The `docs/` folder is built with [MkDocs](https://www.mkdocs.org/). Each push
to `master` builds the site and publishes it to GitHub Pages. To preview it
locally:

``` shell
make docs
```
