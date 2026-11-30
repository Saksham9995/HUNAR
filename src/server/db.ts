import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

let dbInstance: DatabaseSync | null = null;

export function getDbPath(): string {
  const configured = process.env.DATABASE_PATH || "./data/hunar.db";
  return path.resolve(process.cwd(), configured);
}

/**
 * Returns singleton SQLite DatabaseSync connection (Node 24 built-in)
 * and ensures schema + indexes exist.
 */
export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;

  const dbPath = getDbPath();
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });

  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  initializeSchema(db);
  dbInstance = db;
  return db;
}

export function initializeSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      phone TEXT UNIQUE NOT NULL,
      email TEXT UNIQUE,
      password_hash TEXT,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'customer',
      can_act_as_worker INTEGER NOT NULL DEFAULT 0,
      preferred_language TEXT NOT NULL DEFAULT 'en',
      avatar_url TEXT,
      dpdp_consent_at TEXT,
      is_blocked INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS customer_profiles (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      city TEXT NOT NULL DEFAULT 'Gurugram',
      referral_code TEXT UNIQUE NOT NULL,
      referred_by TEXT REFERENCES users(id),
      wallet_credits INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS worker_profiles (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      age INTEGER DEFAULT 28,
      city TEXT NOT NULL DEFAULT 'Gurugram',
      area_name TEXT NOT NULL DEFAULT 'DLF Phase 3',
      languages_spoken TEXT NOT NULL DEFAULT '["Hindi","English"]',
      experience_years INTEGER NOT NULL DEFAULT 1,
      bio TEXT,
      verification_status TEXT NOT NULL DEFAULT 'pending',
      verification_note TEXT,
      is_police_verified INTEGER NOT NULL DEFAULT 0,
      is_top_rated INTEGER NOT NULL DEFAULT 0,
      is_on_duty INTEGER NOT NULL DEFAULT 0,
      last_duty_toggle_at TEXT,
      last_idle_since TEXT NOT NULL DEFAULT (datetime('now')),
      base_lat REAL NOT NULL DEFAULT 28.4946,
      base_lng REAL NOT NULL DEFAULT 77.0888,
      current_lat REAL NOT NULL DEFAULT 28.4946,
      current_lng REAL NOT NULL DEFAULT 77.0888,
      service_radius_km REAL NOT NULL DEFAULT 5.0,
      upi_id TEXT,
      bank_account_masked TEXT,
      rating_avg REAL NOT NULL DEFAULT 5.0,
      jobs_completed INTEGER NOT NULL DEFAULT 0,
      acceptance_rate REAL NOT NULL DEFAULT 100.0,
      cancellation_rate REAL NOT NULL DEFAULT 0.0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_worker_duty_ver ON worker_profiles(is_on_duty, verification_status);
    CREATE INDEX IF NOT EXISTS idx_worker_lat_lng ON worker_profiles(current_lat, current_lng);

    CREATE TABLE IF NOT EXISTS worker_documents (
      id TEXT PRIMARY KEY,
      worker_id TEXT NOT NULL REFERENCES worker_profiles(user_id) ON DELETE CASCADE,
      doc_type TEXT NOT NULL,
      file_url TEXT NOT NULL,
      encrypted_ref TEXT,
      verified INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS categories (
      id TEXT PRIMARY KEY,
      slug TEXT UNIQUE NOT NULL,
      name_en TEXT NOT NULL,
      name_hi TEXT NOT NULL,
      icon TEXT NOT NULL,
      description_en TEXT,
      description_hi TEXT,
      commission_pct REAL NOT NULL DEFAULT 15.0,
      surge_multiplier REAL NOT NULL DEFAULT 1.0,
      is_active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS sub_services (
      id TEXT PRIMARY KEY,
      category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
      slug TEXT NOT NULL,
      name_en TEXT NOT NULL,
      name_hi TEXT NOT NULL,
      visit_charge INTEGER NOT NULL DEFAULT 99,
      min_estimate INTEGER NOT NULL DEFAULT 199,
      max_estimate INTEGER NOT NULL DEFAULT 699,
      city TEXT NOT NULL DEFAULT 'Gurugram',
      is_active INTEGER NOT NULL DEFAULT 1,
      UNIQUE(category_id, slug, city)
    );

    CREATE TABLE IF NOT EXISTS worker_skills (
      id TEXT PRIMARY KEY,
      worker_id TEXT NOT NULL REFERENCES worker_profiles(user_id) ON DELETE CASCADE,
      category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
      UNIQUE(worker_id, category_id)
    );

    CREATE TABLE IF NOT EXISTS addresses (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      label TEXT NOT NULL DEFAULT 'Home',
      full_address TEXT NOT NULL,
      landmark TEXT,
      floor_flat TEXT,
      city TEXT NOT NULL DEFAULT 'Gurugram',
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS bookings (
      id TEXT PRIMARY KEY,
      booking_code TEXT UNIQUE NOT NULL,
      customer_id TEXT NOT NULL REFERENCES users(id),
      worker_id TEXT REFERENCES users(id),
      category_id TEXT NOT NULL REFERENCES categories(id),
      sub_service_id TEXT NOT NULL REFERENCES sub_services(id),
      address_id TEXT REFERENCES addresses(id),
      address_snapshot TEXT NOT NULL,
      landmark TEXT,
      floor_flat TEXT,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      problem_description TEXT NOT NULL,
      voice_note_url TEXT,
      booking_type TEXT NOT NULL DEFAULT 'now',
      scheduled_at TEXT,
      status TEXT NOT NULL DEFAULT 'requested',
      start_otp TEXT NOT NULL,
      visit_charge INTEGER NOT NULL,
      estimated_min INTEGER NOT NULL,
      estimated_max INTEGER NOT NULL,
      approved_work_charge INTEGER NOT NULL DEFAULT 0,
      materials_charge INTEGER NOT NULL DEFAULT 0,
      gst_amount INTEGER NOT NULL DEFAULT 0,
      discount_amount INTEGER NOT NULL DEFAULT 0,
      tip_amount INTEGER NOT NULL DEFAULT 0,
      cancellation_fee INTEGER NOT NULL DEFAULT 0,
      total_amount INTEGER NOT NULL,
      commission_pct REAL NOT NULL DEFAULT 15.0,
      commission_amount INTEGER NOT NULL DEFAULT 0,
      payment_method TEXT NOT NULL DEFAULT 'upi',
      payment_status TEXT NOT NULL DEFAULT 'pending',
      coupon_code TEXT,
      warranty_expires_at TEXT,
      warranty_claimed INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_bookings_cust ON bookings(customer_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_bookings_worker ON bookings(worker_id, status);

    CREATE TABLE IF NOT EXISTS booking_photos (
      id TEXT PRIMARY KEY,
      booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
      photo_url TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS booking_status_history (
      id TEXT PRIMARY KEY,
      booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
      from_status TEXT,
      to_status TEXT NOT NULL,
      actor_id TEXT REFERENCES users(id),
      note TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS quotes_extra_charges (
      id TEXT PRIMARY KEY,
      booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
      worker_id TEXT NOT NULL REFERENCES users(id),
      work_charge INTEGER NOT NULL DEFAULT 0,
      materials_charge INTEGER NOT NULL DEFAULT 0,
      materials_note TEXT,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      responded_at TEXT
    );

    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
      customer_id TEXT NOT NULL REFERENCES users(id),
      method TEXT NOT NULL,
      amount INTEGER NOT NULL,
      razorpay_order_id TEXT,
      razorpay_payment_id TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS worker_wallets (
      worker_id TEXT PRIMARY KEY REFERENCES worker_profiles(user_id) ON DELETE CASCADE,
      total_earned INTEGER NOT NULL DEFAULT 0,
      cash_collected INTEGER NOT NULL DEFAULT 0,
      commission_owed INTEGER NOT NULL DEFAULT 0,
      pending_payout INTEGER NOT NULL DEFAULT 0,
      paid_out_total INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS payouts (
      id TEXT PRIMARY KEY,
      worker_id TEXT NOT NULL REFERENCES worker_profiles(user_id) ON DELETE CASCADE,
      amount INTEGER NOT NULL,
      upi_or_bank TEXT NOT NULL,
      reference_no TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      paid_at TEXT
    );

    CREATE TABLE IF NOT EXISTS reviews (
      id TEXT PRIMARY KEY,
      booking_id TEXT UNIQUE NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
      customer_id TEXT NOT NULL REFERENCES users(id),
      worker_id TEXT NOT NULL REFERENCES users(id),
      rating INTEGER NOT NULL,
      tags TEXT NOT NULL DEFAULT '[]',
      comment TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS favorites (
      id TEXT PRIMARY KEY,
      customer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      worker_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(customer_id, worker_id)
    );

    CREATE TABLE IF NOT EXISTS complaints (
      id TEXT PRIMARY KEY,
      booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
      raised_by TEXT NOT NULL REFERENCES users(id),
      subject TEXT NOT NULL,
      description TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      resolution_note TEXT,
      refund_amount INTEGER NOT NULL DEFAULT 0,
      assigned_admin_id TEXT REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'info',
      link TEXT,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS coupons (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      discount_type TEXT NOT NULL DEFAULT 'flat',
      discount_value INTEGER NOT NULL,
      max_discount INTEGER NOT NULL DEFAULT 150,
      min_order INTEGER NOT NULL DEFAULT 199,
      is_active INTEGER NOT NULL DEFAULT 1,
      expires_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS referrals (
      id TEXT PRIMARY KEY,
      referrer_id TEXT NOT NULL REFERENCES users(id),
      referee_id TEXT NOT NULL REFERENCES users(id),
      reward_amount INTEGER NOT NULL DEFAULT 100,
      status TEXT NOT NULL DEFAULT 'credited',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS worker_location_logs (
      id TEXT PRIMARY KEY,
      worker_id TEXT NOT NULL REFERENCES worker_profiles(user_id) ON DELETE CASCADE,
      booking_id TEXT REFERENCES bookings(id),
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      recorded_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS booking_messages (
      id TEXT PRIMARY KEY,
      booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
      sender_id TEXT NOT NULL REFERENCES users(id),
      sender_name TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subscription_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      admin_id TEXT NOT NULL REFERENCES users(id),
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      details TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
}
