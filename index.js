const express = require('express');
const fs = require('fs');
const ws3fca = require('ws3-fca');
const login = typeof ws3fca === 'function' ? ws3fca : (ws3fca.login || ws3fca.default);

// 1. Web server giữ bot online 24/7 trên Render
const app = express();
const PORT = process.env.PORT || 3000;
app.get('/', (req, res) => res.send('Bot Quản Trò nhóm chat đang online 24/7!'));
app.listen(PORT, () => console.log(`Web server chạy tại port ${PORT}`));

// 2. Quản lý dữ liệu (Điểm số, ngày sinh nhật) lưu vào file data.json
const DATA_FILE = 'data.json';
let db = { scores: {}, birthdays: {} };
if (fs.existsSync(DATA_FILE)) {
  db = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
}
function saveDB() {
  fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2));
}

// Danh sách câu hỏi đố vui (bạn tự thêm bao nhiêu tùy thích)
const QUIZZES = [
  { q: 'Con gì càng to càng nhỏ?', a: 'con cua' },
  { q: 'Cái gì đi thì nằm, đứng cũng nằm, nhưng nằm lại đứng?', a: 'bàn chân' },
  { q: 'Vua gọi hoàng hậu bằng gì?', a: 'bằng miệng' },
  { q: 'Nắng ba năm tôi không bỏ bạn, mưa một ngày bạn lại bỏ tôi. Là cái gì?', a: 'cái bóng' },
  { q: 'Từ gì mà 100% người Việt Nam đều phát âm sai?', a: 'sai' }
];

// Lưu trò chơi đang diễn ra theo từng nhóm (threadID)
const activeGames = new Map();

// 3. Đăng nhập Messenger bằng appstate.json
const appState = JSON.parse(fs.readFileSync('appstate.json', 'utf8'));

login({ appState }, (err, api) => {
  if (err) return console.error('Lỗi đăng nhập:', err);

  api.setOptions({ listenEvents: true, selfListen: false });
  console.log('Bot Quản Trò đã sẵn sàng!');

  // Tự động kiểm tra sinh nhật mỗi ngày lúc 00:01 (hoặc mỗi 1 tiếng check 1 lần)
  let lastCheckedDay = '';
  setInterval(() => {
    const now = new Date();
    const dayStr = `${now.getDate()}/${now.getMonth() + 1}`;
    if (dayStr === lastCheckedDay) return;
    lastCheckedDay = dayStr;

    for (const [threadID, members] of Object.entries(db.birthdays)) {
      for (const [uid, info] of Object.entries(members)) {
        if (info.date === dayStr) {
          api.sendMessage(
            `🎂 Chúc mừng sinh nhật ${info.name} nha! Chúc tuổi mới thật nhiều niềm vui và may mắn 🎉`,
            threadID
          );
        }
      }
    }
  }, 60 * 60 * 1000); // Kiểm tra mỗi 1 tiếng

  // 4. Lắng nghe tin nhắn trong nhóm
  api.listenMqtt(async (err, event) => {
    if (err) return console.error('Lỗi listenMqtt:', err);
    if (event.type !== 'message' || !event.body) return;

    const msg = event.body.trim();
    const msgLower = msg.toLowerCase();
    const threadID = event.threadID;
    const senderID = event.senderID;

    // --- /help ---
    if (msgLower === '/help') {
      const menu =
        '🎮 MENU BOT QUẢN TRÒ 🎮\n' +
        '• /game : Bắt đầu câu đố vui\n' +
        '• /random : Chọn ngẫu nhiên 1 thành viên may mắn\n' +
        '• /rank : Xem bảng xếp hạng điểm của nhóm\n' +
        '• /thongbao <nội dung> : Gửi thông báo nổi bật\n' +
        '• /setbd <ngày/tháng> : Lưu sinh nhật (vd: /setbd 25/12)\n' +
        '• /help : Xem danh sách lệnh';
      return api.sendMessage(menu, threadID, event.messageID);
    }

    // --- /game (Đố vui) ---
    if (msgLower === '/game') {
      const quiz = QUIZZES[Math.floor(Math.random() * QUIZZES.length)];
      activeGames.set(threadID, quiz);
      return api.sendMessage(
        `❓ ĐỐ VUI:\n"${quiz.q}"\n\n👉 Nhắn trực tiếp đáp án vào nhóm để giành +10 điểm!`,
        threadID
      );
    }

    // Kiểm tra người trả lời đúng câu đố đang diễn ra
    if (activeGames.has(threadID)) {
      const currentQuiz = activeGames.get(threadID);
      if (msgLower.includes(currentQuiz.a.toLowerCase())) {
        activeGames.delete(threadID);

        // Lấy tên người thắng
        const userInfo = await api.getUserInfo(senderID);
        const name = userInfo[senderID]?.name || 'Thành viên';

        // Cộng 10 điểm
        if (!db.scores[threadID]) db.scores[threadID] = {};
        if (!db.scores[threadID][senderID]) db.scores[threadID][senderID] = { name, points: 0 };
        db.scores[threadID][senderID].points += 10;
        db.scores[threadID][senderID].name = name;
        saveDB();

        return api.sendMessage(
          `🎉 Chính xác! Chúc mừng ${name} trả lời đúng "${currentQuiz.a}" (+10 điểm)!`,
          threadID,
          event.messageID
        );
      }
    }

    // --- /random (Chọn ngẫu nhiên 1 thành viên trong nhóm) ---
    if (msgLower === '/random') {
      const threadInfo = await api.getThreadInfo(threadID);
      const memberIDs = threadInfo.participantIDs;
      const randomID = memberIDs[Math.floor(Math.random() * memberIDs.length)];
      const userInfo = await api.getUserInfo(randomID);
      const luckyName = userInfo[randomID]?.name || 'Bạn may mắn';

      return api.sendMessage(`🎲 Người may mắn được chọn là: ${luckyName}!`, threadID);
    }

    // --- /rank (Bảng xếp hạng điểm) ---
    if (msgLower === '/rank') {
      const groupScores = db.scores[threadID];
      if (!groupScores || Object.keys(groupScores).length === 0) {
        return api.sendMessage('Chưa có ai có điểm cả! Gõ /game để chơi ngay nào 🏆', threadID);
      }
      const sorted = Object.values(groupScores)
        .sort((a, b) => b.points - a.points)
        .slice(0, 10);

      let text = '🏆 BẢNG XẾP HẠNG NHÓM 🏆\n';
      sorted.forEach((u, i) => {
        text += `${i + 1}. ${u.name}: ${u.points} điểm\n`;
      });
      return api.sendMessage(text, threadID);
    }

    // --- /thongbao <nội dung> ---
    if (msgLower.startsWith('/thongbao ')) {
      const content = msg.slice(10).trim();
      if (!content) return;
      return api.sendMessage(`📢 THÔNG BÁO:\n${content}`, threadID);
    }

    // --- /setbd <ngày/tháng> (Lưu sinh nhật) ---
    if (msgLower.startsWith('/setbd ')) {
      const dateStr = msg.slice(7).trim();
      if (!/^\d{1,2}\/\d{1,2}$/.test(dateStr)) {
        return api.sendMessage('Nhập đúng định dạng ngày/tháng nha (ví dụ: /setbd 5/10)', threadID, event.messageID);
      }
      const userInfo = await api.getUserInfo(senderID);
      const name = userInfo[senderID]?.name || 'Thành viên';

      if (!db.birthdays[threadID]) db.birthdays[threadID] = {};
      db.birthdays[threadID][senderID] = { name, date: dateStr };
      saveDB();

      return api.sendMessage(`🎂 Đã lưu sinh nhật của ${name} vào ngày ${dateStr}!`, threadID, event.messageID);
    }
  });
});
