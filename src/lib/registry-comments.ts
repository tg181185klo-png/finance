import { mkdir, readFile, writeFile } from "fs/promises";
import path from "path";
import { head, put, type PutCommandOptions } from "@vercel/blob";
import { env } from "./env";

const BLOB_PATH = "fin-dashboard/registry-comments.json";
const FILE_PATH = path.join(process.cwd(), "data", "registry-comments.json");

export type CommentMap = Record<string, string>;

let chain: Promise<void> = Promise.resolve();

function lock<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function blobOptions(): PutCommandOptions | null {
  const base: PutCommandOptions = {
    access: "public",
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: "application/json",
  };
  if (env.blobToken) return { ...base, token: env.blobToken };
  if (process.env.VERCEL && (process.env.VERCEL_OIDC_TOKEN || process.env.BLOB_STORE_ID)) return base;
  return null;
}

function isMap(data: unknown): data is CommentMap {
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  return Object.values(data as Record<string, unknown>).every((v) => typeof v === "string");
}

async function readBlob(): Promise<CommentMap | null> {
  const options = blobOptions();
  if (!options) return null;
  try {
    const meta = await head(BLOB_PATH, options.token ? { token: options.token } : {});
    const res = await fetch(`${meta.url}?t=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) return null;
    const data = (await res.json()) as unknown;
    return isMap(data) ? data : {};
  } catch {
    return null;
  }
}

async function readFileMap(): Promise<CommentMap> {
  try {
    const raw = await readFile(FILE_PATH, "utf8");
    const data = JSON.parse(raw) as unknown;
    return isMap(data) ? data : {};
  } catch {
    return {};
  }
}

async function persist(next: CommentMap) {
  const body = JSON.stringify(next);
  const options = blobOptions();
  let blobOk = false;
  if (options) {
    try {
      await put(BLOB_PATH, body, options);
      blobOk = true;
    } catch (err) {
      if (process.env.VERCEL) {
        const msg = err instanceof Error ? err.message : "შენახვა ვერ მოხერხდა";
        throw new Error(msg);
      }
    }
  }
  try {
    await mkdir(path.dirname(FILE_PATH), { recursive: true });
    await writeFile(FILE_PATH, body, "utf8");
  } catch (err) {
    if (!blobOk) {
      const msg = err instanceof Error ? err.message : "შენახვა ვერ მოხერხდა";
      throw new Error(msg);
    }
  }
}

export function readComments(): Promise<CommentMap> {
  return lock(async () => (await readBlob()) ?? readFileMap());
}

export function writeComment(id: string, comment: string): Promise<void> {
  return lock(async () => {
    const current = (await readBlob()) ?? (await readFileMap());
    const next = { ...current };
    if (comment.trim()) next[id] = comment;
    else delete next[id];
    await persist(next);
  });
}
