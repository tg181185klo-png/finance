import { env } from "./sheets-config";
import type { Branch, PaymentMethod, Sale, Transaction } from "./types";

export const DISTRIBUCIA_APP_URL = env.distribuciaApiUrl.replace(/\/$/, "");

export const DISTRIBUCIA_SYNC_FROM = process.env.DISTRIBUCIA_SYNC_FROM || "2026-05-01";

export type DistribuciaItem = {
  code: string;
  name: string;
  quantity: number;
  unitPrice: number;
  total: number;
  settledQty?: number;
};

export type DistribuciaOrder = {
  id: string;
  storeName: string;
  storePhone?: string;
  storeAddress?: string;
  saleDate: string;
  saleTime?: string;
  status?: string;
  notes?: string;
  items: DistribuciaItem[];
  totalAmount: number;
  deleted?: boolean;
  createdAt?: string;
  consignment?: boolean;
  consignmentDue?: string;
  consignmentSettled?: boolean;
  consignmentReceipts?: { date: string; quantity: number; amount: number }[];
};

export type DistribuciaDayCustomer = {
  storeName: string;
  storePhone: string;
  orders: number;
  units: number;
  total: number;
};

export type DistribuciaStoredOrder = {
  id: string;
  storeName: string;
  storePhone: string;
  storeAddress: string;
  saleTime: string;
  totalAmount: number;
  items: DistribuciaItem[];
};

export type DistribuciaDaySummary = {
  date: string;
  orders: number;
  customers: number;
  units: number;
  revenue: number;
  byCustomer: DistribuciaDayCustomer[];
  storedOrders: DistribuciaStoredOrder[];
};

export type DistribuciaSyncPreview = {
  fromDate: string;
  orders: number;
  lines: number;
  revenue: number;
  days: DistribuciaDaySummary[];
};

export async function fetchDistribuciaOrders(): Promise<DistribuciaOrder[]> {
  const res = await fetch(`${DISTRIBUCIA_APP_URL}/api/orders`, {
    headers: { Accept: "application/json" },
    cache: "no-store",
    next: { revalidate: 0 },
  });
  if (!res.ok) {
    throw new Error(`დისტრიბუციის API პასუხი: ${res.status}`);
  }
  const data = (await res.json()) as { orders?: DistribuciaOrder[] };
  return Array.isArray(data.orders) ? data.orders : [];
}

function saleIsoDate(order: DistribuciaOrder): string {
  if (order.createdAt) return order.createdAt;
  const time = order.saleTime?.match(/^\d{2}:\d{2}/)?.[0] ?? "12:00";
  return `${order.saleDate}T${time}:00.000Z`;
}

function customerComment(order: DistribuciaOrder): string {
  const parts = [order.storeName, order.storePhone, order.storeAddress].filter(Boolean);
  return parts.join(" · ") || order.storeName || "დისტრიბუცია";
}

export function distribuciaSaleId(orderId: string, itemIndex: number) {
  return `dist-${orderId}-${itemIndex}`;
}

function itemSettledAmount(item: DistribuciaItem) {
  const quantity = Number(item.quantity) || 0;
  const amount = Number(item.total) || quantity * Number(item.unitPrice || 0);
  const settledQty = Math.min(quantity, Math.max(0, Number(item.settledQty) || 0));
  if (quantity <= 0 || settledQty <= 0) return 0;
  return Math.round((settledQty / quantity) * amount * 100) / 100;
}

export function isDistribuciaSaleId(id: string) {
  return id.startsWith("dist-");
}

export function isDistribuciaSale(t: Pick<Transaction, "id" | "source" | "type">) {
  return t.type === "sale" && (t.source === "distribucia" || isDistribuciaSaleId(t.id));
}

export type DistribuciaPaymentMap = {
  bySaleId: Map<string, PaymentMethod>;
  byOrderId: Map<string, PaymentMethod>;
  accountBySaleId: Map<string, number>;
};

export function buildDistribuciaPaymentMap(transactions: Transaction[]): DistribuciaPaymentMap {
  const bySaleId = new Map<string, PaymentMethod>();
  const byOrderId = new Map<string, PaymentMethod>();
  const accountBySaleId = new Map<string, number>();
  for (const t of transactions) {
    if (!isDistribuciaSale(t) || t.type !== "sale") continue;
    bySaleId.set(t.id, t.paymentMethod);
    if (typeof t.accountPaid === "number" && t.accountPaid > 0) accountBySaleId.set(t.id, t.accountPaid);
    if (t.distribuciaOrderId) byOrderId.set(t.distribuciaOrderId, t.paymentMethod);
  }
  return { bySaleId, byOrderId, accountBySaleId };
}

export function resolveDistribuciaPaymentMethod(
  saleId: string,
  orderId: string,
  paymentMap?: DistribuciaPaymentMap
): PaymentMethod {
  return (
    paymentMap?.bySaleId.get(saleId) ??
    paymentMap?.byOrderId.get(orderId) ??
    "ქეში (ნაღდი)"
  );
}

export function ordersFromDate(orders: DistribuciaOrder[], fromDate: string) {
  return orders.filter((o) => !o.deleted && o.saleDate >= fromDate);
}

export function ordersToSales(
  orders: DistribuciaOrder[],
  fromDate: string,
  branch: Branch = "დისტრიბუცია",
  paymentMap?: DistribuciaPaymentMap
): Sale[] {
  const sales: Sale[] = [];
  for (const order of ordersFromDate(orders, fromDate)) {
    if (!order.items?.length) continue;
    order.items.forEach((item, index) => {
      const quantity = Number(item.quantity) || 0;
      const amount = Number(item.total) || quantity * Number(item.unitPrice || 0);
      if (quantity <= 0 || amount <= 0) return;
      const saleId = distribuciaSaleId(order.id, index);
      const hasReceipts = (order.consignmentReceipts?.length ?? 0) > 0;
      const trackAsConsignment = Boolean(order.consignment) && (!order.consignmentSettled || hasReceipts);
      const settledAmount = itemSettledAmount(item);
      const savedMethod = resolveDistribuciaPaymentMethod(saleId, order.id, paymentMap);
      const paymentMethod = trackAsConsignment
        ? "კონსიგნაცია"
        : order.consignmentSettled && savedMethod === "კონსიგნაცია"
          ? "ქეში (ნაღდი)"
          : savedMethod;
      const savedAccount = paymentMap?.accountBySaleId.get(saleId);
      const accountPaid =
        paymentMethod === "ანგარიშზე ჩარიცხვა" && savedAccount != null
          ? Math.min(savedAccount, amount)
          : undefined;
      const sale: Sale = {
        id: saleId,
        type: "sale",
        date: saleIsoDate(order),
        branch,
        productCode: String(item.code || "").trim() || "—",
        productName: String(item.name || item.code || "—").trim(),
        quantity,
        unitPrice: Number(item.unitPrice) || amount / quantity,
        amount,
        paymentStatus: trackAsConsignment ? "ბე (ავანსი)" : "სრულად გადახდილი",
        paymentMethod,
        comment: customerComment(order),
        buyerName: order.storeName,
        recurrence: "ერთჯერადი",
        source: "distribucia",
        distribuciaOrderId: order.id,
        ...(order.consignment
          ? { distribuciaConsignment: order.consignmentSettled ? ("settled" as const) : ("open" as const) }
          : {}),
        ...(trackAsConsignment
          ? {
              creditPaid: settledAmount,
              creditDueDate: order.consignmentDue || order.saleDate,
              quantityDelivered: quantity,
              deliveryCompletedAt: order.saleDate,
            }
          : {}),
      };
      if (accountPaid != null && accountPaid > 0.009 && accountPaid < amount - 0.009) {
        sale.accountPaid = Math.round(accountPaid * 100) / 100;
      }
      sales.push(sale);
    });
  }
  sales.push(...consignmentReceiptSales(orders, fromDate, branch));
  return sales;
}

function consignmentReceiptSales(orders: DistribuciaOrder[], fromDate: string, branch: Branch): Sale[] {
  const sales: Sale[] = [];
  for (const order of orders) {
    if (order.deleted || !order.consignment) continue;
    (order.consignmentReceipts ?? []).forEach((receipt, index) => {
      const day = String(receipt?.date || "").slice(0, 10);
      const amount = Number(receipt?.amount) || 0;
      if (!day || day < fromDate || amount <= 0) return;
      const quantity = Number(receipt.quantity) || 0;
      sales.push({
        id: `dist-paid-${order.id}-${index}`,
        type: "sale",
        date: `${day}T12:00:00.000Z`,
        branch,
        productCode: "კონსიგნაცია",
        productName: "კონსიგნაციის გასტუმრება",
        quantity,
        unitPrice: quantity > 0 ? amount / quantity : amount,
        amount,
        paymentStatus: "სრულად გადახდილი",
        paymentMethod: "ქეში (ნაღდი)",
        comment: customerComment(order),
        buyerName: order.storeName,
        recurrence: "ერთჯერადი",
        source: "distribucia",
      });
    });
  }
  return sales;
}

function ensureConsignmentReceipts(transactions: Transaction[], orders: DistribuciaOrder[], fromDate: string): Transaction[] {
  const wanted = consignmentReceiptSales(orders, fromDate, "დისტრიბუცია");
  const wantedIds = new Set(wanted.map((sale) => sale.id));
  let changed = false;
  const kept = transactions.filter((tx) => {
    if (!String(tx.id).startsWith("dist-paid-")) return true;
    if (wantedIds.has(tx.id)) return true;
    changed = true;
    return false;
  });
  const byId = new Map(kept.map((tx) => [tx.id, tx]));
  const next = kept.slice();
  for (const sale of wanted) {
    const existing = byId.get(sale.id);
    if (!existing || existing.type !== "sale") {
      next.push(sale);
      changed = true;
      continue;
    }
    if (Math.abs(existing.amount - sale.amount) > 0.009 || existing.date.slice(0, 10) !== sale.date.slice(0, 10)) {
      const index = next.findIndex((tx) => tx.id === sale.id);
      if (index >= 0) next[index] = sale;
      changed = true;
    }
  }
  return changed ? next : transactions;
}

export function buildDistribuciaDailySummary(orders: DistribuciaOrder[], fromDate: string): DistribuciaDaySummary[] {
  const byDay = new Map<string, DistribuciaOrder[]>();
  for (const order of ordersFromDate(orders, fromDate)) {
    const list = byDay.get(order.saleDate) ?? [];
    list.push(order);
    byDay.set(order.saleDate, list);
  }

  return [...byDay.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([date, dayOrders]) => {
      const customerMap = new Map<string, DistribuciaDayCustomer>();
      let units = 0;
      let revenue = 0;

      for (const order of dayOrders) {
        revenue += Number(order.totalAmount) || 0;
        const key = `${order.storeName}|${order.storePhone ?? ""}`;
        const cur = customerMap.get(key) ?? {
          storeName: order.storeName,
          storePhone: order.storePhone ?? "",
          orders: 0,
          units: 0,
          total: 0,
        };
        cur.orders += 1;
        cur.total += Number(order.totalAmount) || 0;
        for (const item of order.items ?? []) {
          cur.units += Number(item.quantity) || 0;
          units += Number(item.quantity) || 0;
        }
        customerMap.set(key, cur);
      }

      return {
        date,
        orders: dayOrders.length,
        customers: customerMap.size,
        units,
        revenue,
        byCustomer: [...customerMap.values()].sort((a, b) => b.total - a.total),
        storedOrders: dayOrders.map((order) => ({
          id: order.id,
          storeName: order.storeName,
          storePhone: order.storePhone ?? "",
          storeAddress: order.storeAddress ?? "",
          saleTime: order.saleTime ?? "",
          totalAmount: Number(order.totalAmount) || 0,
          items: (order.items ?? []).map((item) => ({
            code: String(item.code || ""),
            name: String(item.name || ""),
            quantity: Number(item.quantity) || 0,
            unitPrice: Number(item.unitPrice) || 0,
            total: Number(item.total) || 0,
          })),
        })),
      };
    });
}

export function buildDistribuciaPreview(orders: DistribuciaOrder[], fromDate: string): DistribuciaSyncPreview {
  const filtered = ordersFromDate(orders, fromDate);
  const days = buildDistribuciaDailySummary(orders, fromDate);
  const sales = ordersToSales(filtered, fromDate);
  return {
    fromDate,
    orders: filtered.length,
    lines: sales.length,
    revenue: days.reduce((s, d) => s + d.revenue, 0),
    days,
  };
}

/** შიგთავსის ანაბეჭდი — გადახდის მეთოდს არ ითვლის, რომ ხელით შეცვლილი გადახდა არ წაიშალოს */
export function distribuciaFingerprint(
  sales: Pick<Sale, "id" | "date" | "productCode" | "productName" | "quantity" | "amount" | "buyerName">[]
) {
  return sales
    .map(
      (s) =>
        `${s.id}|${s.date.slice(0, 16)}|${s.productCode}|${s.productName}|${s.quantity}|${s.amount}|${s.buyerName ?? ""}`
    )
    .sort()
    .join("\n");
}

function stampOpenConsignment(transactions: Transaction[], orders: DistribuciaOrder[]): Transaction[] {
  const byOrder = new Map(orders.map((order) => [order.id, order]));
  let changed = false;
  const next = transactions.map((tx) => {
    if (tx.type !== "sale" || !tx.distribuciaOrderId) return tx;
    const order = byOrder.get(tx.distribuciaOrderId);
    if (!order) return tx;
    const flag = order.consignment ? (order.consignmentSettled ? ("settled" as const) : ("open" as const)) : undefined;
    const open = Boolean(order.consignment) && !order.consignmentSettled;
    if (open) {
      const due = order.consignmentDue || order.saleDate;
      const index = Number(String(tx.id).match(/-(\d+)$/)?.[1]);
      const item = Number.isInteger(index) ? order.items?.[index] : undefined;
      const settledAmount = item ? itemSettledAmount(item) : 0;
      if (
        tx.paymentMethod === "კონსიგნაცია" &&
        tx.creditDueDate === due &&
        tx.distribuciaConsignment === "open" &&
        Math.abs((tx.creditPaid ?? 0) - settledAmount) < 0.009
      ) {
        return tx;
      }
      changed = true;
      return {
        ...tx,
        paymentMethod: "კონსიგნაცია" as const,
        paymentStatus: "ბე (ავანსი)" as const,
        creditPaid: settledAmount,
        creditDueDate: due,
        quantityDelivered: tx.quantity,
        deliveryCompletedAt: tx.deliveryCompletedAt ?? order.saleDate,
        distribuciaConsignment: "open" as const,
      };
    }
    if (order.consignmentSettled && !(order.consignmentReceipts?.length) && tx.paymentMethod === "კონსიგნაცია") {
      changed = true;
      return {
        ...tx,
        paymentMethod: "ქეში (ნაღდი)" as const,
        paymentStatus: "სრულად გადახდილი" as const,
        creditDueDate: undefined,
        distribuciaConsignment: "settled" as const,
      };
    }
    if (tx.distribuciaConsignment === flag) return tx;
    changed = true;
    const copy = { ...tx };
    if (flag) copy.distribuciaConsignment = flag;
    else delete copy.distribuciaConsignment;
    return copy;
  });
  return changed ? next : transactions;
}

export function applyDistribuciaOrders(
  transactions: Transaction[],
  orders: DistribuciaOrder[],
  fromDate: string
): { transactions: Transaction[]; unchanged: boolean; imported: number; removed: number } {
  const replacing = transactions.filter((t): t is Sale => {
    if (!isDistribuciaSale(t) || t.type !== "sale") return false;
    return t.date.slice(0, 10) >= fromDate;
  });
  const paymentMap = buildDistribuciaPaymentMap(replacing);
  const newSales = ordersToSales(orders, fromDate, "დისტრიბუცია", paymentMap);
  const unchanged = distribuciaFingerprint(replacing) === distribuciaFingerprint(newSales);
  const base = unchanged
    ? stampOpenConsignment(transactions, orders)
    : [...newSales, ...removeDistribuciaSales(transactions, fromDate)];
  const next = ensureConsignmentReceipts(base, orders, fromDate);
  return {
    transactions: next,
    unchanged: next === transactions,
    imported: newSales.length,
    removed: unchanged ? 0 : transactions.length - removeDistribuciaSales(transactions, fromDate).length,
  };
}

export function removeDistribuciaSales<T extends { id: string; source?: string; date: string }>(
  transactions: T[],
  fromDate: string
): T[] {
  return transactions.filter((t) => {
    if (t.source !== "distribucia" && !isDistribuciaSaleId(t.id)) return true;
    return t.date.slice(0, 10) < fromDate;
  });
}

export function mergeDistribuciaSales(
  transactions: Sale[],
  newSales: Sale[],
  fromDate: string
): Sale[] {
  const kept = removeDistribuciaSales(transactions, fromDate);
  const existingIds = new Set(kept.map((t) => t.id));
  const toAdd = newSales.filter((s) => !existingIds.has(s.id));
  return [...toAdd, ...kept];
}
