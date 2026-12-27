import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AlertTriangle, Info, Trash2, X } from "lucide-react";
import { useI18n } from "../i18n/I18n";

type DialogVariant = "info" | "warning" | "danger";

type DialogOptions = {
  title?: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  variant?: DialogVariant;
};

type DialogState = DialogOptions & {
  mode: "confirm" | "alert";
};

type ConfirmContextValue = {
  confirm: (options: DialogOptions | string) => Promise<boolean>;
  alert: (options: DialogOptions | string) => Promise<void>;
};

const ConfirmContext = createContext<ConfirmContextValue | null>(null);

const VARIANT_META: Record<DialogVariant, { color: string; bg: string; Icon: typeof Info }> = {
  info: { color: "var(--brand-dark, #1f4e5f)", bg: "rgba(31, 78, 95, 0.1)", Icon: Info },
  warning: { color: "#b45309", bg: "rgba(217, 119, 6, 0.12)", Icon: AlertTriangle },
  danger: { color: "#b91c1c", bg: "rgba(220, 38, 38, 0.1)", Icon: Trash2 },
};

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const { lang, tText } = useI18n();
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const resolverRef = useRef<((value: boolean) => void) | null>(null);
  const confirmBtnRef = useRef<HTMLButtonElement>(null);

  const close = useCallback((result: boolean) => {
    setDialog(null);
    resolverRef.current?.(result);
    resolverRef.current = null;
  }, []);

  const confirm = useCallback((options: DialogOptions | string) => {
    const normalized: DialogOptions = typeof options === "string" ? { message: options } : options;
    setDialog({ ...normalized, mode: "confirm" });
    return new Promise<boolean>((resolve) => {
      resolverRef.current = resolve;
    });
  }, []);

  const alert = useCallback((options: DialogOptions | string) => {
    const normalized: DialogOptions = typeof options === "string" ? { message: options } : options;
    setDialog({ ...normalized, mode: "alert" });
    return new Promise<void>((resolve) => {
      resolverRef.current = () => resolve();
    });
  }, []);

  useEffect(() => {
    if (!dialog) return;
    confirmBtnRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dialog, close]);

  const variant: DialogVariant = dialog?.variant ?? "info";
  const { color, bg, Icon } = VARIANT_META[variant];

  return (
    <ConfirmContext.Provider value={{ confirm, alert }}>
      {children}
      {dialog && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="app-confirm-title"
          aria-describedby="app-confirm-message"
          onClick={() => close(false)}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 10000,
            background: "rgba(15, 23, 42, 0.52)",
            backdropFilter: "blur(3px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
          }}
        >
          <div
            className="panel"
            onClick={(event) => event.stopPropagation()}
            style={{
              maxWidth: 420,
              width: "100%",
              padding: "24px",
              display: "flex",
              flexDirection: "column",
              gap: 14,
              boxShadow: "0 20px 50px rgba(0, 0, 0, 0.25)",
              margin: 0,
            }}
          >
            <div className="row" style={{ justifyContent: "space-between", alignItems: "start" }}>
              <div className="row" style={{ gap: 12, alignItems: "center" }}>
                <span
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 10,
                    background: bg,
                    color,
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  <Icon size={20} />
                </span>
                <h2 id="app-confirm-title" style={{ margin: 0, fontSize: 18, color: "#0f172a" }}>
                  {dialog.title ??
                    (dialog.mode === "confirm"
                      ? lang === "en"
                        ? "Confirm action"
                        : "تأكيد الإجراء"
                      : lang === "en"
                        ? "Notice"
                        : "تنبيه")}
                </h2>
              </div>
              <button
                type="button"
                aria-label={tText("إغلاق")}
                onClick={() => close(false)}
                style={{
                  background: "transparent",
                  border: 0,
                  cursor: "pointer",
                  color: "#64748b",
                  padding: 4,
                }}
              >
                <X size={18} />
              </button>
            </div>

            <p
              id="app-confirm-message"
              className="muted"
              style={{ margin: 0, lineHeight: 1.7, fontSize: 14.5, whiteSpace: "pre-wrap" }}
            >
              {dialog.message}
            </p>

            <div className="row" style={{ justifyContent: "flex-end", gap: 8, marginTop: 6 }}>
              {dialog.mode === "confirm" && (
                <button type="button" className="btn secondary" onClick={() => close(false)}>
                  {dialog.cancelText ?? (lang === "en" ? "Cancel" : "إلغاء")}
                </button>
              )}
              <button
                ref={confirmBtnRef}
                type="button"
                className="btn"
                onClick={() => close(true)}
                style={
                  variant === "danger"
                    ? { background: "#b91c1c", borderColor: "#b91c1c", color: "#fff" }
                    : variant === "warning"
                      ? { background: "#b45309", borderColor: "#b45309", color: "#fff" }
                      : undefined
                }
              >
                {dialog.confirmText ??
                  (dialog.mode === "confirm"
                    ? lang === "en"
                      ? "Confirm"
                      : "تأكيد"
                    : lang === "en"
                      ? "OK"
                      : "حسناً")}
              </button>
            </div>
          </div>
        </div>
      )}
    </ConfirmContext.Provider>
  );
}

export function useConfirm() {
  const ctx = useContext(ConfirmContext);
  if (!ctx) {
    throw new Error("useConfirm must be used inside <ConfirmProvider>");
  }
  return ctx;
}
