import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS,
  loadSettings,
  saveSettings,
  eventToHotkey,
  matchHotkey,
  fontStack,
  parseDays,
  parseFolders,
} from "./settings";

beforeEach(() => localStorage.clear());

describe("loadSettings", () => {
  it("chats with the fast model by default", () => {
    expect(DEFAULT_SETTINGS.aiChatModel).toBe("fast");
    expect(loadSettings().aiChatModel).toBe("fast");
  });

  it("keeps a stored light chat model", () => {
    localStorage.setItem("foxnote.settings", JSON.stringify({ aiChatModel: "light" }));
    expect(loadSettings().aiChatModel).toBe("light");
  });

  it("falls back to defaults for garbage bar settings", () => {
    localStorage.setItem("foxnote.settings", JSON.stringify({ barLabels: "yes", barHidden: 5 }));
    const s = loadSettings();
    expect(s.barLabels).toBe(true);
    expect(s.barHidden).toEqual([]);
  });

  it("shows the note toolbar by default and resets a garbage stored value", () => {
    expect(loadSettings().paneToolbar).toBe(true);
    localStorage.setItem("foxnote.settings", JSON.stringify({ paneToolbar: "no" }));
    expect(loadSettings().paneToolbar).toBe(true);
  });

  it.each(["agent", "", 7, null])("falls back to fast for the stored chat model %j", (v) => {
    localStorage.setItem("foxnote.settings", JSON.stringify({ aiChatModel: v }));
    expect(loadSettings().aiChatModel).toBe("fast");
  });

  it("carries an old light aiModel over to aiChatModel", () => {
    localStorage.setItem("foxnote.settings", JSON.stringify({ aiModel: "light" }));
    const s = loadSettings();
    expect(s.aiChatModel).toBe("light");
    expect(s).not.toHaveProperty("aiModel");
  });

  it("lets a stored aiChatModel win over an old aiModel", () => {
    localStorage.setItem("foxnote.settings", JSON.stringify({ aiModel: "light", aiChatModel: "fast" }));
    expect(loadSettings().aiChatModel).toBe("fast");
  });

  it("ignores any other old aiModel", () => {
    for (const aiModel of ["fast", "agent", "LIGHT", 1, null]) {
      localStorage.setItem("foxnote.settings", JSON.stringify({ aiModel }));
      const s = loadSettings();
      expect(s.aiChatModel).toBe("fast");
      expect(s).not.toHaveProperty("aiModel");
    }
  });

  it("frees the model after 2 idle minutes by default, keeping a stored value", () => {
    expect(DEFAULT_SETTINGS.aiIdleMinutes).toBe(2);
    localStorage.setItem("foxnote.settings", JSON.stringify({ aiIdleMinutes: 5 }));
    expect(loadSettings().aiIdleMinutes).toBe(5);
  });

  it("shows the fox by default", () => {
    expect(DEFAULT_SETTINGS.aiShowFox).toBe(true);
    expect(loadSettings().aiShowFox).toBe(true);
  });

  it("returns the defaults when nothing is stored", () => {
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it("keeps a stored value while filling in the rest from defaults", () => {
    // A settings file written by an older build lacks the newer keys; those
    // must come from the defaults instead of ending up undefined.
    saveSettings({ ...DEFAULT_SETTINGS, accent: "#123456" });
    localStorage.setItem(
      "foxnote.settings",
      JSON.stringify({ accent: "#123456", dailyFolder: "giornaliere" })
    );
    const s = loadSettings();
    expect(s.accent).toBe("#123456");
    expect(s.dailyFolder).toBe("giornaliere");
    expect(s.editorFont).toBe(DEFAULT_SETTINGS.editorFont);
    expect(s.gitAutoCommitMinutes).toBe(DEFAULT_SETTINGS.gitAutoCommitMinutes);
  });

  it("keeps the chosen modules and cleans a hand-edited list", () => {
    localStorage.setItem("foxnote.settings", JSON.stringify({ modules: ["dev", "nope", "dev"] }));
    expect(loadSettings().modules).toEqual(["dev"]);
    localStorage.setItem("foxnote.settings", JSON.stringify({ modules: "git" }));
    expect(loadSettings().modules).toBeNull();
  });

  it("keeps the parts switched off and cleans a hand-edited or old value", () => {
    localStorage.setItem("foxnote.settings", JSON.stringify({ featuresOff: ["repos", "x", "repos"] }));
    expect(loadSettings().featuresOff).toEqual(["repos"]);
    localStorage.setItem("foxnote.settings", JSON.stringify({ featuresOff: "terminal" }));
    expect(loadSettings().featuresOff).toEqual([]);
    localStorage.setItem("foxnote.settings", JSON.stringify({ theme: "dark" }));
    expect(loadSettings().featuresOff).toEqual([]);
  });

  it("merges hotkeys instead of replacing the whole block", () => {
    localStorage.setItem(
      "foxnote.settings",
      JSON.stringify({ hotkeys: { save: "mod+alt+s" } })
    );
    const s = loadSettings();
    expect(s.hotkeys.save).toBe("mod+alt+s");
    expect(s.hotkeys.palette).toBe(DEFAULT_SETTINGS.hotkeys.palette);
  });

  it("falls back to the defaults on corrupt JSON", () => {
    localStorage.setItem("foxnote.settings", "{rotto");
    expect(() => loadSettings()).not.toThrow();
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });
});

describe("theme migration", () => {
  it("adopts the theme from the old standalone key", () => {
    // The theme used to live under its own key; a user who had picked light
    // must not be silently flipped back to dark.
    localStorage.setItem("foxnote.theme", "light");
    expect(loadSettings().theme).toBe("light");
  });

  it("does not override a theme already stored in settings", () => {
    localStorage.setItem("foxnote.theme", "light");
    localStorage.setItem("foxnote.settings", JSON.stringify({ theme: "auto" }));
    expect(loadSettings().theme).toBe("auto");
  });

  it("ignores a nonsense legacy value", () => {
    localStorage.setItem("foxnote.theme", "banana");
    expect(loadSettings().theme).toBe(DEFAULT_SETTINGS.theme);
  });
});

describe("git automation defaults", () => {
  it("ships every automation switched off", () => {
    // These write history and can push notes to a remote: they must never be
    // on unless the user turned them on.
    const s = loadSettings();
    expect(s.gitAutoCommitMinutes).toBe(0);
    expect(s.gitCommitOnIdle).toBe(false);
    expect(s.gitPushAfterCommit).toBe(false);
    expect(s.gitPullOnStartup).toBe(false);
  });

  it("does not open the last vault automatically by default", () => {
    expect(loadSettings().autoOpenLastVault).toBe(false);
  });
});

describe("memory saver", () => {
  it("is off by default and for settings stored before it existed", () => {
    expect(DEFAULT_SETTINGS.memorySaver).toBe(false);
    localStorage.setItem("foxnote.settings", JSON.stringify({ wrap: false }));
    expect(loadSettings().memorySaver).toBe(false);
  });

  it("keeps the stored choice", () => {
    localStorage.setItem("foxnote.settings", JSON.stringify({ memorySaver: true }));
    expect(loadSettings().memorySaver).toBe(true);
  });
});

describe("auto-lock", () => {
  it("locks on inactivity by default, but not on blur", () => {
    // The inactivity timer is on: a master key left in memory indefinitely
    // protects nothing. Blur is off: it changes behaviour too much to default
    // it on without asking.
    const s = loadSettings();
    expect(s.autoLockMinutes).toBeGreaterThan(0);
    expect(s.autoLockOnBlur).toBe(false);
  });
});

describe("hotkeys", () => {
  const key = (init: Partial<KeyboardEventInit> & { key: string }) =>
    new KeyboardEvent("keydown", init);

  it("normalises cmd and ctrl to the same modifier", () => {
    expect(eventToHotkey(key({ key: "s", metaKey: true }))).toBe("mod+s");
    expect(eventToHotkey(key({ key: "s", ctrlKey: true }))).toBe("mod+s");
  });

  it("keeps modifiers in a stable order", () => {
    expect(eventToHotkey(key({ key: "d", metaKey: true, shiftKey: true }))).toBe(
      "mod+shift+d"
    );
  });

  it("matches a stored hotkey", () => {
    expect(matchHotkey(key({ key: "p", metaKey: true }), "mod+p")).toBe(true);
    expect(matchHotkey(key({ key: "p" }), "mod+p")).toBe(false);
  });
});

describe("fontStack", () => {
  it("quotes a font name containing spaces", () => {
    expect(fontStack("JetBrains Mono")).toContain('"JetBrains Mono"');
  });

  it("always keeps a monospace fallback", () => {
    expect(fontStack("Georgia")).toContain("monospace");
  });
});

describe("repository folders", () => {
  it("cleans pasted lines: spaces, blanks, repeats, emoji kept", () => {
    expect(parseFolders("  ~/Lavoro \n\n~/Lavoro\n/Volumes/Disco 🦊/code\r\n \t")).toEqual([
      "~/Lavoro",
      "/Volumes/Disco 🦊/code",
    ]);
    expect(parseFolders("")).toEqual([]);
  });

  it("survives a stored value that is not a list", () => {
    localStorage.setItem("foxnote.settings", JSON.stringify({ repoFolders: "oops" }));
    expect(loadSettings().repoFolders).toEqual([]);
  });

  it("defaults the life tile and repairs stored garbage", () => {
    expect(loadSettings().lifeProps).toEqual(["umore", "abitudini"]);
    expect(loadSettings().lifeDays).toBe(30);
    localStorage.setItem("foxnote.settings", JSON.stringify({ lifeProps: "umore", lifeDays: -4 }));
    expect(loadSettings().lifeProps).toEqual(["umore", "abitudini"]);
    expect(loadSettings().lifeDays).toBe(30);
    localStorage.setItem("foxnote.settings", JSON.stringify({ lifeProps: [], lifeDays: 7 }));
    expect(loadSettings().lifeProps).toEqual([]);
    expect(loadSettings().lifeDays).toBe(7);
  });

  it("accepts only whole days from 1 to 3650", () => {
    expect(parseDays(" 90 ")).toBe(90);
    expect(parseDays("1")).toBe(1);
    expect(parseDays("3650")).toBe(3650);
    for (const bad of ["", "0", "-3", "2.5", "3651", "abc", "1e3x", "🦊"]) expect(parseDays(bad)).toBe(30);
  });
});

describe("loadSettings obsolete keys", () => {
  it("drops the old aiModel key and does not save it back", () => {
    localStorage.setItem("foxnote.settings", JSON.stringify({ aiModel: "fast", aiChatModel: "light" }));
    const s = loadSettings();
    expect("aiModel" in s).toBe(false);
    expect(s.aiChatModel).toBe("light");
    saveSettings(s);
    expect(localStorage.getItem("foxnote.settings")).not.toContain("aiModel");
  });
});
