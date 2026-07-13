require("dotenv").config();
const TelegramBot = require("node-telegram-bot-api");

// .env fayldan tokenni tekshirish
const token = process.env.BOT_TOKEN;
if (!token) {
  console.error("Xatolik: .env faylida BOT_TOKEN ko'rsatilmagan!");
  process.exit(1);
}

// Cooldown xotirasi (User ID -> Oxirgi so'rov vaqti)
const cooldowns = new Map();
const COOLDOWN_TIME = 15000; // 15 soniya

/**
 * Ma'lum vaqt kutish (Delay) funksiyasi
 * @param {number} ms 
 */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Pollinations AI uchun URL yaratish
 * @param {string} prompt 
 * @returns {string}
 */
function buildImageUrl(prompt) {
  const cleanPrompt = encodeURIComponent(prompt.trim());
  const seed = Math.floor(Math.random() * 100000000);
  return `https://image.pollinations.ai/prompt/${cleanPrompt}?width=1024&height=1024&seed=${seed}&nologo=true&enhance=true`;
}

/**
 * Foydalanuvchining cooldown holatini tekshirish
 * @param {number} userId 
 * @returns {boolean|number} Qolgan vaqt (ms) yoki false
 */
function checkCooldown(userId) {
  const now = Date.now();
  if (cooldowns.has(userId)) {
    const lastTime = cooldowns.get(userId);
    const timePassed = now - lastTime;
    if (timePassed < COOLDOWN_TIME) {
      return COOLDOWN_TIME - timePassed;
    }
  }
  cooldowns.set(userId, now);
  return false;
}

/**
 * Rasmni Buffer ko'rinishida yuklab olish (Retry mexanizmi bilan)
 * @param {string} prompt 
 * @param {number} retries 
 * @returns {Promise<Buffer>}
 */
async function generateImageBuffer(prompt, retries = 3) {
  const url = buildImageUrl(prompt);
  
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      // Node.js 18+ built-in fetch ishlatiladi
      const response = await fetch(url);
      
      if (!response.ok) {
        throw new Error(`Pollinations API xatosi: STATUS ${response.status}`);
      }
      
      const arrayBuffer = await response.arrayBuffer();
      return Buffer.from(arrayBuffer);
    } catch (error) {
      console.error(`Rasm yuklab olishda xatolik (Urinish ${attempt}/${retries}):`, error.message);
      if (attempt === retries) {
        throw error;
      }
      // Retry oralig'ida kutish (har bir urinishda ko'payib boradi)
      await sleep(2000 * attempt);
    }
  }
}

// BOT SOZLAMALARI (IPv6 ETIMEDOUT muammosini hal qilish uchun)
const botOptions = {
  polling: {
    autoStart: true,
    params: {
      timeout: 30
    }
  },
  request: {
    // IPv4 oilasini majburlash orqali IPv6 xatoliklarining oldi olinadi
    agentOptions: {
      family: 4
    }
  }
};

// Botni ishga tushirish
const bot = new TelegramBot(token, botOptions);
console.log("Bot muvaffaqiyatli ishga tushdi...");

// Polling xatoliklarini kuzatish
bot.on("polling_error", (error) => {
  console.error(`[Polling Error] Kod: ${error.code} | Xabar: ${error.message}`);
});

// /start komandasi
bot.onText(/\/start/, async (msg) => {
  const chatId = msg.chat.id;
  const welcomeText = 
    "👋 *Assalomu alaykum!*\n\n" +
    "Men *Pollinations AI* yordamida rasm chizib beruvchi botman.\n" +
    "Menga xohlagan rasmingiz tavsifini (prompt) yuboring yoki `/img tavsif` komandasidan foydalaning.\n\n" +
    "ℹ️ *Maslahat:* Promptlarni ingliz tilida yozsangiz, rasm sifati yanada yaxshi chiqadi.";
  
  await bot.sendMessage(chatId, welcomeText, { parse_mode: "Markdown" });
});

// /help komandasi
bot.onText(/\/help/, async (msg) => {
  const chatId = msg.chat.id;
  const helpText = 
    "📖 *Botdan foydalanish yo'riqnomasi:*\n\n" +
    "1. Shunchaki matn ko'rinishida xabar yuboring (Masalan: `cyberpunk city futuristic 4k`)\n" +
    "2. Yoki `/img` komandasi orqali yuboring (Masalan: `/img astronaut riding a horse`)\n\n" +
    "⚠️ *Cheklov:* Ketma-ket so'rovlar orasida *15 soniya* kuting.";
  
  await bot.sendMessage(chatId, helpText, { parse_mode: "Markdown" });
});

/**
 * Promptga asosan rasmni generatsiya qilib foydalanuvchiga yuborish
 * @param {object} msg 
 * @param {string} prompt 
 */
async function handlePrompt(msg, prompt) {
  const chatId = msg.chat.id;
  const userId = msg.from.id;

  if (!prompt || prompt.trim() === "") {
    return bot.sendMessage(chatId, "❌ Iltimos, rasm tavsifini (prompt) kiriting.");
  }

  // Cooldown tekshiruvi
  const timeLeft = checkCooldown(userId);
  if (timeLeft) {
    const seconds = Math.ceil(timeLeft / 1000);
    return bot.sendMessage(chatId, `⚠️ 🏃‍♂️ *Biroz kuting!* Yangi so'rov yuborish uchun yana *${seconds} soniya* kutishingiz kerak.`, { parse_mode: "Markdown" });
  }

  // Jarayon boshlanganini bildirish
  const processingMsg = await bot.sendMessage(chatId, "🎨 *Rasm generatsiya qilinmoqda...* Iltimos, biroz kuting.", { parse_mode: "Markdown" });

  try {
    // Rasm bufferini olish
    const imageBuffer = await generateImageBuffer(prompt);

    // Rasmni yuborish
    await bot.sendPhoto(chatId, imageBuffer, {
      caption: `✨ *Sizning rasmingiz tayyor!*\n\n📝 *Prompt:* \`${prompt}\``,
      parse_mode: "Markdown"
    });
  } catch (error) {
    console.error(`Chat ${chatId} uchun rasmni yuborishda xatolik:`, error.message);
    await bot.sendMessage(chatId, "❌ Kechirasiz, rasm generatsiya qilishda xatolik yuz berdi. Keyinroq qayta urinib ko'ring.");
  } finally {
    // "Yuklanmoqda..." xabarini o'chirish
    bot.deleteMessage(chatId, processingMsg.message_id).catch(() => {});
  }
}

// /img komandasini tutish
bot.onText(/\/img (.+)/, (msg, match) => {
  const prompt = match[1];
  handlePrompt(msg, prompt);
});

// /img komandasi bo'sh bo'lsa
bot.onText(/\/img$/, (msg) => {
  bot.sendMessage(msg.chat.id, "❌ Komandadan so'ng prompt yozishingiz kerak. \nMisol: `/img beautiful sunset over mountains`", { parse_mode: "Markdown" });
});

// Har qanday matnli xabarlarni prompt sifatida qabul qilish
bot.on("message", (msg) => {
  // Agar xabar komanda bo'lsa (ya'ni '/' bilan boshlansa) bu yerda qayta ishlamaymiz
  if (msg.text && msg.text.startsWith("/")) {
    return;
  }
  
  if (msg.text) {
    handlePrompt(msg, msg.text);
  }
});

// Kutilmagan global xatoliklarni ushlab qolish (Crash oldini olish)
process.on("unhandledRejection", (reason, promise) => {
  console.error("Unhandled Rejection xatoligi:", reason);
});

process.on("uncaughtException", (error) => {
  console.error("Uncaught Exception xatoligi:", error);
});