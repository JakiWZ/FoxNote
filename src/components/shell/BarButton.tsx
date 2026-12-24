import { useEffect, useId, useState, type ButtonHTMLAttributes, type CSSProperties } from "react";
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
  ...rest
}: Props) {
  const tipId = useId();
  // Fixed coordinates: the bar scrolls, so it would clip an absolutely positioned tip.
  const [tipAt, setTipAt] = useState<CSSProperties | null>(null);
  // Esc hides the tip until the pointer or focus leaves (WCAG 1.4.13).
  const [dismissed, setDismissed] = useState(false);
  const show = (el: HTMLElement): void => {
    const r = el.getBoundingClientRect();
    const top = r.top + r.height / 2;
    setTipAt(
      el.closest(".activitybar-right")
        ? { top, right: window.innerWidth - r.left + 8 }
        : { top, left: r.right + 8 },
    );
  };
  const hide = (): void => {
    setTipAt(null);
    setDismissed(false);
  };
  const classes = [className, active && "active", flash && "flash"]
    .filter(Boolean)
    .join(" ");
  const visible = tipAt !== null && !dismissed;
  useEffect(() => {
    if (!visible) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") setDismissed(true);
    };
    // The tip is fixed: once the bar scrolls it would float away from its button.
    // Capture, because scroll events do not bubble.
    const onScroll = (): void => setTipAt(null);
    document.addEventListener("keydown", onKey);
    document.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("scroll", onScroll, true);
    };
  }, [visible]);
  return (
    <button
      type="button"
      {...rest}
      className={classes || undefined}
      aria-label={label}
      // aria-disabled, not disabled: a real disabled button fires no hover or
      // focus events, so its tooltip could never explain why it is off.
      aria-disabled={disabled || undefined}
      onClick={disabled ? undefined : onClick}
      onMouseEnter={(e) => {
        show(e.currentTarget);
        onMouseEnter?.(e);
      }}
      onMouseLeave={(e) => {
        hide();
        onMouseLeave?.(e);
      }}
      onFocus={(e) => {
        show(e.currentTarget);
        onFocus?.(e);
      }}
      onBlur={(e) => {
        hide();
        onBlur?.(e);
      }}
    >
      <Icon name={icon} />
      {showLabel && <span className="bar-label">{short ?? label}</span>}
      {tipAt && !dismissed && (
        // A child of the button, so moving the pointer onto it does not fire mouseleave.
        <span role="tooltip" id={tipId} className="bar-tip" style={tipAt}>
          {label}
        </span>
      )}
    </button>
  );
}
