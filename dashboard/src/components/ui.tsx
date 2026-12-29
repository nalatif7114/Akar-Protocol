import { Check, Copy, Loader2 } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import type { Tone } from "../types";

export function Badge({
  tone = "neutral",
  dot = false,
  children,
  title,
}: {
  tone?: Tone;
  dot?: boolean;
  children: ReactNode;
  title?: string;
}) {
  return (
    <span className={`badge badge-${tone}`} title={title}>
      {dot ? <span className="status-dot" aria-hidden="true" /> : null}
      {children}
    </span>
  );
}

export function Spinner({ size = 14 }: { size?: number }) {
  return <Loader2 size={size} className="spinner" aria-hidden="true" />;
}

export function Panel({
  icon,
  eyebrow,
  title,
  description,
  actions,
  children,
  className = "",
}: {
  icon: ReactNode;
  eyebrow: string;
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`panel ${className}`}>
      <header className="panel-head">
        <div className="panel-title-wrap">
          <div className="panel-icon" aria-hidden="true">
            {icon}
          </div>
          <div className="panel-title-copy">
            <div className="eyebrow">{eyebrow}</div>
            <h2>{title}</h2>
            {description ? <p>{description}</p> : null}
          </div>
        </div>
        {actions ? <div className="panel-actions">{actions}</div> : null}
      </header>
      <div className="panel-body">{children}</div>
    </section>
  );
}

export function Notice({
  tone = "neutral",
  children,
}: {
  tone?: Tone;
  children: ReactNode;
}) {
  return (
    <div className={`notice notice-${tone}`} role={tone === "rose" ? "alert" : undefined}>
      {children}
    </div>
  );
}

export function CopyButton({
  value,
  label = "Salin",
  copiedLabel = "Tersalin",
}: {
  value: string;
  label?: string;
  copiedLabel?: string;
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <button
      type="button"
      className="copy-btn"
      onClick={() => void handleCopy()}
      title={label}
      aria-label={label}
    >
      {copied ? <Check size={13} /> : <Copy size={13} />}
      <span aria-live="polite">{copied ? copiedLabel : label}</span>
    </button>
  );
}

export function SubCard({
  title,
  description,
  actions,
  children,
  className = "",
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`subcard ${className}`}>
      <div className="subcard-head">
        <div>
          <h3>{title}</h3>
          {description ? <p>{description}</p> : null}
        </div>
        {actions ? <div className="subcard-actions">{actions}</div> : null}
      </div>
      {children}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  children,
}: {
  icon: ReactNode;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <div className="empty-icon" aria-hidden="true">
        {icon}
      </div>
      <strong>{title}</strong>
      {children ? <p>{children}</p> : null}
    </div>
  );
}

export function HashLine({
  label,
  value,
  emptyText = "—",
}: {
  label: string;
  value: string | null | undefined;
  emptyText?: string;
}) {
  return (
    <div className="hash-block">
      <div className="hash-head">
        <span className="hash-label">{label}</span>
        {value ? <CopyButton value={value} label="Salin" /> : null}
      </div>
      <code className="hash-value">{value || emptyText}</code>
    </div>
  );
}
