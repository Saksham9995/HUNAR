import crypto from "node:crypto";
import { getDb } from "./db";
import { hashPassword } from "./auth";

interface CategorySeed {
  slug: string;
  name_en: string;
  name_hi: string;
  icon: string;
  desc_en: string;
  desc_hi: string;
  commission_pct: number;
  subs: Array<{
    slug: string;
    name_en: string;
    name_hi: string;
    visit_charge: number;
    min_estimate: number;
    max_estimate: number;
  }>;
}

const CATEGORIES: CategorySeed[] = [
  {
    slug: "plumber",
    name_en: "Plumber",
    name_hi: "प्लंबर",
    icon: "Wrench",
    desc_en: "Tap leaks, pipe repairs, blocked drains & bathroom fittings",
    desc_hi: "नल लीक, पाइप मरम्मत, जाम नाली और बाथरूम फिटिंग",
    commission_pct: 15,
    subs: [
      { slug: "tap-leak", name_en: "Tap / Mixer Leak Repair", name_hi: "नल / मिक्सर लीक मरम्मत", visit_charge: 99, min_estimate: 149, max_estimate: 399 },
      { slug: "pipe-leakage", name_en: "Pipe Leakage & Joint Fix", name_hi: "पाइप लीकेज मरम्मत", visit_charge: 99, min_estimate: 249, max_estimate: 799 },
      { slug: "blocked-drain", name_en: "Blocked Sink / Drain Unclog", name_hi: "जाम सिंक / नाली खोलना", visit_charge: 99, min_estimate: 299, max_estimate: 699 },
      { slug: "bathroom-fitting", name_en: "Bathroom Fitting / Jet Spray", name_hi: "बाथरूम फिटिंग / जेट स्प्रे", visit_charge: 99, min_estimate: 199, max_estimate: 549 },
    ],
  },
  {
    slug: "electrician",
    name_en: "Electrician",
    name_hi: "इलेक्ट्रीशियन",
    icon: "Zap",
    desc_en: "Fans, switches, MCB trips, wiring & inverter setup",
    desc_hi: "पंखा, स्विच, MCB ट्रिप, वायरिंग और इन्वर्टर सेटअप",
    commission_pct: 15,
    subs: [
      { slug: "fan-light", name_en: "Fan / Light Installation", name_hi: "पंखा / लाइट लगाना", visit_charge: 99, min_estimate: 149, max_estimate: 449 },
      { slug: "mcb-fuse", name_en: "MCB / Fuse Trip Diagnosis", name_hi: "MCB / फ्यूज़ ट्रिप जांच", visit_charge: 99, min_estimate: 199, max_estimate: 599 },
      { slug: "socket-switch", name_en: "Switchboard / Socket Repair", name_hi: "स्विचबोर्ड / सॉकेट मरम्मत", visit_charge: 99, min_estimate: 149, max_estimate: 399 },
      { slug: "inverter-wiring", name_en: "Inverter / Stabilizer Setup", name_hi: "इन्वर्टर / स्टेबलाइज़र सेटअप", visit_charge: 129, min_estimate: 349, max_estimate: 899 },
    ],
  },
  {
    slug: "carpenter",
    name_en: "Carpenter / Wooden Work",
    name_hi: "बढ़ई / लकड़ी का काम",
    icon: "Hammer",
    desc_en: "Door locks, hinges, wardrobe fixes & furniture assembly",
    desc_hi: "दरवाज़े का ताला, कब्ज़ा, अलमारी मरम्मत और फर्नीचर",
    commission_pct: 15,
    subs: [
      { slug: "door-lock", name_en: "Door Lock / Hinge Repair", name_hi: "दरवाज़ा ताला / कब्ज़ा", visit_charge: 99, min_estimate: 199, max_estimate: 499 },
      { slug: "wardrobe-fix", name_en: "Cupboard / Drawer Channel Fix", name_hi: "अलमारी / दराज चैनल", visit_charge: 99, min_estimate: 249, max_estimate: 699 },
      { slug: "furniture-assembly", name_en: "Bed / Table Assembly", name_hi: "बेड / टेबल असेंबली", visit_charge: 129, min_estimate: 349, max_estimate: 999 },
      { slug: "curtain-rod", name_en: "Curtain Rod & Drill Mount", name_hi: "पर्दे की रॉड और ड्रिलिंग", visit_charge: 99, min_estimate: 199, max_estimate: 499 },
    ],
  },
  {
    slug: "cook",
    name_en: "Cook / Home Chef",
    name_hi: "कुक / रसोइया",
    icon: "ChefHat",
    desc_en: "Hygienic home-style meals, trial cooks & small gatherings",
    desc_hi: "घर जैसा ताज़ा खाना, ट्रायल कुक और छोटे कार्यक्रम",
    commission_pct: 12,
    subs: [
      { slug: "single-meal", name_en: "One-Time Home Meal (Up to 4 ppl)", name_hi: "एक समय का घर का खाना", visit_charge: 99, min_estimate: 299, max_estimate: 599 },
      { slug: "weekly-trial", name_en: "3-Day Trial Cook Booking", name_hi: "3 दिन ट्रायल कुक बुकिंग", visit_charge: 149, min_estimate: 799, max_estimate: 1499 },
      { slug: "party-chef", name_en: "House Party Chef (6–12 guests)", name_hi: "हाउस पार्टी शेफ", visit_charge: 199, min_estimate: 999, max_estimate: 2499 },
      { slug: "tiffin-prep", name_en: "Weekly Meal Prep Assistance", name_hi: "साप्ताहिक मील प्रेप", visit_charge: 99, min_estimate: 399, max_estimate: 799 },
    ],
  },
  {
    slug: "cleaning",
    name_en: "Maid / Cleaning",
    name_hi: "सफाई / मेड सेवा",
    icon: "Sparkles",
    desc_en: "Bathroom, kitchen, sofa & full apartment cleaning",
    desc_hi: "बाथरूम, किचन, सोफा और पूरे घर की सफाई",
    commission_pct: 15,
    subs: [
      { slug: "bathroom-clean", name_en: "Bathroom Deep Cleaning", name_hi: "बाथरूम डीप क्लीनिंग", visit_charge: 99, min_estimate: 349, max_estimate: 699 },
      { slug: "kitchen-clean", name_en: "Kitchen Degrease & Clean", name_hi: "किचन डीप क्लीनिंग", visit_charge: 99, min_estimate: 499, max_estimate: 1199 },
      { slug: "bhk-clean", name_en: "Full 2BHK Apartment Clean", name_hi: "पूरे 2BHK घर की सफाई", visit_charge: 149, min_estimate: 999, max_estimate: 2199 },
      { slug: "sofa-clean", name_en: "Sofa & Mattress Shampooing", name_hi: "सोफा और गद्दे की सफाई", visit_charge: 99, min_estimate: 499, max_estimate: 1299 },
    ],
  },
  {
    slug: "ac-repair",
    name_en: "AC Repair",
    name_hi: "एसी रिपेयर",
    icon: "Wind",
    desc_en: "Foam-jet AC service, gas top-up & cooling diagnosis",
    desc_hi: "फोम-जेट एसी सर्विस, गैस रिफिल और कूलिंग जांच",
    commission_pct: 15,
    subs: [
      { slug: "foam-jet", name_en: "Split/Window AC Foam Jet Service", name_hi: "एसी फोम जेट सर्विस", visit_charge: 149, min_estimate: 499, max_estimate: 799 },
      { slug: "gas-refill", name_en: "AC Gas Refill & Leak Check", name_hi: "एसी गैस रिफिल और जांच", visit_charge: 149, min_estimate: 1499, max_estimate: 2799 },
      { slug: "not-cooling", name_en: "AC Not Cooling / Water Drip", name_hi: "एसी कूलिंग या पानी टपकना", visit_charge: 149, min_estimate: 349, max_estimate: 999 },
      { slug: "ac-install", name_en: "AC Installation / Uninstallation", name_hi: "एसी लगवाना / उतरवाना", visit_charge: 199, min_estimate: 699, max_estimate: 1599 },
    ],
  },
  {
    slug: "appliance-repair",
    name_en: "Appliance Repair",
    name_hi: "उपकरण मरम्मत",
    icon: "Tv",
    desc_en: "Washing machine, fridge, RO purifier, microwave & geyser",
    desc_hi: "वॉशिंग मशीन, फ्रिज, RO प्यूरीफायर, माइक्रोवेव और गीज़र",
    commission_pct: 15,
    subs: [
      { slug: "washing-machine", name_en: "Washing Machine Repair", name_hi: "वॉशिंग मशीन मरम्मत", visit_charge: 149, min_estimate: 349, max_estimate: 1199 },
      { slug: "fridge-fix", name_en: "Refrigerator Cooling Fix", name_hi: "फ्रिज कूलिंग मरम्मत", visit_charge: 149, min_estimate: 399, max_estimate: 1499 },
      { slug: "ro-service", name_en: "RO Water Purifier Filter Service", name_hi: "RO फिल्टर सर्विस", visit_charge: 129, min_estimate: 399, max_estimate: 1299 },
      { slug: "geyser-microwave", name_en: "Geyser / Microwave Repair", name_hi: "गीज़र / माइक्रोवेव मरम्मत", visit_charge: 129, min_estimate: 299, max_estimate: 899 },
    ],
  },
  {
    slug: "painter",
    name_en: "Painter",
    name_hi: "पेंटर",
    icon: "Paintbrush",
    desc_en: "Wall touch-ups, room repainting & damp waterproofing",
    desc_hi: "दीवार टच-अप, कमरा पेंटिंग और सीलन ट्रीटमेंट",
    commission_pct: 15,
    subs: [
      { slug: "wall-touchup", name_en: "Wall Patch & Touch-Up", name_hi: "दीवार पैच और टच-अप", visit_charge: 99, min_estimate: 399, max_estimate: 1299 },
      { slug: "room-repaint", name_en: "Single Room Repainting", name_hi: "एक कमरे की पेंटिंग", visit_charge: 149, min_estimate: 1999, max_estimate: 4999 },
      { slug: "damp-proof", name_en: "Damp / Seepage Waterproof Coat", name_hi: "सीलन वॉटरप्रूफ कोट", visit_charge: 149, min_estimate: 899, max_estimate: 2999 },
      { slug: "wood-polish", name_en: "Door / Furniture Polish", name_hi: "दरवाज़ा / फर्नीचर पॉलिश", visit_charge: 129, min_estimate: 699, max_estimate: 1999 },
    ],
  },
  {
    slug: "pest-control",
    name_en: "Pest Control",
    name_hi: "पेस्ट कंट्रोल",
    icon: "ShieldAlert",
    desc_en: "Safe odourless cockroach gel, termite & bedbug control",
    desc_hi: "बिना गंध कॉकरोच जेल, दीमक और खटमल नियंत्रण",
    commission_pct: 15,
    subs: [
      { slug: "cockroach-gel", name_en: "Cockroach & Ant Gel Treatment", name_hi: "कॉकरोच और चींटी जेल", visit_charge: 99, min_estimate: 499, max_estimate: 999 },
      { slug: "termite-drill", name_en: "Termite Control Inspection & Spot", name_hi: "दीमक जांच और उपचार", visit_charge: 149, min_estimate: 1299, max_estimate: 3499 },
      { slug: "bedbug-spray", name_en: "Bedbug Complete Treatment", name_hi: "खटमल पूर्ण उपचार", visit_charge: 149, min_estimate: 999, max_estimate: 2499 },
      { slug: "general-pest", name_en: "Full Home Mosquito & Pest Shield", name_hi: "पूरे घर की पेस्ट सुरक्षा", visit_charge: 129, min_estimate: 699, max_estimate: 1599 },
    ],
  },
];

// Gurugram / Delhi NCR neighborhoods around Cyber City (28.4946, 77.0888)
const GURUGRAM_AREAS = [
  { name: "DLF Phase 3", lat: 28.4946, lng: 77.0888 },
  { name: "DLF Phase 2", lat: 28.4865, lng: 77.0872 },
  { name: "Cyber City", lat: 28.4950, lng: 77.0895 },
  { name: "Sushant Lok 1", lat: 28.4638, lng: 77.0785 },
  { name: "Sector 29", lat: 28.4682, lng: 77.0631 },
  { name: "Sector 14", lat: 28.4721, lng: 77.0439 },
  { name: "Sector 45", lat: 28.4479, lng: 77.0695 },
  { name: "MG Road", lat: 28.4801, lng: 77.0797 },
  { name: "Udyog Vihar", lat: 28.5015, lng: 77.0802 },
  { name: "Golf Course Road", lat: 28.4589, lng: 77.0981 },
];

const WORKER_SEEDS = [
  { name: "Ramesh Kumar", phone: "+919988776655", skills: ["plumber", "electrician"], exp: 7, rating: 4.9, jobs: 214, police: 1, duty: 1, ver: "approved", areaIdx: 0 },
  { name: "Suresh Yadav", phone: "+919988776601", skills: ["plumber"], exp: 5, rating: 4.7, jobs: 142, police: 1, duty: 1, ver: "approved", areaIdx: 1 },
  { name: "Manoj Sharma", phone: "+919988776602", skills: ["electrician"], exp: 6, rating: 4.8, jobs: 189, police: 1, duty: 1, ver: "approved", areaIdx: 2 },
  { name: "Vikram Singh", phone: "+919988776603", skills: ["carpenter"], exp: 8, rating: 4.9, jobs: 165, police: 1, duty: 1, ver: "approved", areaIdx: 3 },
  { name: "Sunita Devi", phone: "+919988776604", skills: ["cook"], exp: 9, rating: 4.95, jobs: 310, police: 1, duty: 1, ver: "approved", areaIdx: 0 },
  { name: "Kavita Chauhan", phone: "+919988776605", skills: ["cleaning"], exp: 4, rating: 4.6, jobs: 98, police: 1, duty: 1, ver: "approved", areaIdx: 4 },
  { name: "Imran Khan", phone: "+919988776606", skills: ["ac-repair", "appliance-repair"], exp: 6, rating: 4.85, jobs: 176, police: 1, duty: 1, ver: "approved", areaIdx: 1 },
  { name: "Deepak Verma", phone: "+919988776607", skills: ["painter"], exp: 7, rating: 4.7, jobs: 120, police: 0, duty: 1, ver: "approved", areaIdx: 5 },
  { name: "Rajesh Gupta", phone: "+919988776608", skills: ["pest-control"], exp: 5, rating: 4.75, jobs: 134, police: 1, duty: 1, ver: "approved", areaIdx: 6 },
  { name: "Anil Tiwari", phone: "+919988776609", skills: ["plumber", "carpenter"], exp: 4, rating: 4.5, jobs: 74, police: 0, duty: 1, ver: "approved", areaIdx: 7 },
  { name: "Prakash Negi", phone: "+919988776610", skills: ["electrician", "ac-repair"], exp: 6, rating: 4.8, jobs: 158, police: 1, duty: 1, ver: "approved", areaIdx: 8 },
  { name: "Rekha Kumari", phone: "+919988776611", skills: ["cook", "cleaning"], exp: 6, rating: 4.88, jobs: 221, police: 1, duty: 1, ver: "approved", areaIdx: 9 },
  { name: "Harish Rawat", phone: "+919988776612", skills: ["carpenter"], exp: 10, rating: 4.92, jobs: 260, police: 1, duty: 1, ver: "approved", areaIdx: 0 },
  { name: "Sanjay Bisht", phone: "+919988776613", skills: ["appliance-repair"], exp: 5, rating: 4.65, jobs: 112, police: 1, duty: 1, ver: "approved", areaIdx: 2 },
  { name: "Farhan Ali", phone: "+919988776614", skills: ["ac-repair"], exp: 4, rating: 4.6, jobs: 87, police: 0, duty: 1, ver: "approved", areaIdx: 3 },
  { name: "Mahesh Pal", phone: "+919988776615", skills: ["plumber"], exp: 3, rating: 4.4, jobs: 53, police: 0, duty: 1, ver: "approved", areaIdx: 4 },
  { name: "Pooja Saini", phone: "+919988776616", skills: ["cleaning"], exp: 3, rating: 4.72, jobs: 91, police: 1, duty: 1, ver: "approved", areaIdx: 1 },
  { name: "Nitin Joshi", phone: "+919988776617", skills: ["electrician"], exp: 8, rating: 4.9, jobs: 205, police: 1, duty: 0, ver: "approved", areaIdx: 5 },
  { name: "Arvind Maurya", phone: "+919988776618", skills: ["painter"], exp: 5, rating: 4.55, jobs: 64, police: 0, duty: 1, ver: "approved", areaIdx: 6 },
  { name: "Kamlesh Patel", phone: "+919988776619", skills: ["pest-control"], exp: 6, rating: 4.82, jobs: 149, police: 1, duty: 1, ver: "approved", areaIdx: 7 },
  { name: "Dinesh Solanki", phone: "+919988776620", skills: ["appliance-repair", "electrician"], exp: 7, rating: 4.78, jobs: 168, police: 1, duty: 1, ver: "approved", areaIdx: 8 },
  { name: "Geeta Rawat", phone: "+919988776621", skills: ["cook"], exp: 5, rating: 4.8, jobs: 115, police: 1, duty: 0, ver: "approved", areaIdx: 9 },
  // 3 workers pending admin verification for the Verification Queue
  { name: "Rohit Kashyap", phone: "+919988776622", skills: ["plumber"], exp: 3, rating: 5.0, jobs: 0, police: 0, duty: 0, ver: "pending", areaIdx: 0 },
  { name: "Ajay Bansal", phone: "+919988776623", skills: ["electrician", "ac-repair"], exp: 4, rating: 5.0, jobs: 0, police: 1, duty: 0, ver: "pending", areaIdx: 2 },
  { name: "Meena Thakur", phone: "+919988776624", skills: ["cook", "cleaning"], exp: 6, rating: 5.0, jobs: 0, police: 0, duty: 0, ver: "pending", areaIdx: 3 },
];

const CUSTOMER_SEEDS = [
  { name: "Aarav Mehta", phone: "+919876543210", email: "aarav@example.com", areaIdx: 0 },
  { name: "Priya Nair", phone: "+919876543211", email: "priya@example.com", areaIdx: 1 },
  { name: "Rohan Deshmukh", phone: "+919876543212", email: "rohan@example.com", areaIdx: 2 },
  { name: "Sneha Iyer", phone: "+919876543213", email: "sneha@example.com", areaIdx: 3 },
  { name: "Karan Malhotra", phone: "+919876543214", email: "karan@example.com", areaIdx: 4 },
  { name: "Ananya Chatterjee", phone: "+919876543215", email: "ananya@example.com", areaIdx: 5 },
  { name: "Vikash Choudhary", phone: "+919876543216", email: "vikash@example.com", areaIdx: 6 },
  { name: "Divya Krishnan", phone: "+919876543217", email: "divya@example.com", areaIdx: 7 },
  { name: "Siddharth Rao", phone: "+919876543218", email: "siddharth@example.com", areaIdx: 8 },
  { name: "Neha Kapoor", phone: "+919876543219", email: "neha@example.com", areaIdx: 9 },
];

export function seedIfEmpty(force = false): { seeded: boolean; message: string } {
  const db = getDb();
  const existing = db.prepare("SELECT COUNT(*) as cnt FROM categories").get() as { cnt: number };
  if (existing.cnt > 0 && !force) {
    return { seeded: false, message: "Database already seeded" };
  }

  db.exec("BEGIN");
  try {
    if (force) {
      const tables = [
        "audit_logs", "push_subscriptions", "booking_messages", "worker_location_logs",
        "referrals", "coupons", "notifications", "complaints", "favorites", "reviews",
        "payouts", "worker_wallets", "payments", "quotes_extra_charges",
        "booking_status_history", "booking_photos", "bookings", "addresses",
        "worker_skills", "sub_services", "categories", "worker_documents",
        "worker_profiles", "customer_profiles", "users",
      ];
      for (const t of tables) db.exec(`DELETE FROM ${t}`);
    }

    // 1. Admin Account
    const adminId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO users (id, phone, email, password_hash, name, role, preferred_language, dpdp_consent_at)
       VALUES (?, ?, ?, ?, ?, 'admin', 'en', datetime('now'))`
    ).run(adminId, "+919000000001", "admin@hunar.in", hashPassword("HunarAdmin@2026"), "Hunar Operations Admin");

    // 2. Categories & Sub-services
    const catIdBySlug = new Map<string, string>();
    const subIdBySlug = new Map<string, { id: string; visit: number; min: number; max: number }>();

    CATEGORIES.forEach((cat, idx) => {
      const catId = crypto.randomUUID();
      catIdBySlug.set(cat.slug, catId);
      db.prepare(
        `INSERT INTO categories (id, slug, name_en, name_hi, icon, description_en, description_hi, commission_pct, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(catId, cat.slug, cat.name_en, cat.name_hi, cat.icon, cat.desc_en, cat.desc_hi, cat.commission_pct, idx + 1);

      for (const sub of cat.subs) {
        const subId = crypto.randomUUID();
        subIdBySlug.set(`${cat.slug}:${sub.slug}`, {
          id: subId,
          visit: sub.visit_charge,
          min: sub.min_estimate,
          max: sub.max_estimate,
        });
        db.prepare(
          `INSERT INTO sub_services (id, category_id, slug, name_en, name_hi, visit_charge, min_estimate, max_estimate, city)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Gurugram')`
        ).run(subId, catId, sub.slug, sub.name_en, sub.name_hi, sub.visit_charge, sub.min_estimate, sub.max_estimate);
      }
    });

    // 3. Demo Customers (10)
    const customerIds: string[] = [];
    CUSTOMER_SEEDS.forEach((c, idx) => {
      const uid = crypto.randomUUID();
      customerIds.push(uid);
      const area = GURUGRAM_AREAS[c.areaIdx];
      db.prepare(
        `INSERT INTO users (id, phone, email, name, role, can_act_as_worker, preferred_language, dpdp_consent_at)
         VALUES (?, ?, ?, ?, 'customer', ?, 'en', datetime('now'))`
      ).run(uid, c.phone, c.email, c.name, idx === 0 ? 1 : 0);

      db.prepare(
        `INSERT INTO customer_profiles (user_id, city, referral_code, wallet_credits)
         VALUES (?, 'Gurugram', ?, ?)`
      ).run(uid, `HUNAR${100 + idx}`, idx === 0 ? 150 : 50);

      db.prepare(
        `INSERT INTO addresses (id, user_id, label, full_address, landmark, floor_flat, city, lat, lng, is_default)
         VALUES (?, ?, 'Home', ?, ?, ?, 'Gurugram', ?, ?, 1)`
      ).run(
        crypto.randomUUID(),
        uid,
        `Tower B, ${area.name}, Gurugram, Haryana`,
        `Near ${area.name} Metro / Market`,
        `Flat ${301 + idx}, 3rd Floor`,
        area.lat,
        area.lng
      );
    });

    // 4. Demo Workers (25)
    const workerIds: string[] = [];
    WORKER_SEEDS.forEach((w, idx) => {
      const uid = crypto.randomUUID();
      workerIds.push(uid);
      const area = GURUGRAM_AREAS[w.areaIdx];
      const jitterLat = ((idx % 5) - 2) * 0.0025;
      const jitterLng = (((idx + 2) % 5) - 2) * 0.0025;
      const lat = area.lat + jitterLat;
      const lng = area.lng + jitterLng;

      db.prepare(
        `INSERT INTO users (id, phone, name, role, can_act_as_worker, preferred_language, dpdp_consent_at)
         VALUES (?, ?, ?, 'worker', 1, 'hi', datetime('now'))`
      ).run(uid, w.phone, w.name);

      const idleHoursAgo = (idx % 6) + 1;
      db.prepare(
        `INSERT INTO worker_profiles (
           user_id, age, city, area_name, languages_spoken, experience_years, bio,
           verification_status, is_police_verified, is_top_rated, is_on_duty,
           last_idle_since, base_lat, base_lng, current_lat, current_lng,
           service_radius_km, upi_id, bank_account_masked, rating_avg, jobs_completed, acceptance_rate
         ) VALUES (?, ?, 'Gurugram', ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', ?), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        uid,
        24 + (idx % 18),
        area.name,
        JSON.stringify(["Hindi", "English"]),
        w.exp,
        `Verified neighbourhood ${w.skills.join(" & ")} specialist serving ${area.name} and nearby sectors.`,
        w.ver,
        w.police,
        w.rating >= 4.8 && w.jobs >= 100 ? 1 : 0,
        w.duty,
        `-${idleHoursAgo} hours`,
        lat,
        lng,
        lat,
        lng,
        6.5,
        `${w.name.split(" ")[0].toLowerCase()}@okaxis`,
        `XXXX-XXXX-${1000 + idx}`,
        w.rating,
        w.jobs,
        92 + (idx % 8)
      );

      for (const s of w.skills) {
        const cid = catIdBySlug.get(s);
        if (cid) {
          db.prepare(`INSERT INTO worker_skills (id, worker_id, category_id) VALUES (?, ?, ?)`).run(
            crypto.randomUUID(),
            uid,
            cid
          );
        }
      }

      // Worker KYC placeholder documents
      for (const docType of ["aadhaar_front", "aadhaar_back", "live_selfie"]) {
        db.prepare(
          `INSERT INTO worker_documents (id, worker_id, doc_type, file_url, verified)
           VALUES (?, ?, ?, ?, ?)`
        ).run(crypto.randomUUID(), uid, docType, `/icons/icon.svg`, w.ver === "approved" ? 1 : 0);
      }

      // Wallet & sample payout
      const earned = w.jobs * 380;
      const paid = Math.round(earned * 0.85);
      db.prepare(
        `INSERT INTO worker_wallets (worker_id, total_earned, cash_collected, commission_owed, pending_payout, paid_out_total)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(uid, earned, Math.round(earned * 0.3), Math.round(earned * 0.045), earned - paid, paid);

      if (idx < 4 && w.ver === "approved") {
        db.prepare(
          `INSERT INTO payouts (id, worker_id, amount, upi_or_bank, reference_no, status, paid_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(
          crypto.randomUUID(),
          uid,
          idx === 0 ? 1450 : 2400,
          `${w.name.split(" ")[0].toLowerCase()}@okaxis`,
          idx === 0 ? null : `UTR${990100 + idx}`,
          idx === 0 ? "pending" : "paid",
          idx === 0 ? null : new Date().toISOString()
        );
      }
    });

    // 5. Coupons
    const coupons = [
      { code: "WELCOME50", type: "flat", val: 50, max: 50, min: 149 },
      { code: "HUNAR100", type: "flat", val: 100, max: 100, min: 399 },
      { code: "NEIGHBOUR20", type: "percent", val: 20, max: 150, min: 199 },
    ];
    for (const cp of coupons) {
      db.prepare(
        `INSERT INTO coupons (id, code, discount_type, discount_value, max_discount, min_order, is_active)
         VALUES (?, ?, ?, ?, ?, ?, 1)`
      ).run(crypto.randomUUID(), cp.code, cp.type, cp.val, cp.max, cp.min);
    }

    // 6. Sample Completed & Scheduled Bookings + Reviews + Favorite + Complaint
    const plumberCat = catIdBySlug.get("plumber")!;
    const tapSub = subIdBySlug.get("plumber:tap-leak")!;
    const elecCat = catIdBySlug.get("electrician")!;
    const fanSub = subIdBySlug.get("electrician:fan-light")!;
    const cookCat = catIdBySlug.get("cook")!;
    const mealSub = subIdBySlug.get("cook:single-meal")!;

    const completedBookingId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO bookings (
         id, booking_code, customer_id, worker_id, category_id, sub_service_id,
         address_snapshot, landmark, floor_flat, lat, lng, problem_description,
         booking_type, status, start_otp, visit_charge, estimated_min, estimated_max,
         approved_work_charge, materials_charge, gst_amount, discount_amount, tip_amount,
         total_amount, commission_pct, commission_amount, payment_method, payment_status,
         warranty_expires_at, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'now', 'completed', '4821', ?, ?, ?, 200, 80, 19, 0, 30, 428, 15, 45, 'upi', 'paid', datetime('now', '+28 days'), datetime('now', '-2 days'))`
    ).run(
      completedBookingId,
      "PDS-10421",
      customerIds[0],
      workerIds[0],
      plumberCat,
      tapSub.id,
      "Tower B, DLF Phase 3, Gurugram, Haryana",
      "Near DLF Phase 3 Metro",
      "Flat 301, 3rd Floor",
      28.4946,
      77.0888,
      "Kitchen sink mixer tap dripping continuously.",
      tapSub.visit,
      tapSub.min,
      tapSub.max
    );

    db.prepare(
      `INSERT INTO reviews (id, booking_id, customer_id, worker_id, rating, tags, comment)
       VALUES (?, ?, ?, ?, 5, ?, ?)`
    ).run(
      crypto.randomUUID(),
      completedBookingId,
      customerIds[0],
      workerIds[0],
      JSON.stringify(["Punctual", "Polite", "Clean work", "Fair price"]),
      "Arrived in 12 minutes and fixed the washer cleanly. Lifesaver since I just shifted to Gurugram!"
    );

    db.prepare(
      `INSERT INTO favorites (id, customer_id, worker_id) VALUES (?, ?, ?)`
    ).run(crypto.randomUUID(), customerIds[0], workerIds[0]);

    // Scheduled upcoming booking
    const schedBookingId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO bookings (
         id, booking_code, customer_id, worker_id, category_id, sub_service_id,
         address_snapshot, landmark, floor_flat, lat, lng, problem_description,
         booking_type, scheduled_at, status, start_otp, visit_charge, estimated_min, estimated_max,
         total_amount, commission_pct, payment_method, payment_status
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', datetime('now', '+1 day'), 'accepted', '7390', ?, ?, ?, ?, 15, 'cash', 'pending')`
    ).run(
      schedBookingId,
      "PDS-10422",
      customerIds[0],
      workerIds[2],
      elecCat,
      fanSub.id,
      "Tower B, DLF Phase 3, Gurugram, Haryana",
      "Near DLF Phase 3 Metro",
      "Flat 301, 3rd Floor",
      28.4946,
      77.0888,
      "Bedroom ceiling fan making humming noise and running slow.",
      fanSub.visit,
      fanSub.min,
      fanSub.max,
      fanSub.visit
    );

    // Extra sample completed booking for analytics richness
    const b3 = crypto.randomUUID();
    db.prepare(
      `INSERT INTO bookings (
         id, booking_code, customer_id, worker_id, category_id, sub_service_id,
         address_snapshot, lat, lng, problem_description, booking_type, status, start_otp,
         visit_charge, estimated_min, estimated_max, approved_work_charge, gst_amount,
         total_amount, commission_pct, commission_amount, payment_method, payment_status, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'now', 'completed', '1192', ?, ?, ?, 300, 20, 419, 12, 48, 'upi', 'paid', datetime('now', '-1 day'))`
    ).run(
      b3,
      "PDS-10423",
      customerIds[1],
      workerIds[4],
      cookCat,
      mealSub.id,
      "Sector 29, Gurugram",
      28.4682,
      77.0631,
      "Need home-cooked dal, roti, sabzi for 3 people.",
      mealSub.visit,
      mealSub.min,
      mealSub.max
    );

    // Sample complaint for Admin Disputes view
    db.prepare(
      `INSERT INTO complaints (id, booking_id, raised_by, subject, description, status)
       VALUES (?, ?, ?, ?, ?, 'open')`
    ).run(
      crypto.randomUUID(),
      b3,
      customerIds[1],
      "Cook arrived 20 mins late",
      "Food quality was great, but arrived 20 minutes after slot.",
    );

    // Welcome notification for primary demo customer & worker
    db.prepare(
      `INSERT INTO notifications (id, user_id, title, body, type, link)
       VALUES (?, ?, ?, ?, 'info', '/book')`
    ).run(
      crypto.randomUUID(),
      customerIds[0],
      "Welcome to Hunar, Aarav!",
      "Use code WELCOME50 to get ₹50 off your first neighbourhood service."
    );

    db.exec("COMMIT");
    return { seeded: true, message: "Seeded 9 categories, 36 sub-services, 25 workers, 10 customers, 1 admin, bookings & coupons." };
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

// Run standalone if executed via `npx tsx src/server/seed.ts`
if (require.main === module) {
  const force = process.argv.includes("--force");
  const res = seedIfEmpty(force);
  console.log(res.message);
}
