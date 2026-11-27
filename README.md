# SAGAR SETU — Coastal Cargo Aggregation & Intelligence Network

**Tagline:** Connect Cargo. Optimise Capacity. Transform Coastal Trade.

Version 1 web platform built for **SANKALP'26** to consolidate compatible coastal cargo across multiple businesses onto shared vessels and match return cargo to reduce empty voyages.

---

## Architecture Overview

- **Frontend:** React 19, TypeScript, Tailwind CSS v4, Lucide icons.
- **Google AI Studio Runtime Backend:** Node.js + Express (`server.ts`) with Server-Sent Events (`/api/events`), SQLite transactional reservations (`node:sqlite`), HMAC-signed Bearer/HttpOnly sessions, and Firebase Firestore + Firebase Authentication (`firebase-applet-config.json`, `firestore.rules`).
- **Optimisation Engine (`src/shared/optimizer.ts`):** Exact 0-1 Multi-Dimensional Knapsack (Weight + Volume) solver with branch-and-bound pruning enforcing commodity compatibility, temperature/refrigeration rules, hazardous cargo exclusion (specialist review in V1), cargo readiness, delivery deadlines, and live port handling rules.
- **Local Python / FastAPI Reference Backend (`backend_python/`):** Optional FastAPI + SQLite + Google OR-Tools CP-SAT implementation for local Python environments.

---

## Startup Instructions

### 1. Node.js + Vite + Firebase (Default / AI Studio)

Use Node.js 22.14 or newer. Email/password and local demo sign-in work without Firebase. To enable Google sign-in and Firestore, copy `firebase-applet-config.example.json` to `firebase-applet-config.json` and fill in your Firebase Web App configuration. Keep that file and your local `.env` out of Git.

```bash
npm ci
npm run dev
```

Open `http://localhost:3000`.

### Phone GPS pilot

Open an HTTPS deployment of Sagar Setu in the onboard phone’s browser. A plain HTTP LAN address will not allow browser geolocation. Sign in as the vessel operator, open **Scheduled Voyages**, select the voyage and leg under **Share phone GPS**, and allow location access. Keep the page open and the phone connected while sharing.

On a cargo-owner account with a confirmed booking on that leg, open **Bookings & payments → Track vessel location**. The tracker shows the phone’s last reported position and recent trail. It marks a report as old after one minute without a fresh position and keeps the saved arrival schedule separate.

For a production-style run, use `npm run build` followed by `npm start`. Seeded accounts and the demo sign-in endpoint are disabled by default in this mode. Set `ENABLE_DEMO_ACCOUNTS=true` only for an isolated demonstration instance. Configure `ADMIN_EMAIL` to bootstrap a new administrator through verified Firebase sign-in. Assign port staff their authorised ports before they edit readiness or record milestones.

### 2. Run Automated Tests

```bash
npx --yes tsx --test src/shared/optimizer.test.ts
npx --yes tsx --test firestore.rules.test.ts
```

### 3. Optional Local Python / FastAPI Backend

```bash
pip install -r backend_python/requirements.txt
uvicorn backend_python.main:app --reload --port 8000
```

---

## Demo Accounts (Password: `SagarSetu@2026`)

| Role | Email | Organization |
| :--- | :--- | :--- |
| **Vessel Operator** | `operator@coastalexpress.in` | Coastal Express Shipping |
| **Cargo Owner** | `owner@malabartraders.in` | Business A — Malabar Traders |
| **Port Operator** | `port@newmangalore.in` | Coastal Port Operations Desk |
| **Administrator** | `admin@sagarsetu.in` | Sagar Setu Network Admin |

To use a demo account, select **Log in**, then expand **Sign in to a demo account**.

---

## SANKALP'26 Demonstration Scenario

- **Vessel:** `MV Coastal Express` (`300 tonnes`, `900 m³`)
- **Route:** `New Mangalore Port` → `Cochin Port`
- **Outbound Compatible Cargo:** Business A Rice (`120 t`) + Business B Textiles (`80 t`) + Business C Machinery (`60 t`) = **`260 t` allocated**, **`40 t` remaining**, **`86.67%` vessel utilisation**.
- **Return Cargo (`Cochin Port` → `New Mangalore Port`):** `100 t` Spices + `80 t` Coir & Rubber = **`180 t` (`60.00%` return utilisation)**.
- **Round-Trip Utilisation:** **`73.33%`**.
- **Incompatible Cargo:** Hazardous solvents (`Specialist Review`), Frozen prawns (`Lacks refrigeration`), and late-ready timber crates (`Ready date after departure`) are transparently rejected with clear explanations.

---

## Disclaimer

Port operational statuses, berth counts, and equipment lists use clearly labelled synthetic demonstration data. Commercial cargo allocation is strictly separate from official maritime safety and port clearance approvals.

See the [Indian domestic coastal freight pilot guide](PORT_PILOT.md) for the consignment workflow, required references by stage, and official sources.
