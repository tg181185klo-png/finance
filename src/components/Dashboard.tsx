"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type {
  AttendanceRecord,
  Branch,
  BranchCash,
  BranchDailyReport,
  Employee,
  Expense,
  ExpenseBranch,
  ExpenseCategory,
  ExpensePaymentMethod,
  Obligation,
  PaymentMethod,
  PaymentStatus,
  Product,
  Sale,
  Store,
  Transaction,
  TxRecurrence,
} from "@/lib/types";
import ReportsPanel from "@/components/ReportsPanel";
import OverviewPanel from "@/components/OverviewPanel";
import ExpensesPanel from "@/components/ExpensesPanel";
import CardSpendPanel from "@/components/CardSpendPanel";
import EmployeesPanel from "@/components/EmployeesPanel";
import EmployeeBonusPanel from "@/components/EmployeeBonusPanel";
import ClientsPanel from "@/components/ClientsPanel";
import BranchesPanel from "@/components/BranchesPanel";
import BranchesPaymentsHub from "@/components/BranchesPaymentsHub";
import BankAccountPanel from "@/components/BankAccountPanel";
import ActivityPanel from "@/components/ActivityPanel";
import CostingPanel from "@/components/CostingPanel";
import HomePanel from "@/components/HomePanel";
import {
  DASHBOARD_SECTIONS,
  sectionForTab,
  type DashboardSectionId,
  hiddenDashboardTabs,
  readHiddenTabIds,
  visibleDashboardTabs,
  writeHiddenTabIds,
  type DashboardTabId,
} from "@/lib/dashboard-menu";
import BalancesPanel from "@/components/BalancesPanel";
import OpeningBalancesSummary from "@/components/OpeningBalancesSummary";
import AccountingSystemPanel from "@/components/AccountingSystemPanel";
import OwnerMetricsPanel from "@/components/OwnerMetricsPanel";
import ReceivablesPanel from "@/components/ReceivablesPanel";
import { ClickableFlowStat, FlowDrillPanel, useFlowDrill } from "@/components/FlowDrillDown";
import ThemeToggle from "@/components/ThemeToggle";
import TransactionTable, { type SaleEditPatch } from "@/components/TransactionTable";
import BranchActivityPanel from "@/components/BranchActivityPanel";
import { groupTransactionsForDisplay } from "@/lib/tx-display-groups";
import {
  BRANCHES,
  CATEGORIES,
  EXPENSE_BRANCHES,
  EXPENSE_PAYMENT_METHODS,
  PAYMENT_METHODS,
  SETTLEMENT_PAYMENT_METHODS,
  PAYMENT_STATUSES,
  TX_RECURRENCE,
  OTHER_SALE_PRODUCT,
  isOtherSaleProduct,
} from "@/lib/dashboard-data";
import {
  calcBalancesUpToDate,
  clearLegacyTransactions,
  currentMonth,
  emptyBranchCash,
  formatDate,
  formatMoney,
  getStock,
  loadLegacyTransactions,
  monthStartEnd,
  paymentMethodLabel,
  paymentsForObligation,
  paymentsForSale,
  deliveriesForSale,
  isDueUrgent,
  obligationSummary,
  obligationMonthAccrued,
  saleCreditPaid,
  saleCreditRemaining,
  saleQuantityDelivered,
  isPaidGoodsToDeliver,
  saleQuantityRemaining,
  isCreditOrder,
  isCreditOrderFullyComplete,
  isCreditOrderActive,
  isSettlementPaymentMethod,
  uid,
} from "@/lib/utils";
import { mergeStore, isStorePayload } from "@/lib/store-merge";
import { type PeriodMode, resolvePeriod, periodFlow, filterOperationalTransactions, txInPeriod } from "@/lib/period-filter";
import { txMatchesBranchFilter } from "@/lib/branch-allocation";
import { FRESH_START_DATE, OPERATIONAL_DATA_FROM } from "@/lib/report-config";
import { PRODUCTS_REFRESH_MS, STORE_REFRESH_MS } from "@/lib/sheets-config";
import { env } from "@/lib/env";
import { confirmedActionPin } from "@/lib/action-password";

function branchLink(token: string) {
  // ყოველთვის იმ დომენს იყენებს, რომლითაც ადმინი გახსნილია (მაგ. finance-eight-ruddy-60)
  const base =
    (typeof window !== "undefined" ? window.location.origin : "") ||
    env.appUrl ||
    "";
  return `${base}/f/${token}`;
}

function adminPanelUrl() {
  if (typeof window !== "undefined" && window.location.origin) return window.location.origin;
  return env.appUrl || "";
}

const inputCls = "w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm focus:border-emerald-500";
const labelCls = "mb-1 block text-xs text-zinc-400";
const btnCls = "rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium hover:bg-emerald-500 disabled:opacity-40";

type Tab = DashboardTabId;

function parseNum(raw: string): number {
  if (!raw.trim()) return 0;
  const n = parseFloat(raw);
  return Number.isFinite(n) ? n : 0;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className={labelCls}>{label}</label>
      {children}
    </div>
  );
}

function Stat({ label, value, accent }: { label: string; value: string; accent?: string }) {
  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
      <p className="text-xs text-zinc-500">{label}</p>
      <p className={`mt-1 text-xl font-semibold ${accent ?? ""}`}>{value}</p>
    </div>
  );
}

async function apiTx(method: string, body?: object, qs = "") {
  const res = await fetch(`/api/transactions${qs}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "შეცდომა");
  return data;
}

type DashboardProps = {
  onLogout?: () => void | Promise<void>;
};

export default function Dashboard({ onLogout }: DashboardProps = {}) {
  const [tab, setTab] = useState<Tab>("home");
  const [menuOpen, setMenuOpen] = useState(true);
  const [hiddenTabs, setHiddenTabs] = useState<DashboardTabId[]>([]);
  const [store, setStore] = useState<Store | null>(null);
  const [storeWarning, setStoreWarning] = useState("");
  const [products, setProducts] = useState<Product[]>([]);
  const [productSource, setProductSource] = useState("");
  const [productWarning, setProductWarning] = useState("");
  const [productsUpdatedAt, setProductsUpdatedAt] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<Branch | "ყველა">("ყველა");
  const [periodMode, setPeriodMode] = useState<PeriodMode>("month");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [saveMsg, setSaveMsg] = useState("");
  const [distribuciaNote, setDistribuciaNote] = useState("");
  const skipCashAutoSave = useRef(true);
  const skipStockAutoSave = useRef(true);
  /** Bumped on local patches so in-flight /api/store polls cannot overwrite fresher UI state. */
  const storeLoadGen = useRef(0);
  const storeRevision = useRef<string | null>(null);

  // Sale form
  const [sBranch, setSBranch] = useState<Branch>("ქუთაისი");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Product | null>(null);
  const [qty, setQty] = useState(1);
  const [price, setPrice] = useState(0);
  const [payStatus, setPayStatus] = useState<PaymentStatus>("სრულად გადახდილი");
  const [payMethod, setPayMethod] = useState<PaymentMethod>("ქეში (ნაღდი)");
  const [cardFee, setCardFee] = useState("");
  const [sRecurrence, setSRecurrence] = useState<TxRecurrence>("ერთჯერადი");
  const [sComment, setSComment] = useState("");
  const [otherSaleName, setOtherSaleName] = useState("");
  const [saleProductListOpen, setSaleProductListOpen] = useState(false);
  const [buyerName, setBuyerName] = useState("");
  const [saleEmployeeId, setSaleEmployeeId] = useState("");
  const [creditAdvance, setCreditAdvance] = useState("");
  const [creditDueDate, setCreditDueDate] = useState("");
  const [creditPayInputs, setCreditPayInputs] = useState<Record<string, string>>({});
  const [creditPayDates, setCreditPayDates] = useState<Record<string, string>>({});
  const [creditDeliverInputs, setCreditDeliverInputs] = useState<Record<string, string>>({});
  const [creditPayMethods, setCreditPayMethods] = useState<Record<string, PaymentMethod>>({});
  const [creditPayBranches, setCreditPayBranches] = useState<Record<string, Branch>>({});

  // Expense form
  const [eBranch, setEBranch] = useState<ExpenseBranch>("საერთო");
  const [category, setCategory] = useState<ExpenseCategory>("საწვავი");
  const [eAmount, setEAmount] = useState("");
  const [eRecurrence, setERecurrence] = useState<TxRecurrence>("ერთჯერადი");
  const [eComment, setEComment] = useState("");
  const [eSpentBy, setESpentBy] = useState("");
  const [ePayMethod, setEPayMethod] = useState<ExpensePaymentMethod>("ქეში (ნაღდი)");
  const [eDate, setEDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [sDate, setSDate] = useState(() => new Date().toISOString().slice(0, 10));

  // Obligations
  const [obMonth, setObMonth] = useState(currentMonth());
  const [obName, setObName] = useState("");
  const [obAmount, setObAmount] = useState("");
  const [obBranch, setObBranch] = useState<ExpenseBranch | "ყველა">("ყველა");
  const [obCategory, setObCategory] = useState<ExpenseCategory>("ხელფასი");
  const [obComment, setObComment] = useState("");
  const [obRecurring, setObRecurring] = useState(false);
  const [obEmployeeId, setObEmployeeId] = useState("");
  const [obPlannedPayDate, setObPlannedPayDate] = useState("");
  const [obResponsible, setObResponsible] = useState("");
  const [obPlannedPayMethod, setObPlannedPayMethod] = useState<PaymentMethod>("ქეში (ნაღდი)");

  // Obligation payment
  const [obPayInputs, setObPayInputs] = useState<Record<string, string>>({});
  const [obPayMethods, setObPayMethods] = useState<Record<string, PaymentMethod>>({});
  const [obPayBranches, setObPayBranches] = useState<Record<string, ExpenseBranch>>({});
  const [expandedObId, setExpandedObId] = useState<string | null>(null);
  const [obEditName, setObEditName] = useState("");
  const [obEditDue, setObEditDue] = useState("");
  const [obEditAmount, setObEditAmount] = useState("");
  const [obEditCategory, setObEditCategory] = useState<ExpenseCategory>("სხვა");
  const [showAddOb, setShowAddOb] = useState(false);
  const [collapsedObCat, setCollapsedObCat] = useState<Record<string, boolean>>({});
  const [showRecurring, setShowRecurring] = useState(false);
  const [showGoodsOb, setShowGoodsOb] = useState(false);
  const [showRecvOb, setShowRecvOb] = useState(true);
  const [showPayOb, setShowPayOb] = useState(true);

  // Inventory
  const [invBranch, setInvBranch] = useState<Branch>("ქუთაისი");
  const [invSearch, setInvSearch] = useState("");
  const [invSelected, setInvSelected] = useState<Product | null>(null);
  const [invQty, setInvQty] = useState("");
  const [cashForm, setCashForm] = useState({ cash: "", card: "", bank: "" });
  const [invFilter, setInvFilter] = useState<Branch | "ყველა">("ყველა");

  function runWithPin(action: () => void | Promise<void>) {
    void action();
  }

  const saveInventory = useCallback(async (body: object) => {
    const res = await fetch("/api/inventory", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "შენახვა ვერ მოხერხდა");
    return data as {
      inventory?: Store["inventory"];
      branchCash?: Store["branchCash"];
      openingByMonth?: Store["openingByMonth"];
    };
  }, []);

  const loadProducts = useCallback(async () => {
    const res = await fetch("/api/products", { cache: "no-store" });
    const d = await res.json();
    if (d.error && !d.products?.length) setError(d.error);
    if (d.warning) setProductWarning(d.warning);
    else setProductWarning("");
    setProductSource(d.source ?? "");
    setProductsUpdatedAt(d.updatedAt ?? "");
    const list = (d.products ?? []) as Product[];
    setProducts(list);
    setSelected((prev) => {
      if (!prev) return prev;
      return list.find((p) => p.code === prev.code) ?? prev;
    });
    return list;
  }, []);

  useEffect(() => {
    setHiddenTabs(readHiddenTabIds());
  }, []);

  useEffect(() => {
    try {
      if (localStorage.getItem("finance-sidebar-open") === "0") setMenuOpen(false);
    } catch {
      /* ignore */
    }
  }, []);

  function toggleMenu() {
    setMenuOpen((open) => {
      const next = !open;
      try {
        localStorage.setItem("finance-sidebar-open", next ? "1" : "0");
      } catch {
        /* ignore */
      }
      return next;
    });
  }

  const menuTabs = useMemo(() => visibleDashboardTabs(hiddenTabs), [hiddenTabs]);
  const hiddenMenuTabs = useMemo(() => hiddenDashboardTabs(hiddenTabs), [hiddenTabs]);
  const visibleSections = useMemo(
    () =>
      DASHBOARD_SECTIONS.map((s) => ({ ...s, tabs: s.tabs.filter((t) => menuTabs.some((v) => v.id === t.id)) })).filter(
        (s) => s.tabs.length > 0
      ),
    [menuTabs]
  );
  const activeSection = useMemo(() => sectionForTab(tab), [tab]);
  const sectionTabs = useMemo(
    () => activeSection.tabs.filter((t) => menuTabs.some((v) => v.id === t.id)),
    [activeSection, menuTabs]
  );
  const lastTabBySection = useRef<Partial<Record<DashboardSectionId, DashboardTabId>>>({});
  useEffect(() => {
    lastTabBySection.current[activeSection.id] = tab;
  }, [activeSection.id, tab]);
  function openSection(id: DashboardSectionId) {
    const section = visibleSections.find((s) => s.id === id);
    if (!section) return;
    const remembered = lastTabBySection.current[id];
    const next = remembered && section.tabs.some((t) => t.id === remembered) ? remembered : section.tabs[0].id;
    setTab(next);
  }

  function unhideTab(id: DashboardTabId) {
    const next = hiddenTabs.filter((t) => t !== id);
    setHiddenTabs(next);
    writeHiddenTabIds(next);
    setTab(id);
  }

  const loadStore = useCallback(async () => {
    const gen = ++storeLoadGen.current;
    try {
      const res = await fetch("/api/store", { cache: "no-store" });
      const raw = await res.json();
      if (!res.ok) {
        throw new Error(raw.error || "მონაცემების ჩატვირთვა ვერ მოხერხდა");
      }
      if (!isStorePayload(raw)) {
        throw new Error("მონაცემების ფორმატი არასწორია");
      }
      const data = mergeStore(raw);
      const revision = res.headers.get("x-store-updated-at");
      if (revision) storeRevision.current = revision;
      if (gen !== storeLoadGen.current) return data;
      setStore(data);
      setStoreWarning("");
      return data;
    } catch (e) {
      const msg = e instanceof Error ? e.message : "მონაცემების ჩატვირთვა ვერ მოხერხდა";
      if (gen !== storeLoadGen.current) return mergeStore({});
      // შეცდომისას ძველი store არ იშლება ცარიელით — რომ UI შემთხვევით არ გადაწეროს ბაზას
      setStore((prev) => prev ?? null);
      setStoreWarning(msg);
      return null;
    }
  }, []);

  const applyLocalStore = useCallback((updater: (prev: Store) => Store) => {
    storeLoadGen.current += 1;
    setStore((prev) => (prev ? updater(prev) : prev));
  }, []);

  useEffect(() => {
    (async () => {
      const legacy = loadLegacyTransactions();
      if (legacy.length) {
        await apiTx("POST", { migrate: legacy });
        clearLegacyTransactions();
      }
      await loadStore();
      await loadProducts().catch(() => setError("პროდუქტების ჩატვირთვა ვერ მოხერხდა"));
      setLoading(false);
    })();
  }, [loadStore, loadProducts]);

  useEffect(() => {
    const id = setInterval(() => {
      loadProducts().catch(() => {});
    }, PRODUCTS_REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") loadProducts().catch(() => {});
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [loadProducts]);

  useEffect(() => {
    if (loading) return;
    let stopped = false;
    async function watchStore() {
      if (document.visibilityState === "hidden") return;
      try {
        const res = await fetch("/api/store?rev=1", { cache: "no-store" });
        if (stopped || !res.ok) return;
        const data = (await res.json()) as { updatedAt?: unknown };
        const next = typeof data.updatedAt === "string" ? data.updatedAt : null;
        if (!next || storeRevision.current === next) return;
        storeRevision.current = next;
        await loadStore();
      } catch {
        /* შემოწმების შეცდომა ეკრანს არ ანგრევს */
      }
    }
    const id = setInterval(() => {
      void watchStore();
    }, STORE_REFRESH_MS);
    return () => {
      stopped = true;
      clearInterval(id);
    };
  }, [loading, loadStore]);

  useEffect(() => {
    if (loading) return;
    function refreshNow() {
      if (document.visibilityState === "visible") {
        loadStore().catch(() => {});
      }
    }
    document.addEventListener("visibilitychange", refreshNow);
    window.addEventListener("focus", refreshNow);
    return () => {
      document.removeEventListener("visibilitychange", refreshNow);
      window.removeEventListener("focus", refreshNow);
    };
  }, [loading, loadStore]);

  useEffect(() => {
    if (loading) return;
    let stopped = false;
    async function syncDistribucia() {
      if (document.visibilityState === "hidden") return;
      try {
        const res = await fetch("/api/distribucia/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ auto: true, from: "2026-05-01" }),
        });
        const data = (await res.json()) as {
          unchanged?: boolean;
          imported?: number;
          transactions?: Transaction[];
        };
        if (stopped || !res.ok || data.unchanged || !Array.isArray(data.transactions)) return;
        applyLocalStore((prev) => ({ ...prev, transactions: data.transactions as Transaction[] }));
        setDistribuciaNote(`დისტრიბუცია განახლდა · ${data.imported ?? 0} ხაზი`);
      } catch {
        if (!stopped) setDistribuciaNote("დისტრიბუციის სინქრონი ამ წუთში ვერ მოხერხდა");
      }
    }
    void syncDistribucia();
    const id = setInterval(syncDistribucia, 60_000);
    return () => {
      stopped = true;
      clearInterval(id);
    };
  }, [loading, applyLocalStore]);

  const activeStore = store ?? mergeStore({});
  const tx = activeStore.transactions;
  const operationalTx = useMemo(() => filterOperationalTransactions(tx), [tx]);

  const period = useMemo(
    () => resolvePeriod(periodMode, customFrom, customTo),
    [periodMode, customFrom, customTo]
  );

  const periodStats = useMemo(
    () => periodFlow(operationalTx, filter, period.from, period.to),
    [operationalTx, filter, period.from, period.to]
  );

  const { drill: mainDrill, toggle: toggleMainDrill, close: closeMainDrill, isActive: isMainDrillActive } =
    useFlowDrill();
  const mainFlowScope = filter === "ყველა" ? "ყველა" : filter;

  const mainTabRows = useMemo(() => {
    return operationalTx
      .filter((t) => {
        if (t.type !== "sale") return false;
        if (!txInPeriod(t.date, period.from, period.to)) return false;
        if (filter !== "ყველა" && !txMatchesBranchFilter(t, filter)) return false;
        return true;
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [operationalTx, filter, period.from, period.to]);

  const mainTabGroupCount = useMemo(
    () => groupTransactionsForDisplay(mainTabRows).length,
    [mainTabRows]
  );

  function ensureSaleVisibleInPeriod(saleDate: string) {
    const d = saleDate.slice(0, 10);
    const today = new Date().toISOString().slice(0, 10);
    const { from: monthFrom, to: monthTo } = monthStartEnd(currentMonth());
    const inRange = (from: string, to: string) => d >= from && d <= to;

    if (periodMode === "custom" && customFrom && customTo && inRange(customFrom, customTo)) return;
    if (periodMode === "today" && d === today) return;
    if (periodMode === "month" && inRange(monthFrom, monthTo)) return;

    if (d === today) setPeriodMode("today");
    else if (inRange(monthFrom, monthTo)) setPeriodMode("month");
    else {
      setCustomFrom(d);
      setCustomTo(d);
      setPeriodMode("custom");
    }
  }

  const filteredProducts = useMemo(() => {
    const q = search.toLowerCase().trim();
    const showOther = !q || "სხვა".includes(q) || q.includes("სხვ");
    const list = !q
      ? products.slice(0, 8)
      : products.filter((p) => p.code.toLowerCase().includes(q) || p.name.toLowerCase().includes(q)).slice(0, 8);
    return showOther ? [OTHER_SALE_PRODUCT, ...list] : list;
  }, [products, search]);

  const saleIsOther = isOtherSaleProduct(selected);

  const balances = useMemo(() => {
    const fresh = period.to >= FRESH_START_DATE;
    return calcBalancesUpToDate(
      operationalTx,
      filter,
      fresh ? undefined : activeStore.branchCash,
      period.to,
      activeStore.openingByMonth
    );
  }, [operationalTx, filter, activeStore.branchCash, activeStore.openingByMonth, period.to]);
  const creditTx = useMemo(
    () =>
      operationalTx.filter((t): t is Sale => {
        if (t.type !== "sale" || !isCreditOrder(t)) return false;
        return txInPeriod(t.date, period.from, period.to);
      }),
    [operationalTx, period.from, period.to]
  );
  const openCreditOrders = useMemo(
    () => creditTx.filter((t) => isCreditOrderActive(t) && !isPaidGoodsToDeliver(t)),
    [creditTx]
  );
  const goodsToDeliver = useMemo(() => creditTx.filter((t) => isPaidGoodsToDeliver(t)), [creditTx]);
  const creditRemainingTotal = useMemo(() => openCreditOrders.reduce((s, t) => s + saleCreditRemaining(t), 0), [openCreditOrders]);
  const creditQtyRemainingTotal = useMemo(() => openCreditOrders.reduce((s, t) => s + saleQuantityRemaining(t), 0), [openCreditOrders]);
  const saleById = useMemo(() => {
    const m = new Map<string, Sale>();
    for (const t of tx) if (t.type === "sale") m.set(t.id, t);
    return m;
  }, [tx]);
  const creditHistory = useMemo(() => {
    type Row = {
      id: string;
      at: string;
      kind: "pay" | "deliver";
      saleId: string;
      buyer: string;
      branch: Branch;
      productName: string;
      amount?: number;
      quantity?: number;
      paymentMethod?: PaymentMethod;
    };
    const rows: Row[] = [];
    for (const p of activeStore.creditPayments ?? []) {
      const sale = saleById.get(p.saleId);
      if (!sale) continue;
      if (filter !== "ყველა" && sale.branch !== filter) continue;
      rows.push({
        id: p.id,
        at: p.paidAt,
        kind: "pay",
        saleId: p.saleId,
        buyer: sale.buyerName || sale.comment || sale.productName,
        branch: sale.branch,
        productName: sale.productName,
        amount: p.amount,
        paymentMethod: p.paymentMethod,
      });
    }
    for (const d of activeStore.creditDeliveries ?? []) {
      const sale = saleById.get(d.saleId);
      if (!sale) continue;
      if (filter !== "ყველა" && sale.branch !== filter) continue;
      rows.push({
        id: d.id,
        at: d.deliveredAt,
        kind: "deliver",
        saleId: d.saleId,
        buyer: sale.buyerName || sale.comment || sale.productName,
        branch: sale.branch,
        productName: sale.productName,
        quantity: d.quantity,
      });
    }
    return rows.sort((a, b) => b.at.localeCompare(a.at));
  }, [activeStore.creditPayments, activeStore.creditDeliveries, saleById, filter]);

  const obSummary = useMemo(
    () => obligationSummary(activeStore.obligations, obMonth, "ყველა"),
    [activeStore.obligations, obMonth]
  );

  const obByCategory = useMemo(() => {
    const map = new Map<
      string,
      { items: Obligation[]; remaining: number; paid: number; total: number }
    >();
    for (const o of obSummary.items) {
      const cat = o.category || "სხვა";
      const cur = map.get(cat) ?? { items: [], remaining: 0, paid: 0, total: 0 };
      cur.items.push(o);
      cur.total += o.amount;
      cur.paid += o.paid;
      cur.remaining += Math.max(0, o.amount - o.paid);
      map.set(cat, cur);
    }
    for (const cur of map.values()) {
      cur.items.sort((a, b) => {
        const ra = a.amount - a.paid;
        const rb = b.amount - b.paid;
        if (ra !== rb) return rb - ra;
        return a.name.localeCompare(b.name, "ka");
      });
    }
    return [...map.entries()]
      .sort((a, b) => b[1].remaining - a[1].remaining || a[0].localeCompare(b[0], "ka"))
      .map(([name, data]) => ({ name, ...data }));
  }, [obSummary.items]);

  const salaryEmployees = useMemo(() => {
    const list = (activeStore.employees ?? []).filter((e) => e.active !== false);
    const filtered =
      obBranch === "ყველა" ? list : list.filter((e) => e.branch === obBranch);
    return [...filtered].sort((a, b) => a.name.localeCompare(b.name, "ka"));
  }, [activeStore.employees, obBranch]);

  const recurringList = activeStore.recurringObligations;

  useEffect(() => {
    if (tab === "obligations") refresh();
  }, [obMonth, tab]);

  const branchReports = useMemo(
    () => (activeStore.branchReports ?? []).filter((r) => r.date >= OPERATIONAL_DATA_FROM),
    [activeStore.branchReports]
  );
  const inventory = activeStore.inventory;

  const inventoryRows = useMemo(() => {
    const codes = new Set<string>();
    for (const b of BRANCHES) {
      for (const code of Object.keys(inventory[b] ?? {})) codes.add(code);
    }
    for (const p of products) codes.add(p.code);
    const rows = [...codes].map((code) => {
      const product = products.find((p) => p.code === code);
      const perBranch = BRANCHES.map((b) => inventory[b]?.[code] ?? 0);
      const total = perBranch.reduce((s, n) => s + n, 0);
      return { code, name: product?.name ?? code, perBranch, total };
    });
    return rows
      .filter((r) => invFilter === "ყველა" || r.perBranch[BRANCHES.indexOf(invFilter)] > 0 || r.total > 0)
      .sort((a, b) => a.code.localeCompare(b.code));
  }, [inventory, products, invFilter]);

  const filteredInvProducts = useMemo(() => {
    const q = invSearch.toLowerCase().trim();
    if (!q) return products.slice(0, 8);
    return products.filter((p) => p.code.toLowerCase().includes(q) || p.name.toLowerCase().includes(q)).slice(0, 8);
  }, [products, invSearch]);

  const cashHydratedBranch = useRef<string | null>(null);
  useEffect(() => {
    if (!store) return;
    if (cashHydratedBranch.current === invBranch) return;
    cashHydratedBranch.current = invBranch;
    const book = store.openingByMonth?.[currentMonth()]?.[invBranch] ?? emptyBranchCash();
    setCashForm({
      cash: book.cash ? String(book.cash) : "",
      card: book.card ? String(book.card) : "",
      bank: book.bank ? String(book.bank) : "",
    });
    skipCashAutoSave.current = true;
  }, [store, invBranch]);

  useEffect(() => {
    if (skipCashAutoSave.current) {
      skipCashAutoSave.current = false;
      return;
    }
    const timer = setTimeout(async () => {
      try {
        setSaveMsg("ინახება...");
        const data = await saveInventory({
          action: "setCash",
          branch: invBranch,
          month: currentMonth(),
          cash: parseNum(cashForm.cash),
          card: parseNum(cashForm.card),
          bank: parseNum(cashForm.bank),
        });
        if (data.openingByMonth) {
          const openingByMonth = data.openingByMonth;
          applyLocalStore((prev) => ({ ...prev, openingByMonth }));
        }
        setError("");
        setSaveMsg("შენახულია ✓");
        setTimeout(() => setSaveMsg(""), 2000);
      } catch (e) {
        setError(e instanceof Error ? e.message : "შენახვა ვერ მოხერხდა");
        setSaveMsg("");
      }
    }, 600);
    return () => clearTimeout(timer);
  }, [cashForm, invBranch, saveInventory, applyLocalStore]);

  useEffect(() => {
    if (!invSelected) return;
    const quantity = parseFloat(invQty);
    if (Number.isNaN(quantity) || quantity < 0) return;
    if (skipStockAutoSave.current) {
      skipStockAutoSave.current = false;
      return;
    }
    const timer = setTimeout(async () => {
      try {
        setSaveMsg("მარაგი ინახება...");
        const data = await saveInventory({
          action: "setStock",
          branch: invBranch,
          productCode: invSelected.code,
          quantity,
        });
        if (data.inventory) {
          const inventory = data.inventory;
          applyLocalStore((prev) => ({ ...prev, inventory }));
        }
        setError("");
        setSaveMsg("მარაგი შენახულია ✓");
        setTimeout(() => setSaveMsg(""), 2000);
      } catch (e) {
        setError(e instanceof Error ? e.message : "მარაგის შენახვა ვერ მოხერხდა");
        setSaveMsg("");
      }
    }, 600);
    return () => clearTimeout(timer);
  }, [invQty, invBranch, invSelected, saveInventory, applyLocalStore]);

  function setStock(e: React.FormEvent) {
    e.preventDefault();
    if (!invSelected) return;
    const quantity = parseFloat(invQty);
    if (Number.isNaN(quantity) || quantity < 0) return;
    runWithPin(async () => {
      try {
        const data = await saveInventory({
          action: "setStock",
          branch: invBranch,
          productCode: invSelected.code,
          quantity,
        });
        if (data.inventory) {
          const inventory = data.inventory;
          applyLocalStore((prev) => ({ ...prev, inventory }));
        }
        setError("");
        setSaveMsg("მარაგი შენახულია ✓");
        setInvSearch("");
        setInvSelected(null);
        setInvQty("");
        skipStockAutoSave.current = true;
      } catch (e) {
        setError(e instanceof Error ? e.message : "შეცდომა");
      }
    });
  }

  function saveBranchCash(e: React.FormEvent) {
    e.preventDefault();
    runWithPin(async () => {
      try {
        const data = await saveInventory({
          action: "setCash",
          branch: invBranch,
          month: currentMonth(),
          cash: parseNum(cashForm.cash),
          card: parseNum(cashForm.card),
          bank: parseNum(cashForm.bank),
        });
        if (data.openingByMonth) {
          const openingByMonth = data.openingByMonth;
          applyLocalStore((prev) => ({ ...prev, openingByMonth }));
        }
        setError("");
        setSaveMsg("შენახულია ✓");
      } catch (e) {
        setError(e instanceof Error ? e.message : "შეცდომა");
      }
    });
  }

  function pickInvProduct(p: Product) {
    setInvSelected(p);
    setInvSearch(`${p.code} — ${p.name}`);
    const cur = getStock(inventory, invBranch, p.code);
    setInvQty(String(cur));
    skipStockAutoSave.current = true;
  }

  function pickProduct(p: Product) {
    setSelected(p);
    setSearch(p.code === OTHER_SALE_PRODUCT.code ? OTHER_SALE_PRODUCT.name : `${p.code} — ${p.name}`);
    setPrice(p.code === OTHER_SALE_PRODUCT.code ? 0 : p.price);
    setQty(1);
    setSaleProductListOpen(false);
    if (p.code !== OTHER_SALE_PRODUCT.code) setOtherSaleName("");
  }

  function tryPickOtherFromSearch(value: string) {
    const q = value.trim().toLowerCase();
    if (q === "სხვა" || q === "sxva") {
      pickProduct(OTHER_SALE_PRODUCT);
      return true;
    }
    return false;
  }

  const selectedStock = selected && !saleIsOther ? getStock(inventory, sBranch, selected.code) : 0;
  const saleFormValid = Boolean(selected && qty > 0 && price > 0);

  async function refresh(patch?: Partial<Store>) {
    if (patch) {
      applyLocalStore((prev) => ({ ...prev, ...patch }));
      return;
    }
    await loadStore();
  }

  async function addSale(e: React.FormEvent) {
    e.preventDefault();
    if (!saleFormValid || !selected) return;
    const total = qty * price;
    const isConsignment = payMethod === "კონსიგნაცია";
    const isCreditSale = payStatus === "ბე (ავანსი)" || isConsignment;
    const advance = isCreditSale && !isConsignment ? parseFloat(creditAdvance) || 0 : 0;
    const productName = saleIsOther
      ? otherSaleName.trim() || sComment.trim() || "სხვა"
      : selected.name;
    const due =
      creditDueDate ||
      (() => {
        const d = new Date(`${sDate}T12:00:00`);
        d.setDate(d.getDate() + 30);
        return d.toISOString().slice(0, 10);
      })();
    const sale: Sale = {
      id: uid(),
      type: "sale",
      date: `${sDate}T12:00:00.000Z`,
      branch: sBranch,
      productCode: selected.code,
      productName,
      quantity: qty,
      unitPrice: price,
      amount: total,
      paymentStatus: isCreditSale ? "ბე (ავანსი)" : payStatus,
      paymentMethod: payMethod,
      comment: sComment.trim() || (saleIsOther ? productName : `${selected.name} × ${qty}`),
      recurrence: sRecurrence,
      source: "admin",
      buyerName: buyerName.trim() || undefined,
      employeeName: (activeStore.employees ?? []).find((emp) => emp.id === saleEmployeeId)?.name,
      creditPaid: isCreditSale ? advance : undefined,
      creditDueDate: isCreditSale ? due : undefined,
    };
    try {
      const data = await apiTx("POST", { transaction: sale });
      storeLoadGen.current += 1;
      setStore((prev) =>
        prev
          ? {
              ...prev,
              transactions: data.transactions ?? [sale, ...prev.transactions],
              inventory: data.inventory ?? prev.inventory,
              creditPayments: data.creditPayments ?? prev.creditPayments,
              creditDeliveries: data.creditDeliveries ?? prev.creditDeliveries,
            }
          : prev
      );
      const fee = payMethod === "ბარათი" ? parseFloat(cardFee) || 0 : 0;
      if (fee > 0) {
        await apiTx("POST", { action: "setCardFee", ids: [sale.id], amount: fee });
        await refresh();
      }
      setSaveMsg(fee > 0 ? "გაყიდვა და ბარათის საკომისიო შენახულია ✓" : "გაყიდვა შენახულია ✓");
      setFilter(sBranch);
      ensureSaleVisibleInPeriod(sDate);
      setSearch("");
      setSelected(null);
      setQty(1);
      setPrice(0);
      setSComment("");
      setOtherSaleName("");
      setBuyerName("");
      setSaleEmployeeId("");
      setCreditAdvance("");
      setCreditDueDate("");
      setCardFee("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "გაყიდვა ვერ შეინახა");
    }
  }

  async function addExpense(e: React.FormEvent) {
    e.preventDefault();
    const amount = parseFloat(eAmount);
    if (!amount || amount <= 0) return;
    const expense: Expense = {
      id: uid(),
      type: "expense",
      date: `${eDate}T12:00:00.000Z`,
      branch: eBranch,
      category,
      amount,
      comment: eComment.trim() || category,
      recurrence: eRecurrence,
      source: "admin",
      expensePaymentMethod: ePayMethod,
      spentBy: eSpentBy.trim() || undefined,
    };
    try {
      const data = await apiTx("POST", { transaction: expense });
      storeLoadGen.current += 1;
      setStore((prev) =>
        prev
          ? {
              ...prev,
              transactions: data.transactions ?? [expense, ...prev.transactions],
              obligations: data.obligations ?? prev.obligations,
            }
          : prev
      );
      setSaveMsg("ხარჯი შენახულია ✓");
      setEAmount("");
      setEComment("");
      setESpentBy("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "ხარჯი ვერ შეინახა");
    }
  }

  async function addCardSpend(input: { date: string; what: string; amount: number }) {
    const expense: Expense = {
      id: uid(),
      type: "expense",
      date: `${input.date}T12:00:00.000Z`,
      branch: "საერთო",
      category: "სხვა",
      amount: input.amount,
      comment: input.what.trim(),
      recurrence: "ერთჯერადი",
      source: "admin",
      expensePaymentMethod: "ბარათი",
      spentBy: "მფლობელი",
    };
    try {
      const data = await apiTx("POST", { transaction: expense });
      storeLoadGen.current += 1;
      setStore((prev) =>
        prev
          ? {
              ...prev,
              transactions: data.transactions ?? [expense, ...prev.transactions],
              obligations: data.obligations ?? prev.obligations,
            }
          : prev
      );
      setSaveMsg("ბარათიდან ხარჯი შენახულია ✓");
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "ბარათიდან ხარჯი ვერ შეინახა");
      return false;
    }
  }

  async function payCreditReceivable(
    saleId: string,
    amount: number,
    paymentMethod: PaymentMethod,
    branch?: Branch,
    paidAt?: string
  ): Promise<boolean> {
    if (!amount || amount <= 0) return false;
    try {
      const res = await fetch("/api/credit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "pay", saleId, amount, paymentMethod, branch, paidAt }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "შეცდომა");
      storeLoadGen.current += 1;
      setStore((prev) =>
        prev
          ? {
              ...prev,
              transactions: d.transactions ?? prev.transactions,
              creditPayments: d.creditPayments ?? prev.creditPayments,
              creditDeliveries: d.creditDeliveries ?? prev.creditDeliveries,
              inventory: d.inventory ?? prev.inventory,
            }
          : prev
      );
      setCreditPayInputs((m) => ({ ...m, [saleId]: "" }));
      setSaveMsg(d.sale?.orderCompletedAt ? "შეკვეთა სრულად დასრულდა ✓" : "მისაღები გადახდა დაფიქსირდა ✓");
      setError("");
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "შეცდომა");
      return false;
    }
  }

  function addCreditPayment(saleId: string) {
    const amount = parseFloat(creditPayInputs[saleId] ?? "");
    if (!amount || amount <= 0) return;
    void payCreditReceivable(
      saleId,
      amount,
      creditPayMethods[saleId] ?? "ქეში (ნაღდი)",
      creditPayBranches[saleId],
      creditPayDates[saleId] || new Date().toISOString().slice(0, 10)
    );
  }

  async function updateCreditPaidAt(paymentId: string, paidAt: string): Promise<boolean> {
    const pin = confirmedActionPin();
    if (!pin) return false;
    try {
      setError("");
      const res = await fetch("/api/credit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "updatePaidAt", paymentId, paidAt, pin }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "შეცდომა");
      storeLoadGen.current += 1;
      setStore((prev) =>
        prev
          ? {
              ...prev,
              transactions: d.transactions ?? prev.transactions,
              creditPayments: d.creditPayments ?? prev.creditPayments,
            }
          : prev
      );
      setSaveMsg("ჩარიცხვის თარიღი განახლდა ✓");
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "შეცდომა");
      return false;
    }
  }

  async function setCreditSaleDueDate(saleId: string, dueDate: string): Promise<boolean> {
    try {
      const res = await fetch("/api/credit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "updateDueDate", saleId, creditDueDate: dueDate }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "შეცდომა");
      storeLoadGen.current += 1;
      setStore((prev) =>
        prev ? { ...prev, transactions: d.transactions ?? prev.transactions } : prev
      );
      setSaveMsg("გადახდის ვადა შენახულია ✓");
      setError("");
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "შეცდომა");
      return false;
    }
  }

  function addCreditDelivery(saleId: string) {
    const quantity = parseFloat(creditDeliverInputs[saleId] ?? "");
    if (!quantity || quantity <= 0) return;
    runWithPin(async () => {
      try {
        const res = await fetch("/api/credit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "deliver", saleId, quantity }),
        });
        const d = await res.json();
        if (!res.ok) throw new Error(d.error || "შეცდომა");
        storeLoadGen.current += 1;
        setStore((prev) =>
          prev
            ? {
                ...prev,
                transactions: d.transactions ?? prev.transactions,
                creditPayments: d.creditPayments ?? prev.creditPayments,
                creditDeliveries: d.creditDeliveries ?? prev.creditDeliveries,
                inventory: d.inventory ?? prev.inventory,
              }
            : prev
        );
        setCreditDeliverInputs((m) => ({ ...m, [saleId]: "" }));
        setSaveMsg(d.sale?.orderCompletedAt ? "შეკვეთა სრულად დასრულდა ✓" : "მიწოდება დაფიქსირდა ✓");
        setError("");
      } catch (e) {
        setError(e instanceof Error ? e.message : "შეცდომა");
      }
    });
  }

  async function receivePaidGoods(saleId: string, fromBranch: Branch): Promise<boolean> {
    const sale = store?.transactions.find((t) => t.id === saleId && t.type === "sale");
    if (!sale || sale.type !== "sale") return false;
    const quantity = saleQuantityRemaining(sale);
    if (quantity <= 0) return false;
    try {
      const res = await fetch("/api/credit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "deliver", saleId, quantity, branch: fromBranch }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "შეცდომა");
      storeLoadGen.current += 1;
      setStore((prev) =>
        prev
          ? {
              ...prev,
              transactions: d.transactions ?? prev.transactions,
              creditPayments: d.creditPayments ?? prev.creditPayments,
              creditDeliveries: d.creditDeliveries ?? prev.creditDeliveries,
              inventory: d.inventory ?? prev.inventory,
            }
          : prev
      );
      setSaveMsg("პროდუქცია მიიღო ✓");
      setError("");
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "შეცდომა");
      return false;
    }
  }

  async function deleteTxIds(ids: string[], pin?: string): Promise<boolean> {
    const unique = [...new Set(ids.filter(Boolean))];
    if (!unique.length) {
      setError("ჩანაწერის ID ვერ მოიძებნა");
      return false;
    }
    const code = pin ?? confirmedActionPin();
    if (!code) return false;
    try {
      setError("");
      const res = await fetch("/api/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delete", ids: unique, pin: code }),
        cache: "no-store",
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "წაშლა ვერ მოხერხდა");
      const gone = new Set(unique);
      storeLoadGen.current += 1;
      setStore((prev) =>
        prev
          ? {
              ...prev,
              transactions: d.transactions ?? prev.transactions.filter((t) => !gone.has(t.id)),
              branchReports: d.branchReports ?? prev.branchReports,
              inventory: d.inventory ?? prev.inventory,
              obligations: d.obligations ?? prev.obligations,
              creditPayments: d.creditPayments ?? prev.creditPayments,
              creditDeliveries: d.creditDeliveries ?? prev.creditDeliveries,
            }
          : prev
      );
      setSaveMsg("წაშლილია ✓");
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "წაშლა ვერ მოხერხდა");
      return false;
    }
  }

  async function deleteTx(id: string): Promise<boolean> {
    return deleteTxIds([id]);
  }

  async function updateTxPayment(id: string, paymentMethod: PaymentMethod): Promise<boolean> {
    try {
      setError("");
      const res = await fetch("/api/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "updatePaymentMethod", id, paymentMethod }),
        cache: "no-store",
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "შეცდომა");
      applyLocalStore((prev) => ({ ...prev, transactions: d.transactions ?? prev.transactions }));
      setSaveMsg("გადახდის ტიპი განახლდა ✓");
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "შეცდომა");
      return false;
    }
  }

  async function updateCardExpense(
    id: string,
    patch: { date: string; amount: number; comment: string; category?: string },
    pin?: string
  ): Promise<boolean> {
    const code = pin ?? confirmedActionPin();
    if (!code) return false;
    try {
      setError("");
      const res = await fetch("/api/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "updateCardExpense", id, ...patch, pin: code }),
        cache: "no-store",
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "შეცდომა");
      applyLocalStore((prev) => ({
        ...prev,
        transactions: d.transactions ?? prev.transactions,
        obligations: d.obligations ?? prev.obligations,
        branchReports: d.branchReports ?? prev.branchReports,
      }));
      setSaveMsg("ხარჯი განახლდა ✓");
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "შეცდომა");
      return false;
    }
  }

  async function updateSale(patch: SaleEditPatch): Promise<boolean> {
    const pin = confirmedActionPin();
    if (!pin) return false;
    try {
      setError("");
      const res = await fetch("/api/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "updateSale", ...patch, pin }),
        cache: "no-store",
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "შეცდომა");
      applyLocalStore((prev) => ({
        ...prev,
        transactions: d.transactions ?? prev.transactions,
        inventory: d.inventory ?? prev.inventory,
        branchReports: d.branchReports ?? prev.branchReports,
      }));
      setSaveMsg("შემოსავალი განახლდა ✓");
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "შეცდომა");
      return false;
    }
  }

  async function updateTxDriver(
    id: string,
    driverEmployeeId: string,
    driverEmployeeName: string
  ): Promise<boolean> {
    try {
      setError("");
      const res = await fetch("/api/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "updateDriver", id, driverEmployeeId, driverEmployeeName }),
        cache: "no-store",
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "შეცდომა");
      storeLoadGen.current += 1;
      setStore((prev) =>
        prev
          ? {
              ...prev,
              transactions: d.transactions ?? prev.transactions,
              branchReports: d.branchReports ?? prev.branchReports,
            }
          : prev
      );
      setSaveMsg("მომზიდავი განახლდა ✓");
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "შეცდომა");
      return false;
    }
  }

  async function toggleBankLedgerReview(idOrIds: string | string[], reviewed: boolean): Promise<boolean> {
    try {
      setError("");
      const ids = Array.isArray(idOrIds) ? idOrIds : [idOrIds];
      const res = await fetch("/api/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "toggleBankLedgerReview", ids, reviewed }),
        cache: "no-store",
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "შეცდომა");
      storeLoadGen.current += 1;
      setStore((prev) =>
        prev ? { ...prev, bankLedgerReviewed: d.bankLedgerReviewed ?? prev.bankLedgerReviewed } : prev
      );
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "შეცდომა");
      return false;
    }
  }

  async function updateCreditPayment(paymentId: string, paymentMethod: PaymentMethod): Promise<boolean> {
    try {
      setError("");
      const res = await fetch("/api/credit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "updatePaymentMethod", paymentId, paymentMethod }),
        cache: "no-store",
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "შეცდომა");
      storeLoadGen.current += 1;
      setStore((prev) =>
        prev
          ? {
              ...prev,
              creditPayments: d.creditPayments ?? prev.creditPayments,
              transactions: d.transactions ?? prev.transactions,
            }
          : prev
      );
      setSaveMsg("გადახდის ტიპი განახლდა ✓");
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "შეცდომა");
      return false;
    }
  }

  function deleteReport(reportId: string) {
    runWithPin(async () => {
      try {
        const res = await fetch(`/api/branch?reportId=${reportId}`, { method: "DELETE" });
        const d = await res.json();
        if (!res.ok) throw new Error(d.error || "შეცდომა");
        await refresh();
        setSaveMsg("ანგარიში წაშლილია");
      } catch (e) {
        setError(e instanceof Error ? e.message : "წაშლა ვერ მოხერხდა");
      }
    });
  }

  async function addObligation(e: React.FormEvent) {
    e.preventDefault();
    const amount = parseFloat(obAmount);
    if (!obName.trim() || !amount || !obResponsible.trim() || !obPlannedPayDate) {
      setError("სახელი, თანხა, პასუხისმგებელი და საბოლოო თარიღი სავალდებულოა");
      return;
    }
    try {
      const res = await fetch("/api/obligations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          obligation: {
            name: obName.trim(),
            amount,
            branch: obBranch,
            category: obCategory,
            month: obMonth,
            comment: obComment.trim() || undefined,
            plannedPayDate: obPlannedPayDate,
            plannedPaymentMethod: obPlannedPayMethod,
            responsible: obResponsible.trim(),
          },
          recurring: obRecurring,
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "შეცდომა");
      await refresh({
        obligations: d.obligations,
        recurringObligations: d.recurringObligations,
      });
      setSaveMsg(obRecurring ? "ყოველთვიური ვალდებულება დაემატა ✓" : "ვალდებულება დაემატა ✓");
      setShowAddOb(false);
      setObName("");
      setObAmount("");
      setObComment("");
      setObEmployeeId("");
      setObPlannedPayDate("");
      setObResponsible("");
      setObPlannedPayMethod("ქეში (ნაღდი)");
      if (d.item?.category) {
        setCollapsedObCat((m) => ({ ...m, [d.item.category]: false }));
        setExpandedObId(d.item.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "შეცდომა");
    }
  }

  async function updateObligation(id: string, month: string) {
    const amount = parseFloat(obEditAmount);
    if (!obEditName.trim() || !obEditDue || !amount || amount <= 0) {
      setError("ვალდებულება, ბოლო ვადა და თანხა სავალდებულოა");
      return;
    }
    try {
      const res = await fetch("/api/obligations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update",
          obligationId: id,
          month,
          name: obEditName.trim(),
          category: obEditCategory,
          plannedPayDate: obEditDue,
          amount,
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "შეცდომა");
      await refresh({
        obligations: d.obligations,
        recurringObligations: d.recurringObligations,
      });
      setSaveMsg("ვალდებულება განახლდა ✓");
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "შეცდომა");
    }
  }

  async function setObligationRecurring(id: string, month: string, recurring: boolean) {
    try {
      const res = await fetch("/api/obligations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "setRecurring", obligationId: id, month, recurring }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "შეცდომა");
      await refresh({
        obligations: d.obligations,
        recurringObligations: d.recurringObligations,
      });
      setSaveMsg(recurring ? "ყოველთვიური გახდა — მომდევნო თვეშიც გამოვა ✓" : "ყოველთვიური მოხსნილია");
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "შეცდომა");
    }
  }

  function selectSalaryEmployee(employeeId: string) {
    setObEmployeeId(employeeId);
    const emp = (activeStore.employees ?? []).find((e) => e.id === employeeId);
    if (!emp) {
      if (!employeeId) setObName("");
      return;
    }
    setObName(`${emp.name} — ხელფასი`);
    setObBranch(emp.branch);
    setObCategory("ხელფასი");
  }

  function deleteRecurring(recurringId: string) {
    runWithPin(async () => {
      try {
        const res = await fetch(`/api/obligations?recurringId=${recurringId}`, { method: "DELETE" });
        const d = await res.json();
        if (!res.ok) throw new Error(d.error || "შეცდომა");
        await refresh({
          obligations: d.obligations,
          recurringObligations: d.recurringObligations,
        });
        setSaveMsg("ყოველთვიური ვალდებულება წაიშალა");
      } catch (e) {
        setError(e instanceof Error ? e.message : "წაშლა ვერ მოხერხდა");
      }
    });
  }

  function deleteObligation(id: string) {
    runWithPin(async () => {
      try {
        const res = await fetch(`/api/obligations?id=${id}&month=${obMonth}`, { method: "DELETE" });
        const d = await res.json();
        if (!res.ok) throw new Error(d.error || "შეცდომა");
        await refresh({
          obligations: d.obligations,
          recurringObligations: d.recurringObligations,
        });
        setExpandedObId(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : "წაშლა ვერ მოხერხდა");
      }
    });
  }

  function obligationPayMethod(o: Obligation): PaymentMethod {
    if (obPayMethods[o.id]) return obPayMethods[o.id];
    if (o.plannedPaymentMethod && isSettlementPaymentMethod(o.plannedPaymentMethod)) return o.plannedPaymentMethod;
    return "ქეში (ნაღდი)";
  }

  function obligationPayBranch(o: Obligation): ExpenseBranch {
    if (obPayBranches[o.id]) return obPayBranches[o.id];
    return o.branch !== "ყველა" ? o.branch : "საერთო";
  }

  function payObligation(o: Obligation) {
    const left = Math.round((o.amount - o.paid) * 100) / 100;
    const raw = (obPayInputs[o.id] ?? "").trim().replace(",", ".");
    const typed = raw ? parseFloat(raw) : left;
    const amount = Math.round((Number.isFinite(typed) && typed > 0 ? Math.min(typed, left) : left) * 100) / 100;
    if (!amount || amount <= 0) {
      setError("გადასახდელი თანხა არ დარჩა");
      return;
    }
    runWithPin(async () => {
      try {
        const res = await fetch("/api/obligations", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "pay",
            obligationId: o.id,
            month: obMonth,
            amount,
            paymentMethod: obligationPayMethod(o),
            branch: obligationPayBranch(o),
          }),
        });
        const d = await res.json();
        if (!res.ok) throw new Error(d.error || "შეცდომა");
        await refresh({
          obligations: d.obligations,
          obligationPayments: d.obligationPayments,
          transactions: d.transactions,
        });
        setObPayInputs((m) => ({ ...m, [o.id]: "" }));
        setSaveMsg("ვალდებულება გასტუმრდა ✓");
        setError("");
      } catch (e) {
        setError(e instanceof Error ? e.message : "შეცდომა");
      }
    });
  }

  return (
    <div className="flex min-h-screen w-full">
      <aside
        className={`sticky top-0 hidden h-screen shrink-0 flex-col bg-[#10221A] text-[#CFE0D6] md:flex ${
          menuOpen ? "w-56 overflow-y-auto px-3 py-4" : "w-12 items-center px-1 py-4"
        }`}
      >
        <div className={`mb-5 flex items-center ${menuOpen ? "justify-between gap-2 px-1" : "flex-col gap-3"}`}>
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 flex-none items-center justify-center rounded-lg bg-[#1F9D6B] text-base font-bold text-[#FFFFFF]">
              პ
            </span>
            {menuOpen && (
              <span className="flex flex-col leading-tight">
                <span className="text-[15px] font-bold text-[#FFFFFF]">პოლიმერი</span>
                <span className="text-[11px] text-[#9FB8AA]">ფინანსები</span>
              </span>
            )}
          </div>
          <button
            type="button"
            aria-label={menuOpen ? "მენიუს დახურვა" : "მენიუს გახსნა"}
            title={menuOpen ? "მენიუს დახურვა" : "მენიუს გახსნა"}
            className="rounded-md px-2 py-1 text-sm leading-none text-[#9FB8AA] hover:bg-[#1F3A2D] hover:text-[#FFFFFF]"
            onClick={toggleMenu}
          >
            {menuOpen ? "‹" : "›"}
          </button>
        </div>
        {menuOpen && (
          <>
            <nav aria-label="მთავარი მენიუ" className="flex flex-col gap-0.5">
              {visibleSections.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  aria-current={activeSection.id === s.id ? "page" : undefined}
                  className={`flex min-h-[40px] w-full items-center rounded-lg px-3 text-left text-[14px] ${
                    activeSection.id === s.id
                      ? "bg-[#1F3A2D] font-semibold text-[#FFFFFF]"
                      : "text-[#CFE0D6] hover:bg-[#17301F] hover:text-[#FFFFFF]"
                  }`}
                  onClick={() => openSection(s.id)}
                >
                  {s.label}
                </button>
              ))}
            </nav>
            {hiddenMenuTabs.length > 0 && (
              <div className="mt-5 border-t border-[#23392E] pt-3">
                <p className="px-3 pb-1 text-[11px] text-[#8FAA9B]">დამალული</p>
                {hiddenMenuTabs.map((t) => (
                  <button
                    key={`h-${t.id}`}
                    type="button"
                    className="block w-full rounded-lg px-3 py-1.5 text-left text-[12px] text-[#9FB8AA] hover:bg-[#17301F] hover:text-[#FFFFFF]"
                    onClick={() => unhideTab(t.id)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            )}
            <div className="mt-auto border-t border-[#23392E] px-2 pt-3 text-[11px] leading-relaxed text-[#9FB8AA]">
              {loading
                ? "იტვირთება..."
                : `${products.length} პროდუქტი · ${productSource === "google-sheets" ? "Google Sheets" : "ლოკალური ფაილი"}`}
              {productsUpdatedAt && <span className="block">ბოლო სინქი {formatDate(productsUpdatedAt)}</span>}
            </div>
          </>
        )}
      </aside>

      <div className="min-w-0 flex-1">
      <header className="sticky top-0 z-40 border-b border-zinc-800 bg-zinc-950/95 backdrop-blur supports-[backdrop-filter]:bg-zinc-950/80">
        <div className="flex w-full flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 lg:px-8">
          <div className="min-w-0">
            <h1 className="text-xl font-bold leading-tight text-zinc-50">{activeSection.label}</h1>
            <p className="text-xs leading-tight text-zinc-500">
              {period.label}
              {distribuciaNote && <span className="ml-1.5 text-violet-300">{distribuciaNote}</span>}
              {saveMsg && <span className="ml-1.5 text-emerald-400">{saveMsg}</span>}
            </p>
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <div role="group" aria-label="პერიოდი" className="flex items-center gap-0.5 rounded-full border border-zinc-800 bg-zinc-900 p-0.5">
              {([
                ["today", "დღეს"],
                ["month", "თვე"],
                ["custom", "პერიოდი"],
              ] as [PeriodMode, string][]).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={periodMode === id}
                  className={`min-h-[32px] rounded-full px-3 text-xs ${
                    periodMode === id ? "bg-emerald-700 font-semibold text-[#FFFFFF]" : "text-zinc-400 hover:text-zinc-100"
                  }`}
                  onClick={() => setPeriodMode(id)}
                >
                  {label}
                </button>
              ))}
            </div>
            {periodMode === "custom" && (
              <>
                <input
                  type="date"
                  aria-label="დან"
                  className="h-8 rounded-lg border border-zinc-700 bg-zinc-900 px-2 text-xs text-zinc-100"
                  value={customFrom}
                  min={OPERATIONAL_DATA_FROM}
                  onChange={(e) => setCustomFrom(e.target.value)}
                />
                <input
                  type="date"
                  aria-label="მდე"
                  className="h-8 rounded-lg border border-zinc-700 bg-zinc-900 px-2 text-xs text-zinc-100"
                  value={customTo}
                  min={OPERATIONAL_DATA_FROM}
                  onChange={(e) => setCustomTo(e.target.value)}
                />
              </>
            )}
            <label className="flex items-center gap-1.5 text-xs text-zinc-500">
              ფილიალი
              <select
                className="h-8 rounded-lg border border-zinc-700 bg-zinc-900 px-2 text-xs text-zinc-100"
                value={filter}
                onChange={(e) => setFilter(e.target.value as Branch | "ყველა")}
              >
                <option value="ყველა">ყველა</option>
                {BRANCHES.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </label>
            <ThemeToggle compact />
            <Link
              href="/registry"
              className="rounded-lg border border-zinc-700 px-2.5 py-1 text-xs text-zinc-300 hover:border-zinc-500 hover:text-zinc-100"
            >
              რეესტრი
            </Link>
            {onLogout && (
              <button
                type="button"
                className="rounded-lg border border-zinc-700 px-2.5 py-1 text-xs text-zinc-400 hover:border-zinc-500 hover:text-zinc-200"
                onClick={() => void onLogout()}
              >
                გასვლა
              </button>
            )}
          </div>
        </div>
        <nav aria-label="განყოფილებები" className="flex gap-1 overflow-x-auto border-t border-zinc-800 px-3 py-2 md:hidden">
          {visibleSections.map((s) => (
            <button
              key={`m-${s.id}`}
              type="button"
              className={`whitespace-nowrap rounded-full px-3 py-1.5 text-xs ${
                activeSection.id === s.id ? "bg-emerald-700 font-semibold text-[#FFFFFF]" : "text-zinc-400"
              }`}
              onClick={() => openSection(s.id)}
            >
              {s.label}
            </button>
          ))}
        </nav>
        {sectionTabs.length > 1 && (
          <div role="tablist" aria-label={activeSection.label} className="flex gap-1 overflow-x-auto px-4 pb-2 lg:px-8">
            {sectionTabs.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-sm ${
                  tab === t.id
                    ? "bg-zinc-800 font-semibold text-zinc-50"
                    : "text-zinc-500 hover:bg-zinc-900 hover:text-zinc-200"
                }`}
                onClick={() => setTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}
      </header>

      <main className="w-full px-4 py-5 lg:px-8">
      {error && (
        <div className="mb-4 rounded-lg border border-red-800 bg-red-950/50 px-4 py-3 text-sm text-red-300">{error}</div>
      )}

      {storeWarning && (
        <div className="mb-4 rounded-lg border border-amber-800 bg-amber-950/50 px-4 py-3 text-sm text-amber-200">
          მონაცემების გაფრთხილება: {storeWarning}
        </div>
      )}

      {productWarning && (
        <div className="mb-4 rounded-lg border border-amber-800 bg-amber-950/50 px-4 py-3 text-sm text-amber-200">
          {productWarning}
          <p className="mt-1 text-xs text-amber-400">
            Google Sheets → გაზიარება → „ინტერნეტზე ყველას“ (მნახველი) ან ფაილი → გამოქვეყნება ვებზე
          </p>
        </div>
      )}

      {tab === "home" && !loading && (
        <HomePanel
          transactions={operationalTx}
          branchReports={branchReports}
          branchCash={activeStore.branchCash}
          openingByMonth={activeStore.openingByMonth}
          obligations={activeStore.obligations}
          bankLedgerReviewed={activeStore.bankLedgerReviewed ?? {}}
          period={period}
          branchFilter={filter}
          onOpen={(next) => setTab(next)}
        />
      )}

      {tab === "system" && (
        <AccountingSystemPanel
          onOpen={(next) => setTab(next)}
        />
      )}

      {tab === "owner" && !loading && (
        <OwnerMetricsPanel
          transactions={operationalTx}
          branchCash={activeStore.branchCash}
          openingByMonth={activeStore.openingByMonth}
          branchReports={branchReports}
          obligations={activeStore.obligations}
          obligationPayments={activeStore.obligationPayments ?? []}
          bankLedgerReviewed={activeStore.bankLedgerReviewed ?? {}}
          period={period}
          branchFilter={filter}
        />
      )}

      {tab === "main" && (
        <>
          <p className="mb-3 text-xs text-zinc-500">
            ნაჩვენები პერიოდი: <span className="text-emerald-400">{period.label}</span>
            <span className="text-zinc-600"> · მონაცემები {OPERATIONAL_DATA_FROM.slice(0, 7)}-დან</span>
          </p>
          <section className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
            <ClickableFlowStat
              label="შემოსავალი"
              value={formatMoney(periodStats.revenue)}
              accent="text-emerald-400"
              onClick={() =>
                toggleMainDrill({
                  kind: "revenue",
                  scope: mainFlowScope,
                  from: period.from,
                  to: period.to,
                  rangeLabel: period.label,
                })
              }
              active={isMainDrillActive("revenue", mainFlowScope, period.from, period.to)}
            />
            <ClickableFlowStat
              label="ხარჯები"
              value={formatMoney(periodStats.expenses)}
              accent="text-red-400"
              onClick={() =>
                toggleMainDrill({
                  kind: "expense",
                  scope: mainFlowScope,
                  from: period.from,
                  to: period.to,
                  rangeLabel: period.label,
                })
              }
              active={isMainDrillActive("expense", mainFlowScope, period.from, period.to)}
            />
            <Stat label="ნეტო" value={formatMoney(periodStats.net)} accent={periodStats.net >= 0 ? "text-emerald-400" : "text-red-400"} />
            <Stat label="ქეში (სულ)" value={formatMoney(balances.cash)} />
            <Stat label="ანგარიში" value={formatMoney(balances.card + balances.bank)} accent="text-sky-400" />
            <Stat label="ბე" value={formatMoney(creditRemainingTotal || balances.credit)} accent="text-amber-400" />
          </section>

          <FlowDrillPanel
            drill={mainDrill}
            transactions={operationalTx}
            onClose={closeMainDrill}
            employees={activeStore.employees ?? []}
            bankLedgerReviewed={activeStore.bankLedgerReviewed ?? {}}
            onDelete={deleteTx}
            onUpdatePayment={updateTxPayment}
            onUpdateDriver={updateTxDriver}
            onToggleReview={toggleBankLedgerReview}
            className="mb-6"
          />

          <div className="mb-6">
            <OpeningBalancesSummary
              transactions={operationalTx}
              branchCash={activeStore.branchCash}
              openingByMonth={activeStore.openingByMonth}
              compact
              mergeCardBank
            />
          </div>

          {obSummary.total > 0 && (
            <section className="mb-6 rounded-xl border border-violet-900/50 bg-violet-950/20 p-4">
              <h3 className="mb-2 text-sm font-semibold text-violet-300">თვის ვალდებულებები ({obMonth})</h3>
              <div className="flex flex-wrap gap-4 text-sm">
                <span>სულ: {formatMoney(obSummary.total)}</span>
                <span className="text-emerald-400">ფარული: {formatMoney(obSummary.paid)}</span>
                <span className="text-amber-400">დარჩენილი: {formatMoney(obSummary.remaining)}</span>
              </div>
            </section>
          )}

          <div className="mb-6 grid gap-4 lg:grid-cols-2">
            <form onSubmit={addSale} className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-5 lg:col-span-2">
              <h2 className="mb-1 text-lg font-semibold text-emerald-400">შემოსავალი</h2>
              <p className="mb-4 text-xs text-zinc-500">
                რა შემოვიდა, ვინ იყო მომხმარებელი და ვინ მოიყვანა — ბონუსი იმას ერიცხება.
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="თარიღი">
                  <input type="date" className={inputCls} value={sDate} min={OPERATIONAL_DATA_FROM} onChange={(e) => setSDate(e.target.value)} required />
                </Field>
                <Field label="ფილიალი">
                  <select
                    className={inputCls}
                    value={sBranch}
                    onChange={(e) => {
                      const br = e.target.value as Branch;
                      setSBranch(br);
                      setFilter(br);
                    }}
                  >
                    {BRANCHES.map((b) => <option key={b} value={b}>{b}</option>)}
                  </select>
                </Field>
                <Field label="გადახდის სტატუსი">
                  <select className={inputCls} value={payStatus} onChange={(e) => setPayStatus(e.target.value as PaymentStatus)}>
                    {PAYMENT_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </Field>
                <div className="relative sm:col-span-2">
                  <Field label="პროდუქტი">
                    <input
                      className={inputCls}
                      value={search}
                      onFocus={() => setSaleProductListOpen(true)}
                      onChange={(e) => {
                        const v = e.target.value;
                        if (tryPickOtherFromSearch(v)) return;
                        setSearch(v);
                        setSelected(null);
                        setOtherSaleName("");
                        setSaleProductListOpen(true);
                      }}
                      onKeyDown={(e) => {
                        if (e.key !== "Enter") return;
                        e.preventDefault();
                        if (tryPickOtherFromSearch(search)) return;
                        const first = filteredProducts[0];
                        if (first) pickProduct(first);
                      }}
                      onBlur={() =>
                        setTimeout(() => {
                          setSaleProductListOpen(false);
                          if (!selected) tryPickOtherFromSearch(search);
                        }, 150)
                      }
                      placeholder="კოდი, სახელი ან „სხვა“..."
                      autoComplete="off"
                    />
                  </Field>
                  {saleProductListOpen && filteredProducts.length > 0 && (
                    <ul className="absolute z-10 mt-1 max-h-48 w-full overflow-auto rounded-lg border border-zinc-700 bg-zinc-900 shadow-xl">
                      {filteredProducts.map((p) => (
                        <li key={p.code}>
                          <button
                            type="button"
                            className="w-full px-3 py-2 text-left text-sm hover:bg-zinc-800"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => pickProduct(p)}
                          >
                            {p.code === OTHER_SALE_PRODUCT.code ? (
                              <>
                                <span className="text-amber-400">სხვა</span>
                                <span className="text-zinc-500"> — ადგილზე / სხვა შემოსავალი</span>
                              </>
                            ) : (
                              <>
                                <span className="text-emerald-400">{p.code}</span> — {p.name}
                                <span className="float-right text-zinc-500">{formatMoney(p.price)}</span>
                              </>
                            )}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                {saleIsOther && (
                  <div className="sm:col-span-2">
                    <Field label="აღწერა (არასავალდებულო)">
                      <input
                        className={inputCls}
                        value={otherSaleName}
                        onChange={(e) => setOtherSaleName(e.target.value)}
                        placeholder="მაგ: ადგილზე მონტაჟი — ან ჩაწერეთ კომენტარში"
                      />
                    </Field>
                    <p className="mt-1 text-xs text-amber-300/80">მარაგს არ ეხება · ფასი შეიყვანეთ და დააჭირეთ დაფიქსირება</p>
                  </div>
                )}
                <Field label="რაოდენობა">
                  <input className={inputCls} type="number" min={1} value={qty} onChange={(e) => setQty(+e.target.value)} />
                  {selected && !saleIsOther && (
                    <p className={`mt-1 text-xs ${selectedStock < qty ? "text-amber-400" : "text-zinc-500"}`}>
                      მარაგი ({sBranch}): {selectedStock}
                      {selectedStock < qty && " — არასაკმარისი!"}
                    </p>
                  )}
                </Field>
                <Field label="ფასი">
                  <input
                    className={`${inputCls}${saleIsOther ? " border-amber-600/60 focus:border-amber-500" : ""}`}
                    type="number"
                    min={0}
                    step={0.01}
                    value={price}
                    onChange={(e) => setPrice(+e.target.value)}
                    placeholder={saleIsOther ? "შეიყვანეთ ფასი" : undefined}
                  />
                </Field>
                <Field label="გადახდის მეთოდი">
                  <select
                    className={inputCls}
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                  >
                    {PAYMENT_METHODS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="ჯამი"><input className={inputCls} readOnly value={formatMoney(qty * price)} /></Field>
                {payMethod === "ბარათი" && (
                  <Field label="ბარათის საკომისიო">
                    <input
                      className={inputCls}
                      type="number"
                      min={0}
                      step={0.01}
                      value={cardFee}
                      onChange={(e) => setCardFee(e.target.value)}
                      placeholder="ამონაწერის მიხედვით"
                    />
                  </Field>
                )}
                <Field label="ტიპი (მოგება-ზარალი)">
                  <select className={inputCls} value={sRecurrence} onChange={(e) => setSRecurrence(e.target.value as TxRecurrence)}>
                    {TX_RECURRENCE.map((r) => <option key={r} value={r}>{r}</option>)}
                  </select>
                </Field>
                <Field label="მომხმარებელი">
                  <input className={inputCls} value={buyerName} onChange={(e) => setBuyerName(e.target.value)} placeholder="სახელი ან კომპანია" />
                </Field>
                <Field label="ვინ მოიყვანა (ბონუსი)">
                  <select className={inputCls} value={saleEmployeeId} onChange={(e) => setSaleEmployeeId(e.target.value)}>
                    <option value="">— არ არის —</option>
                    {(activeStore.employees ?? [])
                      .filter((emp) => emp.active)
                      .map((emp) => (
                        <option key={emp.id} value={emp.id}>
                          {emp.name}
                          {emp.branch ? ` · ${emp.branch}` : ""}
                        </option>
                      ))}
                  </select>
                </Field>
                {(payStatus === "ბე (ავანსი)" || payMethod === "კონსიგნაცია") && (
                  <>
                    {payStatus === "ბე (ავანსი)" && payMethod !== "კონსიგნაცია" && (
                      <>
                        <Field label="ავანსი / ბე (₾)">
                          <input className={inputCls} type="number" min={0} step={0.01} value={creditAdvance} onChange={(e) => setCreditAdvance(e.target.value)} placeholder="მაგ: 15975" />
                        </Field>
                        <Field label="ავანსის საშუალება">
                          <select
                            className={inputCls}
                            value={SETTLEMENT_PAYMENT_METHODS.includes(payMethod as (typeof SETTLEMENT_PAYMENT_METHODS)[number]) ? payMethod : "ქეში (ნაღდი)"}
                            onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                          >
                            {SETTLEMENT_PAYMENT_METHODS.map((m) => (
                              <option key={m} value={m}>
                                {m}
                              </option>
                            ))}
                          </select>
                        </Field>
                      </>
                    )}
                    <Field label="გადახდის ვადა">
                      <input
                        type="date"
                        className={inputCls}
                        value={creditDueDate}
                        onChange={(e) => setCreditDueDate(e.target.value)}
                      />
                    </Field>
                    <div className="mb-3 rounded-lg border border-amber-900/40 bg-amber-950/20 px-3 py-2 text-xs text-amber-200 sm:col-span-2">
                      {payMethod === "კონსიგნაცია"
                        ? `კონსიგნაცია: ${qty} ც · ${formatMoney(qty * price)} → მისაღები ვალდებულებები (დაფარვა ქეში/ბარათი/გადმორიცხვა)`
                        : `შეკვეთა: ${qty} ც · ჯამი ${formatMoney(qty * price)} · ავანსი ${formatMoney(parseFloat(creditAdvance) || 0)} · გადასახდელი ${formatMoney(Math.max(0, qty * price - (parseFloat(creditAdvance) || 0)))}`}
                    </div>
                  </>
                )}
                <div className="sm:col-span-2"><Field label="კომენტარი"><input className={inputCls} value={sComment} onChange={(e) => setSComment(e.target.value)} /></Field></div>
              </div>
              <button
                type="submit"
                className={`${btnCls} mt-4${!saleFormValid ? " cursor-not-allowed opacity-50" : ""}`}
                disabled={!saleFormValid}
              >
                დაფიქსირება
              </button>
            </form>

          </div>

          <section className="mb-6 rounded-xl border border-zinc-800 bg-zinc-900/40 p-5">
            <h3 className="mb-2 font-semibold">
              {filter === "ყველა" ? "შემოსავლები" : `შემოსავლები — ${filter}`}
              <span className="ml-2 text-sm font-normal text-zinc-500">
                ({mainTabGroupCount}) · {period.label}
              </span>
            </h3>
            <p className="mb-3 text-xs text-zinc-500">
              ერთი გატარება = ერთი ხაზი · ხაზზე დაჭერისას იხსნება გაყიდვა · მომხმარებელი ჩანს კურსორთან · „აისახა“ — ანგარიშზე/ბარათზე ჩარიცხვა
            </p>
            <TransactionTable
              rows={mainTabRows}
              showBranch
              employees={activeStore.employees ?? []}
              bankLedgerReviewed={activeStore.bankLedgerReviewed ?? {}}
              onDelete={deleteTx}
              onDeleteMany={deleteTxIds}
              onUpdateSale={updateSale}
              onUpdatePayment={updateTxPayment}
              onUpdateDriver={updateTxDriver}
              onToggleReview={toggleBankLedgerReview}
            />
          </section>

          {openCreditOrders.length > 0 && (
            <section className="mb-6 space-y-3">
              <h3 className="text-sm font-semibold text-amber-400">
                ბე შეკვეთები — {openCreditOrders.length} აქტიური · გადასახდელი {formatMoney(creditRemainingTotal)} · დასამიწოდებელი {creditQtyRemainingTotal} ც
              </h3>
              {openCreditOrders.map((sale) => {
                const paid = saleCreditPaid(sale);
                const moneyLeft = saleCreditRemaining(sale);
                const delivered = saleQuantityDelivered(sale);
                const qtyLeft = saleQuantityRemaining(sale);
                const done = isCreditOrderFullyComplete(sale);
                const moneyDone = moneyLeft <= 0;
                const qtyDone = qtyLeft <= 0;
                const moneyPct = sale.amount ? Math.min(100, Math.round((paid / sale.amount) * 100)) : 0;
                const qtyPct = sale.quantity ? Math.min(100, Math.round((delivered / sale.quantity) * 100)) : 0;
                const payments = paymentsForSale(activeStore, sale.id);
                const deliveries = deliveriesForSale(activeStore, sale.id);
                return (
                  <div
                    key={sale.id}
                    className={`rounded-xl border p-4 ${done ? "border-emerald-700/60 bg-emerald-950/30" : "border-amber-900/50 bg-amber-950/20"}`}
                  >
                    <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className={`font-medium ${done ? "text-emerald-300" : "text-amber-200"}`}>
                          {sale.buyerName || sale.comment}
                          {done && <span className="ml-2 text-xs text-emerald-400">✓ შეკვეთა დასრულდა</span>}
                        </p>
                        <p className="text-sm text-zinc-400">
                          {sale.branch} · {sale.productName} · {formatMoney(sale.unitPrice)}/ც
                        </p>
                      </div>
                      <button
                        type="button"
                        className="text-xs text-red-400 hover:text-red-300"
                        onClick={() => {
                          const label = sale.buyerName || sale.productName;
                          if (!confirm(`წავშალოთ ბე შეკვეთა „${label}"?`)) return;
                          void deleteTx(sale.id);
                        }}
                      >
                        წაშლა
                      </button>
                    </div>

                    <div className="mb-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                      <div className="rounded-lg bg-zinc-900/60 px-3 py-2 text-xs">
                        <p className="text-zinc-500">შეკვეთის ჯამი</p>
                        <p className="font-medium">{formatMoney(sale.amount)}</p>
                        <p className="text-zinc-500">{sale.quantity} ც × {formatMoney(sale.unitPrice)}</p>
                      </div>
                      <div className={`rounded-lg px-3 py-2 text-xs ${moneyDone ? "bg-emerald-950/40" : "bg-zinc-900/60"}`}>
                        <p className="text-zinc-500">ფული {moneyDone ? "✓" : ""}</p>
                        <p className={`font-medium ${moneyDone ? "text-emerald-400" : "text-amber-400"}`}>
                          {formatMoney(paid)} / {formatMoney(sale.amount)}
                        </p>
                        <p className={moneyDone ? "text-emerald-400/80" : "text-amber-400/80"}>
                          {moneyDone ? "სრულად ჩარიცხული" : `დარჩენილი ${formatMoney(moneyLeft)}`}
                        </p>
                      </div>
                      <div className={`rounded-lg px-3 py-2 text-xs ${qtyDone ? "bg-emerald-950/40" : "bg-zinc-900/60"}`}>
                        <p className="text-zinc-500">მოწოდება {qtyDone ? "✓" : ""}</p>
                        <p className={`font-medium ${qtyDone ? "text-emerald-400" : "text-sky-400"}`}>
                          {delivered} / {sale.quantity} ც
                        </p>
                        <p className={qtyDone ? "text-emerald-400/80" : "text-sky-400/80"}>
                          {qtyDone ? "სრულად მიწოდებული" : `დარჩენილი ${qtyLeft} ც`}
                        </p>
                      </div>
                      <div className="rounded-lg bg-zinc-900/60 px-3 py-2 text-xs">
                        <p className="text-zinc-500">სტატუსი</p>
                        <p className={done ? "font-medium text-emerald-400" : "font-medium text-amber-300"}>
                          {done ? "დასრულებული" : moneyDone && !qtyDone ? "ფული ✓ · მოწოდება დარჩა" : qtyDone && !moneyDone ? "მოწოდება ✓ · ფული დარჩა" : "მიმდინარე"}
                        </p>
                      </div>
                    </div>

                    <div className="mb-3 grid gap-3 sm:grid-cols-2">
                      <div>
                        <div className="mb-1 flex justify-between text-xs text-zinc-500">
                          <span>ფული</span>
                          <span>{moneyPct}%</span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-zinc-800">
                          <div className={`h-full transition-all ${moneyDone ? "bg-emerald-500" : "bg-amber-500"}`} style={{ width: `${moneyPct}%` }} />
                        </div>
                      </div>
                      <div>
                        <div className="mb-1 flex justify-between text-xs text-zinc-500">
                          <span>მოწოდება</span>
                          <span>{qtyPct}%</span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-zinc-800">
                          <div className={`h-full transition-all ${qtyDone ? "bg-emerald-500" : "bg-sky-500"}`} style={{ width: `${qtyPct}%` }} />
                        </div>
                      </div>
                    </div>

                    {(payments.length > 0 || deliveries.length > 0) && (
                      <div className="mb-3 grid gap-3 border-t border-zinc-800/80 pt-2 sm:grid-cols-2">
                        {payments.length > 0 && (
                          <div>
                            <p className="mb-1 text-xs text-zinc-500">გადახდების ისტორია:</p>
                            {payments.map((p) => (
                              <div key={p.id} className="flex items-center justify-between gap-2 text-xs text-emerald-400/90">
                                <span className="flex min-w-0 items-center gap-2">
                                  <input
                                    type="date"
                                    className="rounded border border-zinc-700 bg-zinc-900 px-1 py-0.5 text-[11px] text-zinc-200"
                                    min={OPERATIONAL_DATA_FROM}
                                    value={p.paidAt.slice(0, 10)}
                                    onChange={(e) => {
                                      const next = e.target.value;
                                      if (!next || next === p.paidAt.slice(0, 10)) return;
                                      void updateCreditPaidAt(p.id, next);
                                    }}
                                  />
                                  <span className="truncate">{p.note || "გადახდა"}</span>
                                </span>
                                <span>+{formatMoney(p.amount)}</span>
                              </div>
                            ))}
                          </div>
                        )}
                        {deliveries.length > 0 && (
                          <div>
                            <p className="mb-1 text-xs text-zinc-500">მიწოდების ისტორია:</p>
                            {deliveries.map((d) => (
                              <div key={d.id} className="flex justify-between text-xs text-sky-400/90">
                                <span>{formatDate(d.deliveredAt)} · {d.note || "მიწოდება"}</span>
                                <span>+{d.quantity} ც</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="grid gap-3 border-t border-zinc-800/80 pt-3 sm:grid-cols-2">
                        <div className={`rounded-lg border p-3 ${moneyDone ? "border-emerald-900/40 bg-emerald-950/20" : "border-amber-900/40 bg-amber-950/10"}`}>
                          <p className="mb-2 text-xs font-medium text-amber-300">თანხის დამატება</p>
                          {moneyDone ? (
                            <p className="text-xs text-emerald-400">ფული სრულადაა ჩარიცხული ✓</p>
                          ) : (
                            <div className="flex flex-wrap items-end gap-2">
                              <div className="min-w-[100px] flex-1">
                                <label className={labelCls}>თანხა (₾)</label>
                                <input
                                  className={inputCls}
                                  type="number"
                                  min={0}
                                  step={0.01}
                                  max={moneyLeft}
                                  value={creditPayInputs[sale.id] ?? ""}
                                  onChange={(e) => setCreditPayInputs((m) => ({ ...m, [sale.id]: e.target.value }))}
                                  placeholder={`მაქს ${moneyLeft}`}
                                />
                              </div>
                              <div className="min-w-[120px] flex-1">
                                <label className={labelCls}>დაფარვის საშუალება</label>
                                <select
                                  className={inputCls}
                                  value={creditPayMethods[sale.id] ?? "ქეში (ნაღდი)"}
                                  onChange={(e) => setCreditPayMethods((m) => ({ ...m, [sale.id]: e.target.value as PaymentMethod }))}
                                >
                                  {SETTLEMENT_PAYMENT_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
                                </select>
                              </div>
                              <div className="min-w-[120px] flex-1">
                                <label className={labelCls}>ფილიალი</label>
                                <select
                                  className={inputCls}
                                  value={creditPayBranches[sale.id] ?? sale.branch}
                                  onChange={(e) => setCreditPayBranches((m) => ({ ...m, [sale.id]: e.target.value as Branch }))}
                                >
                                  {BRANCHES.map((b) => <option key={b} value={b}>{b}</option>)}
                                </select>
                              </div>
                              <div className="min-w-[130px]">
                                <label className={labelCls}>თარიღი</label>
                                <input
                                  type="date"
                                  className={inputCls}
                                  min={OPERATIONAL_DATA_FROM}
                                  value={creditPayDates[sale.id] || new Date().toISOString().slice(0, 10)}
                                  onChange={(e) => setCreditPayDates((m) => ({ ...m, [sale.id]: e.target.value }))}
                                />
                              </div>
                              <button type="button" className={btnCls} onClick={() => addCreditPayment(sale.id)}>ჩარიცხვა</button>
                            </div>
                          )}
                        </div>
                        <div className={`rounded-lg border p-3 ${qtyDone ? "border-emerald-900/40 bg-emerald-950/20" : "border-sky-900/40 bg-sky-950/10"}`}>
                          <p className="mb-2 text-xs font-medium text-sky-300">პროდუქციის დამატება</p>
                          {qtyDone ? (
                            <p className="text-xs text-emerald-400">პროდუქტი სრულადაა მიწოდებული ✓</p>
                          ) : (
                            <div className="flex flex-wrap items-end gap-2">
                              <div className="min-w-[120px] flex-1">
                                <label className={labelCls}>რაოდენობა (ც)</label>
                                <input
                                  className={inputCls}
                                  type="number"
                                  min={1}
                                  step={1}
                                  max={qtyLeft}
                                  value={creditDeliverInputs[sale.id] ?? ""}
                                  onChange={(e) => setCreditDeliverInputs((m) => ({ ...m, [sale.id]: e.target.value }))}
                                  placeholder={`მაქს ${qtyLeft} ც · დარჩა ${qtyLeft}`}
                                />
                              </div>
                              <button type="button" className={`${btnCls} bg-sky-600 hover:bg-sky-500`} onClick={() => addCreditDelivery(sale.id)}>დამატება</button>
                            </div>
                          )}
                        </div>
                      </div>
                  </div>
                );
              })}
            </section>
          )}

          {creditHistory.length > 0 && (
            <section className="mb-6 rounded-xl border border-amber-900/40 bg-amber-950/10 p-4">
              <h3 className="mb-3 text-sm font-semibold text-amber-300">ბე ისტორია</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-zinc-800 text-left text-xs text-zinc-500">
                      <th className="pb-2 pr-3">დრო</th>
                      <th className="pb-2 pr-3">ტიპი</th>
                      <th className="pb-2 pr-3">ფილიალი</th>
                      <th className="pb-2 pr-3">მყიდველი / პროდუქტი</th>
                      <th className="pb-2 pr-3">გადახდა</th>
                      <th className="pb-2 pr-3 text-right">რაოდენობა / თანხა</th>
                    </tr>
                  </thead>
                  <tbody>
                    {creditHistory.map((row) => (
                      <tr key={row.id} className="border-b border-zinc-800/50">
                        <td className="py-2 pr-3 whitespace-nowrap text-zinc-400">
                          {row.kind === "pay" ? (
                            <input
                              type="date"
                              className="rounded border border-zinc-700 bg-zinc-900 px-1 py-0.5 text-xs text-zinc-200"
                              min={OPERATIONAL_DATA_FROM}
                              value={row.at.slice(0, 10)}
                              onChange={(e) => {
                                const next = e.target.value;
                                if (!next || next === row.at.slice(0, 10)) return;
                                void updateCreditPaidAt(row.id, next);
                              }}
                            />
                          ) : (
                            formatDate(row.at)
                          )}
                        </td>
                        <td className={`py-2 pr-3 ${row.kind === "pay" ? "text-emerald-400" : "text-sky-400"}`}>
                          {row.kind === "pay" ? "გადახდა" : "მიწოდება"}
                        </td>
                        <td className="py-2 pr-3">{row.branch}</td>
                        <td className="py-2 pr-3">
                          <span className="text-zinc-300">{row.buyer}</span>
                          <span className="text-zinc-500"> · {row.productName}</span>
                        </td>
                        <td className="py-2 pr-3">
                          {row.kind === "pay" ? (
                            <select
                              className="rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs"
                              value={row.paymentMethod ?? "ქეში (ნაღდი)"}
                              onChange={(e) => updateCreditPayment(row.id, e.target.value as PaymentMethod)}
                            >
                              {SETTLEMENT_PAYMENT_METHODS.map((m) => (
                                <option key={m} value={m}>
                                  {paymentMethodLabel(m)}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="text-xs text-zinc-500">—</span>
                          )}
                        </td>
                        <td className={`py-2 pr-3 text-right font-medium ${row.kind === "pay" ? "text-emerald-400" : "text-sky-400"}`}>
                          {row.kind === "pay"
                            ? `+${formatMoney(row.amount ?? 0)}`
                            : `+${row.quantity} ც`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

        </>
      )}

      {tab === "overview" && !loading && (
        <OverviewPanel
          transactions={operationalTx}
          branchReports={branchReports}
          branchCash={activeStore.branchCash}
          openingByMonth={activeStore.openingByMonth}
          obligations={activeStore.obligations}
          period={period}
          employees={activeStore.employees ?? []}
          bankLedgerReviewed={activeStore.bankLedgerReviewed ?? {}}
          onDelete={deleteTx}
          onUpdatePayment={updateTxPayment}
          onUpdateDriver={updateTxDriver}
          onToggleReview={toggleBankLedgerReview}
          onRefresh={refresh}
          onReceiveGoods={receivePaidGoods}
        />
      )}

      {tab === "balances" && !loading && (
        <BalancesPanel
          transactions={operationalTx}
          branchCash={activeStore.branchCash}
          employees={activeStore.employees ?? []}
          bankLedgerReviewed={activeStore.bankLedgerReviewed ?? {}}
          onDelete={deleteTx}
          onUpdatePayment={updateTxPayment}
          onUpdateDriver={updateTxDriver}
          onToggleReview={toggleBankLedgerReview}
        />
      )}

      {tab === "expenses" && !loading && (
        <div className="space-y-6">
          <form onSubmit={addExpense} className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-5">
            <h2 className="mb-1 text-lg font-semibold text-red-400">ხარჯი</h2>
            <p className="mb-4 text-xs text-zinc-500">ვინ დახარჯა, რა თანხა და რაში გავიდა. თარიღი — სექტემბრის 2026-დან.</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="თარიღი">
                <input type="date" className={inputCls} value={eDate} min={OPERATIONAL_DATA_FROM} onChange={(e) => setEDate(e.target.value)} required />
              </Field>
              <Field label="ფილიალი">
                <select className={inputCls} value={eBranch} onChange={(e) => setEBranch(e.target.value as ExpenseBranch)}>
                  {EXPENSE_BRANCHES.map((b) => <option key={b} value={b}>{b}</option>)}
                </select>
              </Field>
              <Field label="ვინ დახარჯა">
                <input
                  className={inputCls}
                  list="expense-spent-by"
                  value={eSpentBy}
                  onChange={(e) => setESpentBy(e.target.value)}
                  placeholder="სახელი"
                />
                <datalist id="expense-spent-by">
                  {(activeStore.employees ?? [])
                    .filter((emp) => emp.active)
                    .map((emp) => (
                      <option key={emp.id} value={emp.name} />
                    ))}
                </datalist>
              </Field>
              <Field label="რაში გავიდა">
                <select className={inputCls} value={category} onChange={(e) => setCategory(e.target.value as ExpenseCategory)}>
                  {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </Field>
              <Field label="თანხა (₾)"><input className={inputCls} type="number" min={0} step={0.01} value={eAmount} onChange={(e) => setEAmount(e.target.value)} required /></Field>
              <Field label="საიდან გაისტუმრა">
                <select className={inputCls} value={ePayMethod} onChange={(e) => setEPayMethod(e.target.value as ExpensePaymentMethod)}>
                  {EXPENSE_PAYMENT_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
                </select>
              </Field>
              <Field label="ტიპი (მოგება-ზარალი)">
                <select className={inputCls} value={eRecurrence} onChange={(e) => setERecurrence(e.target.value as TxRecurrence)}>
                  {TX_RECURRENCE.map((r) => <option key={r} value={r}>{r}</option>)}
                </select>
              </Field>
              <div className="sm:col-span-2"><Field label="კომენტარი"><input className={inputCls} value={eComment} onChange={(e) => setEComment(e.target.value)} placeholder="დეტალი, თუ კატეგორია საკმარისი არ არის" /></Field></div>
            </div>
            <p className="mt-2 text-xs text-zinc-500">ხარჯი ავტომატურად ემთხვევა ვალდებულებას კატეგორიით ან სახელით</p>
            <button type="submit" className={`${btnCls} mt-4 bg-red-600 hover:bg-red-500`}>დაფიქსირება</button>
          </form>
        <ExpensesPanel
          expenses={operationalTx.filter((t): t is Expense => t.type === "expense")}
          onDelete={deleteTx}
          onDeleteMany={deleteTxIds}
          onUpdatePayment={updateTxPayment}
          onUpdateCard={updateCardExpense}
        />
        </div>
      )}

      {tab === "card-spend" && !loading && (
        <CardSpendPanel
          shareToken={activeStore.cardSpendToken}
          expenses={operationalTx.filter(
            (t): t is Expense => t.type === "expense" && t.expensePaymentMethod === "ბარათი"
          )}
          onAdd={addCardSpend}
        />
      )}

      {tab === "clients" && !loading && (
        <ClientsPanel
          customers={activeStore.customers ?? []}
          employees={activeStore.employees ?? []}
          transactions={tx}
          branchReports={activeStore.branchReports ?? []}
          period={period}
          branchFilter={filter}
          onRefresh={refresh}
        />
      )}

      {tab === "employee-bonus" && !loading && (
        <EmployeeBonusPanel
          branchReports={activeStore.branchReports ?? []}
          transactions={tx}
          customers={activeStore.customers ?? []}
          employees={activeStore.employees ?? []}
          period={period}
          branchFilter={filter}
          onRefresh={refresh}
        />
      )}

      {tab === "obligations" && (
        <section className="space-y-3">
          <p className="text-xs text-zinc-500">
            მისაღები არის ის, რაც მომხმარებელს უნდა შემოიტანოს. გადასახდელი არის ის, რაც ჩვენ უნდა გავისტუმროთ — ქეშიდან, ბარათიდან ან ანგარიშიდან. ნაშთი ჩანს «საიდან გავისტუმრო»-ში.
          </p>
          <div>
            <button
              type="button"
              className="text-[11px] text-teal-300 hover:text-teal-200"
              onClick={() => setShowRecvOb((v) => !v)}
            >
              {showRecvOb ? "▼" : "▶"} მისაღები (
              {creditTx.filter((t) => isCreditOrderActive(t) && !isPaidGoodsToDeliver(t)).length})
            </button>
          {showRecvOb && (
          <div className="mt-1">
          <ReceivablesPanel
            sales={creditTx}
            store={activeStore}
            onPay={payCreditReceivable}
            onSetDueDate={setCreditSaleDueDate}
            onRefresh={refresh}
          />
          </div>
          )}
          </div>

          <div>
            <button
              type="button"
              className="text-[11px] text-violet-300 hover:text-violet-200"
              onClick={() => setShowPayOb((v) => !v)}
            >
              {showPayOb ? "▼" : "▶"} გასაცემი ვალდებულება (
              {obSummary.items.filter((o) => o.amount - o.paid > 0).length}) ·{" "}
              {formatMoney(obSummary.remaining)}
            </button>
          {showPayOb && (
          <div className="mt-1 border-t border-zinc-800 pt-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-violet-300">გადასახდელი</h2>
                <p className="text-[11px] text-zinc-500">
                  {obSummary.items.length} · დარჩენილი{" "}
                  <span className="font-medium text-amber-400">{formatMoney(obSummary.remaining)}</span>
                  {" · "}ფარული{" "}
                  <span className="font-medium text-emerald-400">{formatMoney(obSummary.paid)}</span>
                  {" / "}
                  {formatMoney(obSummary.total)}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="month"
                  className={`${inputCls} w-auto py-1.5 text-xs`}
                  value={obMonth}
                  onChange={(e) => setObMonth(e.target.value)}
                />
                <button
                  type="button"
                  className="rounded border border-violet-800/60 bg-violet-950/30 px-2.5 py-1.5 text-xs text-violet-200 hover:bg-violet-900/50"
                  onClick={() => setShowAddOb((v) => !v)}
                >
                  {showAddOb ? "დახურვა" : "+ დამატება"}
                </button>
              </div>
            </div>

            {showAddOb && (
            <form onSubmit={addObligation} className="mb-3 rounded-lg border border-violet-900/40 bg-violet-950/10 p-3">
              <p className="mb-2 text-xs font-medium text-violet-200">
                თვიური აღრიცხვა · {obMonth}
              </p>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  <Field label="კატეგორია">
                    <select
                      className={inputCls}
                      value={obCategory}
                      onChange={(e) => {
                        const next = e.target.value as ExpenseCategory;
                        setObCategory(next);
                        if (next !== "ხელფასი") setObEmployeeId("");
                      }}
                    >
                      {CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </Field>
                  {obCategory === "ხელფასი" ? (
                    <Field label="თანამშრომელი">
                      <select
                        className={inputCls}
                        value={obEmployeeId}
                        onChange={(e) => selectSalaryEmployee(e.target.value)}
                        required
                      >
                        <option value="">— აირჩიეთ —</option>
                        {salaryEmployees.map((emp) => (
                          <option key={emp.id} value={emp.id}>
                            {emp.name}
                            {obBranch === "ყველა" ? ` · ${emp.branch}` : ""}
                          </option>
                        ))}
                      </select>
                    </Field>
                  ) : (
                    <Field label="დასახელება">
                      <input
                        className={inputCls}
                        value={obName}
                        onChange={(e) => setObName(e.target.value)}
                        placeholder="მაგ: იჯარა..."
                        required
                      />
                    </Field>
                  )}
                  {obCategory === "ხელფასი" && (
                    <Field label="დასახელება">
                      <input
                        className={inputCls}
                        value={obName}
                        onChange={(e) => setObName(e.target.value)}
                        required
                      />
                    </Field>
                  )}
                  <Field label="თანხა">
                    <input
                      className={inputCls}
                      type="number"
                      min={0}
                      step={0.01}
                      value={obAmount}
                      onChange={(e) => setObAmount(e.target.value)}
                      required
                    />
                  </Field>
                  <Field label="ფილიალი">
                    <select
                      className={inputCls}
                      value={obBranch}
                      onChange={(e) => {
                        setObBranch(e.target.value as ExpenseBranch | "ყველა");
                        setObEmployeeId("");
                      }}
                    >
                      <option value="ყველა">ყველა</option>
                      {EXPENSE_BRANCHES.map((b) => (
                        <option key={b} value={b}>
                          {b}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="კომენტარი">
                    <input
                      className={inputCls}
                      value={obComment}
                      onChange={(e) => setObComment(e.target.value)}
                    />
                  </Field>
                  <Field label="პასუხისმგებელი">
                    <input
                      className={inputCls}
                      value={obResponsible}
                      onChange={(e) => setObResponsible(e.target.value)}
                      placeholder="ვინ ასრულებს"
                      required
                    />
                  </Field>
                  <Field label="შესრულების საბოლოო თარიღი">
                    <input
                      type="date"
                      className={inputCls}
                      value={obPlannedPayDate}
                      onChange={(e) => setObPlannedPayDate(e.target.value)}
                      required
                    />
                  </Field>
                  <Field label="დაგეგმილი საშუალება">
                    <select
                      className={inputCls}
                      value={obPlannedPayMethod}
                      onChange={(e) => setObPlannedPayMethod(e.target.value as PaymentMethod)}
                    >
                      {SETTLEMENT_PAYMENT_METHODS.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
                <label className="mt-2 flex items-center gap-2 text-xs text-violet-200">
                  <input
                    type="checkbox"
                    checked={obRecurring}
                    onChange={(e) => setObRecurring(e.target.checked)}
                  />
                  ყოველთვიური — მომდევნო თვეშიც გამოვა
                </label>
                <button type="submit" className={`${btnCls} mt-2 bg-violet-600 hover:bg-violet-500`}>
                  შენახვა
                </button>
              </form>
            )}

            {recurringList.length > 0 && (
              <div className="mb-2">
                <button
                  type="button"
                  className="text-[11px] text-violet-400 hover:text-violet-300"
                  onClick={() => setShowRecurring((v) => !v)}
                >
                  {showRecurring ? "▼" : "▶"} ყოველთვიური შაბლონები ({recurringList.length})
                </button>
                {showRecurring && (
                  <div className="mt-1 divide-y divide-zinc-800/60 rounded border border-violet-900/30">
                    {recurringList.map((r) => (
                      <div
                        key={r.id}
                        className="flex items-center justify-between gap-2 px-2 py-1 text-[11px]"
                      >
                        <span className="truncate text-zinc-300">
                          {r.name} · {r.category} · {formatMoney(r.amount)}
                        </span>
                        <button
                          type="button"
                          className="shrink-0 text-red-400"
                          onClick={() => deleteRecurring(r.id)}
                        >
                          წაშლა
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {obByCategory.every((cat) => cat.items.every((o) => o.amount - o.paid <= 0)) ? (
              <p className="py-2 text-xs text-zinc-500">ამ თვეში შეუსრულებელი ვალდებულება არ დარჩა</p>
            ) : (
              <div className="space-y-2">
                {obByCategory.filter((cat) => cat.items.some((o) => o.amount - o.paid > 0)).map((cat) => {
                  const closed = collapsedObCat[cat.name];
                  return (
                    <div key={cat.name} className="overflow-hidden rounded-lg border border-zinc-800/80">
                      <button
                        type="button"
                        className="flex w-full items-center justify-between gap-2 bg-zinc-900/60 px-2.5 py-1.5 text-left"
                        onClick={() =>
                          setCollapsedObCat((m) => ({ ...m, [cat.name]: !m[cat.name] }))
                        }
                      >
                        <span className="text-xs font-semibold text-violet-200">
                          {closed ? "▶" : "▼"} {cat.name}
                          <span className="ml-1.5 font-normal text-zinc-500">({cat.items.length})</span>
                        </span>
                        <span className="text-xs tabular-nums text-amber-400">
                          {formatMoney(cat.remaining)}
                        </span>
                      </button>
                      {!closed && (
                        <div className="divide-y divide-zinc-800/60">
                          {cat.items.filter((o) => o.amount - o.paid > 0).map((o: Obligation) => {
                            const left = o.amount - o.paid;
                            const open = expandedObId === o.id;
                            const payments = open ? paymentsForObligation(activeStore, o.id) : [];
                            const dueUrgent = left > 0 && isDueUrgent(o.plannedPayDate);
                            const dueOverdue = Boolean(o.plannedPayDate && o.plannedPayDate < new Date().toISOString().slice(0, 10));
                            return (
                              <div
                                key={o.id}
                                className={
                                  dueUrgent
                                    ? "flex flex-wrap items-center bg-red-950/25"
                                    : left <= 0
                                      ? "flex flex-wrap items-center bg-emerald-950/10"
                                      : "flex flex-wrap items-center bg-zinc-950/30"
                                }
                              >
                                <label
                                  className="flex shrink-0 items-center gap-1 px-2 text-[10px] text-violet-300"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <input
                                    type="checkbox"
                                    checked={Boolean(o.recurringId)}
                                    onChange={(e) => setObligationRecurring(o.id, o.month, e.target.checked)}
                                  />
                                  ყოველთვიური
                                </label>
                                <button
                                  type="button"
                                  className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-1.5 text-left hover:bg-zinc-900/40"
                                  onClick={() => {
                                    if (open) setExpandedObId(null);
                                    else {
                                      setExpandedObId(o.id);
                                      setObEditName(o.name);
                                      setObEditDue(o.plannedPayDate ?? "");
                                      setObEditAmount(String(o.amount));
                                      setObEditCategory(o.category || "სხვა");
                                    }
                                  }}
                                >
                                  <span
                                    className={`w-16 shrink-0 text-xs font-semibold tabular-nums sm:w-20 ${
                                      left > 0 ? "text-amber-400" : "text-emerald-400"
                                    }`}
                                  >
                                    {formatMoney(left)}
                                  </span>
                                  <span className="min-w-0 flex-1 truncate text-xs text-zinc-200">
                                    {o.name}
                                    {o.responsible ? (
                                      <span className="text-zinc-400"> · {o.responsible}</span>
                                    ) : null}
                                    {o.recurringId && (
                                      <span className="ml-1 text-[10px] text-violet-400">↻</span>
                                    )}
                                    <span className="text-zinc-500">
                                      {" · "}
                                      {o.branch}
                                    </span>
                                    {(o.carriedForward ?? 0) > 0 && (
                                      <span className="ml-1 text-[10px] text-amber-400/90">
                                        ნარჩენი {formatMoney(o.carriedForward!)}
                                        {obligationMonthAccrued(o) > 0
                                          ? ` + თვე ${formatMoney(obligationMonthAccrued(o))}`
                                          : ""}
                                      </span>
                                    )}
                                  </span>
                                  <span className="hidden shrink-0 text-[10px] text-zinc-500 sm:inline">
                                    {formatMoney(o.paid)}/{formatMoney(o.amount)}
                                  </span>
                                  {o.plannedPayDate && (
                                    <span
                                      className={`hidden shrink-0 text-[10px] md:inline ${
                                        dueUrgent ? "font-semibold text-red-400" : "text-violet-400/90"
                                      }`}
                                    >
                                      {o.plannedPayDate}
                                      {dueUrgent ? (dueOverdue ? " · ვადაგადაცილებული" : " · ვადა ახლოვდება") : ""}
                                    </span>
                                  )}
                                  <span className="shrink-0 text-[10px] text-zinc-600">
                                    {open ? "▲" : "▼"}
                                  </span>
                                </button>
                                {open && (
                                  <div className="w-full space-y-2 border-t border-zinc-800/50 px-2.5 py-2">
                                    <div className="grid gap-1.5 sm:grid-cols-3">
                                      <input
                                        className={inputCls}
                                        value={obEditName}
                                        onChange={(e) => setObEditName(e.target.value)}
                                        placeholder="რა ვალდებულებაა"
                                      />
                                      <input
                                        type="date"
                                        className={inputCls}
                                        value={obEditDue}
                                        onChange={(e) => setObEditDue(e.target.value)}
                                      />
                                      <input
                                        className={inputCls}
                                        type="number"
                                        min={0}
                                        step={0.01}
                                        value={obEditAmount}
                                        onChange={(e) => setObEditAmount(e.target.value)}
                                        placeholder="თანხა"
                                      />
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2">
                                      <select
                                        className={`${inputCls} w-auto`}
                                        value={obEditCategory}
                                        onChange={(e) => setObEditCategory(e.target.value)}
                                      >
                                        {!CATEGORIES.includes(obEditCategory) && (
                                          <option value={obEditCategory}>{obEditCategory}</option>
                                        )}
                                        {CATEGORIES.map((c) => (
                                          <option key={c} value={c}>
                                            {c}
                                          </option>
                                        ))}
                                      </select>
                                      <label className="flex items-center gap-1.5 text-[11px] text-violet-200">
                                        <input
                                          type="checkbox"
                                          checked={Boolean(o.recurringId)}
                                          onChange={(e) => setObligationRecurring(o.id, o.month, e.target.checked)}
                                        />
                                        ყოველთვიური
                                      </label>
                                      <button
                                        type="button"
                                        className="rounded bg-amber-700 px-2 py-1 text-[11px] text-white hover:bg-amber-600"
                                        onClick={() => updateObligation(o.id, o.month)}
                                      >
                                        შენახვა
                                      </button>
                                    </div>
                                    {(o.carriedForward ?? 0) > 0 && (
                                      <p className="text-[10px] text-amber-400/90">
                                        წინა თვის ნარჩენი {formatMoney(o.carriedForward!)}
                                        {" + "}ამ თვის დარიცხვა {formatMoney(obligationMonthAccrued(o))}
                                        {" = "}სულ {formatMoney(o.amount)}
                                      </p>
                                    )}
                                    {o.comment && (
                                      <p className="text-[10px] text-zinc-500">{o.comment}</p>
                                    )}
                                    {left > 0 ? (
                                      <div className="flex flex-wrap items-end gap-1.5">
                                        <div className="w-[88px]">
                                          <label className={labelCls}>თანხა</label>
                                          <input
                                            className={inputCls}
                                            type="number"
                                            min={0}
                                            step={0.01}
                                            max={left}
                                            value={obPayInputs[o.id] ?? ""}
                                            onChange={(e) =>
                                              setObPayInputs((m) => ({
                                                ...m,
                                                [o.id]: e.target.value,
                                              }))
                                            }
                                            placeholder={String(Math.round(left))}
                                          />
                                        </div>
                                        <div className="min-w-[100px] flex-1">
                                          <label className={labelCls}>საშუალება</label>
                                          <select
                                            className={inputCls}
                                            value={obligationPayMethod(o)}
                                            onChange={(e) =>
                                              setObPayMethods((m) => ({
                                                ...m,
                                                [o.id]: e.target.value as PaymentMethod,
                                              }))
                                            }
                                          >
                                            {SETTLEMENT_PAYMENT_METHODS.map((m) => (
                                              <option key={m} value={m}>
                                                {m}
                                              </option>
                                            ))}
                                          </select>
                                        </div>
                                        <div className="min-w-[90px] flex-1">
                                          <label className={labelCls}>საიდან</label>
                                          <select
                                            className={inputCls}
                                            value={obligationPayBranch(o)}
                                            onChange={(e) =>
                                              setObPayBranches((m) => ({
                                                ...m,
                                                [o.id]: e.target.value as ExpenseBranch,
                                              }))
                                            }
                                          >
                                            {EXPENSE_BRANCHES.map((b) => (
                                              <option key={b} value={b}>
                                                {b}
                                              </option>
                                            ))}
                                          </select>
                                        </div>
                                        <button
                                          type="button"
                                          className={`${btnCls} bg-violet-600 hover:bg-violet-500`}
                                          onClick={() => payObligation(o)}
                                        >
                                          გასტუმრება
                                        </button>
                                        <button
                                          type="button"
                                          className="rounded px-2 py-1.5 text-[10px] text-red-400"
                                          onClick={() => deleteObligation(o.id)}
                                        >
                                          წაშლა
                                        </button>
                                      </div>
                                    ) : (
                                      <div className="flex items-center justify-between">
                                        <p className="text-[11px] text-emerald-400">სრულად ✓</p>
                                        <button
                                          type="button"
                                          className="text-[10px] text-red-400"
                                          onClick={() => deleteObligation(o.id)}
                                        >
                                          წაშლა
                                        </button>
                                      </div>
                                    )}
                                    {payments.length > 0 && (
                                      <div className="space-y-0.5">
                                        {payments.slice(0, 5).map((p) => (
                                          <p key={p.id} className="text-[10px] text-zinc-500">
                                            {formatDate(p.paidAt)} · {formatMoney(p.amount)}
                                            {p.paymentMethod ? ` · ${p.paymentMethod}` : ""}
                                            {p.branch ? ` · ${p.branch}` : ""}
                                          </p>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          )}
          </div>

          <div>
            <button
              type="button"
              className="text-[11px] text-sky-400/90 hover:text-sky-200"
              onClick={() => setShowGoodsOb((v) => !v)}
            >
              {showGoodsOb ? "▼" : "▶"} გასაცემი პროდუქცია ({goodsToDeliver.length})
            </button>
            {showGoodsOb && (
              <div className="mt-1 rounded border border-sky-900/40 px-2 py-1">
                {goodsToDeliver.length === 0 ? (
                  <p className="py-1 text-[11px] text-zinc-500">გასაცემი პროდუქცია არ არის</p>
                ) : (
                  <ul>
                    {goodsToDeliver.map((sale) => {
                      const left = saleQuantityRemaining(sale);
                      return (
                        <li key={sale.id} className="flex flex-wrap items-center gap-2 border-t border-zinc-800/60 py-1 text-[11px] first:border-t-0">
                          <span className="min-w-0 flex-1 truncate text-zinc-300">
                            {sale.buyerName || sale.comment || "მყიდველი"}
                            <span className="text-zinc-500"> · {sale.productName} · {sale.branch}</span>
                          </span>
                          <span className="tabular-nums text-sky-300">{left} ც</span>
                          <span className="text-zinc-500">თანხა სრულად გადახდილია</span>
                          <input
                            className={`${inputCls} w-14 py-0.5 text-[11px]`}
                            type="number"
                            min={1}
                            step={1}
                            max={left}
                            value={creditDeliverInputs[sale.id] ?? ""}
                            onChange={(e) =>
                              setCreditDeliverInputs((m) => ({ ...m, [sale.id]: e.target.value }))
                            }
                            placeholder={String(left)}
                          />
                          <button
                            type="button"
                            className="rounded bg-sky-800 px-1.5 py-0.5 text-[10px] text-sky-100 hover:bg-sky-700"
                            onClick={() => addCreditDelivery(sale.id)}
                          >
                            გაცემა
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {tab === "reports" && (
        <ReportsPanel
          employees={activeStore.employees ?? []}
          period={period}
          transactions={operationalTx}
          customers={activeStore.customers ?? []}
          bankLedgerReviewed={activeStore.bankLedgerReviewed ?? {}}
          onDelete={deleteTx}
          onUpdatePayment={updateTxPayment}
          onUpdateDriver={updateTxDriver}
          onToggleReview={toggleBankLedgerReview}
          onTransactionsUpdate={async () => {
            await loadStore();
          }}
        />
      )}

      {tab === "inventory" && !loading && (
        <section className="space-y-6">
          <p className="text-xs text-zinc-500">ცვლილება ავტომატურად ინახება ბაზაში (ცალკე შენახვა არ გჭირდებათ).</p>
          <div className="grid gap-4 lg:grid-cols-2">
            <form onSubmit={saveBranchCash} className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-5">
              <h2 className="mb-4 text-lg font-semibold text-sky-400">ოქტომბრის საწყისი ნაშთები</h2>
              <p className="mb-3 text-xs text-zinc-500">ოქტომბერი ნულიდან იწყება. სექტემბრის ნაშთი აქ არ გადმოდის. ცვლილება ავტომატურად ინახება.</p>
              <div className="mb-3">
                <Field label="ფილიალი">
                  <select className={inputCls} value={invBranch} onChange={(e) => setInvBranch(e.target.value as Branch)}>
                    {BRANCHES.map((b) => <option key={b} value={b}>{b}</option>)}
                  </select>
                </Field>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="ქეში">
                  <input className={inputCls} inputMode="decimal" value={cashForm.cash} onChange={(e) => setCashForm((c) => ({ ...c, cash: e.target.value }))} />
                </Field>
                <Field label="ბარათი">
                  <input className={inputCls} inputMode="decimal" value={cashForm.card} onChange={(e) => setCashForm((c) => ({ ...c, card: e.target.value }))} />
                </Field>
                <Field label="ანგარიში">
                  <input className={inputCls} inputMode="decimal" value={cashForm.bank} onChange={(e) => setCashForm((c) => ({ ...c, bank: e.target.value }))} />
                </Field>
              </div>
              <button type="submit" className={`${btnCls} mt-4`}>ახლავე შენახვა</button>
            </form>

            <form onSubmit={setStock} className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-5">
              <h2 className="mb-4 text-lg font-semibold text-emerald-400">მარაგის დაყენება</h2>
              <p className="mb-3 text-xs text-zinc-500">აირჩიეთ პროდუქტი სიიდან · რაოდენობა ავტომატურად ინახება</p>
              <div className="grid gap-3">
                <Field label="ფილიალი">
                  <select className={inputCls} value={invBranch} onChange={(e) => setInvBranch(e.target.value as Branch)}>
                    {BRANCHES.map((b) => <option key={b} value={b}>{b}</option>)}
                  </select>
                </Field>
                <div className="relative">
                  <Field label="პროდუქტი">
                    <input className={inputCls} value={invSearch} onChange={(e) => { setInvSearch(e.target.value); setInvSelected(null); }} placeholder="კოდი ან სახელი..." autoComplete="off" />
                  </Field>
                  {invSearch && !invSelected && filteredInvProducts.length > 0 && (
                    <ul className="absolute z-10 mt-1 max-h-48 w-full overflow-auto rounded-lg border border-zinc-700 bg-zinc-900 shadow-xl">
                      {filteredInvProducts.map((p) => (
                        <li key={p.code}>
                          <button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-zinc-800" onClick={() => pickInvProduct(p)}>
                            <span className="text-emerald-400">{p.code}</span> — {p.name}
                            <span className="float-right text-zinc-500">მარაგი: {getStock(inventory, invBranch, p.code)}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <Field label="რაოდენობა (მთლიანი)">
                  <input className={inputCls} type="number" min={0} value={invQty} onChange={(e) => setInvQty(e.target.value)} required />
                </Field>
              </div>
              <button type="submit" className={`${btnCls} mt-4`} disabled={!invSelected}>ახლავე შენახვა</button>
            </form>
          </div>

          <div>
            <h3 className="mb-3 text-sm font-medium text-zinc-400">ამ თვის საწყისი ნაშთები</h3>
            <div className="mb-6 grid gap-3 sm:grid-cols-3">
              {BRANCHES.map((b) => {
                const opening = activeStore.openingByMonth?.[currentMonth()]?.[b] ?? emptyBranchCash();
                return (
                  <div key={b} className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
                    <h3 className="mb-2 font-semibold">{b}</h3>
                    <div className="space-y-1 text-sm">
                      <p>ქეში: <span className="text-emerald-400">{formatMoney(opening.cash)}</span></p>
                      <p>ბარათი: <span className="text-sky-400">{formatMoney(opening.card)}</span></p>
                      <p>ანგარიში: <span className="text-violet-400">{formatMoney(opening.bank)}</span></p>
                    </div>
                  </div>
                );
              })}
            </div>
            <h3 className="mb-3 text-sm font-medium text-zinc-400">ამ თვის ნაშთი (საწყისი + ამ თვის ჩანაწერები)</h3>
            <div className="grid gap-3 sm:grid-cols-3">
            {BRANCHES.map((b) => {
              const cash = calcBalancesUpToDate(tx, b, undefined, period.to, activeStore.openingByMonth);
              return (
                <div key={b} className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
                  <h3 className="mb-2 font-semibold">{b}</h3>
                  <div className="space-y-1 text-sm">
                    <p>ქეში: <span className="text-emerald-400">{formatMoney(cash.cash)}</span></p>
                    <p>ბარათი: <span className="text-sky-400">{formatMoney(cash.card)}</span></p>
                    <p>ანგარიში: <span className="text-violet-400">{formatMoney(cash.bank)}</span></p>
                  </div>
                </div>
              );
            })}
            </div>
          </div>

          <div className="rounded-xl border border-zinc-800 p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-semibold">პროდუქციის მარაგი</h2>
              <select className={`${inputCls} w-auto`} value={invFilter} onChange={(e) => setInvFilter(e.target.value as Branch | "ყველა")}>
                <option value="ყველა">ყველა ფილიალი</option>
                {BRANCHES.map((b) => <option key={b} value={b}>{b}</option>)}
              </select>
            </div>
            {products.length === 0 ? (
              <p className="text-sm text-zinc-500">პროდუქტები ჯერ არ არის ჩატვირთული — შეამოწმეთ Google Sheets გაზიარება</p>
            ) : inventoryRows.length === 0 ? (
              <p className="text-sm text-zinc-500">მარაგი ცარიელია — დაამატეთ პროდუქტები ზემოთ (PIN-ით)</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-zinc-800 text-left text-xs text-zinc-500">
                      <th className="pb-2 pr-3">კოდი</th>
                      <th className="pb-2 pr-3">სახელი</th>
                      {BRANCHES.map((b) => (
                        <th key={b} className="pb-2 pr-3 text-right">{b}</th>
                      ))}
                      <th className="pb-2 text-right">სულ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {inventoryRows.map((r) => (
                      <tr key={r.code} className="border-b border-zinc-800/50">
                        <td className="py-2 pr-3 text-emerald-400">{r.code}</td>
                        <td className="py-2 pr-3">{r.name}</td>
                        {r.perBranch.map((q, i) => (
                          <td key={i} className={`py-2 pr-3 text-right ${q <= 0 ? "text-zinc-600" : q < 5 ? "text-amber-400" : ""}`}>
                            {q}
                          </td>
                        ))}
                        <td className="py-2 text-right font-medium">{r.total}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="mt-3 text-xs text-zinc-500">
              გაყიდვისას მარაგი ავტომატურად მცირდება. ფილიალის ანგარიშიც ცვლის მარაგს და ბალანსს.
            </p>
          </div>
        </section>
      )}

      {tab === "branches" && !loading && (
        <>
          <BranchesPanel
            branchReports={branchReports}
            employees={activeStore.employees ?? []}
            branchTokens={activeStore.branchTokens}
            overviewReportToken={activeStore.overviewReportToken}
            onRefresh={refresh}
            onDeleteReport={deleteReport}
          />
          <div className="mt-6">
            <BranchActivityPanel
              branchReports={branchReports}
              period={period}
            />
          </div>
        </>
      )}

      {tab === "payments" && !loading && (
        <BranchesPaymentsHub
          transactions={activeStore.transactions}
          branchCash={activeStore.branchCash}
          onRefresh={async () => {
            await refresh();
          }}
        />
      )}

      {tab === "actions" && !loading && (
        <ActivityPanel
          transactions={activeStore.transactions}
          activityLog={activeStore.activityLog ?? []}
          onRecovered={(activityLog) => {
            storeLoadGen.current += 1;
            setStore((prev) => (prev ? { ...prev, activityLog } : prev));
          }}
          onUndo={async (body) => {
            const res = await fetch("/api/activity", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "გაუქმება ვერ მოხერხდა");
            storeLoadGen.current += 1;
            setStore((prev) =>
              prev
                ? {
                    ...prev,
                    transactions: data.transactions ?? prev.transactions,
                    activityLog: data.activityLog ?? prev.activityLog,
                    inventory: data.inventory ?? prev.inventory,
                    obligations: data.obligations ?? prev.obligations,
                    creditPayments: data.creditPayments ?? prev.creditPayments,
                    creditDeliveries: data.creditDeliveries ?? prev.creditDeliveries,
                    branchReports: data.branchReports ?? prev.branchReports,
                  }
                : prev
            );
          }}
        />
      )}

      {tab === "bank" && !loading && (
        <BankAccountPanel
          transactions={operationalTx}
          branchCash={activeStore.branchCash}
          openingByMonth={activeStore.openingByMonth}
          bankLedgerReviewed={activeStore.bankLedgerReviewed ?? {}}
          onUpdatePayment={updateTxPayment}
          onToggleReview={toggleBankLedgerReview}
          onBankLedgerReviewed={(bankLedgerReviewed) => {
            storeLoadGen.current += 1;
            setStore((prev) => (prev ? { ...prev, bankLedgerReviewed } : prev));
          }}
          onRefresh={async () => {
            await refresh();
          }}
        />
      )}

      {tab === "costing" && !loading && (
        <CostingPanel
          transactions={operationalTx}
          costSettings={activeStore.costSettings ?? { recipes: [], months: {} }}
          onCostSettings={(costSettings) => {
            storeLoadGen.current += 1;
            setStore((prev) => (prev ? { ...prev, costSettings } : prev));
          }}
        />
      )}

      {tab === "employees" && !loading && (
        <EmployeesPanel
          employees={activeStore.employees ?? []}
          attendance={activeStore.attendance ?? []}
          onRefresh={refresh}
        />
      )}
      </main>
      </div>
    </div>
  );
}
