# Hunar — Your Neighbour, On Demand

A mobile-first, PWA-enabled on-demand home services platform built for newcomers in Indian metro cities. Connects customers with nearby Aadhaar-verified technicians (Plumber, Electrician, Carpenter, Cook, Maid/Cleaning, AC Repair, Appliance Repair, Painter, Pest Control) with transparent upfront pricing, Rapido-style ON/OFF DUTY worker dispatch, live map tracking, 4-digit start OTP, in-app extra quote approval, Razorpay test payments, PDF invoices, and a full Admin operations console.

---

## Tech Stack & Environment Fallback Note

- **Frontend:** Next.js 15 (App Router) + React 19 + TypeScript + Tailwind CSS v4 (PWA installable)
- **Maps:** Leaflet + OpenStreetMap (free, zero API key; swappable via `src/lib/map-provider.ts`)
- **Backend / DB / Realtime (Local Fallback Active):** Since Supabase CLI / Docker / PostgreSQL are not installed in this local environment, the runnable app uses **Custom Node.js + Express + Socket.IO + SQLite (`node:sqlite`)** with Haversine geospatial matching.
- **Production Supabase Ready:** A complete PostgreSQL + PostGIS (`GEOGRAPHY(Point, 4326)` + GIST index) + Row Level Security (RLS) migration is provided at `supabase/migrations/001_initial_schema.sql`.

---

## Folder Structure

```
├── .env.example
├── public/
│   ├── manifest.json            # PWA installable manifest
│   ├── sw.js                    # Service worker (offline shell + web push)
│   └── icons/icon.svg
├── supabase/migrations/
│   └── 001_initial_schema.sql   # Full Postgres + PostGIS + RLS schema
├── src/
│   ├── server/
│   │   ├── index.ts             # Express + Socket.IO + Next.js server
│   │   ├── db.ts                # SQLite schema & connection
│   │   ├── seed.ts              # Seed data (Gurugram / Delhi NCR)
│   │   ├── auth.ts              # Phone OTP + JWT cookies + rate limiting
│   │   ├── matching.ts          # Haversine & fairness ranking engine
│   │   ├── pricing.ts           # Upfront bill, GST, 15% commission, cancel fee
│   │   ├── realtime.ts          # 35s sequential offer waterfall & Demo Mode simulator
│   │   ├── notifications.ts     # In-app + Web Push / SMS / WhatsApp hooks
│   │   ├── storage.ts           # Safe local base64 upload handler
│   │   └── routes/              # auth, public, bookings, worker, admin
│   ├── lib/
│   │   ├── types.ts
│   │   ├── booking-rules.ts     # Booking status state machine
│   │   ├── i18n/                # English (en.json) & Hindi (hi.json)
│   │   ├── map-provider.ts      # Swappable Leaflet / Google Maps interface
│   │   ├── invoice-pdf.ts       # Client-side PDF tax invoice (jsPDF)
│   │   ├── audio-prompts.ts     # Chime + Hindi Web Speech guidance
│   │   └── app-context.tsx      # Auth, Socket.IO, Demo Mode & Toast state
│   ├── components/              # Navbar, MapView, RazorpayModal, BrandLogo
│   └── app/                     # App Router pages (/, /auth, /book, /bookings/[id], /worker/*, /admin/*, /support, /legal)
└── tests/                       # Automated unit tests
```

---

## Local Setup & Run Instructions

1. **Install dependencies:**
   ```bash
   npm install
   ```
2. **Environment variables:**
   Copy `.env.example` to `.env.local` (optional for local mode — sensible defaults work out-of-the-box).
3. **Seed realistic data (optional; server also auto-seeds on first boot):**
   ```bash
   npm run seed
   ```
   To reset & re-seed from scratch:
   ```bash
   npm run seed:reset
   ```
4. **Start the app (Next.js + Express API + Socket.IO on port 3000):**
   ```bash
   npm run dev
   ```
   Open [http://localhost:3000](http://localhost:3000) in your browser (or mobile viewport in DevTools).

5. **Run automated tests:**
   ```bash
   npm test
   ```

---

## Demo Login Credentials (Pre-seeded Gurugram Data)

Or use the **1-Click Demo Login** buttons on `/auth`!

| Role | Login Identifier | Credential / OTP |
|---|---|---|
| **Customer** | Phone: `9876543210` (Aarav Mehta) | OTP: `123456` |
| **Worker (On Duty, Verified)** | Phone: `9988776655` (Ramesh Kumar) | OTP: `123456` |
| **Admin** | Email: `admin@hunar.in` | Password: `HunarAdmin@2026` |

### Using Solo Demo Mode
1. Ensure **Demo ON** is enabled in the top navbar (enabled by default).
2. Log in as Customer (`9876543210`), book any service at `/book`.
3. On the matching screen, click **"Simulate Worker Accepting (Demo Mode)"**.
4. Watch the worker move live on the Leaflet map (`accepted` -> `on_the_way` -> `arrived`), then use **"Advance Next Milestone"** (or test Worker Dashboard in an incognito window with `9988776655`), approve an extra quote, pay with Razorpay Test Mode, download the PDF invoice, leave a star review, and test the 30-day warranty!

---

## What Is Mocked / Placeholder vs Production Steps

1. **Database & Storage (Local Fallback):** Currently runs on SQLite (`./data/hunar.db`) and local `./public/uploads`. For production, create a Supabase project, run `supabase/migrations/001_initial_schema.sql`, enable Storage buckets with RLS, and configure Supabase env keys.
2. **SMS OTP & Masked Calling:** OTP `123456` is accepted in non-production mode and logged to server console. For production, integrate MSG91/Twilio Verify in `src/server/auth.ts` and Exotel/Knowlarity virtual number bridging in `src/server/notifications.ts`.
3. **WhatsApp & Web Push:** Hooks are stubbed in `src/server/notifications.ts`. Add Meta WhatsApp Cloud API tokens and VAPID keys (`web-push`) for live notifications.
4. **Razorpay & Worker Payouts:** Uses an interactive Razorpay Test Mode checkout simulator (`src/components/RazorpayModal.tsx`) and manual Admin UTR payout marking. Connect live `razorpay` server order creation + webhook signature verification and RazorpayX payouts for production.
5. **KYC Verification:** Aadhaar & Police Verification uploads are stored locally and manually approved in `/admin` (`KYC Queue`). Integrate DigiLocker / Karza / Signzy Aadhaar eKYC APIs for automated verification.
