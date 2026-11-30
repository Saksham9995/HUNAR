import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let browserClient: SupabaseClient | null = null;

function getPublicUrl(): string | undefined {
  return process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
}

function getPublicKey(): string | undefined {
  return (
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  );
}

export function isSupabasePublicConfigured(): boolean {
  const url = getPublicUrl();
  const key = getPublicKey();
  return Boolean(url && key && !key.startsWith("paste_"));
}

export function getSupabaseBrowserClient(): SupabaseClient | null {
  if (!isSupabasePublicConfigured()) return null;
  if (browserClient) return browserClient;
  browserClient = createClient(getPublicUrl()!, getPublicKey()!);
  return browserClient;
}
