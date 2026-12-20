"use client";

import { Fragment, useMemo, useState } from "react";
import type { Branch, BranchCash, BranchDailyReport, Obligation, Transaction } from "@/lib/types";
import type { ResolvedPeriod } from "@/lib/period-filter";
import type { DashboardTabId } from "@/lib/dashboard-menu";
import { txInPeriod } from "@/lib/period-filter";
import { computeScopePeriodStats } from "@/lib/flow-detail";
import { txMatchesBranchFilter } from "@/lib/branch-allocation";
import { FRESH_START_DATE } from "@/lib/report-config";
import { tbilisiToday } from "@/lib/tbilisi-day";
import { BRANCHES, KUTAISI_DISTRIB_BRANCHES } from "@/lib/constants";
import {
  calcBalancesUpToDate,
  currentMonth,
  formatMoney,
  isCreditOrder,
  isCreditOrderActive,
  isDueUrgent,
  obligationRemaining,
  txPaymentMethod,
} from "@/lib/utils";

type Props = {
  transactions: Transaction[];
  branchReports: BranchDailyReport[];
  branchCash: Record<Branch, BranchCash>;
  openingByMonth?: Record<string, Record<Branch, BranchCash>>;
  obligations: Record<string, Obligation[]>;
  bankLedgerReviewed?: Record<string, string>;
  period: ResolvedPeriod;
  branchFilter: Branch | "ყველა";
  onOpen: (tab: DashboardTabId) => void;
};

type Tone = "red" | "amber" | "blue";
type Todo = { id: string; tone: Tone; title: string; meta: string; action: string; tab: DashboardTabId };

const RETAIL_BRANCHES: Branch[] = ["ქუთაისი", "ლილო", "დიღომი"];
/** დისტრიბუციის ფული ქუთაისის სალაროში გროვდება და იქიდანვე იხარჯება — ერთი საერთო სალაროა. */
const SHARED_TILL: Branch[] = KUTAISI_DISTRIB_BRANCHES;
const SHARED_TILL_LABEL = "ქუთაისი + დისტრიბუცია";
const inSharedTill = (b: Branch | "ყველა") => b !== "ყველა" && SHARED_TILL.includes(b);

const TONE_DOT: Record<Tone, string> = {
  red: "bg-red-500",
  amber: "bg-amber-500",
  blue: "bg-sky-500",
};

const card = "rounded-2xl border border-zinc-800 bg-zinc-900/60";

function money(n: number) {
  return formatMoney(n).replace(" ₾", "");
}

function signCls(n: number) {
  if (n < -0.004) return "text-red-400";
  if (n > 0.004) return "text-emerald-400";
  return "text-zinc-300";
}

function daysBetween(a: string, b: string) {
  const ms = new Date(`${b}T12:00:00`).getTime() - new Date(`${a}T12:00:00`).getTime();
  return Math.round(ms / 86400000);
}

export default function HomePanel({
  transactions,
  branchReports,
  branchCash,
  openingByMonth,
  obligations,
  bankLedgerReviewed = {},
  period,
  branchFilter,
  onOpen,
}: Props) {
  const today = tbilisiToday();
  const [done, setDone] = useState<Record<string, boolean>>({});
  const scope = branchFilter;

  const stats = useMemo(
    () => computeScopePeriodStats(transactions, scope, period.from, period.to),
    [transactions, scope, period.from, period.to]
  );

  const balanceOpening = period.to >= FRESH_START_DATE ? undefined : branchCash;

  const balances = useMemo(() => {
    if (!inSharedTill(scope)) {
      return calcBalancesUpToDate(transactions, scope, balanceOpening, period.to, openingByMonth);
    }
    // ერთი ფილიალი საერთო სალაროდან — ფული ორივეს ერთად ითვლება
    return SHARED_TILL.map((b) => calcBalancesUpToDate(transactions, b, balanceOpening, period.to, openingByMonth)).reduce(
      (acc, x) => ({ ...acc, cash: acc.cash + x.cash, card: acc.card + x.card, bank: acc.bank + x.bank }),
      { total: 0, cash: 0, card: 0, bank: 0, credit: 0, revenue: 0, expenses: 0 }
    );
  }, [transactions, scope, balanceOpening, period.to, openingByMonth]);

  const branchRows = useMemo(() => {
    const list = branchFilter === "ყველა" ? BRANCHES : [branchFilter];
    return list
      .map((b) => {
        const s = computeScopePeriodStats(transactions, b, period.from, period.to);
        const bal = calcBalancesUpToDate(transactions, b, balanceOpening, period.to, openingByMonth);
        const salesCount = transactions.filter(
          (t) => t.type === "sale" && txInPeriod(t.date, period.from, period.to) && txMatchesBranchFilter(t, b)
        ).length;
        return {
          branch: b,
          revenue: s.revenueTotal,
          expense: s.expenseOperating,
          net: s.revenueTotal - s.expenseOperating,
          cash: bal.cash,
          salesCount,
        };
      })
      .sort((a, b) => {
        // საერთო სალაროს ფილიალები ერთად, თავში
        const ga = SHARED_TILL.indexOf(a.branch);
        const gb = SHARED_TILL.indexOf(b.branch);
        if (ga >= 0 || gb >= 0) return (ga < 0 ? 99 : ga) - (gb < 0 ? 99 : gb);
        return b.revenue - a.revenue;
      });
  }, [transactions, branchFilter, period.from, period.to, balanceOpening, openingByMonth]);

  /** საერთო სალარო (ქუთაისი + დისტრიბუცია) — მხოლოდ მაშინ, როცა ორივე ჩანს */
  const sharedTill = useMemo(() => {
    const rows = branchRows.filter((r) => SHARED_TILL.includes(r.branch));
    if (rows.length < 2) return null;
    return rows.reduce(
      (acc, r) => ({
        revenue: acc.revenue + r.revenue,
        expense: acc.expense + r.expense,
        net: acc.net + r.net,
        cash: acc.cash + r.cash,
      }),
      { revenue: 0, expense: 0, net: 0, cash: 0 }
    );
  }, [branchRows]);

  /** სალაროები: საერთო (ქუთ.+დისტრ.) + დანარჩენი ცალ-ცალკე */
  const tills = useMemo(() => {
    const list: { label: string; cash: number }[] = [];
    if (sharedTill) list.push({ label: SHARED_TILL_LABEL, cash: sharedTill.cash });
    for (const r of branchRows) {
      if (sharedTill && SHARED_TILL.includes(r.branch)) continue;
      if (inSharedTill(r.branch)) {
        list.push({ label: `${SHARED_TILL_LABEL} (საერთო)`, cash: balances.cash });
        continue;
      }
      list.push({ label: r.branch, cash: r.cash });
    }
    return list;
  }, [branchRows, sharedTill, balances.cash]);

  const branchTotals = useMemo(
    () =>
      branchRows.reduce(
        (acc, r) => ({
          revenue: acc.revenue + r.revenue,
          expense: acc.expense + r.expense,
          net: acc.net + r.net,
          cash: acc.cash + r.cash,
        }),
        { revenue: 0, expense: 0, net: 0, cash: 0 }
      ),
    [branchRows]
  );

  const obligationRows = useMemo(() => {
    const items = obligations[currentMonth()] ?? [];
    return items
      .filter((o) => branchFilter === "ყველა" || o.branch === "ყველა" || o.branch === branchFilter || o.branch === "საერთო")
      .map((o) => ({ o, left: obligationRemaining(o) }))
      .filter((r) => r.left > 0.004);
  }, [obligations, branchFilter]);

  const payable = obligationRows.reduce((s, r) => s + r.left, 0);
  const overdue = obligationRows.filter((r) => r.o.plannedPayDate && r.o.plannedPayDate.slice(0, 10) < today);
  const overdueSum = overdue.reduce((s, r) => s + r.left, 0);
  const dueSoon = obligationRows
    .filter((r) => {
      const d = r.o.plannedPayDate?.slice(0, 10);
      return d && d >= today && isDueUrgent(d, today);
    })
    .sort((a, b) => (a.o.plannedPayDate ?? "").localeCompare(b.o.plannedPayDate ?? ""));

  const missingReports = useMemo(() => {
    const list = branchFilter === "ყველა" ? RETAIL_BRANCHES : RETAIL_BRANCHES.filter((b) => b === branchFilter);
    return list.filter((b) => !branchReports.some((r) => r.date === today && r.branch === b));
  }, [branchReports, branchFilter, today]);

  const unreviewedCount = useMemo(() => {
    let n = 0;
    for (const t of transactions) {
      if (t.type !== "sale" && t.type !== "deposit") continue;
      if (!txInPeriod(t.date, period.from, period.to)) continue;
      if (!txMatchesBranchFilter(t, branchFilter)) continue;
      const m = txPaymentMethod(t);
      if (m !== "ბარათი" && m !== "ანგარიშზე ჩარიცხვა") continue;
      if (t.type === "sale" && isCreditOrder(t) && isCreditOrderActive(t)) continue;
      if (bankLedgerReviewed[t.id]) continue;
      n += 1;
    }
    return n;
  }, [transactions, period.from, period.to, branchFilter, bankLedgerReviewed]);

  const daily = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of transactions) {
      if (t.type !== "sale") continue;
      if (!txInPeriod(t.date, period.from, period.to)) continue;
      if (!txMatchesBranchFilter(t, branchFilter)) continue;
      const d = t.date.slice(0, 10);
      map.set(d, (map.get(d) ?? 0) + t.amount);
    }
    const days: { day: string; value: number }[] = [];
    const end = period.to < today ? period.to : today;
    let cur = period.from;
    let guard = 0;
    while (cur <= end && guard < 62) {
      days.push({ day: cur, value: map.get(cur) ?? 0 });
      const next = new Date(`${cur}T12:00:00`);
      next.setDate(next.getDate() + 1);
      cur = next.toISOString().slice(0, 10);
      guard += 1;
    }
    const max = Math.max(0, ...days.map((d) => d.value));
    const best = days.find((d) => d.value === max && max > 0);
    return { days, max, best };
  }, [transactions, period.from, period.to, branchFilter, today]);

  const todos = useMemo(() => {
    const list: Todo[] = [];
    for (const r of dueSoon.slice(0, 2)) {
      const d = r.o.plannedPayDate!.slice(0, 10);
      list.push({
        id: `due-${r.o.id}`,
        tone: d === today ? "red" : "amber",
        title: `${r.o.name} — ${d === today ? "ვადა დღეს" : `ვადა ${d.slice(8, 10)}.${d.slice(5, 7)}`}`,
        meta: `${formatMoney(r.left)}${r.o.branch && r.o.branch !== "ყველა" ? ` · ${r.o.branch}` : ""}`,
        action: "გადახდა",
        tab: "obligations",
      });
    }
    if (overdue.length) {
      const oldest = overdue
        .map((r) => r.o.plannedPayDate!.slice(0, 10))
        .sort()[0];
      list.push({
        id: "overdue",
        tone: "red",
        title: `${overdue.length} გადასახადი ვადაგადაცილებულია`,
        meta: `${formatMoney(overdueSum)} · ყველაზე ძველი ${daysBetween(oldest, today)} დღით გვიან`,
        action: "ნახვა",
        tab: "obligations",
      });
    }
    if (missingReports.length) {
      list.push({
        id: "reports",
        tone: "amber",
        title: "დღის რეპორტი არ მოსულა",
        meta: missingReports.join(", "),
        action: "ფილიალები",
        tab: "branches",
      });
    }
    for (const r of tills) {
      if (r.cash < -0.004) {
        list.push({
          id: `neg-${r.label}`,
          tone: "amber",
          title: `${r.label}: სალარო მინუსშია`,
          meta: `${formatMoney(r.cash)} — შეამოწმე გაუტარებელი შემოსავალი ან ხარჯის წყარო`,
          action: "შემოწმება",
          tab: "balances",
        });
      }
    }
    if (unreviewedCount > 0) {
      list.push({
        id: "unreviewed",
        tone: "blue",
        title: `${unreviewedCount} ჩარიცხვა შეუმოწმებელია`,
        meta: "ატვირთე ბანკის ამონაწერი შესადარებლად",
        action: "ბანკი",
        tab: "bank",
      });
    }
    if (branchFilter === "ყველა" && Math.abs(branchTotals.revenue - stats.revenueTotal) > 0.5) {
      list.push({
        id: "mismatch",
        tone: "blue",
        title: "ჯამები არ ემთხვევა",
        meta: `ფილიალები ${formatMoney(branchTotals.revenue)} · სულ ${formatMoney(stats.revenueTotal)}`,
        action: "დეტალები",
        tab: "overview",
      });
    }
    return list;
  }, [dueSoon, overdue, overdueSum, missingReports, tills, branchRows, unreviewedCount, branchFilter, branchTotals.revenue, stats.revenueTotal, today]);

  const left = todos.filter((t) => !done[t.id]).length;
  const moneyNow = balances.cash + balances.card + balances.bank;
  const accountNow = balances.card + balances.bank;
  const gap = moneyNow - payable;
  const coverPct = payable > 0 ? Math.max(0, Math.min(100, (moneyNow / payable) * 100)) : 100;
  const profit = stats.revenueTotal - stats.expenseOperating;
  const margin = stats.revenueTotal > 0 ? (profit / stats.revenueTotal) * 100 : 0;

  return (
    <div className="space-y-5">
      <section aria-label="მთავარი მაჩვენებლები" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className={`${card} p-5`}>
          <p className="text-sm text-zinc-400">შემოსავალი</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-zinc-50">{formatMoney(stats.revenueTotal)}</p>
          <p className="mt-1 text-xs text-zinc-500">
            ქეში {money(stats.revenueCash)} · ბარათი {money(stats.revenueCard)} · ჩარიცხვა {money(stats.revenueBank)}
          </p>
        </div>
        <div className={`${card} p-5`}>
          <p className="text-sm text-zinc-400">ხარჯი</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-zinc-50">{formatMoney(stats.expenseOperating)}</p>
          <p className="mt-1 text-xs text-zinc-500">ოპერაციული · {period.label}</p>
        </div>
        <div className="rounded-2xl bg-[#0F7B53] p-5 text-[#FFFFFF]">
          <p className="text-sm text-[#D5F0E3]">მოგება</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{formatMoney(profit)}</p>
          <p className="mt-1 text-xs text-[#D5F0E3]">შემოსავლის {margin.toFixed(1)}%</p>
        </div>
        <div className={`${card} p-5`}>
          <div className="flex justify-between gap-2 text-sm text-zinc-400">
            <span>ფული ახლა</span>
            <span>გადასახდელი</span>
          </div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-semibold tabular-nums text-zinc-50">{money(moneyNow)}</span>
            <span className="text-base font-semibold tabular-nums text-amber-400">{money(payable)}</span>
          </div>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-red-950" aria-hidden="true">
            <div className="h-full bg-emerald-500" style={{ width: `${coverPct}%` }} />
          </div>
          <p className={`mt-1.5 text-xs font-medium ${gap < 0 ? "text-red-400" : "text-emerald-400"}`}>
            {gap < 0 ? `აკლია ${formatMoney(-gap)}` : `რჩება ${formatMoney(gap)}`}
            <span className="font-normal text-zinc-500">
              {" "}
              · ქეში {money(balances.cash)} · ანგარიში {money(accountNow)}
            </span>
          </p>
        </div>
      </section>

      <div className="flex flex-wrap items-start gap-4">
        <div className="flex min-w-0 flex-[3_1_520px] flex-col gap-4">
          <section className={`${card} p-5`}>
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-base font-semibold text-zinc-100">ფილიალები</h2>
              <span className="text-xs text-zinc-500">{period.label}</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] text-sm">
                <thead>
                  <tr className="border-b border-zinc-800 text-xs text-zinc-500">
                    <th scope="col" className="py-2 pr-3 text-left font-medium">ფილიალი</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">შემოსავალი</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">ხარჯი</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">მოგება</th>
                    <th scope="col" className="py-2 pl-3 text-right font-medium">სალარო</th>
                  </tr>
                </thead>
                <tbody>
                  {branchRows.map((r) => {
                    const shared = sharedTill !== null && SHARED_TILL.includes(r.branch);
                    const lastShared = shared && r.branch === SHARED_TILL[SHARED_TILL.length - 1];
                    const singleShared = sharedTill === null && inSharedTill(r.branch);
                    const cash = singleShared ? balances.cash : r.cash;
                    return (
                      <Fragment key={r.branch}>
                        <tr className={shared ? "" : "border-b border-zinc-800/70"}>
                          <th scope="row" className={`py-2.5 pr-3 text-left font-medium text-zinc-100 ${shared ? "pl-3" : ""}`}>
                            {r.branch}
                            <span className="block text-xs font-normal text-zinc-500">{r.salesCount} გაყიდვა</span>
                          </th>
                          <td className="px-3 py-2.5 text-right tabular-nums">{money(r.revenue)}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{money(r.expense)}</td>
                          <td className={`px-3 py-2.5 text-right font-semibold tabular-nums ${signCls(r.net)}`}>{money(r.net)}</td>
                          {shared ? (
                            <td className="py-2.5 pl-3 text-right text-xs text-zinc-500" title="საერთო სალარო — იხ. ქვემოთ">
                              საერთო ↓
                            </td>
                          ) : (
                            <td className={`py-2.5 pl-3 text-right tabular-nums ${cash < -0.004 ? "text-red-400" : ""}`}>
                              {money(cash)}
                              {singleShared && (
                                <span className="block text-[11px] text-zinc-500">საერთო სალარო</span>
                              )}
                            </td>
                          )}
                        </tr>
                        {lastShared && sharedTill && (
                          <tr className="border-b border-zinc-800/70 bg-zinc-800/30">
                            <th scope="row" className="py-2.5 pl-3 pr-3 text-left font-semibold text-zinc-100">
                              {SHARED_TILL_LABEL}
                              <span className="block text-xs font-normal text-zinc-500">ერთი სალარო</span>
                            </th>
                            <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{money(sharedTill.revenue)}</td>
                            <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{money(sharedTill.expense)}</td>
                            <td className={`px-3 py-2.5 text-right font-semibold tabular-nums ${signCls(sharedTill.net)}`}>
                              {money(sharedTill.net)}
                            </td>
                            <td
                              className={`py-2.5 pl-3 text-right font-semibold tabular-nums ${
                                sharedTill.cash < -0.004 ? "text-red-400" : ""
                              }`}
                            >
                              {money(sharedTill.cash)}
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
                {branchRows.length > 1 && (
                  <tfoot>
                    <tr className="font-semibold text-zinc-100">
                      <th scope="row" className="pt-2.5 pr-3 text-left">სულ</th>
                      <td className="px-3 pt-2.5 text-right tabular-nums">{money(branchTotals.revenue)}</td>
                      <td className="px-3 pt-2.5 text-right tabular-nums">{money(branchTotals.expense)}</td>
                      <td className={`px-3 pt-2.5 text-right tabular-nums ${signCls(branchTotals.net)}`}>{money(branchTotals.net)}</td>
                      <td className="pl-3 pt-2.5 text-right tabular-nums">{money(branchTotals.cash)}</td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            <p className="mt-3 text-xs text-zinc-500">
              სალარო = ქეში ხელზე. დისტრიბუციის ფული ქუთაისის სალაროში გროვდება და იქიდან იხარჯება, ამიტომ ორივეს ერთი
              სალარო აქვს. ანგარიშზე (ბარათი + ჩარიცხვები): {formatMoney(accountNow)}.
            </p>
          </section>

          <section className={`${card} p-5`}>
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-base font-semibold text-zinc-100">დღიური გაყიდვები</h2>
              {daily.best && (
                <span className="text-xs text-zinc-500">
                  საუკეთესო: {daily.best.day.slice(8, 10)}.{daily.best.day.slice(5, 7)} — {formatMoney(daily.best.value)}
                </span>
              )}
            </div>
            {daily.days.length > 1 ? (
              <>
                <div
                  role="img"
                  aria-label="დღიური გაყიდვები"
                  className="flex h-32 items-end gap-1 border-b border-zinc-700"
                >
                  {daily.days.map((d) => (
                    <div
                      key={d.day}
                      title={`${d.day} — ${formatMoney(d.value)}`}
                      className={`min-w-0 flex-1 rounded-t ${
                        d.value === daily.max && d.value > 0
                          ? "bg-emerald-500"
                          : d.value > 0
                            ? "bg-emerald-500/40"
                            : "bg-zinc-700"
                      }`}
                      style={{ height: `${daily.max > 0 ? Math.max(2, (d.value / daily.max) * 120) : 2}px` }}
                    />
                  ))}
                </div>
                <div className="mt-1 flex gap-1">
                  {daily.days.map((d) => (
                    <span key={d.day} className="min-w-0 flex-1 text-center text-[10px] tabular-nums text-zinc-500">
                      {Number(d.day.slice(8, 10))}
                    </span>
                  ))}
                </div>
              </>
            ) : (
              <p className="text-sm text-zinc-500">
                {daily.days[0] ? `${formatMoney(daily.days[0].value)} — აირჩიე „თვე“ გრაფიკისთვის` : "მონაცემები არ არის"}
              </p>
            )}
          </section>
        </div>

        <section className={`${card} min-w-0 flex-[2_1_340px] p-5`}>
          <div className="mb-1 flex items-baseline justify-between gap-2">
            <h2 className="text-base font-semibold text-zinc-100">დღის საქმეები</h2>
            <span className="text-xs text-zinc-500">{left} დარჩა</span>
          </div>
          {todos.length === 0 ? (
            <p className="py-6 text-sm text-zinc-500">ყველაფერი რიგზეა ✓</p>
          ) : (
            <ul>
              {todos.map((t) => {
                const isDone = !!done[t.id];
                return (
                  <li key={t.id} className="flex items-start gap-3 border-b border-zinc-800/70 py-3 last:border-b-0">
                    <span
                      aria-hidden="true"
                      className={`mt-1.5 h-2.5 w-2.5 flex-none rounded-full ${isDone ? "bg-zinc-600" : TONE_DOT[t.tone]}`}
                    />
                    <div className="min-w-0 flex-1">
                      <p className={`text-sm font-semibold ${isDone ? "text-zinc-500 line-through" : "text-zinc-100"}`}>
                        {t.title}
                      </p>
                      <p className="text-xs text-zinc-500">{t.meta}</p>
                    </div>
                    <div className="flex flex-none flex-col items-end gap-1">
                      <button
                        type="button"
                        className="rounded-lg border border-zinc-700 px-3 py-1.5 text-xs font-semibold text-zinc-100 hover:border-emerald-600 hover:text-emerald-300"
                        onClick={() => onOpen(t.tab)}
                      >
                        {t.action}
                      </button>
                      <button
                        type="button"
                        className="text-[11px] text-zinc-500 hover:text-zinc-300"
                        onClick={() => setDone((m) => ({ ...m, [t.id]: !isDone }))}
                      >
                        {isDone ? "დაბრუნება" : "შესრულდა"}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
