const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'change-this-password';
const uploadDir = path.join(__dirname, 'uploads');
fs.mkdirSync(uploadDir, { recursive: true });
const dbFile = path.join(__dirname, 'videos.json');
let videos = fs.existsSync(dbFile) ? JSON.parse(fs.readFileSync(dbFile, 'utf8')) : [];
const rooms = new Map();

const storage = multer.diskStorage({
  destination: (_, __, cb) => cb(null, uploadDir),
  filename: (_, file, cb) => cb(null, crypto.randomUUID() + path.extname(file.originalname).toLowerCase())
});
const upload = multer({ storage, limits: { fileSize: 200 * 1024 * 1024 },
  fileFilter: (_, file, cb) => cb(null, ['video/mp4','video/webm','video/quicktime'].includes(file.mimetype))
});

app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(uploadDir));
app.use(express.json());

app.post('/api/videos', upload.single('video'), (req, res) => {
  if (req.body.password !== ADMIN_PASSWORD) {
    if (req.file) fs.unlinkSync(req.file.path);
    return res.status(401).json({ error: '관리자 비밀번호가 틀렸어.' });
  }
  if (!req.file) return res.status(400).json({ error: 'MP4, WebM, MOV 영상만 업로드할 수 있어.' });
  const item = {
    id: crypto.randomUUID(), file: req.file.filename,
    nickname: String(req.body.nickname || '').trim().slice(0, 24),
    rank: String(req.body.rank || ''),
    url: '/uploads/' + req.file.filename
  };
  if (!item.nickname || !['아이언','브론즈','실버','골드','플래티넘','다이아몬드','초월자','불멸','레디언트'].includes(item.rank)) {
    fs.unlinkSync(req.file.path);
    return res.status(400).json({ error: '닉네임과 올바른 티어를 입력해줘.' });
  }
  videos.push(item);
  fs.writeFileSync(dbFile, JSON.stringify(videos, null, 2));
  res.json({ ok: true });
});

io.on('connection', socket => {
  socket.on('join', ({ code, nickname }) => {
    code = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,8);
    nickname = String(nickname || '').trim().slice(0,20);
    if (!code || !nickname) return socket.emit('notice', '방 코드와 별명을 입력해줘.');
    if (!rooms.has(code)) rooms.set(code, { players: {}, current: null, used: [], started: false });
    const room = rooms.get(code);
    room.players[socket.id] = { nickname, score: 0, lives: 3 };
    socket.join(code);
    socket.data.room = code;
    io.to(code).emit('players', Object.values(room.players));
    socket.emit('joined', { code, players: Object.values(room.players) });
  });

  socket.on('start', () => {
    const room = rooms.get(socket.data.room);
    if (!room || room.started || videos.length === 0) return socket.emit('notice', '아직 영상이 없거나 게임이 진행 중이야.');
    room.started = true;
    nextRound(socket.data.room);
  });

  socket.on('guess', ({ rank, playerNickname }) => {
    const code = socket.data.room, room = rooms.get(code);
    if (!room || !room.current) return;
    const player = room.players[socket.id];
    if (!player || player.lives <= 0) return;
    const ranks = ['아이언','브론즈','실버','골드','플래티넘','다이아몬드','초월자','불멸','레디언트'];
    const diff = Math.abs(ranks.indexOf(rank) - ranks.indexOf(room.current.rank));
    if (diff === 0) player.score += 100;
    else if (diff === 1) player.score += 50;
    else player.lives -= 1;
    if (String(playerNickname || '').trim().toLowerCase() === room.current.nickname.toLowerCase()) player.score += 50;
    io.to(code).emit('result', { correctRank: room.current.rank, correctNickname: room.current.nickname, players: Object.values(room.players) });
    io.to(code).emit('players', Object.values(room.players));
  });

  socket.on('next', () => nextRound(socket.data.room));
  socket.on('disconnect', () => {
    const code = socket.data.room, room = rooms.get(code);
    if (!room) return;
    delete room.players[socket.id];
    io.to(code).emit('players', Object.values(room.players));
    if (!Object.keys(room.players).length) rooms.delete(code);
  });
});

function nextRound(code) {
  const room = rooms.get(code);
  if (!room) return;
  const available = videos.filter(v => !room.used.includes(v.id));
  if (!available.length) { room.started = false; room.current = null; return io.to(code).emit('finished'); }
  room.current = available[Math.floor(Math.random() * available.length)];
  room.used.push(room.current.id);
  io.to(code).emit('round', { url: room.current.url });
}
server.listen(PORT, () => console.log('Listening on ' + PORT));
