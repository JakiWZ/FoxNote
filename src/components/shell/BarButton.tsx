import { useId, useState, type ButtonHTMLAttributes } from "react";
import Icon, { type IconName } from "./Icon";

type Props = {
  label: string;
  icon: IconName;
  onClick: () => void;
  showLabel: boolean;
  active?: boolean;
  flash?: boolean;
  disabled?: boolean;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "title" | "onClick">;

export default function BarButton({
  label,
  icon,
  onClick,
  showLabel,
  active,
  flash,
  disabled,
  className,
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
      disabled={disabled}
      onClick={onClick}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
      onKeyDown={(e) => {
        if (e.key === "Escape") setDismissed(true);
      }}
    >
      <Icon name={icon} />
      {showLabel && <span className="bar-label">{label}</span>}
      {visible && (
        <span role="tooltip" id={tipId} className="bar-tip">
          {label}
        </span>
      )}
    </button>
  );
}
