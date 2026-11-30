import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import express from "express";
import next from "next";
import { Server as SocketIOServer } from "socket.io";
import { checkSupabaseConnection, isSupabaseConfigured } from "../lib/supabase/server";
import { isRazorpayConfigured } from "./razorpay";
import { getDb } from "./db";
import { seedIfEmpty } from "./seed";
import { attachSocketServer } from "./notifications";
import { setupRealtime } from "./realtime";
import { authRouter } from "./routes/auth";
import { publicRouter } from "./routes/public";
import { createBookingsRouter } from "./routes/bookings";
import { createWorkerRouter } from "./routes/worker";
import { adminRouter } from "./routes/admin";

// Load .env.local automatically if present
const envLocalPath = path.resolve(process.cwd(), ".env.local");
if (fs.existsSync(envLocalPath) && typeof process.loadEnvFile === "function") {
  process.loadEnvFile(envLocalPath);
}

const dev = process.env.NODE_ENV !== "production";
const port = Number(process.env.PORT || 3000);

async function bootstrap() {
  // Initialize SQLite & auto-seed realistic Gurugram data on first run
  getDb();
  const seedRes = seedIfEmpty(false);
  if (seedRes.seeded) {
    console.log(`[Hunar Seed] ${seedRes.message}`);
  }

  const nextApp = next({ dev });
  const handle = nextApp.getRequestHandler();
  await nextApp.prepare();

  const app = express();
  const server = http.createServer(app);
  const io = new SocketIOServer(server, {
    cors: { origin: "*" },
  });

  attachSocketServer(io);
  setupRealtime(io);

  // Parse JSON payloads up to 35 MB to accommodate multi-photo booking & KYC submissions
  app.use(express.json({ limit: "35mb" }));

  // Healthcheck (reports Supabase status + fallback mode)
  app.get("/api/health", async (_req, res) => {
    const sbStatus = isSupabaseConfigured()
      ? await checkSupabaseConnection()
      : { connected: false, error: "Supabase keys not set in .env.local" };
    res.json({
      ok: true,
      service: "hunar",
      supabaseConfigured: isSupabaseConfigured(),
      supabaseConnected: sbStatus.connected,
      supabaseNote: sbStatus.error || "Connected to Supabase",
      razorpayConfigured: isRazorpayConfigured(),
      mode: sbStatus.connected ? "supabase+local-api" : "sqlite-socketio-fallback",
    });
  });

  // API Routes
  app.use("/api/auth", authRouter);
  app.use("/api", publicRouter);
  app.use("/api", createBookingsRouter(io));
  app.use("/api/worker", createWorkerRouter(io));
  app.use("/api/admin", adminRouter);

  // Return clean JSON errors for /api/* (e.g. 413 PayloadTooLargeError) instead of HTML
  app.use("/api", (err: { status?: number; type?: string; message?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = err.status || 500;
    const msg =
      err.type === "entity.too.large"
        ? "Uploaded photos are too large. Please upload smaller files (max 35 MB total)."
        : err.message || "Unexpected server error";
    res.status(status).json({ error: msg });
  });

  // Delegate all page/static routes to Next.js App Router
  app.use((req, res) => {
    return handle(req, res);
  });

  server.listen(port, () => {
    console.log(`\n  🏠 Hunar running at http://localhost:${port}`);
    console.log(`  📡 Socket.IO realtime server attached`);
    console.log(`  🔐 Demo OTP: 123456 | Admin: admin@hunar.in / HunarAdmin@2026\n`);
  });
}

bootstrap().catch((err) => {
  console.error("Failed to start Hunar server:", err);
  process.exit(1);
});
