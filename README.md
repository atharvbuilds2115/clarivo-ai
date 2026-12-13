# Clarivo AI

Clarivo AI turns client conversations into structured, editable project briefs.

## Stack and entry points

- Frontend: React + Vite (`frontend/`)
- Backend: FastAPI (`backend/main.py`)
- Database: SQLAlchemy with SQLite by default
- Authentication: Firebase Authentication and backend-verified Firebase ID tokens; local demo sessions are separate
- AI: Google Gemini through the `google-genai` SDK
- Health check: `GET /api/health`

The backend exposes `/api/auth/*`, `/api/dashboard`, `/api/projects/*`, and `/api/admin/*` routes. Project records remain in SQLite and are associated with their owners.

## Local development

Keep the backend and frontend running in separate terminals.

### Backend (PowerShell)

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
Set-Location backend
python -m pip install -r requirements.txt
python -m uvicorn main:app --reload --host 0.0.0.0 --port 8000
```

The backend reads the root `.env` file. Set a local Gemini key in `LLM_API_KEY` to generate AI briefs. Demo accounts are enabled locally by default and seeded into the local SQLite database.

| Demo role | Email | Password |
|---|---|---|
| User | user@clarivo.demo | User@123 |
| Employee | employee@clarivo.demo | Employee@123 |
| Admin | admin@clarivo.demo | Admin@123 |

These demo accounts are for local development only. Production configuration disables them.

### Frontend (PowerShell)

```powershell
Set-Location frontend
npm ci
npm run dev
```

Open `http://localhost:5173`. `VITE_API_BASE_URL=/api` sends API requests through Vite's local proxy to `http://127.0.0.1:8000`. Configure `VITE_API_PROXY_TARGET` in `frontend/.env` if the local backend uses another address.

## Environment variables

Copy the root `.env.example` to `.env` for local backend configuration. Copy `frontend/.env.example` to `frontend/.env` for local Firebase and API configuration. Existing `.env` files are not overwritten by the commands above.

### Backend

| Variable | Purpose |
|---|---|
| `ENVIRONMENT` | Set to `production` on Render. |
| `JWT_SECRET` | Strong, private signing secret. Required in production. |
| `JWT_ALGORITHM` | JWT algorithm; defaults to `HS256`. |
| `DATABASE_URL` | SQLAlchemy URL. Local default is `sqlite:///./clarivo.db`. |
| `CORS_ORIGINS` | Comma-separated, exact frontend origins allowed to call the API. Production requires this setting; wildcard origins are rejected when credentials are enabled. |
| `DEMO_ACCOUNTS_ENABLED` | Keep `false` in production. |
| `LLM_PROVIDER` | Use `gemini`. |
| `LLM_API_KEY` | Gemini API key; backend only. |
| `GEMINI_MODEL` | Gemini model name; defaults to `gemini-3.5-flash-lite`. |
| `FIREBASE_PROJECT_ID` | Firebase project used to verify user tokens. |
| `FIREBASE_ADMIN_CREDENTIALS_JSON` | Firebase Admin service-account JSON, supplied as a secret environment variable. |
| `FIREBASE_SERVICE_ACCOUNT_PATH` | Optional alternative path to a service-account JSON file; do not commit that file. |

Use either `FIREBASE_ADMIN_CREDENTIALS_JSON` or `FIREBASE_SERVICE_ACCOUNT_PATH`, not both. Workload identity/Application Default Credentials can be used where the hosting platform is configured to provide them.

### Frontend

| Variable | Purpose |
|---|---|
| `VITE_API_BASE_URL` | API base URL ending in `/api`. Use `/api` for local Vite proxying; production builds require the full HTTPS Render URL. |
| `VITE_FIREBASE_API_KEY` | Firebase web-app configuration. |
| `VITE_FIREBASE_AUTH_DOMAIN` | Firebase web-app configuration. |
| `VITE_FIREBASE_PROJECT_ID` | Firebase web-app configuration; must match the backend project. |
| `VITE_FIREBASE_APP_ID` | Firebase web-app configuration. |

Firebase web configuration is public client configuration. Production builds require these four Firebase variables. Never put Gemini keys or Firebase Admin credentials in frontend variables (including any `VITE_` variable).

## Deploy the backend to Render

The repository includes [`render.yaml`](./render.yaml). Create a Render Blueprint from the repository and review the service settings before applying it:

- The service root is `backend/`.
- The build command is `pip install -r requirements.txt`.
- The start command binds Uvicorn to `0.0.0.0` and Render's injected `$PORT`.
- The health check is `/api/health`.
- A persistent disk is mounted at `/var/data`; SQLite uses `sqlite:////var/data/clarivo.db`.
- The Blueprint uses a paid Starter web-service plan because Render persistent disks are not available to free web services.

Set the Blueprint's prompted environment variables in Render:

- `CORS_ORIGINS`: the exact production Vercel origin, such as `https://<your-vercel-domain>`. Add any other required origins as comma-separated exact origins; do not use `*` or wildcard subdomains.
- `LLM_API_KEY`: your Gemini key.
- `FIREBASE_PROJECT_ID`: your Firebase project ID.
- `FIREBASE_ADMIN_CREDENTIALS_JSON`: the service-account JSON content, stored only in Render's secret environment configuration.

The Blueprint generates `JWT_SECRET`; it sets production mode, disables demo accounts, and supplies the persistent SQLite path. Confirm the generated secret is retained in Render when reviewing the Blueprint.

### SQLite data migration

The existing local `backend/clarivo.db` is intentionally excluded from Git and will not be copied by deployment. Before switching production traffic, back it up and deliberately transfer the data to the Render disk at `/var/data/clarivo.db` using a secure, operator-controlled process. Do not overwrite or delete the local database during setup. If you start without transferring it, the application will create an empty database on the persistent disk. Keep a separate backup and verify the migrated users and briefs before cutover.

The application creates missing tables on startup but does not include a database migration tool for altering existing schemas. Back up the database before schema changes. The mounted SQLite disk is intended for a single service instance; it is not a shared database for horizontal scaling.

## Deploy the frontend to Vercel

1. Import the GitHub repository into Vercel and set **Root Directory** to `frontend`.
2. Select Vite (or retain Vercel's detected settings): build command `npm run build`, output directory `dist`, install command `npm ci`.
3. Configure these Vercel environment variables for Production (and Preview if used):
   - `VITE_API_BASE_URL`: `https://<your-render-service>.onrender.com/api`
   - `VITE_FIREBASE_API_KEY`
   - `VITE_FIREBASE_AUTH_DOMAIN`
   - `VITE_FIREBASE_PROJECT_ID`
   - `VITE_FIREBASE_APP_ID`
4. Add each deployed Vercel domain to Firebase Authentication's **Authorized domains** list. Enable Email/Password and Google sign-in in Firebase Console. The backend verifies Firebase ID tokens with the Firebase Admin SDK; the browser sends its ID token as a bearer token on backend requests.
5. Set the same Vercel origin in Render's `CORS_ORIGINS`, then redeploy the backend if needed.

[`frontend/vercel.json`](./frontend/vercel.json) provides an SPA rewrite for client-side routes. There is no backend secret in the Vercel configuration.

## Verification

```powershell
Set-Location frontend
npm ci
npm run lint
npm run build

Set-Location ..\backend
python -m pip install -r requirements.txt
python -m pytest -q
python -m uvicorn main:app --host 127.0.0.1 --port 8000
```

In another terminal, check `http://127.0.0.1:8000/api/health`. Before calling deployment complete, verify the deployed health endpoint, Firebase sign-in, project ownership, Gemini generation, saving/history/editing, and PDF export against the deployed services. These production checks require your own Render, Vercel, Firebase, and Gemini configuration.

## Push to GitHub

This workspace is initialized as a Git repository on the `main` branch. After creating an empty GitHub repository, run these commands from the project root, replacing the URL with your repository's URL:

```powershell
git add .
git status --short
git diff --cached --name-only
git commit -m "Prepare Clarivo AI for production deployment"
git remote add origin https://github.com/<YOUR-USERNAME>/<YOUR-REPOSITORY>.git
git push -u origin main
```

Review the staged file list before committing. `.env` files, SQLite databases, service-account JSON files, dependencies, build output, and Python caches are excluded by the root `.gitignore`.
