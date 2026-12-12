// Shared request checks for the API routes.
// - JSON content type required: a plain HTML form or no-cors fetch from another
//   website can't send it without a CORS preflight, which this server never approves.
// - If the browser sends an Origin, it must be this server's own.
// - Optional shared token (AGENCY_TOKEN) for callers that aren't the studio page
//   (hooks, scripts); same-origin browser requests from the page are exempt.
export function guard(req: Request): Response | null {
  if (req.method !== 'GET' && !(req.headers.get('content-type') || '').includes('application/json')) {
    return deny(415, 'content-type must be application/json');
  }
  const origin = req.headers.get('origin');
  let sameOrigin = false;
  if (origin) {
    try {
      sameOrigin = new URL(origin).host === req.headers.get('host');
    } catch {}
    if (!sameOrigin) return deny(403, 'cross-origin request refused');
  }
  const token = process.env.AGENCY_TOKEN;
  if (token && !sameOrigin && req.headers.get('x-agency-token') !== token) return deny(401, 'unauthorized');
  return null;
}

const deny = (status: number, error: string) => Response.json({ ok: false, error }, { status });
