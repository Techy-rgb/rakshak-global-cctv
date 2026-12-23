const express = require("express");
const http = require("http");
const WebSocket = require("ws");
const crypto = require("crypto");

const app = express();
const server = http.createServer(app);

const PORT = Number(process.env.PORT) || 10000;
const PUBLISHER_TOKEN = process.env.PUBLISHER_TOKEN;
const VIEWER_TOKEN = process.env.VIEWER_TOKEN;

if (!PUBLISHER_TOKEN || !VIEWER_TOKEN) {
  console.error("Missing security tokens.");
  process.exit(1);
}

function validToken(received, expected) {
  if (typeof received !== "string") return false;

  const a = Buffer.from(received);
  const b = Buffer.from(expected);

  return a.length === b.length &&
    crypto.timingSafeEqual(a, b);
}

app.get("/", (req, res) => {
  res.send(`
<!DOCTYPE html>
<html>
<head>
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>RAKSHAK SMART CCTV</title>
<style>
body {
  background: #111;
  color: white;
  font-family: Arial;
  text-align: center;
  margin: 20px;
}
input, button {
  padding: 12px;
  margin: 8px;
}
canvas {
  width: 100%;
  max-width: 800px;
  background: black;
}
</style>
</head>
<body>

<h2>RAKSHAK SMART CCTV</h2>
<p>Global Live Camera Feed</p>

<input id="token" type="password"
placeholder="Enter viewing password">
<button onclick="connect()">Connect</button>

<p id="status">Disconnected</p>
<canvas id="screen" width="640" height="480"></canvas>

<script>
let socket;
const canvas = document.getElementById("screen");
const ctx = canvas.getContext("2d");

function connect() {
  const token = document.getElementById("token").value;

  if (!token) {
    alert("Enter your viewing password.");
    return;
  }

  if (socket) socket.close();

  const protocol = location.protocol === "https:" ? "wss:" : "ws:";

  socket = new WebSocket(
    protocol + "//" + location.host +
    "/view?token=" + encodeURIComponent(token)
  );

  socket.binaryType = "blob";

  socket.onopen = () => {
    document.getElementById("status").innerText = "Connected";
  };

  socket.onmessage = async (event) => {
    const bitmap = await createImageBitmap(event.data);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
  };

  socket.onclose = () => {
    document.getElementById("status").innerText = "Disconnected";
  };

  socket.onerror = () => {
    document.getElementById("status").innerText = "Connection error";
  };
}
</script>

</body>
</html>
  `);
});

const wss = new WebSocket.Server({ noServer: true });

let publisher = null;
const viewers = new Set();

server.on("upgrade", (request, socket, head) => {
  const url = new URL(request.url, "http://localhost");
  const token = url.searchParams.get("token");

  let allowed = false;

  if (url.pathname === "/publish") {
    allowed = validToken(token, PUBLISHER_TOKEN);
  } else if (url.pathname === "/view") {
    allowed = validToken(token, VIEWER_TOKEN);
  }

  if (!allowed) {
    socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
    socket.destroy();
    return;
  }

  wss.handleUpgrade(request, socket, head, (ws) => {
    ws.role = url.pathname === "/publish" ? "publisher" : "viewer";
    wss.emit("connection", ws);
  });
});

wss.on("connection", (ws) => {
  if (ws.role === "publisher") {
    if (publisher) publisher.close();

    publisher = ws;
    console.log("Camera connected");

    ws.on("message", (data, isBinary) => {
      if (!isBinary || data.length > 200000) return;

      for (const viewer of viewers) {
        if (viewer.readyState === WebSocket.OPEN &&
            viewer.bufferedAmount < 500000) {
          viewer.send(data, { binary: true });
        }
      }
    });

    ws.on("close", () => {
      if (publisher === ws) publisher = null;
      console.log("Camera disconnected");
    });

  } else {
    viewers.add(ws);
    console.log("Viewer connected");

    ws.on("close", () => {
      viewers.delete(ws);
    });
  }
});

server.listen(PORT, "0.0.0.0", () => {
  const address = server.address();

  console.log("================================");
  console.log("RAKSHAK CCTV SERVER STARTED");
  console.log("Host: 0.0.0.0");
  console.log("Port:", address.port);
  console.log("Address:", address.address);
  console.log("================================");
});
