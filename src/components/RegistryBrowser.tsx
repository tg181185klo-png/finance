"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import Link from "next/link";
import ThemeToggle from "@/components/ThemeToggle";

const HIDDEN_KEY = "business-registry-hidden-columns";
const WIDTH_KEY = "business-registry-column-widths";
const ROW_H = 32;
const HEAD_H = 34;
const NO_COMMENTS: Record<string, string> = {};

type SortState = { col: number; dir: "asc" | "desc" } | null;
type Excluded = Record<number, Set<string>>;
type Widths = Record<string, number>;

function readHidden(): number[] {
  try {
    const raw = localStorage.getItem(HIDDEN_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((n): n is number => typeof n === "number");
  } catch {
    return [];
  }
}

function readWidths(): Widths {
  try {
    const raw = localStorage.getItem(WIDTH_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : {};
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Widths = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "number" && value >= 72 && value <= 520) out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}

function defaultWidth(label: string) {
  if (label.includes("მისამართ") || label.includes("დასახელ")) return 240;
  return Math.min(220, Math.max(120, label.length * 7 + 48));
}

function rowId(row: string[], index: number) {
  return row[0] || `row-${index}`;
}

function cellText(value: string) {
  return value === "" ? "(ცარიელი)" : value;
}

function compareText(a: string, b: string) {
  return a.localeCompare(b, "ka", { numeric: true, sensitivity: "base" });
}

export default function RegistryBrowser() {
  const [columns, setColumns] = useState<string[] | null>(null);
  const [rows, setRows] = useState<string[][]>([]);
  const [progress, setProgress] = useState("");
  const [loadError, setLoadError] = useState("");
  const [comments, setComments] = useState<Record<string, string>>({});
  const [query, setQuery] = useState("");
  const [excluded, setExcluded] = useState<Excluded>({});
  const [sort, setSort] = useState<SortState>(null);
  const [hidden, setHidden] = useState<number[]>([]);
  const [widths, setWidths] = useState<Widths>({});
  const [colsOpen, setColsOpen] = useState(false);
  const [openCol, setOpenCol] = useState<number | null>(null);
  const [popupPos, setPopupPos] = useState({ left: 8, top: 40 });
  const [options, setOptions] = useState<{ value: string; count: number }[]>([]);
  const [listQuery, setListQuery] = useState("");
  const [listTop, setListTop] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewH, setViewH] = useState(640);
  const [saveNote, setSaveNote] = useState("");

  const scrollerRef = useRef<HTMLDivElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const colsRef = useRef<HTMLDivElement>(null);
  const widthsRef = useRef<Widths>({});
  const pendingRef = useRef<Record<string, string>>({});
  const timersRef = useRef<Record<string, number>>({});
  const inflightRef = useRef<Record<string, Promise<void>>>({});
  const snapRef = useRef({ rows, excluded, query, comments });
  snapRef.current = { rows, excluded, query, comments };
  widthsRef.current = widths;

  useEffect(() => {
    setHidden(readHidden());
    setWidths(readWidths());
  }, []);

  useEffect(() => {
    let cancel = false;
    (async () => {
      try {
        const metaRes = await fetch("/api/registry", { cache: "no-store" });
        const meta = (await metaRes.json()) as {
          columns?: string[];
          total?: number;
          partSize?: number;
          error?: string;
        };
        if (!metaRes.ok || !meta.columns || !meta.total || !meta.partSize) {
          throw new Error(meta.error || "რეესტრი ვერ ჩაიტვირთა");
        }
        const parts = Math.ceil(meta.total / meta.partSize);
        const chunks: string[][][] = new Array(parts);
        let done = 0;
        await Promise.all(
          Array.from({ length: parts }, async (_, part) => {
            const res = await fetch(`/api/registry?part=${part}`, { cache: "no-store" });
            const data = (await res.json()) as { rows?: string[][]; error?: string };
            if (!res.ok || !data.rows) throw new Error(data.error || "რეესტრი ვერ ჩაიტვირთა");
            chunks[part] = data.rows;
            done += 1;
            if (!cancel) setProgress(`${done} / ${parts}`);
          })
        );
        const commentRes = await fetch("/api/registry/comments", { cache: "no-store" });
        const commentData = (await commentRes.json()) as { comments?: Record<string, string>; error?: string };
        if (!commentRes.ok) throw new Error(commentData.error || "კომენტარები ვერ ჩაიტვირთა");
        if (cancel) return;
        setColumns(meta.columns);
        setRows(chunks.flat());
        setComments(commentData.comments ?? {});
        setProgress("");
      } catch (err) {
        if (!cancel) setLoadError(err instanceof Error ? err.message : "რეესტრი ვერ ჩაიტვირთა");
      }
    })();
    return () => {
      cancel = true;
    };
  }, []);

  const flush = useCallback((id: string) => {
    const run = async () => {
      while (id in pendingRef.current) {
        const comment = pendingRef.current[id];
        delete pendingRef.current[id];
        setSaveNote("ინახება…");
        const res = await fetch("/api/registry/comments", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, comment }),
          keepalive: true,
        });
        if (!res.ok) {
          if (!(id in pendingRef.current)) pendingRef.current[id] = comment;
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(data.error || "შენახვა ვერ მოხერხდა");
        }
      }
      setSaveNote("შენახულია");
    };
    const prev = inflightRef.current[id] ?? Promise.resolve();
    const next = prev.then(run, run);
    inflightRef.current[id] = next;
    void next.catch((err: unknown) => {
      setSaveNote(err instanceof Error ? err.message : "შენახვა ვერ მოხერხდა");
    });
  }, []);

  useEffect(() => {
    const flushAll = () => {
      for (const id of Object.keys(timersRef.current)) window.clearTimeout(timersRef.current[id]);
      for (const id of Object.keys(pendingRef.current)) flush(id);
    };
    window.addEventListener("pagehide", flushAll);
    return () => window.removeEventListener("pagehide", flushAll);
  }, [flush]);

  function onComment(id: string, value: string) {
    setComments((prev) => ({ ...prev, [id]: value }));
    pendingRef.current[id] = value;
    setSaveNote("ინახება…");
    window.clearTimeout(timersRef.current[id]);
    timersRef.current[id] = window.setTimeout(() => flush(id), 450);
  }

  const commentFilterOn = (excluded[-1]?.size ?? 0) > 0;
  const commentSnap = commentFilterOn || query.trim() ? comments : NO_COMMENTS;

  const matched = useMemo(() => {
    const q = query.trim().toLowerCase();
    const active = Object.entries(excluded).filter((entry): entry is [string, Set<string>] => {
      const set = entry[1];
      return set instanceof Set && set.size > 0;
    });
    const out: number[] = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      let ok = true;
      for (const [key, set] of active) {
        const col = Number(key);
        const value = col === -1 ? (commentSnap[row[0]] ?? "") : (row[col] ?? "");
        if (set.has(value)) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      if (q) {
        let hit = false;
        for (let c = 0; c < row.length; c++) {
          if (row[c].toLowerCase().includes(q)) {
            hit = true;
            break;
          }
        }
        if (!hit && (commentSnap[row[0]] ?? "").toLowerCase().includes(q)) hit = true;
        if (!hit) continue;
      }
      out.push(i);
    }
    return out;
  }, [rows, excluded, query, commentSnap]);

  const commentsRef = useRef(comments);
  commentsRef.current = comments;

  const ordered = useMemo(() => {
    if (!sort) return matched;
    const dir = sort.dir === "asc" ? 1 : -1;
    const liveComments = sort.col === -1 ? commentsRef.current : null;
    const value = (index: number) =>
      liveComments ? (liveComments[rows[index][0]] ?? "") : (rows[index][sort.col] ?? "");
    return matched.slice().sort((a, b) => compareText(value(a), value(b)) * dir);
  }, [matched, sort, rows]);

  const hiddenSet = useMemo(() => new Set(hidden), [hidden]);
  const visibleCols = useMemo(() => {
    if (!columns) return [];
    return columns.map((label, index) => ({ label, index })).filter((col) => !hiddenSet.has(col.index));
  }, [columns, hiddenSet]);

  function widthOf(key: string, label: string) {
    return widths[key] ?? (key === "comment" ? 260 : defaultWidth(label));
  }

  const tableWidth =
    visibleCols.reduce((sum, col) => sum + widthOf(String(col.index), col.label), 0) + widthOf("comment", "კომენტარი");

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const measure = () => setViewH(el.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [columns]);

  const start = Math.max(0, Math.floor(scrollTop / ROW_H) - 8);
  const end = Math.min(ordered.length, start + Math.ceil(viewH / ROW_H) + 16);
  const slice = ordered.slice(start, end);

  function toggleHidden(index: number) {
    setHidden((prev) => {
      const next = prev.includes(index) ? prev.filter((n) => n !== index) : [...prev, index];
      localStorage.setItem(HIDDEN_KEY, JSON.stringify(next));
      return next;
    });
  }

  function showAllColumns() {
    setHidden([]);
    localStorage.setItem(HIDDEN_KEY, "[]");
  }

  function beginResize(key: string, event: ReactMouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startW = widthOf(key, key === "comment" ? "კომენტარი" : columns?.[Number(key)] ?? "");
    function move(e: globalThis.MouseEvent) {
      const w = Math.min(520, Math.max(72, startW + e.clientX - startX));
      const next = { ...widthsRef.current, [key]: w };
      widthsRef.current = next;
      setWidths(next);
    }
    function up() {
      localStorage.setItem(WIDTH_KEY, JSON.stringify(widthsRef.current));
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    }
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  }

  function openFilter(col: number, anchor: HTMLElement) {
    const rect = anchor.getBoundingClientRect();
    const width = 300;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    const top = Math.min(rect.bottom + 4, window.innerHeight - 420);
    setPopupPos({ left, top });
    setListTop(0);
    setListQuery("");
    setOpenCol(col);
    const snap = snapRef.current;
    const counts = new Map<string, number>();
    const q = snap.query.trim().toLowerCase();
    const active = Object.entries(snap.excluded).filter((entry): entry is [string, Set<string>] => {
      const set = entry[1];
      return Number(entry[0]) !== col && set instanceof Set && set.size > 0;
    });
    for (let i = 0; i < snap.rows.length; i++) {
      const row = snap.rows[i];
      let ok = true;
      for (const [key, set] of active) {
        const other = Number(key);
        const value = other === -1 ? (snap.comments[row[0]] ?? "") : (row[other] ?? "");
        if (set.has(value)) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      if (q) {
        let hit = row.some((cell) => cell.toLowerCase().includes(q));
        if (!hit && (snap.comments[row[0]] ?? "").toLowerCase().includes(q)) hit = true;
        if (!hit) continue;
      }
      const value = col === -1 ? (snap.comments[row[0]] ?? "") : (row[col] ?? "");
      counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    setOptions(
      [...counts.entries()]
        .sort((a, b) => compareText(a[0], b[0]))
        .map(([value, count]) => ({ value, count }))
    );
  }

  useEffect(() => {
    if (openCol == null && !colsOpen) return;
    function onDown(event: globalThis.MouseEvent) {
      const target = event.target as Node;
      if (popupRef.current?.contains(target) || colsRef.current?.contains(target)) return;
      if ((target as HTMLElement).closest?.("[data-filter-btn]")) return;
      setOpenCol(null);
      setColsOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpenCol(null);
        setColsOpen(false);
      }
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [openCol, colsOpen]);

  const shownOptions = useMemo(() => {
    const q = listQuery.trim().toLowerCase();
    if (!q) return options;
    return options.filter((item) => cellText(item.value).toLowerCase().includes(q));
  }, [options, listQuery]);

  const currentExcluded = openCol == null ? undefined : excluded[openCol];

  function setColumnExcluded(col: number, next: Set<string>) {
    setExcluded((prev) => ({ ...prev, [col]: next }));
  }

  function toggleValue(value: string) {
    if (openCol == null) return;
    const next = new Set(excluded[openCol] ?? []);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    setColumnExcluded(openCol, next);
  }

  function setShownChecked(checked: boolean) {
    if (openCol == null) return;
    const next = new Set(excluded[openCol] ?? []);
    for (const item of shownOptions) {
      if (checked) next.delete(item.value);
      else next.add(item.value);
    }
    setColumnExcluded(openCol, next);
  }

  const allShownChecked =
    shownOptions.length > 0 && shownOptions.every((item) => !currentExcluded?.has(item.value));
  const someShownChecked = shownOptions.some((item) => !currentExcluded?.has(item.value));
  const selectAllRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someShownChecked && !allShownChecked;
    }
  }, [someShownChecked, allShownChecked]);

  const filterCount = Object.values(excluded).reduce((sum, set) => sum + (set?.size ? 1 : 0), 0);
  const optionStart = Math.max(0, Math.floor(listTop / 26) - 2);
  const optionEnd = Math.min(shownOptions.length, optionStart + 16);

  function headerButton(col: number, label: string, widthKey: string) {
    const active = (excluded[col]?.size ?? 0) > 0;
    const mark = sort?.col === col ? (sort.dir === "asc" ? " ↑" : " ↓") : "";
    return (
      <div
        key={widthKey}
        className="relative flex shrink-0 items-center border-r border-zinc-700 bg-zinc-900"
        style={{ width: widthOf(widthKey, label), height: HEAD_H }}
        onContextMenu={(event) => {
          if (col < 0) return;
          event.preventDefault();
          toggleHidden(col);
          setOpenCol(null);
        }}
      >
        <button
          type="button"
          className="min-w-0 flex-1 truncate px-2 text-left text-[11px] font-medium text-zinc-200"
          title={label}
          onClick={() =>
            setSort((prev) =>
              prev?.col === col ? { col, dir: prev.dir === "asc" ? "desc" : "asc" } : { col, dir: "asc" }
            )
          }
        >
          {label}
          {mark}
        </button>
        <button
          type="button"
          data-filter-btn
          aria-label={`${label} ფილტრი`}
          className={`mr-1 grid h-5 w-5 place-items-center rounded ${active ? "text-emerald-400" : "text-zinc-500"}`}
          onClick={(event) => {
            if (openCol === col) setOpenCol(null);
            else openFilter(col, event.currentTarget);
          }}
        >
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
            <path
              d="M1 1.5h10L7.2 6.2v4.3L4.8 9.2V6.2L1 1.5z"
              fill={active ? "currentColor" : "none"}
              stroke="currentColor"
              strokeWidth="1.1"
            />
          </svg>
        </button>
        <div
          className="absolute right-0 top-0 h-full w-1 cursor-col-resize"
          onMouseDown={(event) => beginResize(widthKey, event)}
        />
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col bg-zinc-950 text-zinc-100">
      <header className="flex flex-wrap items-center gap-2 border-b border-zinc-800 px-3 py-2">
        <Link href="/" className="text-[12px] text-zinc-400 hover:text-zinc-100">
          ← ფინანსები
        </Link>
        <h1 className="text-sm font-semibold">ბიზნეს რეესტრი</h1>
        <span className="text-[11px] text-zinc-500">
          {columns ? `${ordered.length.toLocaleString("ka-GE")} / ${rows.length.toLocaleString("ka-GE")}` : progress || "იტვირთება…"}
        </span>
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="ძებნა ყველა სვეტში"
          className="h-8 min-w-[180px] flex-1 rounded border border-zinc-700 bg-zinc-900 px-2 text-[13px]"
        />
        <div className="relative" ref={colsRef}>
          <button
            type="button"
            className="h-8 rounded border border-zinc-700 px-2 text-[12px] text-zinc-200"
            onClick={() => {
              setColsOpen((open) => !open);
              setOpenCol(null);
            }}
          >
            სვეტები{hidden.length ? ` (${hidden.length} დამალული)` : ""}
          </button>
          {colsOpen && columns && (
            <div className="absolute right-0 z-40 mt-1 max-h-[70vh] w-80 overflow-auto rounded border border-zinc-700 bg-zinc-900 p-2 shadow-xl">
              <button type="button" className="mb-2 text-[12px] text-emerald-400" onClick={showAllColumns}>
                ყველა სვეტის ჩვენება
              </button>
              {columns.map((label, index) => (
                <label key={label + index} className="flex items-center gap-2 py-1 text-[12px]">
                  <input type="checkbox" checked={!hiddenSet.has(index)} onChange={() => toggleHidden(index)} />
                  <span className="truncate">{label}</span>
                </label>
              ))}
            </div>
          )}
        </div>
        <button
          type="button"
          className="h-8 rounded border border-zinc-700 px-2 text-[12px] text-zinc-300 disabled:opacity-40"
          disabled={!filterCount && !query && !sort}
          onClick={() => {
            setExcluded({});
            setQuery("");
            setSort(null);
            setOpenCol(null);
          }}
        >
          ფილტრის გასუფთავება
        </button>
        <span className="min-w-16 text-[11px] text-zinc-500">{saveNote}</span>
        <ThemeToggle compact />
      </header>

      {loadError && (
        <div className="m-3 rounded border border-red-800 bg-red-950/50 px-3 py-2 text-sm text-red-300">{loadError}</div>
      )}

      {!columns && !loadError && (
        <div className="flex flex-1 items-center justify-center text-sm text-zinc-400">
          ბაზა იტვირთება{progress ? ` (${progress})` : "…"}
        </div>
      )}

      {columns && (
        <div
          ref={scrollerRef}
          className="min-h-0 flex-1 overflow-auto"
          onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
        >
          <div style={{ width: tableWidth, height: HEAD_H + ordered.length * ROW_H }}>
            <div className="sticky top-0 z-20 flex" style={{ height: HEAD_H }}>
              {visibleCols.map((col) => headerButton(col.index, col.label, String(col.index)))}
              {headerButton(-1, "კომენტარი", "comment")}
            </div>
            {ordered.length === 0 ? (
              <div className="px-3 py-6 text-sm text-zinc-500">ასეთი ჩანაწერი არ არის</div>
            ) : (
              <div style={{ position: "relative", height: ordered.length * ROW_H }}>
                {slice.map((rowIndex, offset) => {
                  const row = rows[rowIndex];
                  const id = rowId(row, rowIndex);
                  const top = (start + offset) * ROW_H;
                  return (
                    <div
                      key={id}
                      className="absolute left-0 flex border-b border-zinc-800/80"
                      style={{ top, height: ROW_H, width: tableWidth }}
                    >
                      {visibleCols.map((col) => (
                        <div
                          key={col.index}
                          className="shrink-0 truncate px-2 text-[12px] leading-8 text-zinc-200"
                          style={{ width: widthOf(String(col.index), col.label) }}
                          title={row[col.index]}
                        >
                          {row[col.index]}
                        </div>
                      ))}
                      <div className="flex shrink-0 items-center px-1" style={{ width: widthOf("comment", "კომენტარი") }}>
                        <input
                          value={comments[id] ?? ""}
                          onChange={(event) => onComment(id, event.target.value)}
                          onBlur={() => {
                            window.clearTimeout(timersRef.current[id]);
                            if (id in pendingRef.current) flush(id);
                          }}
                          placeholder="კომენტარი"
                          aria-label="კომენტარი"
                          className="h-7 w-full rounded border border-zinc-700 bg-zinc-950 px-2 text-[12px]"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {openCol != null && (
        <div
          ref={popupRef}
          className="fixed z-50 w-[300px] rounded border border-zinc-700 bg-zinc-900 p-2 shadow-2xl"
          style={{ left: popupPos.left, top: popupPos.top }}
        >
          <div className="mb-2 flex gap-1">
            <button
              type="button"
              className="flex-1 rounded border border-zinc-700 px-2 py-1 text-[11px]"
              onClick={() => {
                setSort({ col: openCol, dir: "asc" });
                setOpenCol(null);
              }}
            >
              ზრდადობით
            </button>
            <button
              type="button"
              className="flex-1 rounded border border-zinc-700 px-2 py-1 text-[11px]"
              onClick={() => {
                setSort({ col: openCol, dir: "desc" });
                setOpenCol(null);
              }}
            >
              კლებადობით
            </button>
          </div>
          <button
            type="button"
            className="mb-2 text-[11px] text-emerald-400"
            onClick={() => {
              setExcluded((prev) => ({ ...prev, [openCol]: new Set() }));
            }}
          >
            ამ სვეტის ფილტრის წაშლა
          </button>
          <input
            autoFocus
            value={listQuery}
            onChange={(event) => {
              setListQuery(event.target.value);
              setListTop(0);
            }}
            placeholder="მნიშვნელობის ძებნა"
            className="mb-2 h-8 w-full rounded border border-zinc-700 bg-zinc-950 px-2 text-[12px]"
          />
          <label className="mb-1 flex items-center gap-2 text-[12px]">
            <input
              ref={selectAllRef}
              type="checkbox"
              checked={allShownChecked}
              onChange={(event) => setShownChecked(event.target.checked)}
            />
            (ყველას მონიშვნა)
          </label>
          <div
            className="h-[260px] overflow-auto"
            onScroll={(event) => setListTop(event.currentTarget.scrollTop)}
          >
            <div style={{ height: shownOptions.length * 26, position: "relative" }}>
              {shownOptions.slice(optionStart, optionEnd).map((item, offset) => {
                const checked = !currentExcluded?.has(item.value);
                return (
                  <label
                    key={item.value || "__blank"}
                    className="absolute left-0 flex w-full items-center gap-2 pr-1 text-[12px]"
                    style={{ top: (optionStart + offset) * 26, height: 26 }}
                  >
                    <input type="checkbox" checked={checked} onChange={() => toggleValue(item.value)} />
                    <span className="min-w-0 flex-1 truncate" title={cellText(item.value)}>
                      {cellText(item.value)}
                    </span>
                    <span className="text-[10px] text-zinc-500">{item.count.toLocaleString("ka-GE")}</span>
                  </label>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
