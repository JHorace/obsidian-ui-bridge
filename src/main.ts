import { App, Notice, Platform, Plugin, PluginSettingTab, Setting } from "obsidian";
import { BridgeClient, Settings, State } from "./client";
import { openNote } from "./open-note";

// Kept with App.saveLocalStorage, per device and vault, and not in data.json: that file
// sits in the vault's config folder, where Obsidian Sync can copy it to every device. The
// token would travel with it, and all devices would end up with one name.
const STORAGE_KEY = "ui-bridge-settings";
// A connection that slept this long is replaced on return: a phone often drops it silently.
const STALE_AFTER_MS = 30_000;

const LABELS: Record<State, string> = {
  off: "off",
  connecting: "connecting…",
  connected: "connected",
  waiting: "not connected",
  stopped: "stopped",
};

interface Stored extends Settings {
  enabled: boolean;
}

function defaultDevice(): string {
  if (Platform.isIosApp) return Platform.isPhone ? "iPhone" : "iPad";
  if (Platform.isAndroidApp) return Platform.isPhone ? "Android phone" : "Android tablet";
  if (Platform.isMacOS) return "Mac";
  return Platform.isWin ? "Windows PC" : "Linux PC";
}

export default class UiBridgePlugin extends Plugin {
  stored!: Stored;
  client!: BridgeClient;
  onStateShown: (() => void) | null = null;
  private hiddenSince: number | null = null;

  async onload(): Promise<void> {
    const saved = this.app.loadLocalStorage(STORAGE_KEY) as Partial<Stored> | null;
    this.stored = { enabled: false, server: "", token: "", device: defaultDevice(), ...saved };

    const status = Platform.isMobile ? null : this.addStatusBarItem();
    this.client = new BridgeClient(
      (method, params) => {
        if (method === "open_note") return openNote(this.app, params);
        return Promise.reject(new Error(`this version of the plugin cannot do ${method}`));
      },
      (state, detail) => {
        status?.setText(state === "off" ? "" : `UI Bridge: ${LABELS[state]}`);
        status?.setAttribute("aria-label", detail);
        this.onStateShown?.();
      },
    );

    this.addSettingTab(new UiBridgeSettingTab(this.app, this));
    this.addCommand({
      id: "reconnect",
      name: "Reconnect",
      callback: () => {
        if (!this.stored.enabled) new Notice("UI Bridge is turned off in its settings.");
        else this.client.start(this.stored);
      },
    });

    this.registerDomEvent(window, "focus", () => this.client.focus());
    // Notes in windows of their own.
    this.registerEvent(
      this.app.workspace.on("window-open", (_, popout) =>
        this.registerDomEvent(popout, "focus", () => this.client.focus()),
      ),
    );
    this.registerDomEvent(window, "online", () => this.client.reconnect());
    this.registerDomEvent(document, "visibilitychange", () => this.visibilityChanged());

    // Once the vault is loaded, so a request never finds it half indexed.
    this.app.workspace.onLayoutReady(() => this.apply());
  }

  onunload(): void {
    this.client.stop();
  }

  save(): void {
    this.app.saveLocalStorage(STORAGE_KEY, this.stored);
  }

  /** Connect or disconnect, whichever the settings ask for. */
  apply(): void {
    if (this.stored.enabled) this.client.start(this.stored);
    else this.client.stop();
  }

  private visibilityChanged(): void {
    if (document.visibilityState === "hidden") {
      this.hiddenSince = Date.now();
      return;
    }
    const away = this.hiddenSince === null ? 0 : Date.now() - this.hiddenSince;
    this.hiddenSince = null;
    if (away > STALE_AFTER_MS) this.client.reconnect();
    else this.client.focus();
  }
}

class UiBridgeSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    private plugin: UiBridgePlugin,
  ) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl, plugin } = this;
    const { stored } = plugin;
    containerEl.empty();

    const status = new Setting(containerEl).setName("Connect to the server").addToggle((toggle) =>
      toggle.setValue(stored.enabled).onChange((value) => {
        stored.enabled = value;
        plugin.save();
        plugin.apply();
      }),
    );
    plugin.onStateShown = () => {
      const { state, detail } = plugin.client;
      status.setDesc(`Status: ${LABELS[state]}${detail ? `. ${detail}` : ""}`);
    };
    plugin.onStateShown();

    const field = (key: "server" | "token" | "device", name: string, desc: string, placeholder: string) =>
      new Setting(containerEl)
        .setName(name)
        .setDesc(desc)
        .addText((text) => {
          if (key === "token") text.inputEl.type = "password";
          text.setPlaceholder(placeholder).setValue(stored[key]);
          text.onChange((value) => {
            stored[key] = value.trim();
            plugin.save();
          });
          // Connecting on every keystroke would send half a token.
          text.inputEl.addEventListener("change", () => plugin.apply());
        });
    field("server", "Server address", "Where your obsidian-web-mcp server is.", "https://vault.example.com");
    field("token", "Bridge token", "The server's VAULT_MCP_BRIDGE_TOKEN. Stored on this device only.", "");
    field("device", "Device name", "How Claude refers to this device. Use a different one on each.", "Laptop");
  }

  hide(): void {
    this.plugin.onStateShown = null;
  }
}
