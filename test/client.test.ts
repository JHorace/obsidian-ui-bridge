import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, test } from "node:test";
import { WebSocketServer, type WebSocket as ServerSocket } from "ws";
import { BridgeClient, bridgeUrl, settingsProblem, type Handler, type State } from "../src/client";

const TOKEN = "t".repeat(40);
let server: WebSocketServer;
let client: BridgeClient | null;
let states: State[];
let offered: string[][];

beforeEach(async () => {
  states = [];
  offered = [];
  client = null;
  server = new WebSocketServer({
    port: 0,
    host: "127.0.0.1",
    path: "/bridge",
    handleProtocols: (protocols) => {
      offered.push([...protocols]);
      return "obsidian-bridge.v1";
    },
  });
  await once(server, "listening");
});

afterEach(() => {
  client?.stop();
  for (const socket of server.clients) socket.terminate();
  server.close();
});

const settings = () => ({
  server: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
  token: TOKEN,
  device: "Laptop",
});

function connect(handler: Handler = async () => ({})): void {
  // random() = 0 makes the first retry 750 ms.
  client = new BridgeClient(handler, (state) => states.push(state), () => 0);
  client.start(settings());
}

const accept = async (): Promise<ServerSocket> => (await once(server, "connection"))[0] as ServerSocket;
const message = async (socket: ServerSocket) => JSON.parse(String((await once(socket, "message"))[0]));

async function until(state: State): Promise<void> {
  for (let i = 0; i < 300 && client!.state !== state; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(client!.state, state);
}

async function connected(handler?: Handler): Promise<ServerSocket> {
  connect(handler);
  const socket = await accept();
  assert.deepEqual(await message(socket), { type: "hello", device: "Laptop" });
  socket.send('{"type":"welcome"}');
  await until("connected");
  return socket;
}

test("the address: https anywhere, http only on this machine", () => {
  assert.equal(bridgeUrl("https://vault.example.com/"), "wss://vault.example.com/bridge");
  assert.equal(bridgeUrl(" vault.example.com "), "wss://vault.example.com/bridge");
  assert.equal(bridgeUrl("https://vault.example.com:8443/mcp?x=1"), "wss://vault.example.com:8443/bridge");
  assert.equal(bridgeUrl("http://localhost:8420"), "ws://localhost:8420/bridge");
  assert.equal(bridgeUrl("http://[::1]:8420"), "ws://[::1]:8420/bridge");
  for (const bad of ["http://vault.example.com", "ws://10.0.0.2", "http://localhost.evil.com", "ftp://x", "https://"]) {
    assert.throws(() => bridgeUrl(bad), bad);
  }
});

test("settings that the server would refuse are caught first", () => {
  const good = { server: "x.example", token: TOKEN, device: "James's phone (2)" };
  assert.equal(settingsProblem(good), null);
  assert.match(settingsProblem({ ...good, server: "" })!, /address/);
  assert.match(settingsProblem({ ...good, token: "short" })!, /token/);
  assert.match(settingsProblem({ ...good, device: "a/b" })!, /device name/);
});

test("the token goes in the subprotocols and not in the URL", async () => {
  connect();
  const [, request] = await once(server, "connection");
  assert.deepEqual(offered, [["obsidian-bridge.v1", `token.${TOKEN}`]]);
  assert.equal(request.url, "/bridge");
});

test("a request is handled and answered", async () => {
  const seen: unknown[] = [];
  const socket = await connected(async (method, params) => {
    seen.push([method, params]);
    return { heading_found: true };
  });
  socket.send(JSON.stringify({ type: "request", id: "1", method: "open_note", params: { path: "a.md" } }));
  assert.deepEqual(await message(socket), { type: "response", id: "1", ok: true, result: { heading_found: true } });
  assert.deepEqual(seen, [["open_note", { path: "a.md" }]]);
});

test("a handler that fails is reported, and the connection stays", async () => {
  const socket = await connected(async () => {
    throw new Error("not here");
  });
  for (const junk of ["x", "7", "null", '{"type":"later"}', '{"type":"request"}']) socket.send(junk);
  socket.send('{"type":"request","id":"2","method":"open_note"}');
  assert.deepEqual(await message(socket), { type: "response", id: "2", ok: false, error: "not here" });
  assert.equal(client!.state, "connected");
});

test("focus is reported", async () => {
  const socket = await connected();
  client!.focus();
  assert.deepEqual(await message(socket), { type: "focus" });
});

test("a lost connection comes back by itself", async () => {
  const socket = await connected();
  socket.terminate();
  await until("waiting");
  const again = await accept();
  assert.equal((await message(again)).type, "hello");
});

test("focus reconnects at once instead of waiting for the retry", async () => {
  const socket = await connected();
  socket.terminate();
  await until("waiting");
  client!.focus();
  assert.equal(client!.state, "connecting");
  await accept();
});

test("a connection replaced by another is not fought over", async () => {
  const socket = await connected();
  socket.close(4409, "connected again");
  await until("stopped");
  await new Promise((r) => setTimeout(r, 1000));
  assert.equal(server.clients.size, 0);
  client!.focus(); // coming back to this window takes the name back
  await accept();
});

test("stop closes the connection for good", async () => {
  const socket = await connected();
  client!.stop();
  await once(socket, "close");
  client!.focus();
  client!.reconnect();
  assert.equal(client!.state, "off");
  await new Promise((r) => setTimeout(r, 1000));
  assert.equal(server.clients.size, 0);
});

test("nothing is opened with bad settings", () => {
  client = new BridgeClient(async () => ({}), (state) => states.push(state));
  client.start({ ...settings(), token: "" });
  assert.deepEqual(states, ["stopped"]);
});
