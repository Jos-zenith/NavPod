import type { ButtonHTMLAttributes, ReactNode } from 'react';

export function cx(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(' ');
}

type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';
const BUTTON: Record<ButtonVariant, string> = {
  primary: 'bg-ink text-white border-ink hover:bg-black disabled:bg-[#9a9a9a] disabled:border-[#9a9a9a]',
  secondary: 'bg-white text-ink border-line hover:border-ink disabled:text-[#a3a3a3] disabled:border-line',
  danger: 'bg-white text-danger-ink border-line hover:border-danger-ink disabled:text-[#a3a3a3] disabled:border-line',
  ghost: 'bg-transparent text-ink border-transparent hover:bg-subtle disabled:text-[#a3a3a3]',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: 'sm' | 'md' }) {
  return (
    <button
      type="button"
      {...props}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-md border font-medium transition-colors disabled:cursor-not-allowed',
        size === 'sm' ? 'h-8 px-3 text-[13px]' : 'h-10 px-4 text-sm',
        BUTTON[variant],
        className,
      )}
    />
  );
}

export type Tone = 'ok' | 'warn' | 'danger' | 'neutral' | 'info';
const DOT: Record<Tone, string> = {
  ok: 'bg-accent',
  warn: 'bg-warn',
  danger: 'bg-danger',
  neutral: 'bg-[#a3a3a3]',
  info: 'bg-ink',
};

export function StatusDot({ tone, className }: { tone: Tone; className?: string }) {
  return <span aria-hidden className={cx('inline-block size-2 shrink-0 rounded-full', DOT[tone], className)} />;
}

const TAG: Record<Tone, string> = {
  ok: 'text-accent-ink border-[#bfe9d3] bg-[#effbf4]',
  warn: 'text-warn-ink border-[#f3dca8] bg-[#fff8e8]',
  danger: 'text-danger-ink border-[#f5c2c4] bg-[#fff1f1]',
  neutral: 'text-muted border-line bg-white',
  info: 'text-ink border-ink bg-white',
};

/** Compact uppercase label for states. Used sparingly. */
export function Tag({ tone = 'neutral', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span
      className={cx(
        'inline-flex h-6 items-center gap-1.5 rounded-sm border px-2 text-[11px] font-semibold uppercase tracking-[0.06em] whitespace-nowrap',
        TAG[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Panel({
  title,
  actions,
  children,
  className,
  bodyClassName,
}: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={cx('rounded-md border border-line bg-white', className)}>
      {(title || actions) && (
        <header className="flex min-h-12 items-center justify-between gap-3 border-b border-line px-4 py-2">
          {title && <h2 className="text-[13px] font-semibold uppercase tracking-[0.06em] text-ink">{title}</h2>}
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={cx('p-4', bodyClassName)}>{children}</div>
    </section>
  );
}

export function KeyValue({ label, children, mono }: { label: ReactNode; children: ReactNode; mono?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-[12px] text-muted">{label}</dt>
      <dd className={cx('min-w-0 truncate text-sm text-ink', mono && 'font-mono text-[13px]')}>{children}</dd>
    </div>
  );
}

export function Notice({ tone = 'neutral', title, children }: { tone?: Tone; title?: ReactNode; children?: ReactNode }) {
  const border = tone === 'danger' ? 'border-danger' : tone === 'warn' ? 'border-warn' : tone === 'ok' ? 'border-accent' : 'border-ink';
  return (
    <div role={tone === 'danger' ? 'alert' : 'status'} className={cx('border-l-2 bg-subtle px-3 py-2 text-sm', border)}>
      {title && <p className="font-medium text-ink">{title}</p>}
      {children && <div className="mt-0.5 text-muted">{children}</div>}
    </div>
  );
}

export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  label,
  disabled,
}: {
  value: T;
  options: readonly { value: T; label: ReactNode }[];
  onChange: (v: T) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-md border border-line bg-white p-0.5">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          disabled={disabled}
          onClick={() => onChange(o.value)}
          className={cx(
            'h-8 min-w-10 rounded-[4px] px-3 text-[13px] font-medium tabular transition-colors disabled:cursor-not-allowed disabled:opacity-50',
            value === o.value ? 'bg-ink text-white' : 'text-ink hover:bg-subtle',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, htmlFor, children, hint }: { label: string; htmlFor?: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-[12px] font-medium text-muted">
        {label}
      </label>
      {children}
      {hint && <p className="text-[12px] text-muted">{hint}</p>}
    </div>
  );
}

export const inputClass =
  'h-10 w-full rounded-md border border-line bg-white px-3 text-sm text-ink placeholder:text-[#a3a3a3] focus:border-ink focus:outline-none disabled:bg-subtle';
