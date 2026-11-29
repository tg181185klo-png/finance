import { readFile } from "fs/promises";
import path from "path";
import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const PART = 2500;

type RegistryFile = { columns: string[]; rows: string[][] };

let cached: RegistryFile | null = null;

async function load(): Promise<RegistryFile> {
  if (cached) return cached;
  const raw = await readFile(path.join(process.cwd(), "data", "business-registry.json"), "utf8");
  const data = JSON.parse(raw) as RegistryFile;
  if (!Array.isArray(data.columns) || !Array.isArray(data.rows)) {
    throw new Error("რეესტრის ფაილი დაზიანებულია");
  }
  cached = data;
  return data;
}

export async function GET(req: NextRequest) {
  try {
    const data = await load();
    const partParam = req.nextUrl.searchParams.get("part");
    if (partParam == null) {
      return NextResponse.json({
        columns: data.columns,
        total: data.rows.length,
        partSize: PART,
      });
    }
    const part = Number(partParam);
    if (!Number.isInteger(part) || part < 0) {
      return NextResponse.json({ error: "არასწორი ნაწილი" }, { status: 400 });
    }
    const start = part * PART;
    return NextResponse.json({
      rows: start >= data.rows.length ? [] : data.rows.slice(start, start + PART),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "რეესტრი ვერ ჩაიტვირთა";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
