/**
 * Dockview scrolls to a tab only when it is activated, and it does so before
 * React has drawn the tab's text: a narrow pane then leaves it cut off. This
 * scrolls again whenever the tab or its list changes size.
 */
export function keepTabInView(tab: HTMLElement): () => void {
  const list = tab.parentElement!;
  const observer = new ResizeObserver(() => {
    if (!tab.classList.contains("dv-active-tab")) return;
    const start = tab.offsetLeft;
    // A tab wider than the list shows its start.
    const whole = Math.min(start, start + tab.offsetWidth - list.clientWidth);
    if (list.scrollLeft < whole) list.scrollLeft = whole;
    else if (list.scrollLeft > start) list.scrollLeft = start;
  });
  observer.observe(list);
  observer.observe(tab);
  return () => observer.disconnect();
}
