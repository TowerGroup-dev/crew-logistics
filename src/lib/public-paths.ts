/** Sign-in, auth, and the Power BI feed (that feed checks its own key). */
export function isPublicCrewPath(pathname: string) {
  return (
    pathname === "/sign-in" ||
    pathname.startsWith("/api/auth/") ||
    pathname.startsWith("/api/briefing/cron") ||
    pathname.startsWith("/api/powerbi") ||
    pathname === "/icon" ||
    pathname.startsWith("/icon/") ||
    pathname === "/favicon.ico"
  )
}
