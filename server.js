const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");

const app = express();
const server = http.createServer(app);
const io = new Server(server);
app.use(express.static(path.join(__dirname, "Public")));

const rooms = new Map();
const clean = (v, max = 20) => String(v || "").replace(/[<>]/g, "").slice(0, max);
const clamp = (v, m) => Math.max(-m, Math.min(m, Number(v) || 0));
const newGame = () => ({ board: Array(9).fill(""), turn: "X", X: null, O: null, winner: "" });
const lines = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];

function leave(socket) {
  const code = socket.data.roomCode, room = rooms.get(code);
  if (!room) return;
  socket.leave(code);
  socket.data.roomCode = null;
  room.players.delete(socket.id);
  room.xo = newGame();
  io.to(code).emit("roomState", [...room.players.values()]);
  io.to(code).emit("xoState", room.xo);
  if (!room.players.size) rooms.delete(code);
}

io.on("connection", (socket) => {
  const myRoom = () => {
    const room = rooms.get(socket.data.roomCode);
    return room && room.players.has(socket.id) ? room : null;
  };

  socket.on("joinRoom", ({ roomCode, name, animal, color } = {}) => {
    roomCode = clean(roomCode, 12).toUpperCase();
    if (!/^[A-Z0-9]{4,12}$/.test(roomCode)) return socket.emit("notice", "Kod xona uchun 4–12 ta harf yoki raqam bo‘lsin.");
    if (socket.data.roomCode && socket.data.roomCode !== roomCode) leave(socket);
    let room = rooms.get(roomCode);
    if (!room) { room = { players: new Map(), xo: newGame() }; rooms.set(roomCode, room); }
    if (room.players.size >= 2 && !room.players.has(socket.id)) return socket.emit("notice", "Bu xona to‘la. Boshqa kod bilan xona oching.");
    socket.join(roomCode);
    room.players.set(socket.id, {
      id: socket.id, name: clean(name || "O‘yinchi", 16),
      animal: ["bear", "panda", "rabbit", "cat"].includes(animal) ? animal : "bear",
      color: /^#[0-9a-fA-F]{6}$/.test(color) ? color : "#a86b42",
      x: room.players.size ? 1.5 : -1.5, z: 0, l: 0, action: "idle"
    });
    socket.data.roomCode = roomCode;
    io.to(roomCode).emit("roomState", [...room.players.values()]);
    socket.emit("xoState", room.xo);
  });

  socket.on("move", (pos) => {
    const room = myRoom();
    if (!room || !pos) return;
    const p = room.players.get(socket.id);
    p.x = clamp(pos.x, 10.5);
    p.z = clamp(pos.z, 6);
    p.l = pos.l ? 1 : 0;
    socket.to(socket.data.roomCode).emit("playerMoved", { id: socket.id, x: p.x, z: p.z, l: p.l });
  });

  socket.on("action", (action) => {
    const room = myRoom();
    if (!room || !["wave", "hug", "kiss", "sit", "sleep", "idle"].includes(action)) return;
    room.players.get(socket.id).action = action;
    io.to(socket.data.roomCode).emit("playerAction", { id: socket.id, action });
  });

  socket.on("xo", (i) => {
    const room = myRoom();
    if (!room) return;
    const g = room.xo;
    if (g.winner || !Number.isInteger(i) || i < 0 || i > 8 || g.board[i]) return;
    const alone = room.players.size < 2;
    if (!alone) {
      const other = g.turn === "X" ? "O" : "X";
      if (g[other] === socket.id) return;
      if (g[g.turn] && g[g.turn] !== socket.id) return;
      g[g.turn] = socket.id;
    }
    g.board[i] = g.turn;
    if (lines.some((l) => l.every((k) => g.board[k] === g.turn))) g.winner = g.turn;
    else if (g.board.every(Boolean)) g.winner = "draw";
    else g.turn = g.turn === "X" ? "O" : "X";
    io.to(socket.data.roomCode).emit("xoState", g);
  });

  socket.on("xoReset", () => {
    const room = myRoom();
    if (!room) return;
    room.xo = newGame();
    io.to(socket.data.roomCode).emit("xoState", room.xo);
  });

  socket.on("disconnect", () => leave(socket));
});

const port = process.env.PORT || 3000;
server.listen(port, () => console.log(`MvsG server running on port ${port}`));
