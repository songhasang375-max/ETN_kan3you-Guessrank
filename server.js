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
    if (!rooms.has(code)) rooms.set(code, { players: {}, current: null, used: [], started: false, roundEnded: false, timer: null });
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
    if (!room || !room.current || room.roundEnded) return;
    const player = room.players[socket.id];
    if (!player || player.lives <= 0) return;
    const ranks = ['아이언','브론즈','실버','골드','플래티넘','다이아몬드','초월자','불멸','레디언트'];
    const guessIndex = ranks.indexOf(rank);
    const answerIndex = ranks.indexOf(room.current.rank);
    if (guessIndex < 0) return;
    const diff = Math.abs(guessIndex - answerIndex);

    // 정답 티어를 가장 먼저 맞힌 한 명만 이번 라운드 점수를 얻는다.
    if (diff === 0) {
      room.roundEnded = true;
      const nicknameCorrect = String(playerNickname || '').trim().toLowerCase() === room.current.nickname.toLowerCase();
      const earned = 100 + (nicknameCorrect ? 50 : 0);
      player.score += earned;
      io.to(code).emit('roundOver', {
        winner: player.nickname,
        earned,
        nicknameCorrect,
        correctRank: room.current.rank,
        correctNickname: room.current.nickname,
        players: Object.values(room.players),
        nextIn: 3
      });
      io.to(code).emit('players', Object.values(room.players));
      room.timer = setTimeout(() => nextRound(code), 3000);
      return;
    }

    // 오답자는 점수를 얻지 못하며, 두 티어 이상 차이 날 때만 목숨을 잃는다.
    if (diff >= 2) player.lives -= 1;
    socket.emit('wrongGuess', { message: diff === 1 ? '한 티어 차이야. 아직 라운드는 진행 중!' : '틀렸어! 목숨 1개 감소.' });
    io.to(code).emit('players', Object.values(room.players));
  });

  socket.on('next', () => {
    // 수동으로 라운드를 건너뛰지 못하게 막는다. 정답 후 서버가 3초 뒤 자동 진행.
    socket.emit('notice', '정답자가 나오면 3초 후 자동으로 다음 영상으로 넘어가!');
  });

  socket.on('disconnect', () => {
    const code = socket.data.room, room = rooms.get(code);
    if (!room) return;
    delete room.players[socket.id];
    io.to(code).emit('players', Object.values(room.players));
    if (!Object.keys(room.players).length) {
      if (room.timer) clearTimeout(room.timer);
      rooms.delete(code);
    }
  });
});

function nextRound(code) {
  const room = rooms.get(code);
  if (!room) return;
  const available = videos.filter(v => !room.used.includes(v.id));
  if (!available.length) { room.started = false; room.current = null; return io.to(code).emit('finished'); }
  if (room.timer) { clearTimeout(room.timer); room.timer = null; }
  room.roundEnded = false;
  room.current = available[Math.floor(Math.random() * available.length)];
  room.used.push(room.current.id);
  io.to(code).emit('round', { url: room.current.url });
}
server.listen(PORT, () => console.log('Listening on ' + PORT));
