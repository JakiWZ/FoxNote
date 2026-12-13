import BarButton from "./BarButton";
import type { IconName } from "./Icon";

export interface ViewItem {
  key: string;
  title: string;
  short?: string;
  icon: IconName;
  run: () => void;
  disabled?: boolean;
}

/** Left-bar shortcuts to the center views; hidden ones stay in the palette. */
export default function ViewButtons({
  items,
  labels,
  flash,
}: {
  items: ViewItem[];
  labels: boolean;
  flash: string | null;
}) {
  return (
    <>
      {items.map((v) => (
        <BarButton
          key={v.key}
          label={v.title}
          short={v.short}
          icon={v.icon}
          onClick={v.run}
          showLabel={labels}
          disabled={v.disabled}
          flash={flash === v.key}
        />
      ))}
    </>
  );
}
