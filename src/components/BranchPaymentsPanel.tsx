"use client";

import { Fragment, useCallback, useMemo, useState } from "react";
import type { Branch, BranchCash, BranchDailyReport, PaymentMethod, Sale, Transaction } from "@/lib/types";
import {
  branchPaymentOptions,
  branchSalesForPayments,
  branchesSalesForPayments,
  groupBranchSales,
  isDistribuciaBranch,
  isZeroTradeReport,
  paymentBucket,
  paymentShort,
  isConsignmentOrCreditSale,
  type SalePaymentGroup,
} from "@/lib/branch-payments";
import { isCreditOrderActive, saleCreditRemaining, saleSettlementParts } from "@/lib/utils";
import { currentMonth, formatMoney, monthStartEnd } from "@/lib/utils";
import { CurrentBalanceStrip } from "@/components/OpeningBalancesSummary";

const inputCls = "w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm focus:border-emerald-500";
const labelCls = "mb-1 block text-xs text-zinc-400";
const selectCls = "rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs focus:border-emerald-500";

type DaySummary = {
  date: string;
  groups: number;
  cash: number;
  bank: number;
  card: number;
  total: number;
  consignment: number;
  consignmentMark: "open" | "settled" | null;
  zeroReports: number;
};

type ZeroReportRow = {
  reportId: string;
  date: string;
  branch: Branch;
  submittedBy: string;
};

type Theme = {
  border: string;
  bg: string;
  title: string;
  accent: string;
};

const THEMES: Record<Branch, Theme> = {
  დისტრიბუცია: {
    border: "border-violet-900/40",
    bg: "bg-violet-950/20",
    title: "text-violet-200",
    accent: "text-violet-400",
  },
  ქუთაისი: {
    border: "border-emerald-900/40",
    bg: "bg-emerald-950/20",
    title: "text-emerald-200",
    accent: "text-emerald-400",
  },
  ლილო: {
    border: "border-amber-900/40",
    bg: "bg-amber-950/20",
    title: "text-amber-200",
    accent: "text-amber-400",
  },
  დიღომი: {
    border: "border-sky-900/40",
    bg: "bg-sky-950/20",
    title: "text-sky-200",
    accent: "text-sky-400",
  },
};

type Props = {
  branch?: Branch;
  branches?: Branch[];
  title?: string;
  transactions: Transaction[];
  branchReports?: BranchDailyReport[];
  branchCash?: Record<Branch, BranchCash>;
  onRefresh: (patch?: { transactions?: Transaction[] }) => void | Promise<unknown>;
  header?: React.ReactNode;
  subtitle?: string;
  month?: string;
  readOnly?: boolean;
  compact?: boolean;
};

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className={labelCls}>{label}</label>
      {children}
    </div>
  );
}

function isCreditGroup(group: SalePaymentGroup) {
  return (
    paymentBucket(group.paymentMethod) === "credit" ||
    group.lines.some((l) => isConsignmentOrCreditSale(l) && isCreditOrderActive(l))
  );
}

export function groupSettlement(group: SalePaymentGroup) {
  return group.lines.reduce(
    (sum, line) => {
      const parts = saleSettlementParts(line);
      sum.cash += parts.cash;
      sum.bank += parts.bank;
      sum.card += parts.card;
      return sum;
    },
    { cash: 0, bank: 0, card: 0 }
  );
}

function isDistributionGroup(group: SalePaymentGroup) {
  return group.branch === "დისტრიბუცია" || group.isDistribucia;
}

function lineConsignmentState(line: Sale): "open" | "settled" | null {
  if (line.productName === "კონსიგნაციის გასტუმრება") return null;
  if (line.distribuciaConsignment === "open" || line.distribuciaConsignment === "settled") {
    return line.distribuciaConsignment;
  }
  if (line.source === "distribucia" && line.paymentMethod === "კონსიგნაცია") return "open";
  return null;
}

function noteConsignment(cur: DaySummary, group: SalePaymentGroup) {
  const state = groupConsignmentState(group);
  if (state === "open") cur.consignmentMark = "open";
  else if (state === "settled" && cur.consignmentMark !== "open") cur.consignmentMark = "settled";
}

function groupConsignmentState(group: SalePaymentGroup): "open" | "settled" | null {
  if (!isDistributionGroup(group)) return null;
  let settled = false;
  for (const line of group.lines) {
    const state = lineConsignmentState(line);
    if (state === "open") return "open";
    if (state === "settled") settled = true;
  }
  return settled ? "settled" : null;
}

export async function updateGroupPayment(
  group: SalePaymentGroup,
  paymentMethod: PaymentMethod,
  accountPaid?: number
) {
  if (group.distribuciaOrderId) {
    const res = await fetch("/api/distribucia/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "updatePayment",
        orderId: group.distribuciaOrderId,
        paymentMethod,
        ...(accountPaid != null ? { accountPaid } : {}),
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "შეცდომა");
    return data as { transactions?: Transaction[] };
  }

  const body: Record<string, string | number | string[]> = { action: "updatePaymentMethod", paymentMethod };
  if (accountPaid != null) body.accountPaid = accountPaid;
  if (group.clientSaleId) body.clientSaleId = group.clientSaleId;
  else if (group.lineIds.length > 1) body.ids = group.lineIds;
  else body.id = group.lineIds[0];

  const res = await fetch("/api/transactions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "შეცდომა");
  return data as { transactions?: Transaction[] };
}

export default function BranchPaymentsPanel({
  branch,
  branches: branchesProp,
  title,
  transactions,
  branchReports = [],
  branchCash,
  onRefresh,
  header,
  subtitle,
  month: monthProp,
  readOnly = false,
  compact = false,
}: Props) {
  const scopeBranches = useMemo((): Branch[] => {
    if (branchesProp?.length) return branchesProp;
    if (branch) return [branch];
    return [];
  }, [branchesProp, branch]);

  const combined = scopeBranches.length > 1;
  const primaryBranch = scopeBranches[0] ?? "ქუთაისი";
  const theme = combined ? THEMES.დისტრიბუცია : THEMES[primaryBranch] ?? THEMES.ქუთაისი;
  const showCard = scopeBranches.some((b) => !isDistribuciaBranch(b));
  const heading = title ?? (combined ? scopeBranches.join(" + ") : `${primaryBranch} — გადახდები`);

  const [viewMonth, setViewMonth] = useState(monthProp ?? currentMonth());
  const [expandedDay, setExpandedDay] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [busyGroupId, setBusyGroupId] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [split, setSplit] = useState<{ group: SalePaymentGroup; account: string } | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);

  const activeMonth = monthProp ?? viewMonth;
  const { from, to } = useMemo(() => monthStartEnd(activeMonth), [activeMonth]);

  const sales = useMemo(() => {
    const all = transactions.filter((t): t is Sale => t.type === "sale");
    if (combined) return branchesSalesForPayments(all, scopeBranches, from, to);
    return branchSalesForPayments(all, primaryBranch, from, to);
  }, [transactions, combined, scopeBranches, primaryBranch, from, to]);

  const zeroRows = useMemo((): ZeroReportRow[] => {
    const set = new Set(scopeBranches);
    const out: ZeroReportRow[] = [];
    for (const r of branchReports) {
      if (!set.has(r.branch)) continue;
      if (r.date < from || r.date > to) continue;
      if (!isZeroTradeReport(r)) continue;
      out.push({
        reportId: r.id,
        date: r.date,
        branch: r.branch,
        submittedBy: r.submittedBy?.trim() || "—",
      });
    }
    return out.sort((a, b) => b.date.localeCompare(a.date));
  }, [branchReports, scopeBranches, from, to]);

  const zerosByDay = useMemo(() => {
    const map = new Map<string, ZeroReportRow[]>();
    for (const z of zeroRows) {
      const list = map.get(z.date) ?? [];
      list.push(z);
      map.set(z.date, list);
    }
    return map;
  }, [zeroRows]);

  const groups = useMemo(() => {
    const q = search.trim().toLowerCase();
    return groupBranchSales(sales).filter((g) => {
      if (!q) return true;
      const hay = [g.label, g.branch, g.groupId, ...g.lines.map((l) => l.productName)]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [sales, search]);

  const daySummaries = useMemo(() => {
    const byDay = new Map<string, DaySummary>();
    for (const group of groups) {
      const cur = byDay.get(group.date) ?? {
        date: group.date,
        groups: 0,
        cash: 0,
        bank: 0,
        card: 0,
        total: 0,
        consignment: 0,
        consignmentMark: null,
        zeroReports: 0,
      };
      noteConsignment(cur, group);
      if (isCreditGroup(group)) {
        const left = group.lines.reduce((s, l) => s + saleCreditRemaining(l), 0);
        cur.consignment += left > 0 ? left : group.total;
      } else {
        cur.groups += 1;
        const parts = groupSettlement(group);
        cur.cash += parts.cash;
        cur.bank += parts.bank;
        cur.card += parts.card;
        cur.total += parts.cash + parts.bank + parts.card;
      }
      byDay.set(group.date, cur);
    }
    for (const z of zeroRows) {
      const cur = byDay.get(z.date) ?? {
        date: z.date,
        groups: 0,
        cash: 0,
        bank: 0,
        card: 0,
        total: 0,
        consignment: 0,
        consignmentMark: null,
        zeroReports: 0,
      };
      cur.zeroReports += 1;
      byDay.set(z.date, cur);
    }
    return [...byDay.values()].sort((a, b) => b.date.localeCompare(a.date));
  }, [groups, zeroRows]);

  const monthTotals = useMemo(() => {
    let cash = 0;
    let bank = 0;
    let card = 0;
    let zeros = 0;
    let consignment = 0;
    for (const d of daySummaries) {
      cash += d.cash;
      bank += d.bank;
      card += d.card;
      zeros += d.zeroReports;
      consignment += d.consignment;
    }
    return {
      cash,
      bank,
      card,
      consignment,
      total: cash + bank + card,
      groups: groups.filter((g) => !isCreditGroup(g)).length,
      zeros,
    };
  }, [daySummaries, groups]);

  const groupsByDay = useMemo(() => {
    const map = new Map<string, SalePaymentGroup[]>();
    for (const group of groups) {
      const list = map.get(group.date) ?? [];
      list.push(group);
      map.set(group.date, list);
    }
    for (const [, list] of map) {
      list.sort((a, b) => a.branch.localeCompare(b.branch, "ka") || b.total - a.total);
    }
    return map;
  }, [groups]);

  const handlePaymentChange = useCallback(
    async (group: SalePaymentGroup, paymentMethod: PaymentMethod, accountPaid?: number) => {
      setBusyGroupId(group.groupId);
      setErr("");
      try {
        const data = await updateGroupPayment(group, paymentMethod, accountPaid);
        if (data.transactions) await onRefresh({ transactions: data.transactions });
        else await onRefresh();
        setSplit(null);
      } catch (e) {
        setErr(e instanceof Error ? e.message : "შეცდომა");
      } finally {
        setBusyGroupId(null);
      }
    },
    [onRefresh]
  );

  function openTransferSplit(group: SalePaymentGroup) {
    const settled = groupSettlement(group);
    const current = settled.bank + settled.card;
    setSplit({
      group,
      account: String(Math.round((current > 0 ? current : group.total) * 100) / 100),
    });
  }

  const defaultSubtitle = combined
    ? "ქუთაისი და დისტრიბუცია ერთად · თარიღის მიხედვით გაერთიანებული"
    : isDistribuciaBranch(primaryBranch)
      ? "ნაგულისხმევად ქეში · შეგიძლიათ შეცვალოთ ქეშად ან გადმორიცხვად"
      : "გაყიდვები დღეების მიხედვით · გადახდის ტიპის ცვლილება ერთ გაყიდვაზე";

  const colSpan = showCard ? 7 : 6;

  return (
    <section className="space-y-6">
      {header}

      <div className={compact ? "rounded-xl border border-emerald-900/30 bg-emerald-950/10 p-4" : `rounded-xl border ${theme.border} ${theme.bg} p-5`}>
        <div className={`flex flex-wrap items-end justify-between gap-3 ${panelOpen ? "mb-4" : ""}`}>
          <button
            type="button"
            className="flex min-w-0 flex-1 items-center justify-between gap-3 text-left"
            onClick={() => setPanelOpen((v) => !v)}
            aria-expanded={panelOpen}
          >
            <span>
              {compact ? (
                <>
                  <span className="font-semibold text-emerald-200">შემოსავლები · {title ?? primaryBranch}</span>
                  <span className="mt-0.5 block text-xs text-zinc-500">
                    {formatMoney(monthTotals.total)} · {monthTotals.groups} გაყიდვა · დღეების მიხედვით
                  </span>
                </>
              ) : (
                <>
                  <h2 className={`font-semibold ${theme.title}`}>
                    {combined || title ? heading : `${primaryBranch} — გადახდები`}
                  </h2>
                  <p className="mt-1 text-xs text-zinc-500">{subtitle ?? defaultSubtitle}</p>
                  {monthTotals.zeros > 0 && (
                    <p className="mt-1 text-xs text-zinc-400">
                      ნულოვანი რეპორტი: {monthTotals.zeros} დღე/ობიექტი
                    </p>
                  )}
                </>
              )}
            </span>
            <span className="shrink-0 text-xs text-zinc-400">{panelOpen ? "▲" : "▼"}</span>
          </button>
          {panelOpen && !monthProp && (
            <Field label="თვე">
              <input
                type="month"
                className={`${inputCls} w-auto`}
                value={viewMonth}
                onChange={(e) => setViewMonth(e.target.value)}
              />
            </Field>
          )}
        </div>
        {panelOpen && (
        <>

        {!compact && branchCash && !combined && (
          <div className="mb-4">
            <CurrentBalanceStrip
              branchCash={branchCash}
              transactions={transactions}
              branch={primaryBranch}
            />
          </div>
        )}

        <div className={`mb-4 grid gap-3 ${showCard ? "sm:grid-cols-5" : "sm:grid-cols-4"}`}>
          <div className="rounded-lg border border-zinc-800 bg-zinc-950/50 p-3">
            <p className="text-xs text-zinc-500">ნავაჭრი (გაყიდვები)</p>
            <p className="mt-1 text-lg font-semibold">{monthTotals.groups}</p>
          </div>
          <div className="rounded-lg border border-emerald-900/40 bg-emerald-950/20 p-3">
            <p className="text-xs text-zinc-500">ქეში</p>
            <p className="mt-1 text-lg font-semibold text-emerald-400">{formatMoney(monthTotals.cash)}</p>
          </div>
          <div className="rounded-lg border border-sky-900/40 bg-sky-950/20 p-3">
            <p className="text-xs text-zinc-500">გადმორიცხვა</p>
            <p className="mt-1 text-lg font-semibold text-sky-400">{formatMoney(monthTotals.bank)}</p>
          </div>
          {showCard && (
            <div className="rounded-lg border border-violet-900/40 bg-violet-950/20 p-3">
              <p className="text-xs text-zinc-500">ბარათი</p>
              <p className="mt-1 text-lg font-semibold text-violet-400">{formatMoney(monthTotals.card)}</p>
            </div>
          )}
          <div className="rounded-lg border border-zinc-800 bg-zinc-950/50 p-3">
            <p className="text-xs text-zinc-500">ნავაჭრის ჯამი</p>
            <p className="mt-1 text-lg font-semibold">{formatMoney(monthTotals.total)}</p>
            {monthTotals.consignment > 0 && (
              <p className="mt-1 text-[10px] text-teal-400/90">
                კონსიგნაცია (არ შედის): {formatMoney(monthTotals.consignment)}
              </p>
            )}
          </div>
        </div>

        {!compact && (
          <div className="mb-4">
            <Field label="ძებნა">
              <input
                className={inputCls}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={combined ? "ფილიალი, მომხმარებელი, პროდუქტი..." : "მომხმარებელი, პროდუქტი..."}
              />
            </Field>
          </div>
        )}

        {err && <p className="mb-2 text-sm text-red-400">{err}</p>}

        {daySummaries.length === 0 ? (
          <p className="text-sm text-zinc-500">ამ თვეში გაყიდვები ან ნულოვანი რეპორტი არ არის.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-zinc-800 bg-zinc-950/40">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-zinc-800 text-left text-xs text-zinc-500">
                  <th className="pb-2 pl-3 pr-3 pt-2">დღე</th>
                  <th className="pb-2 pr-3 text-right">გაყიდვები</th>
                  <th className="pb-2 pr-3 text-right">ქეში</th>
                  <th className="pb-2 pr-3 text-right">გადმორიცხვა</th>
                  {showCard && <th className="pb-2 pr-3 text-right">ბარათი</th>}
                  <th className="pb-2 pr-3 text-right">ჯამი</th>
                  <th className="pb-2 pr-3" />
                </tr>
              </thead>
              <tbody>
                {daySummaries.map((day) => {
                  const isZeroOnly = day.groups === 0 && day.zeroReports > 0 && day.consignment <= 0;
                  const mark = day.consignmentMark;
                  return (
                    <Fragment key={day.date}>
                      <tr
                        className={`border-b border-zinc-800/50 hover:bg-zinc-900/40 ${
                          mark === "open"
                            ? "bg-red-950/35"
                            : mark === "settled"
                              ? "bg-emerald-950/30"
                              : isZeroOnly
                                ? "bg-zinc-900/50"
                                : ""
                        }`}
                      >
                        <td
                          className={`py-2 pl-3 pr-3 font-medium ${
                            mark === "open" ? "text-red-400" : mark === "settled" ? "text-emerald-400" : ""
                          }`}
                        >
                          {day.date}
                          {isZeroOnly && (
                            <span className="ml-2 text-[10px] font-normal text-zinc-500">ნულოვანი</span>
                          )}
                          {mark === "open" && (
                            <span className="ml-2 text-[10px] font-normal text-red-400">
                              კონსიგნაცია{day.consignment > 0 ? ` ${formatMoney(day.consignment)}` : ""}
                            </span>
                          )}
                          {mark === "settled" && (
                            <span className="ml-2 text-[10px] font-normal text-emerald-400">
                              კონსიგნაცია · გასტუმრებული
                            </span>
                          )}
                          {!mark && day.consignment > 0 && (
                            <span className="ml-2 text-[10px] font-normal text-teal-400">
                              კონსიგნაცია {formatMoney(day.consignment)}
                            </span>
                          )}
                        </td>
                        <td className="py-2 pr-3 text-right">{day.groups}</td>
                        <td className="py-2 pr-3 text-right text-emerald-400">{formatMoney(day.cash)}</td>
                        <td className="py-2 pr-3 text-right text-sky-400">{formatMoney(day.bank)}</td>
                        {showCard && (
                          <td className="py-2 pr-3 text-right text-violet-400">{formatMoney(day.card)}</td>
                        )}
                        <td className="py-2 pr-3 text-right font-medium">{formatMoney(day.total)}</td>
                        <td className="py-2 pr-3">
                          <button
                            type="button"
                            className={`text-xs ${theme.accent} hover:opacity-80`}
                            onClick={() => setExpandedDay(expandedDay === day.date ? null : day.date)}
                          >
                            {expandedDay === day.date ? "▲ დამალვა" : "▼ დეტალები"}
                          </button>
                        </td>
                      </tr>
                      {expandedDay === day.date && (
                        <tr className="border-b border-zinc-800/50 bg-zinc-900/30">
                          <td colSpan={colSpan} className="px-3 py-3">
                            <div className="space-y-2">
                              {(zerosByDay.get(day.date) ?? []).map((z) => (
                                <div
                                  key={z.reportId}
                                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-700/80 bg-zinc-950/60 px-3 py-2 text-xs"
                                >
                                  <div className="min-w-0 flex-1">
                                    <p className="font-medium text-zinc-300">
                                      {(combined || day.zeroReports > 1) && (
                                        <span className="mr-2 text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
                                          {z.branch}
                                        </span>
                                      )}
                                      ნულოვანი რეპორტი — გაყიდვა არ ყოფილა
                                    </p>
                                    <p className="text-zinc-500">გამომგზავნი: {z.submittedBy}</p>
                                  </div>
                                  <span className="font-medium text-zinc-500">0.00 ₾</span>
                                </div>
                              ))}
                              {(groupsByDay.get(day.date) ?? []).map((group) => {
                                const opts = branchPaymentOptions(group.branch);
                                const credit = isCreditGroup(group);
                                const consignment = groupConsignmentState(group);
                                const remaining = credit
                                  ? group.lines.reduce((s, l) => s + saleCreditRemaining(l), 0)
                                  : group.total;
                                const issuer =
                                  group.lines.find((l) => l.employeeName?.trim())?.employeeName?.trim() ||
                                  null;
                                return (
                                  <div
                                    key={group.groupId}
                                    className={`flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-xs ${
                                      consignment === "open"
                                        ? "border-red-900/60 bg-red-950/30"
                                        : consignment === "settled"
                                          ? "border-emerald-900/50 bg-emerald-950/25"
                                          : credit
                                            ? "border-teal-900/50 bg-teal-950/20"
                                            : "border-zinc-800/80 bg-zinc-950/40"
                                    }`}
                                  >
                                    {credit && (
                                      <span
                                        className={`min-w-[5.5rem] shrink-0 font-semibold ${
                                          consignment === "open" ? "text-red-300" : "text-teal-300"
                                        }`}
                                      >
                                        {formatMoney(remaining)}
                                      </span>
                                    )}
                                    <div className="min-w-0 flex-1">
                                      <p
                                        className={`font-medium ${
                                          consignment === "open"
                                            ? "text-red-300"
                                            : consignment === "settled"
                                              ? "text-emerald-300"
                                              : "text-zinc-200"
                                        }`}
                                      >
                                        {combined && (
                                          <span className="mr-2 text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
                                            {group.branch}
                                          </span>
                                        )}
                                        {group.label}
                                        {consignment === "open" && (
                                          <span className="ml-2 text-[10px] font-medium text-red-400">
                                            კონსიგნაცია · გასასტუმრებელი
                                          </span>
                                        )}
                                        {consignment === "settled" && (
                                          <span className="ml-2 text-[10px] font-medium text-emerald-400">
                                            კონსიგნაცია · გასტუმრებული
                                          </span>
                                        )}
                                        {!consignment && credit && (
                                          <span className="ml-2 text-[10px] font-medium text-teal-400">
                                            კონსიგნაცია → მისაღები
                                          </span>
                                        )}
                                      </p>
                                      <p className="text-zinc-500">
                                        {group.lines.length} ხაზი ·{" "}
                                        {group.lines.map((l) => l.productName).join(", ")}
                                        {issuer ? ` · გასცა: ${issuer}` : ""}
                                      </p>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2">
                                      {!credit && (
                                        <span className="font-medium text-emerald-400">
                                          {formatMoney(group.total)}
                                        </span>
                                      )}
                                      {!credit && isDistributionGroup(group) && (() => {
                                        const settled = groupSettlement(group);
                                        const account = settled.bank + settled.card;
                                        if (settled.cash <= 0.009 || account <= 0.009) return null;
                                        return (
                                          <span className="text-[10px] text-zinc-400">
                                            ქეში {formatMoney(settled.cash)} · ანგარიში {formatMoney(account)}
                                          </span>
                                        );
                                      })()}
                                      {readOnly || credit ? (
                                        <span className={credit ? "text-teal-400" : "text-zinc-400"}>
                                          {paymentShort(group.paymentMethod)}
                                        </span>
                                      ) : (
                                        <select
                                          className={selectCls}
                                          value={group.paymentMethod}
                                          disabled={busyGroupId === group.groupId}
                                          onChange={(e) => {
                                            const next = e.target.value as PaymentMethod;
                                            if (isDistributionGroup(group) && next === "ანგარიშზე ჩარიცხვა") {
                                              openTransferSplit(group);
                                              return;
                                            }
                                            void handlePaymentChange(group, next);
                                          }}
                                        >
                                          {opts.map((m) => (
                                            <option key={m} value={m}>
                                              {paymentShort(m)}
                                            </option>
                                          ))}
                                        </select>
                                      )}
                                      {!readOnly &&
                                        !credit &&
                                        isDistributionGroup(group) &&
                                        group.paymentMethod === "ანგარიშზე ჩარიცხვა" && (
                                          <button
                                            type="button"
                                            className="text-[10px] text-sky-300 hover:text-sky-200"
                                            onClick={() => openTransferSplit(group)}
                                          >
                                            თანხა
                                          </button>
                                        )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-zinc-700 font-semibold">
                  <td colSpan={showCard ? 5 : 4} className="py-2 pl-3 pr-3 text-right text-zinc-400">
                    დღიური ნავაჭრის ჯამი
                  </td>
                  <td className="py-2 pr-3 text-right">{formatMoney(monthTotals.total)}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        </>
        )}
      </div>
      {split && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <form
            className="w-full max-w-sm rounded-xl border border-zinc-700 bg-zinc-900 p-5 shadow-xl"
            onSubmit={(e) => {
              e.preventDefault();
              const total = split.group.total;
              const account = Math.round((parseFloat(split.account.replace(",", ".")) || 0) * 100) / 100;
              if (!Number.isFinite(account) || account < 0) {
                setErr("თანხა არასწორია");
                return;
              }
              if (account > total + 0.02) {
                setErr("ანგარიშზე გადმორიცხული შეკვეთის ჯამზე მეტია");
                return;
              }
              setErr("");
              if (account <= 0.009) void handlePaymentChange(split.group, "ქეში (ნაღდი)");
              else void handlePaymentChange(split.group, "ანგარიშზე ჩარიცხვა", account);
            }}
          >
            <h3 className="font-semibold text-zinc-100">გადმორიცხვა — {split.group.label}</h3>
            <p className="mt-1 text-xs text-zinc-500">
              შეკვეთის ჯამი {formatMoney(split.group.total)}. ნაწილი შეიძლება ანგარიშზე ჩაირიცხოს და ნაწილი ქეშად დარჩეს.
            </p>
            <label className="mt-4 block text-xs text-zinc-400">
              ანგარიშზე გადმორიცხული
              <input
                autoFocus
                className={`${inputCls} mt-1`}
                inputMode="decimal"
                value={split.account}
                onChange={(e) => setSplit({ ...split, account: e.target.value })}
              />
            </label>
            <p className="mt-2 text-sm text-emerald-300">
              ქეში: {formatMoney(Math.max(0, split.group.total - (parseFloat(split.account.replace(",", ".")) || 0)))}
            </p>
            {err && <p className="mt-2 text-sm text-red-400">{err}</p>}
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                className="rounded-lg border border-zinc-600 px-3 py-1.5 text-sm text-zinc-300"
                onClick={() => {
                  setSplit(null);
                  setErr("");
                }}
              >
                გაუქმება
              </button>
              <button
                type="submit"
                disabled={busyGroupId === split.group.groupId}
                className="rounded-lg bg-sky-700 px-3 py-1.5 text-sm text-white disabled:opacity-50"
              >
                შენახვა
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
