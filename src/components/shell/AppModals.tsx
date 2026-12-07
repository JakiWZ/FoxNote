// All floating UI: the status bar at the bottom, the command palette, the
// template picker, the trash/settings/unlock/help modals, the file-tree
// context menu, the toast and the embed / input dialogs. App.tsx renders a
// single <AppModals {...} /> at the end of its tree.
import { Component, Suspense, lazy } from "react";
import type { ReactNode } from "react";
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
const SettingsModal = lazy(() => import("./SettingsModal"));
const TrashModal = lazy(() => import("./TrashModal"));
const UnlockPanel = lazy(() => import("../crypto/UnlockPanel"));

// A chunk that fails to load must not take the whole app down.
class OverlayBoundary extends Component<
  { onClose: () => void; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed) {
      return <ToastBox msg="Impossibile caricare il pannello." onClose={this.props.onClose} />;
    }
    return this.props.children;
  }
}

function Overlay({
  onClose,
  covering,
  children,
}: {
  onClose: () => void;
  // The unlock screen must hide the app even while its chunk is loading.
  covering?: boolean;
  children: ReactNode;
}) {
  return (
    <OverlayBoundary onClose={onClose}>
      <Suspense fallback={covering ? <div className="modal-overlay" /> : null}>{children}</Suspense>
    </OverlayBoundary>
  );
}

interface DialogState {
  kind: "input" | "confirm";
  title: string;
  initial: string;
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
  askConfirm: (title: string) => Promise<boolean>;
}

export default function AppModals(props: Props) {
  const {
    palette, paletteCmd, commands, recent, onPaletteClose, onPickFile, paletteFiles,
    templatePicker, templateFiles, onTemplatePick, onTemplateClose,
    showTrash, onTrashClose, onTrashChanged,
    showSettings, settings, vault, onSettingsSave, onSettingsClose, onCryptoChanged,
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
        <Overlay onClose={onTrashClose}>
          <TrashModal
            vault={vault}
            onChanged={onTrashChanged}
            onClose={onTrashClose}
            confirm={askConfirm}
            notify={notify}
          />
        </Overlay>
      )}

      {/* Settings */}
      {showSettings && (
        <Overlay onClose={onSettingsClose}>
          <SettingsModal
            settings={settings}
            onSave={onSettingsSave}
            onClose={onSettingsClose}
            vault={vault}
            onCryptoChanged={onCryptoChanged}
          />
        </Overlay>
      )}

      {/* Context menu */}
      {menu && (
        <ContextMenu
          node={menu.node}
          x={menu.x}
          y={menu.y}
          starred={starred}
          onAction={onMenuAction}
        />
      )}

      {/* Unlock screen for a vault that has encryption turned on */}
      {needsUnlock && vault && (
        <Overlay onClose={onSkipUnlock} covering>
          <UnlockPanel
            vault={vault}
            onUnlocked={onUnlocked}
            onSkip={onSkipUnlock}
          />
        </Overlay>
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
          initial={dialog.initial}
          onCancel={onDialogCancel}
          onConfirm={onDialogConfirm}
        />
      )}
    </>
  );
}
