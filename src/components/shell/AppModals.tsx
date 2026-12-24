// All floating UI: the status bar at the bottom, the command palette, the
// template picker, the trash/settings/unlock/help modals, the file-tree
// context menu, the toast and the embed / input dialogs. App.tsx renders a
// single <AppModals {...} /> at the end of its tree.
import { Component, Suspense, lazy, useEffect, useMemo, useRef } from "react";
import type { ComponentType, ReactNode } from "react";
import type { Command } from "../panels/CommandPalette";
import CommandPalette from "../panels/CommandPalette";
import ContextMenu from "./ContextMenu";
import { EmbedDialog, InputDialog, ToastBox } from "./Dialogs";
import type { MenuState } from "../../hooks/useMenuActions";
import type { Settings } from "../../lib/settings";
import type { EditorHandle } from "../editor/Editor";
import { HelpPanel } from "./Welcome";

// Rarely opened overlays: their code is fetched on first use. The palette,
// menu, dialogs and toast stay eager because they must open instantly.
const loadSettings = () => import("./SettingsModal");
const loadTrash = () => import("./TrashModal");
const loadUnlock = () => import("../crypto/UnlockPanel");

// A chunk that fails to load must not take the whole app down.
class OverlayBoundary extends Component<
  { failed: ReactNode; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.failed : this.props.children;
  }
}

const LOAD_FAILED = "Impossibile caricare il pannello.";

// Like the global toast, it goes away by itself, so the hotkey can reopen the panel.
function LoadFailedToast({ onClose }: { onClose: () => void }) {
  // App passes a new onClose on every render; the timer must not restart with it.
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const t = window.setTimeout(() => close.current(), 4500);
    return () => clearTimeout(t);
  }, []);
  return <ToastBox msg={LOAD_FAILED} onClose={onClose} />;
}

// Dims the app and takes focus; window-level hotkeys still fire.
function Cover({ children }: { children?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div className="modal-overlay" data-cover tabIndex={-1} ref={ref}>
      {children}
    </div>
  );
}

// lazy() caches a rejected import for good; creating it per mount (the overlay
// is unmounted when closed) makes the next open try the import again.
function Overlay<P>({
  load,
  render,
  onClose,
  covering,
  failed,
}: {
  load: () => Promise<{ default: ComponentType<P> }>;
  render: (Loaded: ComponentType<P>) => ReactNode;
  onClose: () => void;
  // The unlock screen must hide the app even while loading or after a failure.
  covering?: boolean;
  failed?: ReactNode;
}) {
  const Loaded = useMemo(() => lazy(load), [load]);
  return (
    <OverlayBoundary failed={failed ?? <LoadFailedToast onClose={onClose} />}>
      <Suspense fallback={covering ? <Cover /> : null}>{render(Loaded)}</Suspense>
    </OverlayBoundary>
  );
}

interface DialogState {
  kind: "input" | "confirm";
  title: string;
  message?: string;
  initial: string;
  destructive?: boolean;
  mustAnswer?: boolean;
}

interface Props {
  // Status bar
  // Command palette
  palette: boolean;
  paletteCmd: boolean;
  commands: Command[];
  recent: string[];
  onPaletteClose: () => void;
  onPickFile: (path: string) => void | Promise<void>;
  paletteFiles: [string, string][];
  // Template picker
  templatePicker: boolean;
  templateFiles: [string, string][];
  onTemplatePick: (path: string) => void | Promise<void>;
  onTemplateClose: () => void;
  // Trash
  showTrash: boolean;
  onTrashClose: () => void;
  onTrashChanged: () => void;
  // Settings
  showSettings: boolean;
  settings: Settings;
  vault: string;
  onSettingsSave: (s: Settings) => void;
  onSettingsClose: () => void;
  onCryptoChanged: () => void;
  /** Before a lock from Settings: save and close the decrypted notes. */
  onBeforeLock: () => Promise<void>;
  // Context menu
  menu: MenuState | null;
  starred: string[];
  onMenuAction: (action: string) => void;
  // Unlock
  needsUnlock: boolean;
  onUnlocked: () => void;
  onSkipUnlock: () => void;
  // Help
  showHelp: boolean;
  onHelpClose: () => void;
  // Toast
  toast: string | null;
  onToastClose: () => void;
  // Embed dialog
  embedDialog: boolean;
  onEmbedCancel: () => void;
  onEmbedConfirm: (url: string) => void;
  editorRef: React.RefObject<EditorHandle | null>;
  // Generic input/confirm dialog
  dialog: DialogState | null;
  onDialogCancel: () => void;
  onDialogConfirm: (v: string) => void;
  // Misc
  notify: (msg: string) => void;
  askConfirm: (title: string, message?: string) => Promise<boolean>;
}

export default function AppModals(props: Props) {
  const {
    palette, paletteCmd, commands, recent, onPaletteClose, onPickFile, paletteFiles,
    templatePicker, templateFiles, onTemplatePick, onTemplateClose,
    showTrash, onTrashClose, onTrashChanged,
    showSettings, settings, vault, onSettingsSave, onSettingsClose, onCryptoChanged, onBeforeLock,
    menu, starred, onMenuAction,
    needsUnlock, onUnlocked, onSkipUnlock,
    showHelp, onHelpClose,
    toast, onToastClose,
    embedDialog, onEmbedCancel, onEmbedConfirm, editorRef,
    dialog, onDialogCancel, onDialogConfirm,
    notify, askConfirm,
  } = props;

  return (
    <>
      {/* Command palette */}
      {palette && (
        <CommandPalette
          files={paletteFiles}
          onPick={onPickFile}
          commands={commands}
          commandMode={paletteCmd}
          recent={recent}
          onClose={onPaletteClose}
        />
      )}

      {/* Template picker */}
      {templatePicker && (
        <CommandPalette
          files={templateFiles}
          onPick={onTemplatePick}
          onClose={onTemplateClose}
        />
      )}

      {/* Trash */}
      {showTrash && (
        <Overlay
          load={loadTrash}
          onClose={onTrashClose}
          render={(TrashModal) => (
            <TrashModal
              vault={vault}
              onChanged={onTrashChanged}
              onClose={onTrashClose}
              confirm={askConfirm}
              notify={notify}
            />
          )}
        />
      )}

      {/* Settings */}
      {showSettings && (
        <Overlay
          load={loadSettings}
          onClose={onSettingsClose}
          render={(SettingsModal) => (
            <SettingsModal
              settings={settings}
              onSave={onSettingsSave}
              onClose={onSettingsClose}
              vault={vault}
              onCryptoChanged={onCryptoChanged}
              onBeforeLock={onBeforeLock}
            />
          )}
        />
      )}

      {/* Context menu */}
      {menu && (
        <ContextMenu
          node={menu.node}
          x={menu.x}
          y={menu.y}
          starred={starred}
          root={menu.node.path === vault}
          onAction={onMenuAction}
        />
      )}

      {/* Unlock screen for a vault that has encryption turned on */}
      {needsUnlock && vault && (
        <Overlay
          load={loadUnlock}
          onClose={onSkipUnlock}
          covering
          failed={
            <Cover>
              <div className="settings-modal">
                <p>{LOAD_FAILED}</p>
                <button className="btn-primary" onClick={onSkipUnlock}>
                  Continua bloccato
                </button>
              </div>
            </Cover>
          }
          render={(UnlockPanel) => (
            <UnlockPanel vault={vault} onUnlocked={onUnlocked} onSkip={onSkipUnlock} />
          )}
        />
      )}

      {/* Help / shortcuts reference */}
      {showHelp && <HelpPanel settings={settings} onClose={onHelpClose} />}

      {/* Transient error/notification toast */}
      {toast && <ToastBox msg={toast} onClose={onToastClose} />}

      {/* Embed dialog */}
      {embedDialog && (
        <EmbedDialog
          onCancel={onEmbedCancel}
          onConfirm={(url) => {
            onEmbedConfirm(url);
            editorRef.current?.insertBlock("```embed\n" + url + "\n```\n$");
          }}
        />
      )}

      {/* Generic input/confirm dialog (native JS dialogs are blocked in WKWebView) */}
      {dialog && (
        <InputDialog
          key={dialog.title}
          kind={dialog.kind}
          title={dialog.title}
          message={dialog.message}
          initial={dialog.initial}
          destructive={dialog.destructive}
          mustAnswer={dialog.mustAnswer}
          onCancel={onDialogCancel}
          onConfirm={onDialogConfirm}
        />
      )}
    </>
  );
}
