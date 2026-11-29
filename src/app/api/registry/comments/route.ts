import { NextRequest, NextResponse } from "next/server";
import { readComments, writeComment } from "@/lib/registry-comments";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    const comments = await readComments();
    return NextResponse.json({ comments });
  } catch (err) {
    const message = err instanceof Error ? err.message : "კომენტარები ვერ ჩაიტვირთა";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const body = (await req.json()) as { id?: unknown; comment?: unknown };
    const id = typeof body.id === "string" ? body.id.trim() : "";
    const comment = typeof body.comment === "string" ? body.comment : "";
    if (!id || id.length > 64) {
      return NextResponse.json({ error: "არასწორი ჩანაწერი" }, { status: 400 });
    }
    if (comment.length > 4000) {
      return NextResponse.json({ error: "კომენტარი ძალიან გრძელია" }, { status: 400 });
    }
    await writeComment(id, comment);
    return NextResponse.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "კომენტარი ვერ შეინახა";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
