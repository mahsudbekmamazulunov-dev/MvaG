const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");
const crypto = require("crypto");

const app = express();
const server = http.createServer(app);
const io = new Server(server);
app.use(express.static(path.join(__dirname, "Public")));

const rooms = new Map();
const clean = (v, max=20) => String(v || "").replace(/[<>]/g, "").slice(0, max);

io.on("connection", socket => {
  socket.on("joinRoom", ({ roomCode, name, animal, color } = {}) => {
    roomCode = clean(roomCode, 12).toUpperCase();
    if (!/^[A-Z0-9]{4,12}$/.test(roomCode)) return socket.emit("notice", "Kod xona uchun 4–12 ta harf yoki raqam bo‘lsin.");
    let room = rooms.get(roomCode);
    if (!room) { room = { players: new Map() }; rooms.set(roomCode, room); }
    if (room.players.size >= 2 && !room.players.has(socket.id)) return socket.emit("notice", "Bu xona to‘la. Boshqa kod bilan xona oching.");
    const old = socket.data.roomCode;
    if (old && old !== roomCode) {
      const prev = rooms.get(old);
      socket.leave(old);
      if (prev) {
        prev.players.delete(socket.id);
        io.to(old).emit("roomState", [...prev.players.values()]);
        if (!prev.players.size) rooms.delete(old);
      }
    }
    socket.join(roomCode);
    const player = {
      id: socket.id, name: clean(name || "O‘yinchi", 16),
      animal: ["bear","panda","rabbit","cat"].includes(animal) ? animal : "bear",
      color: /^#[0-9a-fA-F]{6}$/.test(color) ? color : "#a86b42",
      x: room.players.size ? 1.5 : -1.5, z: 0, action: "idle"
    };
    room.players.set(socket.id, player);
    socket.data.roomCode = roomCode;
    io.to(roomCode).emit("roomState", [...room.players.values()]);
  });

  socket.on("move", (pos) => {
    if (!pos) return;
    const code = socket.data.roomCode, room = rooms.get(code);
    if (!room || !room.players.has(socket.id)) return;
    const p = room.players.get(socket.id);
    p.x = Math.max(-9, Math.min(9, Number(pos.x) || 0));
    p.z = Math.max(-6, Math.min(6, Number(pos.z) || 0));
    socket.to(code).emit("playerMoved", { id: socket.id, x: p.x, z: p.z });
  });

  socket.on("action", action => {
    const code = socket.data.roomCode, room = rooms.get(code);
    if (!room || !room.players.has(socket.id)) return;
    const allowed = ["wave", "hug", "kiss", "sit", "sleep", "idle"];
    if (!allowed.includes(action)) return;
    room.players.get(socket.id).action = action;
    io.to(code).emit("playerAction", { id: socket.id, action });
  });

  socket.on("disconnect", () => {
    const code = socket.data.roomCode, room = rooms.get(code);
    if (!room) return;
    room.players.delete(socket.id);
    io.to(code).emit("roomState", [...room.players.values()]);
    if (!room.players.size) rooms.delete(code);
  });
});

const port = process.env.PORT || 3000;
server.listen(port, () => console.log(`MvsG server running on port ${port}`));
