# Carebridge frontend

Responsive React + TypeScript frontend for the existing emergency healthcare backend.
The frontend implements only the currently available flows: account signup/sign-in,
the authenticated dashboard response, and patient registration.

## Run locally

1. Start the existing backend.
2. If its URL is not `http://localhost:8002`, set `VITE_API_URL` in the frontend
   environment to the backend origin (for example, `http://localhost:4000`).
3. From this directory, run `npm run dev`.

Vite proxies `/api`, `/dashboard`, and `/patient_form_fillup` to that backend during
development. For a production deployment, set `VITE_API_URL` at build time or serve
the frontend and API on the same origin.

## Frontend structure

- `src/pages/` contains the home, signup, sign-in, dashboard, and patient registration pages.
- `src/components/` contains shared branding and the signed-in navigation shell.
- `src/context/` and `src/hooks/` manage the authenticated user and stored session token.
- `src/api/client.ts` centralizes API configuration and error messages.

The API client maps to the existing backend routes: `POST /api/signup`,
`POST /api/login`, `GET /dashboard`, and `POST /patient_form_fillup`. No backend
routes or data capabilities are assumed beyond those endpoints.
