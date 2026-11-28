import { NextResponse } from "next/server";
import { requireAuth, AuthError } from "@/lib/auth/session";
import { readAdvisorTelemetry } from "@/lib/ai/advisorTelemetry";
export const dynamic = "force-dynamic";
export async function GET() {
  const headers = {"Cache-Control":"no-store"};
  try {
    const session = await requireAuth();
    if(session.userId!==process.env.ZT_OWNER_USER_ID?.trim() || session.provider!=="metatrader" ||
      session.accountType!=="demo" || session.tradingMode!=="demo" || !session.loginid ||
      session.loginid!==process.env.MT5_LOGIN?.trim()) return NextResponse.json({error:"Select verified owner demo account"},{status:403,headers});
    return NextResponse.json({snapshot:await readAdvisorTelemetry(session.userId,session.loginid)},{headers});
  } catch(error) {
    return NextResponse.json({error:"Advisor status unavailable"},{status:error instanceof AuthError?error.statusCode:503,headers});
  }
}
