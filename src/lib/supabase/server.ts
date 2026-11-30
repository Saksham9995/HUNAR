import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let adminClient: SupabaseClient | null = null;

function getUrl(): string | undefined {
  return process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
}

function getPublicKey(): string | undefined {
  return (
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  );
}

function getSecretKey(): string | undefined {
  return process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
}

export function isSupabaseConfigured(): boolean {
  const url = getUrl();
  const pub = getPublicKey();
  const sec = getSecretKey();
  return Boolean(
    url &&
      pub &&
      sec &&
      !pub.startsWith("paste_") &&
      !sec.startsWith("paste_")
  );
}

/**
 * Server-side Supabase Admin client (bypasses RLS for trusted backend API operations).
 * Returns null if Supabase env vars are not yet configured in .env.local.
 */
export function getSupabaseAdmin(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  if (adminClient) return adminClient;

  adminClient = createClient(getUrl()!, getSecretKey()!, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
  return adminClient;
}

/**
 * Verifies live Supabase connectivity by querying the categories table.
 */
export async function checkSupabaseConnection(): Promise<{
  connected: boolean;
  error?: string;
}> {
  const client = getSupabaseAdmin();
  if (!client) {
    return {
      connected: false,
      error:
        "Supabase keys missing in .env.local (NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, SUPABASE_SERVICE_ROLE_KEY)",
    };
  }
  const { error } = await client.from("categories").select("id").limit(1);
  if (error) {
    return { connected: false, error: error.message };
  }
  return { connected: true };
}
