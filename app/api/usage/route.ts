import { getUsage } from '@/lib/usage';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// GET /api/usage            -> { available, fiveHour?, sevenDay?, fetchedAt, error? }  (cached ~60s)
// GET /api/usage?refresh=1  -> force a fresh read (at most once per ~10s)
export async function GET(req: Request) {
  const force = new URL(req.url).searchParams.get('refresh') === '1';
  return Response.json(await getUsage(force));
}
