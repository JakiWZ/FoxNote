import { useId, useState, type ButtonHTMLAttributes } from "react";
import Icon, { type IconName } from "./Icon";

type Props = {
  label: string;
  /** Visible name under the icon; must be part of `label` (WCAG 2.5.3). */
  short?: string;
  icon: IconName;
  onClick: () => void;
  showLabel: boolean;
  active?: boolean;
  flash?: boolean;
  disabled?: boolean;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "title" | "onClick">;

export default function BarButton({
  label,
  short,
  icon,
  onClick,
  showLabel,
  active,
  flash,
  disabled,
  className,
  onMouseEnter,
  onMouseLeave,
  onFocus,
  onBlur,
  onKeyDown,
  ...rest
}: Props) {
  const tipId = useId();
  const [open, setOpen] = useState(false);
  // Esc hides the tip until the pointer or focus leaves (WCAG 1.4.13).
  const [dismissed, setDismissed] = useState(false);
  const show = (): void => setOpen(true);
  const hide = (): void => {
    setOpen(false);
    setDismissed(false);
  };
  const classes = [className, active && "active", flash && "flash"]
    .filter(Boolean)
    .join(" ");
  const visible = open && !dismissed;
  return (
    <button
      type="button"
      {...rest}
      className={classes || undefined}
      aria-label={label}
      aria-describedby={visible ? tipId : undefined}
      // aria-disabled, not disabled: a real disabled button fires no hover or
      // focus events, so its tooltip could never explain why it is off.
      aria-disabled={disabled || undefined}
      onClick={disabled ? undefined : onClick}
      onMouseEnter={(e) => {
        show();
        onMouseEnter?.(e);
      }}
      onMouseLeave={(e) => {
        hide();
        onMouseLeave?.(e);
      }}
      onFocus={(e) => {
        show();
        onFocus?.(e);
      }}
      onBlur={(e) => {
        hide();
        onBlur?.(e);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") setDismissed(true);
        onKeyDown?.(e);
      }}
    >
      <Icon name={icon} />
      {showLabel && <span className="bar-label">{short ?? label}</span>}
      {visible && (
        <span role="tooltip" id={tipId} className="bar-tip">
          {label}
        </span>
      )}
    </button>
  );
}
