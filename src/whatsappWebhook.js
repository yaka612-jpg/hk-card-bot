import crypto from "node:crypto";

const processedMessageIds = new Set();
const MAX_PROCESSED_IDS = 2000;

function markProcessed(msgId) {
  if (!msgId) return true;
  if (processedMessageIds.has(msgId)) return false;
  processedMessageIds.add(msgId);
  if (processedMessageIds.size > MAX_PROCESSED_IDS) {
    const oldest = processedMessageIds.values().next().value;
    processedMessageIds.delete(oldest);
  }
  return true;
}

function verifyMetaSignature(rawBody, signatureHeader, appSecret) {
  if (!appSecret) return true;
  if (!signatureHeader || !signatureHeader.startsWith("sha256=")) return false;
  const expected =
    "sha256=" +
    crypto.createHmac("sha256", appSecret).update(rawBody).digest("hex");
  const sigBuf = Buffer.from(signatureHeader);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 1e6) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function extractIncomingText(msg) {
  if (msg.type === "text" && msg.text?.body) {
    return msg.text.body;
  }
  if (msg.type === "interactive") {
    return (
      msg.interactive?.button_reply?.title ||
      msg.interactive?.list_reply?.title ||
      ""
    );
  }
  return "";
}

async function sendWhatsAppText(to, bodyText, token, phoneNumberId) {
  if (!token || !phoneNumberId) {
    console.log(`[WhatsApp DRY-RUN Reply to ${to}]:\n${bodyText}\n`);
    return;
  }
  const url = `https://graph.facebook.com/v21.0/${phoneNumberId}/messages`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to,
      type: "text",
      text: { body: bodyText, preview_url: false },
    }),
  });
  if (!res.ok) {
    const errText = await res.text();
    console.error("Failed to send WhatsApp message:", res.status, errText);
  }
}

export function createWhatsAppWebhookHandler({ botHandler }) {
  const cleanInvisible = (s) =>
    String(s || "")
      .replace(/[\s\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "")
      .trim();

  const getConfig = () => ({
    verifyToken: cleanInvisible(process.env.WHATSAPP_VERIFY_TOKEN || "hkcard2026"),
    accessToken: cleanInvisible(
      process.env.WHATSAPP_TOKEN || process.env.WHATSAPP_ACCESS_TOKEN || ""
    ),
    phoneNumberId: String(process.env.WHATSAPP_PHONE_NUMBER_ID || "").replace(/\D/g, ""),
    appSecret: cleanInvisible(process.env.WHATSAPP_APP_SECRET || ""),
  });

  return {
    isConfigured() {
      const cfg = getConfig();
      return Boolean(cfg.accessToken && cfg.phoneNumberId);
    },

    async handleRequest(req, res, reqUrl) {
      if (reqUrl.pathname !== "/webhook") return false;
      const cfg = getConfig();

      // GET /webhook: Meta verification handshake
      if (req.method === "GET") {
        const mode = reqUrl.searchParams.get("hub.mode");
        const token = reqUrl.searchParams.get("hub.verify_token");
        const challenge = reqUrl.searchParams.get("hub.challenge");
        if (mode === "subscribe" && token === cfg.verifyToken) {
          console.log("[WhatsApp] Webhook verified successfully.");
          res.writeHead(200, { "Content-Type": "text/plain" });
          res.end(challenge || "");
        } else {
          console.warn("[WhatsApp] Webhook verification failed.");
          res.writeHead(403, { "Content-Type": "text/plain" });
          res.end("Forbidden");
        }
        return true;
      }

      // POST /webhook: Incoming WhatsApp messages
      if (req.method === "POST") {
        try {
          const rawBody = await readRawBody(req);
          const signature = req.headers["x-hub-signature-256"];
          if (!verifyMetaSignature(rawBody, signature, cfg.appSecret)) {
            console.warn("[WhatsApp] Invalid X-Hub-Signature-256 header.");
            res.writeHead(401, { "Content-Type": "text/plain" });
            res.end("Invalid signature");
            return true;
          }

          const payload = rawBody.length ? JSON.parse(rawBody.toString("utf8")) : {};
          res.writeHead(200, { "Content-Type": "text/plain" });
          res.end("EVENT_RECEIVED");

          const entries = payload.entry || [];
          for (const entry of entries) {
            for (const change of entry.changes || []) {
              const messages = change.value?.messages || [];
              for (const msg of messages) {
                if (!markProcessed(msg.id)) continue;
                const text = extractIncomingText(msg);
                if (msg.from && text) {
                  const reply = botHandler.handleMessage(`wa_${msg.from}`, text);
                  await sendWhatsAppText(msg.from, reply, cfg.accessToken, cfg.phoneNumberId);
                }
              }
            }
          }
        } catch (err) {
          console.error("[WhatsApp] Webhook error:", err);
          if (!res.headersSent) {
            res.writeHead(400, { "Content-Type": "text/plain" });
            res.end("Bad Request");
          }
        }
        return true;
      }

      return false;
    },
  };
}
