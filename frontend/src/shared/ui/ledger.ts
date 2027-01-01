import "./ledger.css";

export type LedgerGroupKey = "today" | "yesterday" | "week" | "older";

export const LEDGER_GROUPS: { key: LedgerGroupKey; ar: string; en: string }[] = [
  { key: "today", ar: "اليوم", en: "Today" },
  { key: "yesterday", ar: "أمس", en: "Yesterday" },
  { key: "week", ar: "هذا الأسبوع", en: "This week" },
  { key: "older", ar: "الأقدم", en: "Older" },
];

export function ledgerGroupKey(value: string): LedgerGroupKey {
  const date = new Date(value);
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startRow = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.floor((startToday - startRow) / 86400000);
  if (diffDays <= 0) return "today";
  if (diffDays === 1) return "yesterday";
  if (diffDays <= 7) return "week";
  return "older";
}

export function groupByLedgerDate<T extends { created_at: string }>(items: T[]) {
  return LEDGER_GROUPS.map((group) => ({
    ...group,
    items: items.filter((item) => ledgerGroupKey(item.created_at) === group.key),
  })).filter((group) => group.items.length > 0);
}
