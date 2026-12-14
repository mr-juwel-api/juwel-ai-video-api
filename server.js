const express = require("express");
const app = express();

const BASE = "https://apihub.agnes-ai.com/v1";
const VIDEO_MODELS = ["agnes-video-2.5-flash", "agnes-video-v2.0"]; // একটা ভরা বা বন্ধ থাকলে পরেরটা চেষ্টা করবে
const RATIOS = ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"];

function auth(req, res) {
  if (!process.env.MY_KEY || req.query.key !== process.env.MY_KEY) {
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
  const data = await r.json();
  if (!r.ok) throw Object.assign(new Error("Agnes error"), { status: r.status, data });
  return data;
}

// বাংলা / Banglish → English
async function toEnglish(text) {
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
}

// ১) তৈরি শুরু: /api/create?key=...&q=সমুদ্রের ধারে সূর্যাস্ত&ratio=16:9
app.get("/api/create", async (req, res) => {
  if (!auth(req, res)) return;
  const q = (req.query.q || "").trim();
  if (!q) return res.status(400).json({ error: "q দিন" });
  const ratio = RATIOS.includes(req.query.ratio) ? req.query.ratio : "16:9";

  try {
    const prompt = await toEnglish(q);
    console.log("Video prompt:", q, "=>", prompt);

    let data = null;
    let lastErr = null;
    for (const model of VIDEO_MODELS) {
      try {
        data = await agnes("/videos", {
          model,
          prompt,
          seconds: "5",
          mode: "text",
          size: "720P",
          aspect_ratio: ratio
        });
        console.log("ভিডিও মডেল:", model);
        break;
      } catch (e) {
        lastErr = e;
        console.log(model, "ব্যর্থ:", JSON.stringify(e.data || e.message).slice(0, 200));
      }
    }
    if (!data) throw lastErr;
    res.json({
      author: "MR JUWEL",
      video_id: data.video_id || data.id,
      status: data.status
    });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.data || e.message });
  }
});

// ২) অবস্থা দেখা: /api/status?key=...&id=VIDEO_ID
app.get("/api/status", async (req, res) => {
  if (!auth(req, res)) return;
  const id = req.query.id;
  if (!id) return res.status(400).json({ error: "id দিন" });

  try {
    // text মোডে model_name ছাড়াও চলে; না মিললে মডেলের নামসহ চেষ্টা করবে
    const tries = [null, ...VIDEO_MODELS, "agnes-video-2.5"];
    let last = null;
    for (const m of tries) {
      const url =
        `https://apihub.agnes-ai.com/agnesapi?video_id=${encodeURIComponent(id)}` +
        (m ? `&model_name=${m}` : "");
      const r = await fetch(url, {
        headers: { Authorization: `Bearer ${process.env.AGNES_API_KEY}` }
      });
      const d = await r.json();
      if (r.ok) {
        return res.json({
          status: d.status,
          progress: d.progress,
          url: d.url || null,
          error: d.error || null
        });
      }
      last = { status: r.status, body: d };
      if (r.status !== 404) break;
    }
    res.status(last.status).json({ error: last.body });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.listen(process.env.PORT || 3000);
