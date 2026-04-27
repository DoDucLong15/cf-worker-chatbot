# Gemini Chat on Cloudflare Workers

A web chat app using **Google Gemini** (streaming), **Firebase Auth** (Google), and **Firestore** as the database (via the Worker and a service account). Dark “lab” UI with **usage** charts and an **admin** area (models, users, limits, block).

## Architecture

- **Worker (Hono)**: Verifies Firebase ID tokens (JWKS), reads/writes Firestore over REST, proxies Gemini, enforces per-user RPM and daily token caps in `users/{uid}`.
- **SPA (React + Vite)**: Builds into `public/`; the Worker serves it through the `ASSETS` binding.
- **Firestore collections**: `users`, `chats`, `chats/{id}/messages`, `models`, `usage_events`, `email_index`.

## Firebase setup

1. Create a Firebase project, enable **Authentication → Google**, and copy the Web app config (`apiKey`, `authDomain`, `projectId`, `appId`).
2. Create a **service account** that can access Firestore (e.g. **Cloud Datastore User** or broader roles in the linked GCP project).
3. Download the JSON key; put the full JSON in `FIREBASE_SERVICE_ACCOUNT_JSON` (single line or multiline depending on how you set the secret).
4. (Recommended) Deploy `firestore.rules.example` as production rules so the **client SDK cannot** access Firestore (only the Worker uses the service account).
5. Deploy indexes: `firebase deploy --only firestore:indexes` using `firestore.indexes.json`, or create missing indexes from the links in the Firestore console errors.

## Environment variables

### Client (`.env` for dev / build)

See `.env.example` — all `VITE_FIREBASE_*` variables.

`vite.config.ts` sets `envDir` to the **repo root**, so `.env` at the project root is picked up.

### Worker (`.dev.vars` for `wrangler dev`)

See `.dev.vars.example`:

- `GEMINI_API_KEY`
- `FIREBASE_SERVICE_ACCOUNT_JSON`
- `FIREBASE_PROJECT_ID`
- `ADMIN_BOOTSTRAP_EMAILS` — comma-separated emails; new users whose email matches get `role=admin` when their user doc is first created.
- `DEFAULT_RPM`, `DEFAULT_TOKENS_PER_DAY` (optional)

Production secrets:

```bash
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put FIREBASE_SERVICE_ACCOUNT_JSON
```

Put non-secret values in `wrangler.toml` under `[vars]` (e.g. `FIREBASE_PROJECT_ID`, `ADMIN_BOOTSTRAP_EMAILS`) or in the dashboard under **Workers & Pages → your Worker → Settings → Variables**.

## Run locally

```bash
npm install
cp .env.example .env
cp .dev.vars.example .dev.vars
# fill in real values
npm run dev
```

- Option A: two terminals — `npm run dev:client` (watch → `public/`) and `npx wrangler dev`.
- Option B: `npm run dev` runs an initial `vite build` then watch + Worker (see `package.json`).

Open the Wrangler URL (usually `http://127.0.0.1:8787`). Vite on port `5173` proxies `/api` to `8787` if you run the frontend only.

## Deploy to Cloudflare Workers

### 1. Prerequisites

- A [Cloudflare](https://dash.cloudflare.com/) account and [Wrangler](https://developers.cloudflare.com/workers/wrangler/) (`npm i -g wrangler` or `npx wrangler`).
- **Authenticate Wrangler** (pick one):
  - **A — Browser:** `npx wrangler login`. If you see errors, **403**, or a corporate firewall blocking OAuth, use **B**.
  - **B — API token (recommended when browser login fails):**
    1. [My Profile → API Tokens](https://dash.cloudflare.com/profile/api-tokens) → **Create Token**.
    2. Use the **Edit Cloudflare Workers** template, or create a custom token with at least **Account → Cloudflare Workers Scripts → Edit** (add KV/D1/R2 if you use them; this project only needs Workers).
    3. Copy the token (shown once).
    4. Set it in your shell (no `wrangler login` needed):
       - **Windows PowerShell:** `$env:CLOUDFLARE_API_TOKEN="your_token"`
       - **Windows CMD:** `set CLOUDFLARE_API_TOKEN=your_token`
       - **macOS / Linux:** `export CLOUDFLARE_API_TOKEN='your_token'`
    5. Check: `npx wrangler whoami` should print your account email.
    6. Optionally persist the token in a user env var or a local file that is **not** committed to git.
- Firebase: Google sign-in enabled, service account JSON ready, indexes/rules deployed as above.

### 2. Worker name

`wrangler.toml` sets `name = "cf-worker-chatbot"`. If that name is taken, change `name` to something unique and deploy again.

### 3. Non-secret `[vars]`

Use `wrangler.toml` `[vars]` or the dashboard for `FIREBASE_PROJECT_ID`, `ADMIN_BOOTSTRAP_EMAILS`, `DEFAULT_*`, etc.

### 4. Secrets (required in production)

Never commit API keys or private keys. With `wrangler login` or `CLOUDFLARE_API_TOKEN` set:

```bash
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put FIREBASE_SERVICE_ACCOUNT_JSON
```

- `GEMINI_API_KEY`: plain string from Google AI Studio / Gemini API.
- `FIREBASE_SERVICE_ACCOUNT_JSON`: paste the **entire** service account JSON. If Wrangler complains about format, try a single-line JSON or paste from a file when prompted.

Confirm both secrets exist under **Workers → Secrets** for the deployed environment.

### 5. Build the frontend (important)

`VITE_FIREBASE_*` values are **inlined at `vite build` time**; the Worker does not inject them after deploy.

- Keep a valid `.env` at the repo root before you build.
- Run:

```bash
npm install
npm run build
```

This outputs the React app to `public/` for the `ASSETS` binding.

### 6. Deploy

```bash
npx wrangler deploy
```

Wrangler prints a URL like `https://cf-worker-chatbot.<subdomain>.workers.dev` (or your custom `name`). Open it and test Google sign-in.

### 7. Firebase Auth — authorized domains

Google sign-in only works on domains you allow:

1. Firebase Console → **Authentication** → **Settings** → **Authorized domains**.
2. Add your Worker host, e.g. `cf-worker-chatbot.<subdomain>.workers.dev`.
3. For a **custom domain** on Cloudflare, add that hostname here too.

Skipping this often causes `auth/unauthorized-domain` in the sign-in popup.

### 8. Optional: custom domain

Cloudflare Dashboard → Worker → **Triggers** → **Custom Domains** (e.g. `chat.example.com`). Add the same hostname under Firebase **Authorized domains**.

### Deploy checklist

| Step | Action |
|------|--------|
| Build | `npm run build` with complete `.env` (`VITE_FIREBASE_*`) |
| Secrets | `GEMINI_API_KEY`, `FIREBASE_SERVICE_ACCOUNT_JSON` |
| Vars | `FIREBASE_PROJECT_ID`, etc. in `wrangler.toml` or dashboard |
| Firebase | Authorized domain matches your Worker / custom URL |
| Firestore | Indexes (and rules if used) deployed |

### Google sign-in: “An unexpected error…” / **403** in Network

Open DevTools → **Network**, reproduce sign-in, and inspect which URL returns **403**:

| URL (typical) | What to do |
|---------------|------------|
| `identitytoolkit.googleapis.com` | Usually the Firebase **browser API key** has **HTTP referrer** restrictions that omit your app origin. In [Google Cloud Console](https://console.cloud.google.com/) → **APIs & Services** → **Credentials**, open the Web client key. Under **Application restrictions**, if using **HTTP referrers**, add patterns such as `https://*.workers.dev/*`, your exact `https://<worker>.<subdomain>.workers.dev/*`, and `http://localhost:*/*` for local dev. Temporarily set **None** to confirm. Under **API restrictions**, ensure **Identity Toolkit API** (and related Firebase APIs) are allowed, or use **Don't restrict** temporarily to narrow the issue. |
| `accounts.google.com` | Network / VPN / extensions blocking Google; try another network or disable VPN/extensions. If the OAuth consent screen is in **Testing**, add the Google account as a test user. |
| `securetoken.googleapis.com` | Less common; still check key and referrer settings as above. |

Wrong **Authorized domains** in Firebase usually yields `auth/unauthorized-domain` (not a Google API key 403), but you should still whitelist your Worker / custom domain.

### `wrangler login` returns **403**

Corporate networks often block Cloudflare’s OAuth. Use an **API token** instead (see section **1B** above), then:

```powershell
$env:CLOUDFLARE_API_TOKEN="..."
npx wrangler deploy
```

## Main API (`Authorization: Bearer <Firebase ID token>`)

- `GET /api/bootstrap` — Returns `{ me, models, chats }` in **one** round trip (used on app load to reduce Worker + Firestore calls vs. separate `/me`, `/models`, `/chats`).
- `GET /api/me`
- `GET /api/models`, `GET /api/chats`, `GET /api/chats/:id/messages`, `DELETE /api/chats/:id`
- `POST /api/chat/stream` — SSE `data: {...}`
- `GET /api/usage?from=&to=&granularity=hour|day|week|month&userId=` — only **admins** may pass `userId` for another user.
- Admin: `GET` / `PATCH` / `DELETE` `/api/admin/users/:uid`, `GET /api/admin/usage/global`, `POST` / `DELETE` `/api/admin/models`

## Notes

- **Delete user** in the admin UI removes Firestore documents and the `email_index` entry only; it does **not** delete the Firebase Auth user (use the Firebase Console or Admin SDK if you need that).
- Default models are seeded on first use (`gemini-2.0-flash`, `gemini-2.0-flash-lite`); admins can add/remove models via the UI or API.
