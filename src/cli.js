import readline from "node:readline";
import { BotDatabase } from "./db.js";
import { CardCatalogue } from "./cardCatalogue.js";
import { CardBotHandler } from "./botLogic.js";

const db = new BotDatabase();
const catalogue = new CardCatalogue();
const bot = new CardBotHandler({ db, catalogue });

const DEMO_USER_ID = "demo_hk_user";

console.log("=== 香港信用卡回贈 WhatsApp 機械人（本地測試模式）===");
console.log(bot.handleMessage(DEMO_USER_ID, "help"));
console.log("\n輸入訊息開始測試（輸入 exit 離開）：\n");

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
  prompt: "你 > ",
});

rl.prompt();

rl.on("line", (line) => {
  const input = line.trim();
  if (input.toLowerCase() === "exit") {
    db.close();
    rl.close();
    return;
  }
  const reply = bot.handleMessage(DEMO_USER_ID, input);
  console.log(`\n🤖 Bot:\n${reply}\n`);
  rl.prompt();
});
