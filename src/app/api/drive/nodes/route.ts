import { NextRequest, NextResponse } from 'next/server';
import { requireDriveTreeSession, lookUpNodes, LOOK_UP_MAX } from '@/lib/driveTreeServer';

export const dynamic = 'force-dynamic';

/**
 * Drive tree card: `?ids=a,b,c` returns those nodes with their folder paths,
 * so "Show only items with a setting" can show every one wherever it sits.
 * Gated like the children route.
 */
export async function GET(request: NextRequest) {
  const session = await requireDriveTreeSession();
  if (session instanceof NextResponse) return session;
  const ids = [...new Set((request.nextUrl.searchParams.get('ids') ?? '').split(',').filter(Boolean))];
  if (ids.length > LOOK_UP_MAX) return NextResponse.json({ error: `At most ${LOOK_UP_MAX} ids` }, { status: 400 });
  return NextResponse.json(await lookUpNodes(session, ids));
}
