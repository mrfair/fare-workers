// worker/src/auth.ts
export type Authed = { userId: string | null };

export async function requireAuth(req: Request, env: { SKIP_AUTH?: string; GOOGLE_CLIENT_ID?: string }): Promise<Authed> {
  const skip = String(env.SKIP_AUTH || "").toLowerCase() === "true";
  if (skip) return { userId: null };

  const auth = req.headers.get("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : null;
  if (!token) throw new Response("Unauthorized", { status: 401 });

  // TODO: verify Google ID token against GOOGLE_CLIENT_ID
  return { userId: "google-sub-placeholder" };
}
