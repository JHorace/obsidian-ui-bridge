# UI Bridge for Obsidian

Lets Claude show you a note in your running Obsidian app. The plugin connects out to your own [obsidian-web-mcp](https://github.com/JHorace/obsidian-web-mcp) server and waits; when Claude calls `vault_ui_open_note`, the note opens here, at a heading if one was given.

Works on desktop and mobile. It needs the fork linked above: the bridge is not in the original project.

## What it can do

Open a note that already exists in this vault. It does not read notes to the server, create or change anything. A request for a note that has not synced to this device yet is refused with a message saying so.

## Set up

1. **Server:** turn on the bridge as described under "UI bridge" in the server's README. You need the value of `VAULT_MCP_BRIDGE_TOKEN`.
2. **Build:**

   ```bash
   npm ci
   ```

   ```bash
   npm run build
   ```

3. **Install:** copy `main.js` and `manifest.json` into `<vault>/.obsidian/plugins/ui-bridge/`, then turn on **UI Bridge** under Settings → Community plugins.
4. **Connect:** in the plugin's settings, enter the server address, the bridge token and a name for this device, then turn on **Connect to the server**.

Give each device its own name. If two use the same one, the one used last keeps the connection.

## Good to know

- **The settings stay on the device.** They are not written to the plugin's `data.json`, so Obsidian Sync does not copy the token or the device name. You enter them once per device. The token is stored unencrypted in the app's local storage.
- **Encrypted connections only.** The address must be `https://`; `http://` works only for `localhost`.
- **Phones.** Mobile systems suspend apps in the background, so a phone is reachable only while Obsidian is on screen. It reconnects when you return to it.
- **"Cannot connect"** can mean no network, a wrong address or a wrong token: the app is not told which. The server's log does not show the token either way.

## Development

`npm test` runs the tests, with a stand-in for the Obsidian API. The message format is documented in the server's `src/obsidian_vault_mcp/bridge.py`.
