#!/usr/bin/env node
/**
 * Upload media to Twitter compose dialog via CDP (Chrome DevTools Protocol).
 *
 * Twitter hides its <input type="file"> element, so normal browser automation
 * cannot trigger the file picker. This script bypasses that by talking directly
 * to the CDP endpoint exposed by OpenClaw and calling DOM.setFileInputFiles.
 *
 * Usage:  node upload-media.js <absolute_file_path> [cdp_base_url]
 *   cdp_base_url defaults to http://127.0.0.1:18792
 */

const http = require("http");
const path = require("path");

const filePath = process.argv[2];
const cdpBase = process.argv[3] || "http://127.0.0.1:18792";

if (!filePath) {
  console.error("Usage: node upload-media.js <file_path> [cdp_base_url]");
  process.exit(1);
}

const absolutePath = path.resolve(filePath);

// Fetch the list of debuggable tabs from CDP
function fetchJSON(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let data = "";
      res.on("data", (chunk) => (data += chunk));
      res.on("end", () => resolve(JSON.parse(data)));
      res.on("error", reject);
    });
  });
}

// Minimal WebSocket client using only Node built-ins (no 'ws' dependency)
function connectWS(url) {
  return new Promise((resolve, reject) => {
    const { URL } = require("url");
    const parsed = new URL(url);
    const net = require("net");
    const crypto = require("crypto");

    const key = crypto.randomBytes(16).toString("base64");
    const socket = net.createConnection(
      { host: parsed.hostname, port: parsed.port },
      () => {
        const req = [
          `GET ${parsed.pathname} HTTP/1.1`,
          `Host: ${parsed.host}`,
          `Upgrade: websocket`,
          `Connection: Upgrade`,
          `Sec-WebSocket-Key: ${key}`,
          `Sec-WebSocket-Version: 13`,
          ``,
          ``,
        ].join("\r\n");
        socket.write(req);
      }
    );

    let upgraded = false;
    let buffer = Buffer.alloc(0);
    const handlers = {};
    let msgId = 0;

    function parseFrames() {
      while (buffer.length >= 2) {
        const secondByte = buffer[1] & 0x7f;
        let payloadLen, headerLen;
        if (secondByte <= 125) {
          payloadLen = secondByte;
          headerLen = 2;
        } else if (secondByte === 126) {
          if (buffer.length < 4) return;
          payloadLen = buffer.readUInt16BE(2);
          headerLen = 4;
        } else {
          if (buffer.length < 10) return;
          payloadLen = Number(buffer.readBigUInt64BE(2));
          headerLen = 10;
        }
        if (buffer.length < headerLen + payloadLen) return;
        const payload = buffer.slice(headerLen, headerLen + payloadLen);
        buffer = buffer.slice(headerLen + payloadLen);
        const text = payload.toString("utf8");
        try {
          const msg = JSON.parse(text);
          if (msg.id !== undefined && handlers[msg.id]) {
            handlers[msg.id](msg);
            delete handlers[msg.id];
          }
        } catch {}
      }
    }

    socket.on("data", (chunk) => {
      if (!upgraded) {
        const str = chunk.toString();
        const idx = str.indexOf("\r\n\r\n");
        if (idx !== -1) {
          upgraded = true;
          const rest = chunk.slice(idx + 4);
          if (rest.length > 0) {
            buffer = Buffer.concat([buffer, rest]);
            parseFrames();
          }
          resolve({
            send(method, params) {
              return new Promise((res) => {
                const id = ++msgId;
                handlers[id] = res;
                const payload = JSON.stringify({ id, method, params });
                const payloadBuf = Buffer.from(payload, "utf8");
                const mask = crypto.randomBytes(4);
                let header;
                if (payloadBuf.length <= 125) {
                  header = Buffer.alloc(6);
                  header[0] = 0x81;
                  header[1] = 0x80 | payloadBuf.length;
                  mask.copy(header, 2);
                } else if (payloadBuf.length <= 65535) {
                  header = Buffer.alloc(8);
                  header[0] = 0x81;
                  header[1] = 0x80 | 126;
                  header.writeUInt16BE(payloadBuf.length, 2);
                  mask.copy(header, 4);
                } else {
                  header = Buffer.alloc(14);
                  header[0] = 0x81;
                  header[1] = 0x80 | 127;
                  header.writeBigUInt64BE(BigInt(payloadBuf.length), 2);
                  mask.copy(header, 10);
                }
                const masked = Buffer.alloc(payloadBuf.length);
                for (let i = 0; i < payloadBuf.length; i++) {
                  masked[i] = payloadBuf[i] ^ mask[i % 4];
                }
                socket.write(Buffer.concat([header, masked]));
              });
            },
            close() {
              socket.end();
            },
          });
        }
      } else {
        buffer = Buffer.concat([buffer, chunk]);
        parseFrames();
      }
    });

    socket.on("error", reject);
  });
}

async function main() {
  console.log(`Uploading: ${absolutePath}`);
  console.log(`CDP endpoint: ${cdpBase}`);

  // 1. Get list of tabs
  const tabs = await fetchJSON(`${cdpBase}/json`);
  const tab = tabs.find(
    (t) => t.url && (t.url.includes("x.com/compose") || t.url.includes("twitter.com/compose"))
  );

  if (!tab) {
    // Try any x.com tab
    const xTab = tabs.find((t) => t.url && (t.url.includes("x.com") || t.url.includes("twitter.com")));
    if (!xTab) {
      console.error("No Twitter/X tab found. Make sure the compose dialog is open.");
      process.exit(1);
    }
    console.log(`Using tab: ${xTab.url}`);
    var wsUrl = xTab.webSocketDebuggerUrl;
  } else {
    console.log(`Found compose tab: ${tab.url}`);
    var wsUrl = tab.webSocketDebuggerUrl;
  }

  // 2. Connect via WebSocket
  const ws = await connectWS(wsUrl);

  // 3. Find the file input element
  const doc = await ws.send("DOM.getDocument", { depth: -1 });
  const rootNodeId = doc.result.root.nodeId;

  // Try multiple selectors — Twitter changes these
  const selectors = [
    'input[type="file"][accept*="video"]',
    'input[type="file"][accept*="image"]',
    'input[type="file"]',
  ];

  let nodeId = 0;
  for (const sel of selectors) {
    const result = await ws.send("DOM.querySelector", {
      nodeId: rootNodeId,
      selector: sel,
    });
    if (result.result && result.result.nodeId > 0) {
      nodeId = result.result.nodeId;
      console.log(`Found input with selector: ${sel} (nodeId: ${nodeId})`);
      break;
    }
  }

  if (!nodeId) {
    console.error("No file input found on the page. Is the compose dialog open?");
    ws.close();
    process.exit(1);
  }

  // 4. Inject the file
  const uploadResult = await ws.send("DOM.setFileInputFiles", {
    nodeId: nodeId,
    files: [absolutePath],
  });

  if (uploadResult.error) {
    console.error("Upload failed:", JSON.stringify(uploadResult.error));
    ws.close();
    process.exit(1);
  }

  console.log("File injected successfully. Wait for Twitter to process the upload.");
  ws.close();
}

main().catch((err) => {
  console.error("Error:", err.message);
  process.exit(1);
});
