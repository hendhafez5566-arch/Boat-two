'use client';
import { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, useEffect, useRef, useId, forwardRef } from 'react';
import { useLocale } from './locale';
import { NavIcon } from './NavIcon';
type ProductButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  busy?: boolean;
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  icon?: string;
};

export const Button = forwardRef<HTMLButtonElement, ProductButtonProps>(function Button({
  busy, children, variant = 'secondary', icon, className = '', ...props
}, ref) {
  return (
    <button
      {...props}
      ref={ref}
      disabled={props.disabled || busy}
      aria-busy={busy || props['aria-busy']}
      className={['btn', variant !== 'secondary' ? 'btn-' + variant : '', className].filter(Boolean).join(' ')}
    >
      {busy ? <span className="spinner" aria-hidden="true" /> : icon ? <NavIcon name={icon} /> : null}
      {children}
    </button>
  );
});
/** Keep native search input semantics and existing change/submit handlers. */
export const SearchInput = forwardRef<HTMLInputElement, Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>>(function SearchInput({className='',...props}, ref) {
  return <input {...props} ref={ref} type="search" className={['product-search-input',className].filter(Boolean).join(' ')} />;
});
export function EmptyState({
  icon = 'inbox',
  title,
  description,
  action,
}: {
  icon?: string;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="product-empty">
      <span className="empty-icon">
        <NavIcon name={icon} />
      </span>
      <h3>{title}</h3>
      {description && <p>{description}</p>}
      {action}
    </div>
  );
}
export function Feedback({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return (
    <div role={error ? 'alert' : 'status'} className={`notice ${error ? 'error' : ''}`}>
      {children}
    </div>
  );
}
export function Dialog({
  open,
  onClose,
  title,
  children,
  className = '',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  className?: string;
}) {
  const { t } = useLocale();
  const ref = useRef<HTMLDialogElement>(null),
    heading = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const previous = document.activeElement as HTMLElement | null;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
    return () => {
      if (dialog.open) dialog.close();
      previous?.focus({ preventScroll: true });
    };
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-labelledby={heading}
      className={`product-dialog ${className}`}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <header>
        <h2 id={heading}>{title}</h2>
        <Button type="button" className="dialog-close" aria-label={t('إغلاق', 'Close')} onClick={onClose} icon="close" />
      </header>
      <div className="dialog-body">{children}</div>
    </dialog>
  );
}

export function WorkspaceHeading({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="workspace-heading">
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="workspace-heading-actions">{actions}</div>}
    </header>
  );
}
