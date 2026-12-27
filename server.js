const express = require("express");
const app = express();

const BASE = "https://apihub.agnes-ai.com/v1";
// শুধু Flash (ফ্রি trial)। Paid agnes-video-2.5 fallback বাদ দেওয়া হয়েছে,
// কারণ Flash-এর কোটা/ভিড়ের error ঢাকা পড়ে balance error দেখাতো।
const VIDEO_MODELS = ["agnes-video-2.5-flash"];
const RATIOS = ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"];
const sleep = ms => new Promise(r => setTimeout(r, ms));

function auth(req, res) {
  // MY_KEY-তে কমা দিয়ে একাধিক key রাখা যাবে: key1,key2
  const keys = (process.env.MY_KEY || "")
    .split(",").map(k => k.trim()).filter(Boolean);
  if (!keys.length || !keys.includes(req.query.key)) {
    res.status(401).json({ error: "ভুল key" });
    return false;
  }
  return true;
}

async function agnes(path, body) {
  const r = await fetch(BASE + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.AGNES_API_KEY}`
    },
    body: JSON.stringify(body)
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error("Agnes error"), { status: r.status, data });
  return data;
}

// বাংলা / Banglish → English (ব্যর্থ হলে আসল লেখাটাই prompt হবে)
async function toEnglish(text) {
  try {
    const data = await agnes("/chat/completions", {
      model: "agnes-2.5-flash",
      messages: [
        {
          role: "system",
          content: "Turn the user's video request (Bangla, Banglish or English) into one detailed English prompt for an AI video generator. Describe subject, action, camera and lighting. ALWAYS end with one sentence describing the natural sounds that fit the scene (ambient sound, action sounds, music or voices if suitable), for example: natural ocean waves and seagull sounds. Reply with the prompt only."
        },
        { role: "user", content: text }
      ]
    });
    return data.choices[0].message.content.trim();
  } catch (e) {
    console.log("toEnglish ব্যর্থ, আসল prompt ব্যবহার হচ্ছে:", e.status || e.message);
    return text;
  }
}

async function createVideo(q, ratio, seconds) {
  const prompt = await toEnglish(q);
  console.log("Video prompt:", q, "=>", prompt);

  let lastErr = null;
  for (const model of VIDEO_MODELS) {
    try {
      const data = await agnes("/videos", {
        model,
        prompt,
        seconds: String(seconds),
        mode: "text",
        size: "720P",
        aspect_ratio: ratio
      });
      console.log("ভিডিও মডেল:", model);
      return { model, video_id: data.video_id || data.id, status: data.status };
    } catch (e) {
      lastErr = e;
      console.log(model, "ব্যর্থ:", e.status, JSON.stringify(e.data || e.message).slice(0, 200));
      if (e.status === 400) break; // prompt-এর ভুল হলে অন্য মডেলেও হবে না
    }
  }
  throw lastErr;
}

async function getStatus(id, model) {
  const tries = model ? [model] : VIDEO_MODELS;
  let last = null;
  for (const m of tries) {
    const url =
      `https://apihub.agnes-ai.com/agnesapi?video_id=${encodeURIComponent(id)}` +
      `&model_name=${encodeURIComponent(m)}`;
    const r = await fetch(url, {
      headers: { Authorization: `Bearer ${process.env.AGNES_API_KEY}` }
    });
    const d = await r.json().catch(() => ({}));
    if (r.ok) return { model: m, data: d };
    last = { status: r.status, body: d };
    if (r.status !== 404) break;
  }
  throw Object.assign(new Error("Agnes error"), { status: last.status, data: last.body });
}

function readParams(req) {
  const q = (req.query.q || req.query.prompt || "").trim();
  const ratio = RATIOS.includes(req.query.ratio) ? req.query.ratio : "16:9";
  let seconds = parseInt(req.query.seconds || "5", 10);
  if (!(seconds >= 4 && seconds <= 12)) seconds = 5;
  return { q, ratio, seconds };
}

// সার্ভিস চালু আছে কিনা দেখা: /
app.get("/", (req, res) => {
  res.json({
    author: "MR JUWEL",
    service: "juwel-ai-video-api",
    endpoints: [
      "/api/video?key=...&q=একটা পাখি আকাশে উড়তেছে",
      "/api/create?key=...&q=সমুদ্রের ধারে সূর্যাস্ত&ratio=16:9",
      "/api/status?key=...&id=VIDEO_ID&model=MODEL"
    ]
  });
});

// ১) তৈরি শুরু: /api/create?key=...&q=সমুদ্রের ধারে সূর্যাস্ত&ratio=16:9
app.get("/api/create", async (req, res) => {
  if (!auth(req, res)) return;
  const { q, ratio, seconds } = readParams(req);
  if (!q) return res.status(400).json({ error: "q দিন" });

  try {
    const task = await createVideo(q, ratio, seconds);
    res.json({ author: "MR JUWEL", ...task });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.data || e.message });
  }
});

// ২) অবস্থা দেখা: /api/status?key=...&id=VIDEO_ID&model=agnes-video-2.5-flash
app.get("/api/status", async (req, res) => {
  if (!auth(req, res)) return;
  const id = req.query.id || req.query.video_id;
  if (!id) return res.status(400).json({ error: "id দিন" });

  try {
    const { model, data: d } = await getStatus(id, req.query.model);
    res.json({
      author: "MR JUWEL",
      video_id: id,
      model,
      status: d.status,
      progress: d.progress,
      url: d.url || null,
      video: d.url || null,
      error: d.error || null
    });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.data || e.message });
  }
});

// ৩) একবারেই ভিডিও: /api/video?key=...&q=একটা পাখি আকাশে উড়তেছে
// তৈরি না হওয়া পর্যন্ত অপেক্ষা করে শেষে সরাসরি ভিডিওর লিংক দেবে
app.get("/api/video", async (req, res) => {
  if (!auth(req, res)) return;
  const { q, ratio, seconds } = readParams(req);
  if (!q) return res.status(400).json({ error: "q দিন" });

  try {
    const task = await createVideo(q, ratio, seconds);
    const deadline = Date.now() + 10 * 60 * 1000;

    while (Date.now() < deadline) {
      await sleep(5000);
      const { data: d } = await getStatus(task.video_id, task.model);
      console.log("Video", task.video_id, d.status, d.progress ?? "");

      if (d.status === "completed" && d.url)
        return res.json({
          author: "MR JUWEL",
          video_id: task.video_id,
          model: task.model,
          status: "completed",
          url: d.url,
          video: d.url
        });

      if (d.status === "failed")
        return res.status(502).json({ error: "ভিডিও তৈরি ব্যর্থ হয়েছে", data: d.error || d });
    }

    res.status(202).json({
      author: "MR JUWEL",
      video_id: task.video_id,
      model: task.model,
      status: "processing",
      message: "এখনো তৈরি হচ্ছে, /api/status দিয়ে অবস্থা দেখুন"
    });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.data || e.message });
  }
});

app.use((req, res) => res.status(404).json({ error: "এই ঠিকানা নেই" }));

app.listen(process.env.PORT || 3000, () => {
  console.log("juwel-ai-video-api চালু, port:", process.env.PORT || 3000);
});
