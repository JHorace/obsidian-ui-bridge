// The connection to the server's /bridge route. Knows nothing about Obsidian, so it can be
// tested on its own. The protocol is documented in obsidian-web-mcp's bridge.py.

const SUBPROTOCOL = "obsidian-bridge.v1";
const FIRST_RETRY_MS = 1_000;
const LAST_RETRY_MS = 60_000;
const WELCOME_TIMEOUT_MS = 15_000;

// Close codes the server uses.
const CLOSE_BAD_HELLO = 4400;
const CLOSE_REPLACED = 4409;
const CLOSE_TOO_MANY = 4429;

export interface Settings {
  server: string;
  token: string;
  device: string;
}

export type State = "off" | "connecting" | "connected" | "waiting" | "stopped";

export type Handler = (method: string, params: Record<string, unknown>) => Promise<Record<string, unknown>>;

/** The WebSocket address for a server address, or an error the user can act on. */
export function bridgeUrl(server: string): string {
  const text = server.trim();
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    throw new Error("The server address is not a valid URL.");
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol === "https:" || url.protocol === "wss:") return `wss://${url.host}/bridge`;
  if ((url.protocol === "http:" || url.protocol === "ws:") && local) return `ws://${url.host}/bridge`;
  // The token would cross the network in the clear.
  throw new Error("The server address must start with https:// (http:// works only for localhost).");
}

/** What is wrong with the settings, or null when they can be used. Mirrors the server's rules. */
export function settingsProblem(settings: Settings): string | null {
  if (!settings.server.trim()) return "Enter the server address.";
  try {
    bridgeUrl(settings.server);
  } catch (error) {
    return (error as Error).message;
  }
  if (!/^[A-Za-z0-9_-]{32,256}$/.test(settings.token.trim())) {
    return "Enter the bridge token (32 or more letters, digits, - or _).";
  }
  if (!/^[\p{L}\p{N}_ .()'-]{1,64}$/u.test(settings.device.trim())) {
    return "Enter a device name of up to 64 letters, digits, spaces or . ( ) ' - _";
  }
  return null;
}

export class BridgeClient {
  private socket: WebSocket | null = null;
  private settings: Settings | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private welcome: ReturnType<typeof setTimeout> | null = null;
  private failures = 0;
  state: State = "off";
  detail = "";

  constructor(
    private handler: Handler,
    private onState: (state: State, detail: string) => void,
    private random: () => number = Math.random,
  ) {}

  /** Connect with these settings, replacing any connection there is. */
  start(settings: Settings): void {
    this.drop();
    this.failures = 0;
    this.settings = { ...settings };
    const problem = settingsProblem(settings);
    if (problem) {
      this.settings = null;
      this.set("stopped", problem);
      return;
    }
    this.open();
  }

  stop(): void {
    this.drop();
    this.settings = null;
    this.set("off", "");
  }

  /** The app came to the front: say so, or reconnect now instead of at the next retry. */
  focus(): void {
    if (this.state === "connected") this.send({ type: "focus" });
    else if (this.settings && this.state !== "connecting") this.reconnect();
  }

  /** Replace the connection, for when the old one may be dead without saying so. */
  reconnect(): void {
    if (!this.settings) return;
    this.drop();
    this.failures = 0;
    this.open();
  }

  private set(state: State, detail: string): void {
    this.state = state;
    this.detail = detail;
    this.onState(state, detail);
  }

  private drop(): void {
    if (this.retry) clearTimeout(this.retry);
    if (this.welcome) clearTimeout(this.welcome);
    this.retry = this.welcome = null;
    const socket = this.socket;
    this.socket = null; // its late events are ignored from here on
    socket?.close();
  }

  private send(message: object): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  private open(): void {
    const { server, token, device } = this.settings!;
    this.set("connecting", "");
    const socket = new WebSocket(bridgeUrl(server), [SUBPROTOCOL, `token.${token.trim()}`]);
    this.socket = socket;
    this.welcome = setTimeout(() => this.lost(1006), WELCOME_TIMEOUT_MS);
    socket.onopen = () => {
      if (this.socket === socket) this.send({ type: "hello", device: device.trim() });
    };
    socket.onmessage = (event) => {
      if (this.socket === socket) void this.receive(socket, event.data);
    };
    socket.onclose = (event) => {
      if (this.socket === socket) this.lost(event.code);
    };
  }

  private lost(code: number): void {
    const wasConnected = this.state === "connected";
    this.drop();
    if (code === CLOSE_REPLACED) {
      // Two windows or devices share a name. Reconnecting would throw the other one out,
      // and so on forever; the next focus here takes the name back.
      this.set("stopped", "Another connection uses this device name.");
      return;
    }
    if (code === CLOSE_BAD_HELLO) {
      this.settings = null;
      this.set("stopped", "The server did not accept the device name.");
      return;
    }
    const base = code === CLOSE_TOO_MANY ? LAST_RETRY_MS : FIRST_RETRY_MS * 2 ** Math.min(this.failures, 6);
    // Spread out, so several devices do not all come back at once after a restart.
    const delay = Math.min(base, LAST_RETRY_MS) * (0.75 + this.random() / 2);
    this.failures += 1;
    this.retry = setTimeout(() => this.open(), delay);
    if (code === CLOSE_TOO_MANY) this.set("waiting", "Too many devices are connected.");
    // A browser does not say why a handshake failed; a wrong token looks like no network.
    else this.set("waiting", wasConnected ? "Connection lost." : "Cannot connect. Check the address and the token.");
  }

  private async receive(socket: WebSocket, data: unknown): Promise<void> {
    let message: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(String(data));
      if (typeof parsed !== "object" || parsed === null) return;
      message = parsed as Record<string, unknown>;
    } catch {
      return;
    }
    if (message.type === "welcome") {
      if (this.welcome) clearTimeout(this.welcome);
      this.welcome = null;
      this.failures = 0;
      this.set("connected", "");
      return;
    }
    if (message.type !== "request" || typeof message.id !== "string") return;
    const id = message.id;
    let answer: object;
    try {
      const params = message.params;
      const result = await this.handler(
        String(message.method),
        typeof params === "object" && params !== null ? (params as Record<string, unknown>) : {},
      );
      answer = { type: "response", id, ok: true, result };
    } catch (error) {
      answer = { type: "response", id, ok: false, error: error instanceof Error ? error.message : String(error) };
    }
    if (this.socket === socket) this.send(answer);
  }
}
