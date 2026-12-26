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

const newCar = () => ({ x: 8, z: 11, a: -Math.PI / 2, driver: null, passenger: null });
function stopPong(room, id) {
  const g = room.pong;
  if (!g) return;
  g.score = [0, 0];
  g.ids = g.ids.filter((i) => i !== id);
  if (!g.ids.length) { clearInterval(g.timer); room.pong = null; }
}
// maydon 0..1; 0-o‘yinchi pastda, 1-o‘yinchi tepada
function tickPong(code, g) {
  const serve = (dir) => { g.x = 0.5; g.y = 0.5; g.vx = (Math.random() - 0.5) * 0.01; g.vy = 0.0095 * dir; };
  if (g.ids.length < 2) g.p[1] += Math.max(-0.0055, Math.min(0.0055, g.x - g.p[1]));
  g.x += g.vx; g.y += g.vy;
  if (g.x < 0.02 || g.x > 0.98) g.vx *= -1;
  for (const [k, line, dir] of [[0, 0.93, 1], [1, 0.07, -1]]) {
    if (g.vy * dir > 0 && (g.y - line) * dir >= 0 && (g.y - line) * dir < 0.03 && Math.abs(g.x - g.p[k]) < 0.2) {
      g.vy = -g.vy * Math.min(1.03, 0.018 / Math.abs(g.vy)); g.vx = (g.x - g.p[k]) * 0.055;
    }
  }
  if (g.y > 1) { g.score[1]++; serve(-1); }
  if (g.y < 0) { g.score[0]++; serve(1); }
  io.to(code).emit("pongState", { x: g.x, y: g.y, p: g.p, score: g.score, ids: g.ids });
}

function leave(socket) {
  const code = socket.data.roomCode, room = rooms.get(code);
  if (!room) return;
  socket.leave(code);
  socket.data.roomCode = null;
  room.players.delete(socket.id);
  if (room.car) { for (const k of ["driver", "passenger"]) if (room.car[k] === socket.id) room.car[k] = null; io.to(code).emit("carState", room.car); }
  if (room.hold) { room.hold = null; io.to(code).emit("holdState", null); }
  stopPong(room, socket.id);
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
      x: room.players.size ? 1.5 : -1.5, z: 4.5, l: 0, action: "idle"
    });
    socket.data.roomCode = roomCode;
    io.to(roomCode).emit("roomState", [...room.players.values()]);
    socket.emit("xoState", room.xo);
    room.car = room.car || newCar();
    socket.emit("carState", room.car);
    socket.emit("liftState", room.lift || 0);
    socket.emit("pizzaState", room.pizza || 0);
  });

  socket.on("move", (pos) => {
    const room = myRoom();
    if (!room || !pos) return;
    const p = room.players.get(socket.id);
    p.x = clamp(pos.x, 17);
    p.z = clamp(pos.z, 22);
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

  const send = (ev, data) => io.to(socket.data.roomCode).emit(ev, data);
  socket.on("lift", (floor) => { const room = myRoom(); if (!room) return; room.lift = floor ? 1 : 0; send("liftState", room.lift); });
  socket.on("hold", () => {
    const room = myRoom();
    if (!room || room.players.size < 2) return;
    room.hold = room.hold ? null : socket.id;
    send("holdState", room.hold);
  });
  socket.on("carSeat", () => {
    const room = myRoom();
    if (!room) return;
    const c = room.car;
    if (c.driver === socket.id) c.driver = null;
    else if (c.passenger === socket.id) c.passenger = null;
    else if (!c.driver) c.driver = socket.id;
    else if (!c.passenger) c.passenger = socket.id;
    send("carState", c);
  });
  socket.on("carMove", (v) => {
    const room = myRoom();
    if (!room || !v || room.car.driver !== socket.id) return;
    Object.assign(room.car, { x: clamp(v.x, 17), z: clamp(v.z, 22), a: clamp(v.a, 7) });
    socket.to(socket.data.roomCode).emit("carState", room.car);
  });
  socket.on("pongJoin", () => {
    const room = myRoom();
    if (!room) return;
    const code = socket.data.roomCode;
    if (!room.pong) {
      const g = { ids: [], p: [0.5, 0.5], score: [0, 0], x: 0.5, y: 0.5, vx: 0.008, vy: 0.016 };
      g.timer = setInterval(() => tickPong(code, g), 40);
      room.pong = g;
    }
    if (!room.pong.ids.includes(socket.id) && room.pong.ids.length < 2) room.pong.ids.push(socket.id);
  });
  socket.on("pongMove", (x) => {
    const g = myRoom()?.pong;
    const k = g ? g.ids.indexOf(socket.id) : -1;
    if (k >= 0) g.p[k] = Math.max(0, Math.min(1, Number(x) || 0));
  });
  socket.on("pongLeave", () => { const room = myRoom(); if (room) stopPong(room, socket.id); });
  // pitsa: 0 bo‘sh, 1 xamir, 2 masalliq, 3 pechda, 4 tayyor
  socket.on("pizza", () => {
    const room = myRoom();
    if (!room || room.pizza === 3) return;
    const code = socket.data.roomCode;
    room.pizza = ((room.pizza || 0) + 1) % 5;
    send("pizzaState", room.pizza);
    if (room.pizza === 3) setTimeout(() => { if (rooms.get(code) === room) { room.pizza = 4; io.to(code).emit("pizzaState", 4); } }, 8000);
  });

  socket.on("disconnect", () => leave(socket));
});

const port = process.env.PORT || 3000;
server.listen(port, () => console.log(`MvsG server running on port ${port}`));
