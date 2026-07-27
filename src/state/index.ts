// Barrel: callers import hooks and providers from "./state" rather than
// reaching into individual files. Keeps the surface stable as the set grows.
export { SettingsProvider, useSettings } from "./SettingsProvider";
export { ToastProvider, useToast } from "./ToastProvider";
export { DialogProvider, useDialog } from "./DialogProvider";
