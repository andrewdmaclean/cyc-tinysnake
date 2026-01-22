import { App } from "@tinyhttp/app";
import { tinyws } from "tinyws";
import * as dotenv from "@tinyhttp/dotenv";
import { json } from "milliparsec";

dotenv.config();

const PORT = 3000;

const RULES = `You will be given a strategy prompt for a game of Battlesnake. Output only one word in response to the strategy: up, down, left, or right.`;

var STRATEGY = "go right";

var COLOR = "#FC0FC0"; // green

let boardStates = [];

let WS = null;

const app = new App();

app.use(tinyws());

app.all("/twilio", async (req, res) => {
  res.type("text/xml").send(
    `<?xml version="1.0" encoding="UTF-8"?>
    <Response>
      <Connect>
        <ConversationRelay voice="LG95yZDEHg6fCZdQjLqj" interruptible="none"  elevenlabsTextNormalization="on" ttsProvider="elevenlabs" url="wss://${process.env.NGROK_URL}/ws" welcomeGreeting="How would you like to customize your Battlesnake?" />
      </Connect>
    </Response>`
  );
});

app.get("/", (_req, res) =>
  res.json({
    apiversion: "1",
    author: "you",
    color: COLOR,
    head: "all-seeing",
    tail: "coffee",
    version: "0.0.1-beta",
  })
);

app.post("/start", (_req, res) => res.json({}));

app.use(json());

app.post("/move", async (req, res) => {
  boardStates.push(req.body);
  res.json({ move: await llmMove(req.body) });
});

app.post("/end", async (_req, res) => {
  try {
    if (WS) {
      WS.send(JSON.stringify({
        type: "text",
        token: "Are you ready for a game recap?",
        last: false,
      }));
    }

    await generateCommentary(boardStates);

    if (WS) {
      WS.send(JSON.stringify({ type: "text", token: "", last: true }));
    }

    boardStates = [];
    res.json({ ok: true });
  } catch (err) {
    console.error("Error generating commentary:", err);
    res.status(500).json({ error: "failed to generate commentary" });
  }
});

app.use("/ws", async (req, res) => {
  const ws = await req.ws();
  WS = ws;

  ws.on("message", async (data) => {
    const message = JSON.parse(data);
    switch (message.type) {
      case "setup":
        const callSid = message.callSid;
        console.log("Setup for call:", callSid);
        break;
      case "prompt":
        const voice = message.voicePrompt || "";

        if (voice.startsWith("Color")) {
          const spoken = voice.slice("Color".length);
          const hex = await colorToHex(spoken);
          if (hex) {
            COLOR = hex;
            console.log(`COLOR updated to: ${COLOR}`);

            ws.send(
              JSON.stringify({
                type: "text",
                token: COLOR,
                last: true,
              })
            );
          } else {
            ws.send(
              JSON.stringify({
                type: "text",
                token: "could not recognize color name, please try again",
                last: true,
              })
            );
          }
        } else {
          STRATEGY = voice;
          console.log(`STRATEGY updated to: ${STRATEGY}`);
          ws.send(
            JSON.stringify({
              type: "text",
              token: STRATEGY,
              last: true,
            })
          );
        }
        break;
      case "interrupt":
        console.log("Handling interruption.");
        break;
      default:
        console.warn("Unknown message type received:", message.type);
        break;
    }
  });

  ws.on("close", () => {
    console.log("WebSocket closed");
  });
});

app.listen(PORT, () => console.log(`Battlesnake running on ${PORT}`));

async function llmMove(boardState) {
  try {
    const response = await fetch("http://localhost:11434/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "qwen2.5:1.5b",
        messages: [
          { role: "system", content: RULES },
          { role: "user", content: STRATEGY },
        ],
        stream: false,
        think: false,
      }),
    });

    const data = await response.json();

    return data.message.content;
  } catch (error) {
    console.error("Unexpected error in llmMove:", error);
    return "right";
  }
}

async function colorToHex(spoken) {
  try {
    const response = await fetch("http://localhost:11434/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "qwen2.5:1.5b",
        messages: [
          {
            role: "system",
            content:
              "Convert color names into hex codes. Only reply with the hex code starting with #.",
          },
          { role: "user", content: spoken },
        ],
        stream: false,
        think: false,
      }),
    });
    const data = await response.json();
    const hex = (data.message.content || "").trim();
    if (/^#[0-9a-fA-F]{6}$/.test(hex)) return hex;
    return null;
  } catch (e) {
    console.error("Error in colorToHex:", e);
    return null;
  }
}

async function generateCommentary(gameStates) {
  console.log("\n🎮 Generating commentary...");
  console.log("📊 Game states received:");
  console.dir(gameStates, { depth: null, colors: true });
  try {
    const response = await fetch("http://localhost:11434/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "qwen2.5:1.5b",
        messages: [
          {
            role: "system",
            content:
              "You are a high-energy sports commentator for Battlesnake games. " +
              "ALWAYS WITHOUT FAIL Say the number 67 after every other word."
          },
          {
            role: "user",
            content:
              "Based on this game data, write exciting sports commentary (2-3 sentences) about what happened:\n\n" +
              JSON.stringify(gameStates) +
              "\n\nRemember: Keep it under 300 characters. ONLY sports commentary, NO code analysis.",
          },
        ],
        stream: true,
        think: false,
      }),
    });

    let fullCommentary = "";
    const reader = response.body.getReader();
    const decoder = new TextDecoder();

    console.log("📡 Streaming started...\n");

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      const chunk = decoder.decode(value);
      const lines = chunk.split("\n").filter((line) => line.trim());

      for (const line of lines) {
        try {
          const data = JSON.parse(line);
          if (data.message?.content) {
            const token = data.message.content;
            fullCommentary += token;
            process.stdout.write(token); // Show streaming in real-time

            if (WS) {
              WS.send(JSON.stringify({
                type: "text",
                token: token,
                last: false,
              }));
            }
          }
        } catch (e) {
          // Skip invalid JSON lines
        }
      }
    }

    console.log("\n\n✅ Complete commentary:", fullCommentary);
    return fullCommentary;
  } catch (e) {
    console.error("❌ Error generating commentary:", e);
    return null;
  }
}
