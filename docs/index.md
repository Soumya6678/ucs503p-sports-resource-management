![Tiet Logo](assets/tiet-logo.svg){ .tiet-logo }

**UCS503: Software Engineering (Project)**  
**TIET Patiala**

# Sports Resource Management System

**Team**:

- Soumya Smita Sahoo (1024240041)
- Himasri Chadalavada (1024240038)
- Gaganpreet Kaur (1024240044)

**Faculty**: Ms. Anushka

SportsHub is a web and mobile app for the sports department. It handles
equipment issue and return, facility booking, team management and auditions,
maintenance and repair of equipment, fines, and notifications. Its five roles
are student, coach, sports officer, maintenance staff and admin.

## Live demo

- App: <https://relaxed-maamoul-c2e4cc.netlify.app>
- API health check: <https://srms-api-s04q.onrender.com/api/health>

The API runs on a free Render instance, so the first request after it has
been idle can take up to a minute.

## Tech stack

| Part | Technology |
|---|---|
| Frontend | Flutter (web and Android), Riverpod, go_router, Dio |
| Backend | Node.js, Express 5, Zod validation, JWT with rotating refresh tokens |
| Database | PostgreSQL (Neon in production) |
| Hosting | Netlify (app), Render (API), Neon (database) |

## Repository layout

| Folder | Contents |
|---|---|
| `code/` | Backend (`src/`, `db/`) and Flutter app (`mobile/`) |
| `project-proposal/` | Project proposal |
| `project-report-prototype-stage/` | Prototype-stage report |
| `project-report-final/` | Final project report (PDF) |
| `journals/` | Weekly journals of each team member |
| `docs/` | This documentation site and the SRS |

## Running locally

``` shell
cd code
npm install
npm run db:migrate
npm run db:demo
npm run dev
```

Then run the app from `code/mobile` with `flutter run -d chrome`.
