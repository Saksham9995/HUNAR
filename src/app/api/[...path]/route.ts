import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { errorJson } from "../../../server/supabase-api/helpers";
import { handleAuthRoutes, handleFiles, handleHealth } from "../../../server/supabase-api/auth-routes";
import { handlePublicRoutes } from "../../../server/supabase-api/public-routes";
import { handleWorkerRoutes } from "../../../server/supabase-api/worker-routes";
import { handleBookingAndUserRoutes } from "../../../server/supabase-api/booking-routes";
import { handleAdminRoutes } from "../../../server/supabase-api/admin-routes";

export const dynamic = "force-dynamic";

async function dispatch(req: NextRequest, segments: string[]): Promise<NextResponse> {
  const method = req.method.toUpperCase();
  const fullPath = segments.join("/");
  const [prefix, ...restParts] = segments;
  const rest = restParts.join("/");

  try {
    if (prefix === "health" && method === "GET") {
      return await handleHealth();
    }

    if (prefix === "files" && method === "GET") {
      return await handleFiles(req);
    }

    if (prefix === "auth") {
      const res = await handleAuthRoutes(req, method, rest);
      if (res) return res;
    }

    if (prefix === "worker") {
      const res = await handleWorkerRoutes(req, method, rest);
      if (res) return res;
    }

    if (prefix === "admin") {
      const res = await handleAdminRoutes(req, method, rest);
      if (res) return res;
    }

    const pubRes = await handlePublicRoutes(req, method, fullPath);
    if (pubRes) return pubRes;

    const bookRes = await handleBookingAndUserRoutes(req, method, fullPath);
    if (bookRes) return bookRes;

    return errorJson(`API route not found: ${method} /api/${fullPath}`, 404);
  } catch (err) {
    console.error(`[API /api/${fullPath}]`, err);
    return errorJson((err as Error).message || "Internal server error", 500);
  }
}

type RouteContext = { params: Promise<{ path: string[] }> };

export async function GET(req: NextRequest, ctx: RouteContext) {
  const { path } = await ctx.params;
  return dispatch(req, path);
}

export async function POST(req: NextRequest, ctx: RouteContext) {
  const { path } = await ctx.params;
  return dispatch(req, path);
}

export async function PATCH(req: NextRequest, ctx: RouteContext) {
  const { path } = await ctx.params;
  return dispatch(req, path);
}

export async function PUT(req: NextRequest, ctx: RouteContext) {
  const { path } = await ctx.params;
  return dispatch(req, path);
}

export async function DELETE(req: NextRequest, ctx: RouteContext) {
  const { path } = await ctx.params;
  return dispatch(req, path);
}
