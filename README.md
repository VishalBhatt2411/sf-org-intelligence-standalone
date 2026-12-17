# Salesforce Org Intelligence

Connect a Salesforce org, scan its metadata, and get:

- **An assessment of the org** (Dashboard, Org Health, Findings): one set of 28 checks over security-relevant access and
  sharing, org security settings (against Salesforce's own Health Check), Apex/LWC/Visualforce, automation and capacity.
  Every finding is a *risk* (scored) or an *improvement* (never scored), carries its evidence, why it matters and how to
  fix it, and has a severity that is derived from stated facts, not picked. See `docs/Assessment.md`.
- **Graph Explorer**: a visual map of the org (objects, fields, Apex, flows, permissions) with Object, Field and Record lenses, an Intelligence Panel and directional impact analysis.
- **Components**: what the scan found, with where each is used, Setup links and an optional AI explanation.
- **Reports**: PDF and Excel of the same assessment the screens show.

The Graph Explorer is ported from the Salesforce-native Org Intelligence Platform (design and scope in `docs/PortDesign.md`;
its Org Health section is superseded by `docs/Assessment.md`).

- [Architecture](#architecture)
- [Local development](#local-development)
- [Configuration reference](#configuration-reference)
- [Deploying to production](#deploying-to-production)
- [Sign-in and sessions](#sign-in-and-sessions)
- [Assessment, Graph Explorer and Org Health](#assessment-graph-explorer-and-org-health)
- [Limitations](#limitations)
- [Tests and CI](#tests-and-ci)

## Architecture

```
Browser ──► frontend (React, built to static files, served by nginx)
   │
   └──────► backend (Node + Express) ──► PostgreSQL        (scan results, graph, health, encrypted tokens)
                    │
                    └──────────────────► Salesforce APIs    (OAuth, REST, Tooling, Metadata)
                    └──────────────────► AI provider        (optional: "Explain" on the Components page)
```

| Part | Stack |
|---|---|
| `backend/` | Node 24, Express, TypeScript, Prisma + PostgreSQL, jsforce, Anthropic/OpenAI/Gemini |
| `frontend/` | React 18, Vite, TypeScript, MUI 6, React Query |
| Packaging | npm workspaces, Docker Compose (Postgres + backend + nginx) |

Layout: `backend/src/{routes,services,graph,health}`, `backend/prisma` (schema and migrations),
`frontend/src/{explorer,health,pages}`, `docs/` (design notes), `.github/workflows/ci.yml`.

## Local development

Prerequisites: Node 22.19 or newer (24 LTS recommended), PostgreSQL 14+, and (for the first connection to an org) the free
[Salesforce CLI](https://developer.salesforce.com/tools/salesforcecli) (`sf --version` should work).

1. Create an empty PostgreSQL database.
2. `cp backend/.env.example backend/.env` and `cp frontend/.env.example frontend/.env`, then set `DATABASE_URL` in
   `backend/.env`. Add an `ANTHROPIC_API_KEY` (or another provider's key) if you want the optional AI explanation of a component.
3. Generate the two secrets and put them in `backend/.env` as `JWT_SECRET` and `TOKEN_ENCRYPTION_KEY`:
   ```bash
   node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
   ```
4. Install, then create the tables:
   ```bash
   npm install
   npm run db:migrate
   ```
5. Run both servers (two terminals):
   ```bash
   npm run dev:backend    # http://localhost:4000
   npm run dev:frontend   # http://localhost:5173
   ```
6. Open `http://localhost:5173` and click **Sandbox** or **Production** (Production also covers Developer Edition
   orgs). The first time for an org, the backend runs `sf org login web` for you: log in normally in the browser
   window that opens, then the backend creates this app's own Connected App in that org, saves its key to
   `backend/.env`, and sends you to Salesforce's "Allow access?" screen. Later connections skip straight to Allow.
7. Click **Run Scan**.

This automation only works because the backend and your browser are on the same machine. A deployed server cannot
use it, so production uses a Connected App you create once by hand (next section). Some orgs disable Connected App
creation entirely ("You can't create a connected app..."); that is a Salesforce org restriction.

## Configuration reference

Backend settings (`backend/.env` locally; environment variables or the root `.env` when using Docker Compose).
In production the server **refuses to start** and lists whatever is missing from the required set.

| Variable | Required in production | Purpose |
|---|---|---|
| `NODE_ENV` | yes (`production`) | Turns on secure cookies, the stricter rate limit and the startup checks; disables the local `sf` CLI auto-setup |
| `DATABASE_URL` | yes | PostgreSQL connection string |
| `FRONTEND_URL` | yes | Exact public origin of the web app (CORS allow-list and post-login redirect), e.g. `https://app.example.com` |
| `JWT_SECRET` | yes | Signs session cookies. 48 random bytes, hex |
| `TOKEN_ENCRYPTION_KEY` | yes | AES-256-GCM key for stored Salesforce tokens. Changing it later invalidates stored tokens (connect again) |
| `SF_CALLBACK_URL` | yes | OAuth callback; must equal the Connected App's callback URL, e.g. `https://api.example.com/auth/salesforce/callback` |
| `SF_PROD_CLIENT_ID` / `SF_PROD_CLIENT_SECRET` | one pair at least | Connected App key and secret for Production and Developer Edition orgs |
| `SF_SANDBOX_CLIENT_ID` / `SF_SANDBOX_CLIENT_SECRET` | one pair at least | Same, for sandboxes (a sandbox has its own Connected App) |
| `PORT` | no (4000) | Backend port |
| `TRUST_PROXY` | behind a proxy | Number of reverse proxies in front of the backend (`1` for one). Needed so rate limiting sees real client addresses |
| `AI_PROVIDER`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `OPENAI_MODEL`, `GEMINI_MODEL` | no | Optional AI explanation of a component. Set the key for the provider you pick |

Frontend setting: `VITE_API_URL`, the public URL of the backend. It is **compiled into the bundle at build time**, so
change it and rebuild (`docker compose build frontend`) rather than restarting.

## Deploying to production

This is the path verified by CI: GitHub Actions builds the images and boots the whole stack on every push
(`docker-smoke` job in `.github/workflows/ci.yml`).

### What you need

- A Linux server (or any host) with Docker and the Docker Compose plugin.
- **Two hostnames on the same registrable domain**, for example `app.example.com` (web app) and `api.example.com`
  (backend). The login cookie is `SameSite=Lax`, so a web app and API on unrelated domains cannot share a session.
- **HTTPS** on both. The session cookie is `Secure` in production, so plain `http://` only works on `localhost`.
- A Salesforce user who can create a Connected App in the org being analysed (System Administrator is simplest).
- Optionally, an API key for the component explanation.

### 1. Create the Salesforce Connected App (once per org)

A Connected App belongs to one org, so create one in each org you will connect (Production/Developer Edition, and
separately each sandbox).

1. Setup → **App Manager** → **New Connected App**.
2. Name it (for example `Org Intelligence`) and set a contact email.
3. Check **Enable OAuth Settings**.
4. **Callback URL**: `https://api.example.com/auth/salesforce/callback` (exactly your `SF_CALLBACK_URL`).
5. **Selected OAuth Scopes**: *Manage user data via APIs (api)* and *Perform requests at any time (refresh_token, offline_access)*.
6. Keep **Require Secret for Web Server Flow** on. PKCE is used automatically.
7. Save. Salesforce can take a few minutes before a new Connected App accepts logins.
8. Open **Manage Consumer Details** and copy the **Consumer Key** and **Consumer Secret**. They become
   `SF_PROD_CLIENT_ID` / `SF_PROD_CLIENT_SECRET` (or the `SF_SANDBOX_` pair for a sandbox).

### 2. Configure

```bash
git clone https://github.com/VishalBhatt2411/sf-org-intelligence-standalone.git
cd sf-org-intelligence-standalone
cp .env.example .env
```

Edit `.env` (every variable is explained in the file):

```ini
POSTGRES_PASSWORD=<24 random bytes, hex>
JWT_SECRET=<48 random bytes, hex>
TOKEN_ENCRYPTION_KEY=<48 random bytes, hex>
FRONTEND_URL=https://app.example.com
VITE_API_URL=https://api.example.com
SF_CALLBACK_URL=https://api.example.com/auth/salesforce/callback
TRUST_PROXY=1
SF_PROD_CLIENT_ID=...
SF_PROD_CLIENT_SECRET=...
ANTHROPIC_API_KEY=...        # optional
```

Generate each random value with `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`
(use 24 for the database password, letters and digits only). Keep `.env` private and back it up: without the same
`TOKEN_ENCRYPTION_KEY` the stored Salesforce connection cannot be read.

### 3. Start

```bash
docker compose up -d --build
docker compose ps          # db, backend and frontend should be running; backend shows "healthy"
```

On first start the backend applies all database migrations by itself, then serves on port 4000. The web app is on
port 8080. If a required setting is missing, the backend exits immediately and `docker compose logs backend` names it.

### 4. Put HTTPS in front

Terminate TLS with a reverse proxy on the host and forward each hostname to a container port. With
[Caddy](https://caddyserver.com) (automatic certificates), `/etc/caddy/Caddyfile`:

```
app.example.com {
    reverse_proxy localhost:8080
}
api.example.com {
    reverse_proxy localhost:4000
}
```

Point both DNS records at the server, and open only ports 80 and 443 in its firewall. The compose file publishes
8080 and 4000 on the host for the proxy, so block them from the outside. Keep `TRUST_PROXY=1` for one proxy.
Postgres is not published at all.

### 5. First connection

Open `https://app.example.com`, choose **Production** (or **Sandbox**), log in to Salesforce, click **Allow**, then
**Run Scan**. The Graph Explorer is empty until the first scan has finished.

### Day-two operations

| Task | Command |
|---|---|
| Health | `curl https://api.example.com/health` (process) and `/health/ready` (also checks the database) |
| Logs | `docker compose logs -f backend` |
| Update | `git pull && docker compose up -d --build` (migrations run on boot) |
| Back up | `docker compose exec -T db pg_dump -U postgres sf_tech_debt > backup.sql` |
| Restore | `docker compose exec -T db psql -U postgres sf_tech_debt < backup.sql` |
| Stop | `docker compose down` (add `-v` only to delete the database volume) |

Run **exactly one backend instance**. Scheduled scans, the one-assessment-at-a-time guard and the in-flight OAuth login
are kept in the backend process's memory, so several replicas would repeat scans and could lose a login half-way. Migrations also run
on every boot, which assumes a single instance.

### Without Docker

```bash
npm ci
npm run prisma:generate -w backend
npm run build -w backend
npm run prisma:migrate:deploy -w backend      # apply migrations (never `prisma:migrate`, which is for development)
NODE_ENV=production npm start -w backend      # with the environment variables above set
VITE_API_URL=https://api.example.com npm run build -w frontend
```

Serve `frontend/dist` from any static host or nginx with a fallback to `index.html` (see `frontend/nginx.conf`) and run
the backend under a process manager such as systemd or pm2.

### Security checklist

- Secrets only in `.env` or your platform's secret store; `.env` is git-ignored and `.dockerignore`d.
- Salesforce tokens are encrypted at rest. API routes require a valid session and are scoped to that session's connection.
- Cookies are `HttpOnly`, `Secure` and `SameSite=Lax`; helmet headers and a rate limit (1500 requests per 15 minutes per client) are on.
- Anyone who can complete the Salesforce login for your Connected App can use the app. Limit who may use it in the
  Connected App's own policies (Manage → *Permitted Users: Admin approved users are pre-authorized*, then assign a
  permission set).
- Keep the database and the Docker host patched, and back up regularly.

### Troubleshooting

| Symptom | Cause and fix |
|---|---|
| Backend exits: "Cannot start in production, missing configuration: ..." | Set the listed variables in `.env`, then `docker compose up -d` |
| After allowing access you land back on the login page | Cookie not stored: use HTTPS, and make sure `FRONTEND_URL` and `VITE_API_URL` are on the same registrable domain |
| Browser console shows CORS errors | `FRONTEND_URL` must equal the browser's address exactly (scheme, host, no trailing slash) |
| Salesforce error `invalid_client_id` or `redirect_uri_mismatch` | Wrong key, or `SF_CALLBACK_URL` differs from the Connected App's callback. A new Connected App may need a few minutes |
| Salesforce error `OAUTH_APPROVAL_ERROR_GENERIC` or "not approved" | The user is not permitted by the Connected App's policies; assign them access |
| "Salesforce connection no longer exists" or 401s | Someone connected a different org (or logged out), which replaces the single connection. Sign in again |
| Rate-limit errors, or everyone treated as one client | Set `TRUST_PROXY=1` when behind one reverse proxy |
| Graph Explorer says "Nothing to explore yet" | No scan has finished for this connection (a new connection starts empty). Run a scan |

## Sign-in and sessions

There are no separate app accounts. Signing in **is** the Salesforce OAuth login: completing it creates the connection
and a signed session cookie (7 days, HttpOnly) whose payload identifies that connection. Every API route requires it
except `/health`, `/health/ready` and the sign-in routes under `/auth`, and any other connection id answers 404.

There is one shared organisation record and one Salesforce connection at a time. Signing in again to the **same**
Salesforce org only refreshes the tokens: the connection, its scans, findings, graph and health data are kept and
existing sessions stay valid. Signing in to a **different** org replaces the connection, deletes the previous org's
data, and ends other people's sessions (they get "connection no longer exists" until they sign in again). Logging out
deletes the connection and its data.

## Assessment, Graph Explorer and Org Health

Both are fed by every scan: a scan builds a per-connection metadata graph (nodes and edges in Postgres), then runs the
assessment over what it found. A graph failure marks the scan `completed_with_errors`; an assessment failure is only
logged and never fails the scan. Design and the reasons for each change from the source are in `docs/PortDesign.md`.

**Assessment** (`backend/src/health`, `frontend/src/health`, full method in [`docs/Assessment.md`](docs/Assessment.md)).
The Dashboard, Org Health, the Findings queue, the nav badge and the PDF/Excel report all read one assessment, so they
cannot disagree.

- **Severity is derived.** A check states impact, reach and evidence; one table rates them. *Critical* needs a confirmed
  condition that people outside the company can reach, so it is rare, and a pattern is at most Medium. Each finding shows
  the three facts under "Why this severity".
- **Risks and improvements are different.** Only risks lower the score. Housekeeping and retired features (for example
  Workflow Rules) are improvements: listed, never scored.
- **The score is small and explainable:** 100 minus points per rule (Critical 25, High 10, Medium 4, Low 1, with
  diminishing weight for repeats of one rule), bands Healthy at 80+, Needs attention 55-79, At risk below 55. Any
  critical means At risk; any high keeps it from Healthy. Accepted risks, false positives and resolved findings do not
  count, and an accepted risk reopens when its expiry passes.
- **Not assessed is not passed.** A check whose evidence could not be read (a Tooling call that failed, a scan section
  that errored) is reported as not assessed, says what it needed, and never clears a finding. The score shows "Based on
  N of M checks".
- **Org Health** has an overview, one tab per area (Access & Sharing, Org Security Settings, Apex/LWC/Visualforce,
  Automation, Capacity) and a **Methodology** tab that renders the rules, the rubric and the limits from the code.
- **Findings** can be triaged (status, owner, due date, notes, compensating control, risk acceptance, false positive
  with a reason) with an audit history, filtered, sorted, paged and exported as CSV, and "Open in Graph Explorer" jumps
  from a finding to its node.
- **Assess** runs after every scan. **Re-assess** reads the org's live settings (Health Check, who holds powerful
  permissions, user types, storage limits; all read-only) and re-applies every check to the latest scan, with no new scan.

**Graph Explorer** (`frontend/src/explorer`, `backend/src/graph`) has three lenses:

- **Object**: pick an object to see who references it (left) and what it references (right), with connector
  detail, an Intelligence Panel with impact analysis, and Setup links.
- **Field**: pick any node, usually a field, and walk its relationships in a radial layout.
- **Record**: pick an object, then one of its records, to draw its parent and child records live from the org.
  Nothing about the records is stored.

Search, expand/collapse, hub clustering, a mini-map, breadcrumbs, dark canvas and directional impact analysis are included. The graph is read lazily (expansion capped at 500 nodes, impact at 150). To give the diagram room, the navigation collapses to an icon rail on the Graph Explorer tab (toggle it with the button at the top of the rail; the choice is remembered), and a fitted diagram re-fits when the pane resizes.

API (all behind the session cookie):

| Prefix | Routes |
|---|---|
| `/connections/:connectionId/graph` | `search`, `browse`, `summary`, `objects/:apiName/fields`, `nodes/:key`, `nodes/:key/expand`, `nodes/:key/impact` (plus record-mode routes) |
| `/connections/:connectionId/health` | `overview`, `trend`, `methodology`, `assess` (POST), `findings`, `findings/:id` (GET, PATCH), `findings/:id/{related,history,navigate}`, `remediation`, `remediation/summary`, `remediation/export` |
| `/scans`, `/connections` | scans, components, report export (`/scans/:id/export?format=pdf\|xlsx`), component explanation, scheduling |

## Limitations

- **One connection, one backend instance** (see above). Not multi-tenant.
- The Apex, LWC and Visualforce checks read source text per class; they are heuristics, not a parser, and do not follow
  input passed from one class to another. Managed-package code is hidden by Salesforce and is not assessed, and test code
  and deactivated classes and triggers are not judged for how they behave at run time. Each finding says whether it is a
  precise match or a pattern (`docs/Assessment.md`, "Known limits" and "How the code checks are limited, on purpose").
- The scan covers custom objects plus a standard-object allowlist (`backend/src/services/scanEngine.ts`) to avoid
  hundreds of describe calls per scan.
- Graph Explorer: Field mode lists relationship fields only; "Highlight on Graph" works in Object mode only; Record
  mode has no field breakdown; the canvas opens at 100% zoom (use **Fit to Screen**).
- The frontend has pure-function tests but no browser (DOM) tests. The scan, Graph Explorer in all three lenses and the
  assessment screens were exercised by hand in a browser against a Developer Edition org's stored scan. **The
  assessment's live Salesforce reads (Health Check, permission holders, user types, limits) have not yet been run against
  a real org**: run **Assess now** once after deploying and confirm on Org Health that no check is listed as not
  assessed. Other org shapes (very large orgs, orgs with restricted permissions) have not been tried.
- Not in v1: Hierarchy Manager; checks that need to parse Apex fully (cross-class data flow).

## Tests and CI

```bash
npm test -w backend      # Vitest, fakes for Salesforce
npm test -w frontend     # Vitest, pure functions
npm run build -w backend && npm run build -w frontend
```

`.github/workflows/ci.yml` runs the same on every push and pull request, then builds the Docker images and boots the
whole stack (`docker-smoke`): readiness endpoint, the web app and its client-side routes, and a 401 for an
unauthenticated API call.

Roadmap: V2 adds automation dependency maps; V3 adds AI chat, documentation generation and root-cause analysis on top of the graph.
