import { type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/proxy";

// Renamed from `middleware` per Next.js 16 (the `middleware` file
// convention is deprecated in favor of `proxy`).
export async function proxy(request: NextRequest) {
  return updateSession(request);
}

// Skipped: static files, and the handful of files a phone fetches to run
// this as an app — the worker, its offline page, the manifest, and the
// Digital Asset Links file Google checks before the Android app may open
// the site full-screen. None of them read a session, and the video files
// would otherwise refresh one for every chunk a player asks for.
export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|sw\\.js|offline\\.html|manifest\\.webmanifest|\\.well-known/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|mp4)$).*)",
  ],
};
