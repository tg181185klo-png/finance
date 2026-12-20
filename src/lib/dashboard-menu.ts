/**
 * ადმინ მენიუ — 8 განყოფილება. თითოეულში ძველი გვერდები ქვე-ჩანართებადაა,
 * ასე რომ არაფერი დაკარგულა, უბრალოდ ერთი საქმე ერთ ადგილასაა.
 */

export type DashboardTabId =
  | "home"
  | "system"
  | "owner"
  | "main"
  | "overview"
  | "balances"
  | "expenses"
  | "card-spend"
  | "clients"
  | "obligations"
  | "reports"
  | "branches"
  | "payments"
  | "bank"
  | "inventory"
  | "employees"
  | "employee-bonus"
  | "costing"
  | "actions";

export type DashboardTab = { id: DashboardTabId; label: string };

export type DashboardSectionId =
  | "home"
  | "sales"
  | "expenses"
  | "money"
  | "obligations"
  | "products"
  | "team"
  | "reports";

export type DashboardSection = {
  id: DashboardSectionId;
  label: string;
  /** პირველი ჩანართი იხსნება განყოფილებაზე დაჭერისას */
  tabs: DashboardTab[];
};

export const DASHBOARD_SECTIONS: DashboardSection[] = [
  {
    id: "home",
    label: "მთავარი",
    tabs: [
      { id: "home", label: "მიმოხილვა" },
      { id: "owner", label: "მაჩვენებლები" },
      { id: "overview", label: "დეტალური ხედი" },
    ],
  },
  {
    id: "sales",
    label: "გაყიდვები",
    tabs: [
      { id: "main", label: "გაყიდვის ჩაწერა" },
      { id: "clients", label: "კლიენტები" },
      { id: "employee-bonus", label: "ბონუსები" },
    ],
  },
  {
    id: "expenses",
    label: "ხარჯები",
    tabs: [
      { id: "expenses", label: "ხარჯის ჩაწერა" },
      { id: "card-spend", label: "ანგარიშიდან ხარჯი" },
    ],
  },
  {
    id: "money",
    label: "ფული",
    tabs: [
      { id: "balances", label: "ნაშთები" },
      { id: "bank", label: "ბანკი და ამონაწერი" },
      { id: "payments", label: "ფილიალის გადახდები" },
    ],
  },
  {
    id: "obligations",
    label: "ვალდებულებები",
    tabs: [{ id: "obligations", label: "გადასახდელი და მისაღები" }],
  },
  {
    id: "products",
    label: "პროდუქცია",
    tabs: [
      { id: "inventory", label: "მარაგი" },
      { id: "costing", label: "თვითღირებულება" },
    ],
  },
  {
    id: "team",
    label: "ფილიალები და გუნდი",
    tabs: [
      { id: "branches", label: "ფილიალები" },
      { id: "employees", label: "თანამშრომლები" },
    ],
  },
  {
    id: "reports",
    label: "რეპორტები",
    tabs: [
      { id: "reports", label: "ექსპორტი" },
      { id: "actions", label: "ცვლილებების ისტორია" },
      { id: "system", label: "დახმარება" },
    ],
  },
];

/** მთავარი ეკრანი */
export const MAIN_PAGE_TAB: DashboardTab = { id: "home", label: "მთავარი" };

/** ძველი ჯგუფური სტრუქტურა — თავსებადობისთვის (სხვა კოდი ჯერ კიდევ შეიძლება იყენებდეს). */
export const DASHBOARD_MENU_GROUPS: { label: string; tabs: DashboardTab[] }[] = DASHBOARD_SECTIONS.map((s) => ({
  label: s.label,
  tabs: s.tabs,
}));

export const ALL_DASHBOARD_TABS: DashboardTab[] = DASHBOARD_SECTIONS.flatMap((s) => s.tabs);

export function sectionForTab(id: DashboardTabId): DashboardSection {
  return DASHBOARD_SECTIONS.find((s) => s.tabs.some((t) => t.id === id)) ?? DASHBOARD_SECTIONS[0];
}

export function menuGroupForTab(id: DashboardTabId) {
  const s = sectionForTab(id);
  return { label: s.label, tabs: s.tabs };
}

const HIDDEN_KEY = "finance-dashboard-hidden-tabs";

export function readHiddenTabIds(): DashboardTabId[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(HIDDEN_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const allowed = new Set(ALL_DASHBOARD_TABS.map((t) => t.id));
    return parsed.filter(
      (id): id is DashboardTabId => typeof id === "string" && id !== "home" && allowed.has(id as DashboardTabId)
    );
  } catch {
    return [];
  }
}

export function writeHiddenTabIds(ids: DashboardTabId[]) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(HIDDEN_KEY, JSON.stringify([...new Set(ids)]));
  } catch {
    /* localStorage მიუწვდომელია */
  }
}

export function visibleDashboardTabs(hidden: DashboardTabId[]): DashboardTab[] {
  const hide = new Set(hidden);
  return ALL_DASHBOARD_TABS.filter((t) => !hide.has(t.id));
}

export function hiddenDashboardTabs(hidden: DashboardTabId[]): DashboardTab[] {
  const hide = new Set(hidden);
  return ALL_DASHBOARD_TABS.filter((t) => hide.has(t.id));
}
