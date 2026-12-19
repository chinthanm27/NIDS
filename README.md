# NIDS (Network Intrusion Detection System)

**[Download for Windows](https://chinthanm27.github.io/NIDS/)** (Windows 10 or 11, 64-bit)

A real-time network intrusion detection console: a cinematic 3D landing page, a SOC dashboard, an interactive
3D network digital twin, a threat globe, explainable anomaly investigation, a grounded security assistant,
model analytics, historical replay and reporting.

```
frontend/   Next.js 14 · TypeScript · Tailwind · Three.js / React Three Fiber / Drei · GSAP · Framer Motion · Zustand · ECharts · Lucide
backend/    FastAPI · SQLAlchemy (async) · PostgreSQL · scikit-learn · WebSockets
```

## Quick start

### Windows: install and use it on your own network traffic

1. Install [Node.js 20+](https://nodejs.org), [Python 3.10 to 3.13](https://www.python.org/downloads/) and
   [Npcap](https://npcap.com/#download) (the packet-capture driver).
2. Double-click **`setup.cmd`** once. It installs packages, builds the app and creates private keys in `backend/.env`.
3. Double-click the **NIDS** icon on your desktop (or `start-live.cmd`). The browser opens: create your account.
4. Press **Run**. NIDS starts reading this computer's network traffic in the background; no terminal needed.
   **Stop** in the top bar ends monitoring. `stop-live.cmd` closes NIDS completely.

Run reads packet headers and the domain names this PC looks up, and nothing else: not files, the screen, or the
contents of messages and pages. If something doesn't start, the reason is in `backend/logs/`.

Accounts live in that installation's database, with salted scrypt password hashes, unless
`backend/app/accounts.env` sets `NS_ACCOUNTS_URL` and `NS_ACCOUNTS_KEY` (a Supabase project and its publishable key).
Then sign-up and sign-in use that one online database, and only the username and email are kept locally. The app listens on
`127.0.0.1`, so only people using that computer can reach it. Everyone who signs in sees the same network
data; set `NS_ALLOW_SIGNUP=false` in `backend/.env` once your accounts exist to stop new sign-ups.

### Share it: one download, nothing to set up

```bash
backend\.venv\Scripts\python packaging\build.py
```

creates `dist/website/`: a download page and `NIDS-Setup.zip`, which contains Python, Node.js and the built
app. Upload that folder to any static host. People extract the ZIP, double-click **Install NIDS**, install
[Npcap](https://npcap.com/#download) if they don't have it, create an account and press **Run**. Each installation has
its own keys and network data on that person's computer; accounts use the Supabase project in `packaging/accounts.env`. The build stops if it finds your keys, database or
user folder in the package.

### Option A — everything in Docker (PostgreSQL included)

```bash
docker compose up --build
# UI  → http://localhost:3000
# API → http://localhost:8000/docs
```

### Option B — local development

**Backend** (Python 3.11+):

```bash
cd backend
python -m venv .venv
.venv/Scripts/activate            # Windows  (macOS/Linux: source .venv/bin/activate)
pip install -r requirements-dev.txt
cp .env.example .env              # then edit; see "Configuration"
# With Postgres running locally:
uvicorn app.main:app --reload --port 8000
# No Postgres? Use SQLite instead:
NS_DATABASE_URL=sqlite+aiosqlite:///./netsentinel.db uvicorn app.main:app --port 8000
```

**Frontend** (Node 20+):

```bash
cd frontend
npm install
cp .env.example .env.local        # NEXT_PUBLIC_API_URL=http://localhost:8000
npm run dev                       # http://localhost:3000
```

The frontend works **without the backend**: if the API is unreachable it runs an in-browser simulation and
labels everything `SIMULATED · BROWSER`. Settings → Data source lets you force either mode.

### Tests

```bash
cd backend  && pytest            # engine, detector, evaluation, REST, WebSocket, auth
cd frontend && npm test          # simulator, detector, assistant grounding, layout, formatting
cd frontend && npm run typecheck && npm run build
```

## Configuration

Backend settings (env vars, `NS_` prefix — see `backend/.env.example`):

| Variable | Default | Purpose |
|---|---|---|
| `NS_DATABASE_URL` | `postgresql+asyncpg://netsentinel:netsentinel@localhost:5432/netsentinel` | Database; `sqlite+aiosqlite:///./x.db` also works |
| `NS_DATA_MODE` | `demo` | `demo` = synthetic traffic, all labelled simulated · `live` = ingest only |
| `NS_CORS_ORIGINS` | `http://localhost:3000,...` | Allowed browser origins |
| `NS_TICK_SECONDS` | `1.0` | Processing / streaming interval |
| `NS_LEARN_SECONDS` | `30` | Live mode: length of the first quick baseline, before alerts start |
| `NS_RETENTION_HOURS` | `1` | How long flow events and snapshots are kept |
| `NS_REQUIRE_AUTH` | `false` | Require sign-in on all `/api` data routes and the WebSocket (`setup.cmd` sets `true`) |
| `NS_ALLOW_SIGNUP` | `true` | Let visitors create accounts |
| `NS_AUTH_SECRET` | random per start | Signs sessions; set it so sign-ins survive restarts |
| `NS_INGEST_KEY` | empty | Lets the collector send data when sign-in is required (`X-Ingest-Key` header) |
| `NS_LOCAL_MONITOR` | `false` | Lets signed-in users run the collector on this computer from the app (`start-live` sets it) |
| `NS_API_URL` | `http://127.0.0.1:8000` | Where that collector sends its data |
| `NS_DEMO_USER` / `NS_DEMO_PASSWORD` | `analyst@netsentinel.local` / `sentinel-demo` | Works in demo mode only |

Frontend: `NEXT_PUBLIC_API_URL` (default `http://localhost:8000`).

## How it works

**Data flow.** The backend engine ticks every second: it collects flows (generated in demo mode, ingested in
live mode), updates per-device 8-second feature windows, scores them, persists events / anomalies / snapshots
to the database and broadcasts a `tick` message over `ws://…/ws/stream`. The UI loads initial state over REST
and then streams.

**Detection.** Each device learns its own baseline (mean/spread of 8 windowed features: connections, bytes
in/out, distinct ports, distinct destinations, external ratio, SSH/Telnet attempts, average packet size).
Live windows become one-sided z-scores — only *increases* count, because a device going quiet is not an
intrusion signal. An IsolationForest trained on baseline windows flags multivariate outliers, and a z-score
guardrail flags any single triggering feature ≥ 8σ (isolation forests saturate on far-out-of-range values).
Received bytes and packet size are context only: downloading a lot is normal use, so they never raise an alert
alone. A new anomaly is watched for up to 3 seconds so its severity reflects the peak; critical ones alert at once. Every
anomaly carries the measured features, baseline values, z-scores and related flow events that produced it;
the explanation text is generated from those numbers.

**Model analytics** are computed, never hard-coded: in demo mode each scored window is labelled by whether
it contains traffic from a simulated attack scenario, and precision / recall / F1 / ROC / confusion matrix are
computed from those labels. Synthetic attacks are blatant, so these numbers describe the demo, **not**
real-world performance. In live mode there is no ground truth, so no accuracy metrics are shown. The browser
fallback uses a plain z-score baseline and shows no ML metrics at all.

**Security assistant.** Answers are computed locally from the events, devices and anomalies in the console,
streamed token-by-token, and cite clickable references. It doesn't call an external LLM and doesn't invent
incidents; it tells you when the requested time window exceeds the data it holds.

### Live mode (real traffic from this PC)

Needs [Npcap](https://npcap.com) on Windows (libpcap plus capture privileges on Linux/macOS), then once:

```bash
cd backend && pip install -r requirements-collector.txt
```

On Windows `setup.cmd` already did this; double-click **`start-live.cmd`**.
Elsewhere, start the API with `NS_DATA_MODE=live` and run `python -m collector` from `backend/`.

1. The badge shows `LIVE · LEARNING n%`. Use the computer normally: this becomes its "normal" behaviour.
   Set `NS_LEARN_SECONDS` to learn for longer first. The baseline keeps improving while monitoring runs and is saved, so later starts are ready at once.
2. When it shows `LIVE`, alerts are active. Check detection with real, harmless traffic:

```bash
python -m collector.selftest ports   # 80 ports on a reserved address that belongs to nobody
python -m collector.selftest ssh     # 60 SSH attempts to the same address
```

**What it sees:** all of this PC's traffic on one adapter, plus other devices' broadcasts. Wi-Fi and switched
networks do not deliver other devices' private traffic to this PC. To monitor a whole network, feed router or
switch exports (NetFlow/IPFIX, Zeek) to `POST /api/ingest/flows`. `python -m collector --list` shows adapters.

**Privacy:** addresses, ports, sizes and looked-up domain names are stored locally in
`backend/netsentinel-live.db` (flows for `NS_RETENTION_HOURS`; alerts, with up to 14 related flows each, until
you delete the file). Packet contents are never stored. `--no-dns` turns off domain names. Only monitor networks you are authorised to.

The collector never probes or contacts other hosts. Live events get **no** geography, because no GeoIP source
is bundled, so the threat globe stays empty in live mode.

### Honesty guarantees

- Every record has a `simulated` flag; the UI shows `SIMULATED` badges throughout, and the globe carries a banner.
- Simulated external hosts use RFC 5737 documentation ranges (`203.0.113.0/24`, `198.51.100.0/24`) with a
  fixed simulated GeoIP table — they are not real hosts or real attack origins.
- Severity is always icon + text (never colour alone); device status uses colour **and** marker shape.

## API

| Method | Path | |
|---|---|---|
| GET | `/api/health` | mode, detector + database status |
| POST | `/api/auth/register` | create an account → bearer token |
| POST | `/api/auth/login` | sign in → bearer token |
| GET | `/api/topology` | devices and links |
| GET | `/api/devices/{id}` | one device |
| GET | `/api/events?limit&device_id&protocol&since` | persisted flow events |
| GET | `/api/anomalies?status&severity&device_id` | anomalies (with notes) |
| GET / PATCH | `/api/anomalies/{id}` | read / set status (`open`, `investigating`, `acknowledged`, `false_positive`, `resolved`) |
| POST | `/api/anomalies/{id}/notes` | add an analyst note |
| GET | `/api/metrics/timeseries?minutes` | per-second metrics |
| GET | `/api/replay?minutes` | persisted snapshots for historical replay |
| GET | `/api/ml/metrics` | computed detector evaluation |
| POST | `/api/ingest/flows` | live mode only: flow records (`bytes_in` optional, never estimated) |
| GET · POST | `/api/monitor` · `/start` · `/stop` | state of, and control over, the collector on this computer |
| POST | `/api/ingest/hosts` | live mode only: devices a collector has observed |
| WS | `/ws/stream` | `hello`, `tick`, `anomaly_update` messages |

Interactive docs: `http://localhost:8000/docs`.

## UI tour

| Page | Highlights |
|---|---|
| Entrance | After sign-in, particles assemble into a globe while the app loads, then the camera dives into the console. Click or press Esc to skip; off with reduced motion |
| Landing | Rippling dot-sphere globe (the assistant's orb, animated on the GPU); magnetic buttons; camera warp into the app |
| Overview | 8 animated metric cards (sparklines, trends, tooltips, drill-down modals, drag-to-reorder), bandwidth, protocols, risk, heatmap |
| Live Monitoring | Time ranges, drag-to-zoom, protocol filter from the donut, comparison with the previous window, CSV export |
| 3D Network Explorer | Force-directed instanced graph, packet flow, anomaly pulses, type/risk/search filters, group collapse, 2D/3D, focus camera, full screen, pause + replay scrubber, accessible table, SVG fallback without WebGL |
| Threat Intelligence | Globe with markers, heat discs, arcs, country filter, zoom-to-region, live timeline; flat-map fallback |
| Anomaly Detection | Filters, sort, bulk acknowledge / false positive, frequency chart, export |
| Device Management | Sortable, paginated inventory with detail drawer, risk history and activity timeline |
| Incident Investigation | Queue + split-screen comparison with a correlation graph highlighting shared destinations |
| AI Assistant | Floating particle-orb dock + full page; suggestions, streaming, history, references |
| ML Analytics | Precision / recall / F1 / AUC, ROC, score distribution, confusion matrix, per-scenario recall |
| Historical Replay | Play / scrub / speed, anomaly markers on the timeline, topology state at any moment |
| Reports | HTML / print-to-PDF / JSON / CSV |
| Notifications, Settings | Theme, accent, motion, graphics quality, low-performance mode, sound (muted by default), data source, API URL test |

Keyboard: `Ctrl/⌘+K` palette · `G` then a letter to navigate · `F` focus mode · `P` pause stream · `[` sidebar ·
`/` assistant · `?` help.

## Known limitations

- Activity already going on during the first 30 seconds of monitoring is learned as normal. New but harmless behaviour (a first large upload) can raise an alert.
- All accounts have the same role, and usernames are not unique. There is no password reset or SSO in the app.
- Anomaly status and notes persist in the database, but the demo generator starts a fresh topology on each backend restart.
- The assistant is rule-based retrieval over console data; plugging in an LLM would be a separate, opt-in integration.
