import http from "node:http";
import crypto from "node:crypto";
import { BotDatabase } from "./db.js";
import { CardCatalogue } from "./cardCatalogue.js";
import { CardBotHandler } from "./botLogic.js";

const PORT = Number(process.env.PORT || 3000);
const VERIFY_TOKEN =
  process.env.WHATSAPP_VERIFY_TOKEN || "hk_card_bot_verify_token";
const WHATSAPP_TOKEN = process.env.WHATSAPP_ACCESS_TOKEN || "";
const PHONE_NUMBER_ID = process.env.WHATSAPP_PHONE_NUMBER_ID || "";
const APP_SECRET = process.env.WHATSAPP_APP_SECRET || "";
const DATABASE_PATH = process.env.DATABASE_PATH || undefined;

const db = new BotDatabase(DATABASE_PATH);
const catalogue = new CardCatalogue();
const bot = new CardBotHandler({ db, catalogue });

// Prevent duplicate replies if Meta retries webhook delivery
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

function verifyMetaSignature(rawBody, signatureHeader) {
  if (!APP_SECRET) return true; // Skip check only if WHATSAPP_APP_SECRET is not configured
  if (!signatureHeader || !signatureHeader.startsWith("sha256=")) return false;
  const expected =
    "sha256=" +
    crypto.createHmac("sha256", APP_SECRET).update(rawBody).digest("hex");
  const sigBuf = Buffer.from(signatureHeader);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

async function sendWhatsAppText(to, bodyText) {
  if (!WHATSAPP_TOKEN || !PHONE_NUMBER_ID) {
    console.log(`[DRY-RUN Reply to ${to}]:\n${bodyText}\n`);
    return;
  }

  const url = `https://graph.facebook.com/v21.0/${PHONE_NUMBER_ID}/messages`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${WHATSAPP_TOKEN}`,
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

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);

  // Health check endpoint (used by Render / Railway)
  if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/health")) {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        status: "ok",
        whatsapp_configured: Boolean(WHATSAPP_TOKEN && PHONE_NUMBER_ID),
        signature_verification: Boolean(APP_SECRET),
        cards_loaded: catalogue.getAllCards().length,
        banks_loaded: catalogue.listBanks().length,
      })
    );
    return;
  }

  // Meta WhatsApp Webhook Verification (GET /webhook)
  if (req.method === "GET" && url.pathname === "/webhook") {
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token");
    const challenge = url.searchParams.get("hub.challenge");

    if (mode === "subscribe" && token === VERIFY_TOKEN) {
      console.log("WhatsApp webhook verified successfully.");
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end(challenge);
    } else {
      console.warn("WhatsApp webhook verification failed.");
      res.writeHead(403);
      res.end("Forbidden");
    }
    return;
  }

  // Meta WhatsApp Incoming Message Webhook (POST /webhook)
  if (req.method === "POST" && url.pathname === "/webhook") {
    try {
      const rawBody = await readRawBody(req);
      const signature = req.headers["x-hub-signature-256"];

      if (!verifyMetaSignature(rawBody, signature)) {
        console.warn("Invalid X-Hub-Signature-256 header.");
        res.writeHead(401);
        res.end("Invalid signature");
        return;
      }

      const payload = rawBody.length ? JSON.parse(rawBody.toString("utf8")) : {};

      // Acknowledge Meta immediately to prevent timeouts/retries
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
              const reply = bot.handleMessage(msg.from, text);
              await sendWhatsAppText(msg.from, reply);
            }
          }
        }
      }
    } catch (err) {
      console.error("Webhook error:", err);
      if (!res.headersSent) {
        res.writeHead(400);
        res.end("Bad Request");
      }
    }
    return;
  }

  res.writeHead(404);
  res.end("Not Found");
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(
    `HK Credit Card WhatsApp Bot listening on 0.0.0.0:${PORT} (${catalogue.getAllCards().length} cards loaded)`
  );
});
