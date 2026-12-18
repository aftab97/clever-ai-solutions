// Design-system primitives for the admin console.
// Tailwind 3 with a blue `primary` scale, gray-50 canvas, white surfaces, gray-200 borders,
// rounded-md controls, small uppercase table headers and rounded-full status pills.
import { X } from "lucide-react";
import { createPortal } from "react-dom";
import {
  forwardRef, useEffect, useRef, type ButtonHTMLAttributes, type HTMLAttributes, type InputHTMLAttributes, type ReactNode,
  type SelectHTMLAttributes, type TextareaHTMLAttributes,
} from "react";

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

// ------------------------------------------------------------------ Button

type ButtonVariant = "primary" | "secondary" | "outline" | "ghost" | "danger";
type ButtonSize = "sm" | "md" | "lg";

const buttonVariants: Record<ButtonVariant, string> = {
  primary: "bg-primary-600 text-white hover:bg-primary-700 focus:ring-primary-500 disabled:bg-primary-300",
  secondary: "bg-gray-100 text-gray-900 hover:bg-gray-200 focus:ring-gray-500 disabled:bg-gray-50 disabled:text-gray-400",
  outline: "border border-gray-300 bg-white text-gray-700 hover:bg-gray-50 focus:ring-primary-500 disabled:bg-gray-50 disabled:text-gray-400",
  ghost: "text-gray-700 hover:bg-gray-100 focus:ring-gray-500 disabled:text-gray-400",
  danger: "bg-red-600 text-white hover:bg-red-700 focus:ring-red-500 disabled:bg-red-300",
};
const buttonSizes: Record<ButtonSize, string> = { sm: "px-3 py-1.5 text-sm", md: "px-4 py-2 text-sm", lg: "px-6 py-3 text-base" };

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  isLoading?: boolean;
  icon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ variant = "primary", size = "md", isLoading = false, icon, disabled, className = "", children, type = "button", ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      disabled={disabled || isLoading}
      className={cx(
        "inline-flex items-center justify-center gap-2 font-medium rounded-md transition-colors duration-150 ease-in-out",
        "focus:outline-none focus:ring-2 focus:ring-offset-2 disabled:cursor-not-allowed",
        buttonVariants[variant], buttonSizes[size], className,
      )}
      {...props}
    >
      {isLoading ? <Spinner className="h-4 w-4" /> : icon}
      {children}
    </button>
  ),
);
Button.displayName = "Button";

export function Spinner({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg className={cx("animate-spin", className)} xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" aria-hidden="true">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
    </svg>
  );
}

// ------------------------------------------------------------------ Card

export const Card = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(({ className = "", ...props }, ref) => (
  <div ref={ref} className={cx("bg-white border border-gray-200 shadow-sm rounded-lg", className)} {...props} />
));
Card.displayName = "Card";

export function CardHeader({ title, subtitle, actions, className = "" }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <div className={cx("px-4 sm:px-6 py-4 border-b border-gray-200 flex flex-wrap items-start justify-between gap-x-4 gap-y-2", className)}>
      <div className="min-w-0">
        <h3 className="text-sm font-semibold text-gray-900">{title}</h3>
        {subtitle && <p className="mt-0.5 text-sm text-gray-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex items-center gap-2 flex-shrink-0">{actions}</div>}
    </div>
  );
}

export const CardContent = ({ className = "", ...props }: HTMLAttributes<HTMLDivElement>) => <div className={cx("px-4 sm:px-6 py-4", className)} {...props} />;
export const CardFooter = ({ className = "", ...props }: HTMLAttributes<HTMLDivElement>) => (
  <div className={cx("px-4 sm:px-6 py-4 border-t border-gray-200 bg-gray-50 rounded-b-lg", className)} {...props} />
);

// ------------------------------------------------------------------ Form controls

const controlBase =
  "block w-full px-3 py-2 bg-white border rounded-md shadow-sm text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-offset-0 transition-colors duration-150 disabled:bg-gray-50 disabled:text-gray-500 disabled:cursor-not-allowed";
const controlState = (error?: boolean) =>
  error ? "border-red-300 focus:border-red-500 focus:ring-red-500" : "border-gray-300 focus:border-primary-500 focus:ring-primary-500";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { error?: boolean }>(
  ({ error, className = "", ...props }, ref) => <input ref={ref} className={cx(controlBase, controlState(error), className)} {...props} />,
);
Input.displayName = "Input";

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & { error?: boolean }>(
  ({ error, className = "", ...props }, ref) => <textarea ref={ref} className={cx(controlBase, controlState(error), className)} {...props} />,
);
Textarea.displayName = "Textarea";

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement> & { error?: boolean }>(
  ({ error, className = "", children, ...props }, ref) => (
    <select ref={ref} className={cx(controlBase, controlState(error), "pr-8", className)} {...props}>
      {children}
    </select>
  ),
);
Select.displayName = "Select";

export function FormField({ label, htmlFor, error, required, hint, children }: {
  label: string; htmlFor: string; error?: string; required?: boolean; hint?: ReactNode; children: ReactNode;
}) {
  return (
    <div className="space-y-1">
      <label htmlFor={htmlFor} className="block text-sm font-medium text-gray-700">
        {label}
        {required && <span className="text-red-500 ml-1">*</span>}
      </label>
      {children}
      {hint && !error && <p className="text-sm text-gray-500">{hint}</p>}
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
    </div>
  );
}

export function Checkbox({ id, label, description, checked, onChange }: {
  id: string; label: string; description?: string; checked: boolean; onChange: (v: boolean) => void;
}) {
  return (
    <label htmlFor={id} className="flex items-start gap-3 cursor-pointer">
      <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-4 w-4 rounded border-gray-300 text-primary-600 focus:ring-primary-500" />
      <span>
        <span className="block text-sm font-medium text-gray-700">{label}</span>
        {description && <span className="block text-sm text-gray-500">{description}</span>}
      </span>
    </label>
  );
}

// ------------------------------------------------------------------ Badges

export type BadgeTone = "green" | "yellow" | "red" | "blue" | "gray" | "purple" | "orange";
const badgeTones: Record<BadgeTone, string> = {
  green: "bg-green-100 text-green-700",
  yellow: "bg-yellow-100 text-yellow-700",
  red: "bg-red-100 text-red-700",
  blue: "bg-blue-100 text-blue-700",
  gray: "bg-gray-100 text-gray-600",
  purple: "bg-purple-100 text-purple-700",
  orange: "bg-orange-100 text-orange-700",
};

export function Badge({ tone = "gray", children, className = "" }: { tone?: BadgeTone; children: ReactNode; className?: string }) {
  return <span className={cx("inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium whitespace-nowrap", badgeTones[tone], className)}>{children}</span>;
}

export function Tag({ children, mono = false }: { children: ReactNode; mono?: boolean }) {
  return <span className={cx("inline-flex px-2 py-0.5 bg-gray-100 text-gray-700 text-xs rounded", mono && "font-mono")}>{children}</span>;
}

// ------------------------------------------------------------------ Table

export function Table({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={cx("bg-white shadow-sm rounded-lg border border-gray-200 overflow-hidden", className)}>
      <div className="overflow-x-auto">
        <table className="min-w-[640px] sm:min-w-full w-full divide-y divide-gray-200">{children}</table>
      </div>
    </div>
  );
}

export function THead({ columns }: { columns: (string | { label: string; align?: "left" | "right" })[] }) {
  return (
    <thead className="bg-gray-50">
      <tr>
        {columns.map((c) => {
          const col = typeof c === "string" ? { label: c, align: "left" as const } : c;
          return (
            <th key={col.label} className={cx("px-4 sm:px-6 py-3 text-xs font-medium text-gray-500 uppercase tracking-wider", col.align === "right" ? "text-right" : "text-left")}>
              {col.label}
            </th>
          );
        })}
      </tr>
    </thead>
  );
}

export const TBody = ({ children }: { children: ReactNode }) => <tbody className="bg-white divide-y divide-gray-200">{children}</tbody>;
export const TR = ({ children, onClick, className = "" }: { children: ReactNode; onClick?: () => void; className?: string }) => (
  <tr onClick={onClick} className={cx("hover:bg-gray-50", onClick && "cursor-pointer", className)}>{children}</tr>
);
export const TD = ({ children, className = "", right = false, title }: { children?: ReactNode; className?: string; right?: boolean; title?: string }) => (
  <td title={title} className={cx("px-4 sm:px-6 py-4 text-sm text-gray-500", right && "text-right whitespace-nowrap", className)}>{children}</td>
);

export function LinkButton({ children, onClick, tone = "primary", disabled }: { children: ReactNode; onClick: () => void; tone?: "primary" | "green" | "red"; disabled?: boolean }) {
  const tones = { primary: "text-primary-600 hover:text-primary-900", green: "text-green-600 hover:text-green-900", red: "text-red-600 hover:text-red-900" };
  return (
    <button type="button" disabled={disabled} onClick={(e) => { e.stopPropagation(); onClick(); }}
      className={cx("text-sm font-medium disabled:opacity-50 ml-3 first:ml-0", tones[tone])}>
      {children}
    </button>
  );
}

// ------------------------------------------------------------------ Empty, skeleton, alerts

export function EmptyState({ icon, title, description, action }: { icon?: ReactNode; title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="bg-white border border-gray-200 rounded-lg p-12 text-center">
      {icon && <div className="mx-auto h-12 w-12 text-gray-400 flex items-center justify-center">{icon}</div>}
      <h3 className="mt-2 text-sm font-medium text-gray-900">{title}</h3>
      {description && <p className="mt-1 text-sm text-gray-500">{description}</p>}
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={cx("bg-gray-200 rounded skeleton-shimmer", className)} />;
}

export function TableSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="bg-white border border-gray-200 rounded-lg p-6 space-y-3">
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="h-5 w-full" />)}
    </div>
  );
}

export function Alert({ tone = "blue", title, children }: { tone?: "blue" | "red" | "yellow" | "green"; title?: string; children: ReactNode }) {
  const tones = {
    blue: "bg-blue-50 border-blue-100 text-blue-800",
    red: "bg-red-50 border-red-100 text-red-800",
    yellow: "bg-yellow-50 border-yellow-100 text-yellow-800",
    green: "bg-green-50 border-green-100 text-green-800",
  };
  return (
    <div className={cx("px-4 py-3 border rounded-md text-sm", tones[tone])} role={tone === "red" ? "alert" : undefined}>
      {title && <p className="font-medium">{title}</p>}
      <div className={title ? "mt-0.5" : ""}>{children}</div>
    </div>
  );
}

// ------------------------------------------------------------------ Modal & slideout

/** Escape closes, the page behind stops scrolling, and focus moves into the dialog and back again on close. */
function useDialog(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close.current();
    const { overflow } = document.body.style;
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    ref.current?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      before?.focus?.({ preventScroll: true });
    };
  }, [open]);
  return ref;
}

/**
 * Dialogs render into <body> so their position never depends on the page around them
 * (a parent's `space-y-*` margin or transform used to push panels down the screen).
 */
const toBody = (node: ReactNode) => (typeof document === "undefined" ? null : createPortal(node, document.body));

const modalSizes = { sm: "max-w-md", md: "max-w-lg", lg: "max-w-2xl", xl: "max-w-4xl" };

export function Modal({ open, onClose, title, size = "md", children }: {
  open: boolean; onClose: () => void; title: string; size?: keyof typeof modalSizes; children: ReactNode;
}) {
  const ref = useDialog(open, onClose);
  if (!open) return null;
  return toBody(
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-black/50 backdrop-blur-sm"
      role="dialog" aria-modal="true" aria-labelledby="modal-title" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} tabIndex={-1} className={cx("relative w-full bg-white rounded-t-xl sm:rounded-lg shadow-xl max-h-[90dvh] flex flex-col outline-none pb-[env(safe-area-inset-bottom)]", modalSizes[size])}>
        <div className="flex items-center justify-between px-4 sm:px-6 py-4 border-b border-gray-200 flex-shrink-0">
          <h2 id="modal-title" className="text-lg font-semibold text-gray-900 truncate pr-4">{title}</h2>
          <button onClick={onClose} className="inline-flex h-10 w-10 items-center justify-center text-gray-400 hover:text-gray-600 rounded-md hover:bg-gray-100 transition-colors" aria-label="Close">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="overflow-y-auto overscroll-contain flex-1 min-h-0">{children}</div>
      </div>
    </div>,
  );
}

export const ModalContent = ({ children, className = "" }: { children: ReactNode; className?: string }) => (
  <div className={cx("px-4 sm:px-6 py-4 space-y-4", className)}>{children}</div>
);
export const ModalFooter = ({ children }: { children: ReactNode }) => (
  <div className="px-4 sm:px-6 py-4 border-t border-gray-200 bg-gray-50 sm:rounded-b-lg flex flex-wrap justify-end gap-3">{children}</div>
);

/**
 * Side panel. Phones: a full-screen sheet. Larger screens: a full-height panel on the right.
 * The header stays put and only the body scrolls; heights use 100dvh so mobile browser bars never cut it off.
 */
export function Slideout({ open, onClose, title, subtitle, banner, children, width = "sm:max-w-2xl" }: {
  open: boolean; onClose: () => void; title: ReactNode; subtitle?: ReactNode; banner?: ReactNode; children: ReactNode; width?: string;
}) {
  const ref = useDialog(open, onClose);
  if (!open) return null;
  return toBody(
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="absolute inset-0 bg-black/30" onClick={onClose} aria-hidden="true" />
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true"
        className={cx("relative flex h-screen h-dvh w-full flex-col bg-white shadow-xl outline-none", width)}>
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-gray-200 px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-6 sm:pb-4 sm:pt-4">
          <div className="min-w-0 pt-1">
            <h2 className="truncate text-lg font-semibold text-gray-900">{title}</h2>
            {subtitle && <div className="text-sm text-gray-500 [overflow-wrap:anywhere]">{subtitle}</div>}
          </div>
          <button onClick={onClose} className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-gray-400 hover:bg-gray-100 hover:text-gray-600" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </div>
        {banner && <div className="shrink-0 border-b border-blue-100 bg-blue-50 px-4 py-3 text-sm text-blue-800 sm:px-6">{banner}</div>}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-4 sm:p-6">{children}</div>
      </div>
    </div>,
  );
}

// ------------------------------------------------------------------ Tabs (controlled)

export function TabBar({ tabs, active, onChange }: { tabs: { id: string; label: string; count?: number }[]; active: string; onChange: (id: string) => void }) {
  return (
    <div className="flex border-b border-gray-200 overflow-x-auto" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" aria-selected={active === t.id} onClick={() => onChange(t.id)}
          className={cx(
            "px-4 py-3 sm:py-2 text-sm font-medium transition-colors border-b-2 -mb-px whitespace-nowrap",
            active === t.id ? "text-primary-600 border-primary-600" : "text-gray-500 border-transparent hover:text-gray-700 hover:border-gray-300",
          )}>
          {t.label}
          {t.count != null && t.count > 0 && (
            <span className={cx("ml-2 inline-flex px-1.5 rounded-full text-xs", active === t.id ? "bg-primary-100 text-primary-700" : "bg-gray-100 text-gray-600")}>{t.count}</span>
          )}
        </button>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ Misc

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <Card className="p-4">
      <p className="text-xs font-medium text-gray-400 uppercase tracking-wider">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-gray-900">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-gray-500">{hint}</p>}
    </Card>
  );
}

export function KeyValue({ items }: { items: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
      {items.map((i) => (
        <div key={i.label}>
          <dt className="text-xs font-medium text-gray-400 uppercase tracking-wider">{i.label}</dt>
          <dd className="mt-1 text-sm text-gray-900 [overflow-wrap:anywhere]">{i.value ?? <span className="text-gray-400">Not set</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

export function CodeBlock({ children, className = "" }: { children: string; className?: string }) {
  return <pre className={cx("bg-gray-900 text-gray-100 text-xs rounded-md p-4 overflow-auto whitespace-pre-wrap break-words", className)}>{children}</pre>;
}
