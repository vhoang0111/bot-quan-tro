const ADMIN_IDS = ['100069280790615'];
const express = require('express');
const fs = require('fs');
const ws3fca = require('ws3-fca');
const login = typeof ws3fca === 'function' ? ws3fca : (ws3fca.login || ws3fca.default);

// 1. Web server giữ bot online 24/7 trên Render
const app = express();
const PORT = process.env.PORT || 3000;
app.get('/', (req, res) => res.send('Bot Quản Lý Box Chat đang online 24/7!'));
app.listen(PORT, () => console.log(`Web server chạy tại port ${PORT}`));

// 2. Quản lý dữ liệu lưu vào data.json
const DATA_FILE = 'data.json';
let db = {
  users: {},
  lastDay: ''
};

if (fs.existsSync(DATA_FILE)) {
  try {
    db = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    if (!db.users) db.users = {};
  } catch (e) {
    console.error('Lỗi đọc data.json, tạo mới:', e);
  }
}

function saveDB() {
  fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2));
}

function getVNDateString() {
  const vnTime = new Date(Date.now() + 7 * 60 * 60 * 1000);
  return vnTime.toISOString().slice(0, 10);
}

if (!db.lastDay) {
  db.lastDay = getVNDateString();
  saveDB();
}

function ensureUser(threadID, uid, name = 'Thành viên') {
  if (!db.users[threadID]) db.users[threadID] = {};
  if (!db.users[threadID][uid]) {
    db.users[threadID][uid] = {
      name,
      customName: false,
      money: 0,
      lastDaily: 0,
      msgToday: 0,
      msgTotal: 0
    };
  } else if (!db.users[threadID][uid].customName && name && !name.startsWith('User_') && name !== 'Thành viên') {
    db.users[threadID][uid].name = name;
  }
  return db.users[threadID][uid];
}

// Cache tên user (ưu tiên tên tự đặt -> callback ws3-fca -> 4 số cuối UID)
const nameCache = new Map();

function callGetThreadInfo(api, threadID) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 2000);
    try {
      api.getThreadInfo(threadID, (err, info) => {
        clearTimeout(timer);
        resolve(err ? null : info);
      });
    } catch {
      clearTimeout(timer);
      resolve(null);
    }
  });
}

function callGetUserInfo(api, uid) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 2000);
    try {
      api.getUserInfo(uid, (err, info) => {
        clearTimeout(timer);
        resolve(err ? null : info);
      });
    } catch {
      clearTimeout(timer);
      resolve(null);
    }
  });
}

async function getUserName(api, uid, threadID = null) {
  if (threadID && db.users[threadID]?.[uid]?.customName) {
    return db.users[threadID][uid].name;
  }
  if (nameCache.has(uid)) return nameCache.get(uid);

  if (threadID) {
    const threadInfo = await callGetThreadInfo(api, threadID);
    if (threadInfo) {
      if (threadInfo.nicknames && threadInfo.nicknames[uid]) {
        nameCache.set(uid, threadInfo.nicknames[uid]);
        return threadInfo.nicknames[uid];
      }
      if (Array.isArray(threadInfo.userInfo)) {
        for (const u of threadInfo.userInfo) {
          if (u.id && u.name) nameCache.set(u.id, u.name);
        }
        if (nameCache.has(uid)) return nameCache.get(uid);
      }
    }
  }

  const userInfo = await callGetUserInfo(api, uid);
  const name = userInfo?.[uid]?.name;
  if (name && name !== 'Thành viên') {
    nameCache.set(uid, name);
    return name;
  }

  return `User_${String(uid).slice(-4)}`;
}

function normalizeText(str) {
  return str
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .trim();
}

const BAU_CUA_ITEMS = [
  { key: 'bau', name: 'Bầu', emoji: '🍐' },
  { key: 'cua', name: 'Cua', emoji: '🦀' },
  { key: 'tom', name: 'Tôm', emoji: '🦐' },
  { key: 'ca', name: 'Cá', emoji: '🐟' },
  { key: 'ga', name: 'Gà', emoji: '🐔' },
  { key: 'nai', name: 'Nai', emoji: '🦌' }
];

// 3. Đăng nhập Messenger
const appState = JSON.parse(fs.readFileSync('appstate.json', 'utf8'));

login({ appState }, (err, api) => {
  if (err) return console.error('Lỗi đăng nhập:', err);

  const botID = api.getCurrentUserID();
  api.setOptions({ listenEvents: true, selfListen: false });
  console.log('Bot Quản Lý Box Chat đã sẵn sàng! Bot ID:', botID);

  // Tự động kiểm tra 0h00 ngày mới (giờ VN)
  setInterval(() => {
    const today = getVNDateString();
    if (today !== db.lastDay) {
      const oldDay = db.lastDay;
      db.lastDay = today;

      for (const [threadID, members] of Object.entries(db.users)) {
        const activeMembers = Object.values(members)
          .filter(u => u.msgToday > 0)
          .sort((a, b) => b.msgToday - a.msgToday);

        let report = `🌙 BƯỚC SANG NGÀY MỚI (${today}) 🌅\n`;
        if (activeMembers.length > 0) {
          report += `📊 TỔNG KẾT TƯƠNG TÁC NGÀY ${oldDay}:\n`;
          activeMembers.slice(0, 10).forEach((u, idx) => {
            report += `${idx + 1}. ${u.name}: ${u.msgToday} tin nhắn\n`;
          });
        } else {
          report += `Hôm qua (${oldDay}) box hơi im ắng, chưa có ai nhắn tin.\n`;
        }
        report += `\n✨ Đã reset bộ đếm tin nhắn ngày mới! Chúc cả box ngày mới vui vẻ!`;

        api.sendMessage(report, threadID);

        for (const uid of Object.keys(members)) {
          members[uid].msgToday = 0;
        }
      }
      saveDB();
    }
  }, 30 * 1000);

  // 4. Lắng nghe sự kiện & tin nhắn
  api.listenMqtt(async (err, event) => {
    if (err) return console.error('Lỗi listenMqtt:', err);
    console.log('NHẬN SỰ KIỆN:', event.type, '| Từ:', event.senderID, '| Nội dung:', event.body);

    const threadID = event.threadID;

    // --- CHÀO MỪNG THÀNH VIÊN MỚI VÀO BOX ---
    if (event.type === 'event' && event.logMessageType === 'log:subscribe') {
      const added = event.logMessageData?.addedParticipants || [];
      const names = [];
      for (const p of added) {
        if (p.userFbId === botID) {
          api.sendMessage('Xin chào cả nhà! Mình là Bot Quản Lý Box Chat. Gõ /help để xem danh sách lệnh nha 🤖', threadID);
          return;
        }
        const n = p.fullName || await getUserName(api, p.userFbId, threadID);
        ensureUser(threadID, p.userFbId, n);
        names.push(n);
      }
      saveDB();
      if (names.length > 0) {
        return api.sendMessage(
          `🎉 Chào mừng ${names.join(', ')} đã gia nhập box chat!\nChúc bạn chơi vui vẻ nhé — gõ /help để xem lệnh bot nha ✨`,
          threadID
        );
      }
      return;
    }

    // Chỉ xử lý tin nhắn văn bản
    if ((event.type !== 'message' && event.type !== 'message_reply') || !event.body) return;

    const senderID = event.senderID;
    if (senderID === botID) return;

    const msg = event.body.trim();
    const msgLower = msg.toLowerCase();
    const savedName = db.users[threadID]?.[senderID]?.customName ? db.users[threadID][senderID].name : null;
    const name = savedName || await getUserName(api, senderID, threadID);
    const user = ensureUser(threadID, senderID, name);

    // Cộng tin nhắn tương tác
    user.msgToday += 1;
    user.msgTotal += 1;
    saveDB();

    // --- TỰ ĐỘNG CHÀO LẠI KHI NÓI "hi" HOẶC CÓ TỪ "hi" TRONG CÂU ---
    if (/\bhi+\b/i.test(msgLower)) {
      return api.sendMessage(`Chào mẹ m ${name}`, threadID, event.messageID);
    }

    // --- /help ---
    if (msgLower === '/help') {
      const menu =
        '🤖 MENU BOT QUẢN LÝ BOX CHAT 🤖\n' +
        '• /setname <tên> : Đặt tên hiển thị của bạn\n' +
        '• /top : Top tương tác hôm nay\n' +
        '• /mytin : Xem số tin nhắn của bạn\n' +
        '• /diemdanh : Điểm danh mỗi 24h (+100 tiền)\n' +
        '• /tien : Xem số tiền hiện có\n' +
        '• /pay <tiền> (reply người nhận) : Chuyển tiền\n' +
        '• /baucua <con> <tiền> : Chơi Bầu Cua\n' +
        '• /taixiu <tai|xiu> <tiền> : Chơi Tài Xỉu\n' +
        '• /help : Xem danh sách lệnh';
      return api.sendMessage(menu, threadID, event.messageID);
    }

    // --- /setname <tên hiển thị> ---
    if (msgLower.startsWith('/setname ')) {
      const newName = msg.slice(9).trim();
      if (!newName || newName.length > 30) {
        return api.sendMessage('Nhập tên từ 1–30 ký tự nha! Ví dụ: /setname Hoàng', threadID, event.messageID);
      }
      user.name = newName;
      user.customName = true;
      nameCache.set(senderID, newName);
      saveDB();
      return api.sendMessage(`✅ Đã đổi tên hiển thị của bạn thành: ${newName}`, threadID, event.messageID);
    }

    // --- /top hoặc /tuongtac ---
    if (msgLower === '/top' || msgLower === '/tuongtac') {
      const members = db.users[threadID] || {};
      const sorted = Object.values(members)
        .filter(u => u.msgToday > 0)
        .sort((a, b) => b.msgToday - a.msgToday)
        .slice(0, 10);

      if (sorted.length === 0) {
        return api.sendMessage('Hôm nay chưa có dữ liệu tương tác nào!', threadID, event.messageID);
      }

      let text = `📊 TOP TƯƠNG TÁC NGÀY ${db.lastDay} 📊\n`;
      sorted.forEach((u, i) => {
        text += `${i + 1}. ${u.name}: ${u.msgToday} tin nhắn\n`;
      });
      return api.sendMessage(text, threadID);
    }

    // --- /mytin ---
    if (msgLower === '/mytin') {
      return api.sendMessage(
        `💬 ${name}:\n• Hôm nay: ${user.msgToday} tin nhắn\n• Tổng cộng: ${user.msgTotal} tin nhắn`,
        threadID,
        event.messageID
      );
    }

    // --- /tien ---
    if (msgLower === '/tien') {
      return api.sendMessage(`💰 ${name} hiện có: ${user.money} tiền`, threadID, event.messageID);
    }

    // --- /diemdanh ---
    if (msgLower === '/diemdanh') {
      const now = Date.now();
      const cooldown = 24 * 60 * 60 * 1000;
      const diff = now - (user.lastDaily || 0);

      if (diff < cooldown) {
        const remainMs = cooldown - diff;
        const hrs = Math.floor(remainMs / (60 * 60 * 1000));
        const mins = Math.floor((remainMs % (60 * 60 * 1000)) / (60 * 1000));
        return api.sendMessage(
          `⏳ Bạn đã điểm danh rồi! Quay lại sau ${hrs} giờ ${mins} phút nữa nhé.`,
          threadID,
          event.messageID
        );
      }

      user.money += 100;
      user.lastDaily = now;
      saveDB();
      return api.sendMessage(
        `✅ Điểm danh thành công! ${name} nhận được +100 tiền.\n💰 Số dư hiện tại: ${user.money} tiền`,
        threadID,
        event.messageID
      );
    }
    // --- /addmoney (chỉ Admin dùng được) ---
if (msgLower.startsWith('/addmoney')) {
  if (!ADMIN_IDS.includes(String(senderID))) {
    return api.sendMessage('⛔ Chỉ Admin mới dùng được lệnh này nha!', threadID, event.messageID);
  }

  const parts = msg.split(/\s+/);
  let targetID = senderID; // Mặc định cộng cho chính mình nếu không reply/tag
  let amount = NaN;

  if (event.type === 'message_reply' && event.messageReply) {
    targetID = event.messageReply.senderID;
    amount = parseInt(parts[1], 10);
  } else if (event.mentions && Object.keys(event.mentions).length > 0) {
    targetID = Object.keys(event.mentions)[0];
    amount = parseInt(parts[parts.length - 1], 10);
  } else if (parts.length >= 3) {
    targetID = parts[1];
    amount = parseInt(parts[2], 10);
  } else if (parts.length === 2) {
    amount = parseInt(parts[1], 10);
  }

  if (isNaN(amount) || amount === 0) {
    return api.sendMessage(
      '💰 Cách dùng:\n• /addmoney <số tiền> : Cộng cho chính bạn\n• Reply người nhận rồi gõ /addmoney <số tiền>\n• Dùng số âm để trừ tiền (vd: /addmoney -500)',
      threadID,
      event.messageID
    );
  }

  const targetName = await getUserName(api, targetID, threadID);
  const targetUser = ensureUser(threadID, targetID, targetName);
  targetUser.money += amount;
  saveDB();

  return api.sendMessage(
    `✅ Admin đã ${amount >= 0 ? 'cộng' : 'trừ'} ${Math.abs(amount)} tiền cho ${targetName}!\n💰 Số dư hiện tại: ${targetUser.money} tiền`,
    threadID,
    event.messageID
  );
}
    // --- /pay ---
    if (msgLower.startsWith('/pay')) {
      const parts = msg.split(/\s+/);
      let targetID = null;
      let amount = NaN;

      if (event.type === 'message_reply' && event.messageReply) {
        targetID = event.messageReply.senderID;
        amount = parseInt(parts[1], 10);
      } else if (event.mentions && Object.keys(event.mentions).length > 0) {
        targetID = Object.keys(event.mentions)[0];
        amount = parseInt(parts[parts.length - 1], 10);
      } else if (parts.length >= 3) {
        targetID = parts[1];
        amount = parseInt(parts[2], 10);
      }

      if (!targetID || isNaN(amount) || amount <= 0) {
        return api.sendMessage(
          '💸 Cách chuyển tiền:\n• Reply tin nhắn người nhận rồi gõ: /pay <số tiền>\n• Hoặc gõ: /pay <UID> <số tiền>',
          threadID,
          event.messageID
        );
      }
      if (targetID === senderID) {
        return api.sendMessage('Không thể tự chuyển tiền cho chính mình nha 😅', threadID, event.messageID);
      }
      if (user.money < amount) {
        return api.sendMessage(`Bạn chỉ có ${user.money} tiền, không đủ để chuyển ${amount} tiền!`, threadID, event.messageID);
      }

      const targetName = await getUserName(api, targetID, threadID);
      const targetUser = ensureUser(threadID, targetID, targetName);

      user.money -= amount;
      targetUser.money += amount;
      saveDB();

      return api.sendMessage(
        `💸 Chuyển tiền thành công!\n${name} ➡️ ${targetName}: ${amount} tiền\n💰 Số dư của bạn: ${user.money} tiền`,
        threadID,
        event.messageID
      );
    }

    // --- /baucua ---
    if (msgLower.startsWith('/baucua')) {
      const parts = msgLower.split(/\s+/);
      if (parts.length < 3) {
        return api.sendMessage(
          '🎲 Cách chơi: /baucua <con> <số tiền>\nVí dụ: /baucua cua 50\nCác con: bau, cua, tom, ca, ga, nai',
          threadID,
          event.messageID
        );
      }

      const choiceKey = normalizeText(parts[1]);
      const chosen = BAU_CUA_ITEMS.find(item => item.key === choiceKey);
      const bet = parseInt(parts[2], 10);

      if (!chosen) {
        return api.sendMessage('Chỉ được chọn 1 trong 6 con: bau, cua, tom, ca, ga, nai!', threadID, event.messageID);
      }
      if (isNaN(bet) || bet <= 0) {
        return api.sendMessage('Số tiền cược phải lớn hơn 0 nha!', threadID, event.messageID);
      }
      if (user.money < bet) {
        return api.sendMessage(`Bạn chỉ có ${user.money} tiền, không đủ cược ${bet}! (Gõ /diemdanh để nhận 100 tiền)`, threadID, event.messageID);
      }

      const roll = [
        BAU_CUA_ITEMS[Math.floor(Math.random() * 6)],
        BAU_CUA_ITEMS[Math.floor(Math.random() * 6)],
        BAU_CUA_ITEMS[Math.floor(Math.random() * 6)]
      ];
      const matches = roll.filter(i => i.key === chosen.key).length;
      const rollText = roll.map(i => `${i.emoji} ${i.name}`).join(' | ');

      let out = `🎲 KẾT QUẢ BẦU CUA 🎲\n[ ${rollText} ]\n\n`;
      if (matches > 0) {
        const win = bet * matches;
        user.money += win;
        out += `🎉 ${name} chọn ${chosen.emoji} ${chosen.name} — về ${matches} con!\n✅ Thắng: +${win} tiền (Số dư: ${user.money})`;
      } else {
        user.money -= bet;
        out += `🥲 ${name} chọn ${chosen.emoji} ${chosen.name} — trật rồi!\n❌ Thua: -${bet} tiền (Số dư: ${user.money})`;
      }
      saveDB();
      return api.sendMessage(out, threadID, event.messageID);
    }

    // --- /taixiu ---
    if (msgLower.startsWith('/taixiu')) {
      const parts = msgLower.split(/\s+/);
      if (parts.length < 3) {
        return api.sendMessage(
          '🎲 Cách chơi: /taixiu <tai|xiu> <số tiền>\nVí dụ: /taixiu tai 50',
          threadID,
          event.messageID
        );
      }

      const choice = normalizeText(parts[1]);
      const bet = parseInt(parts[2], 10);

      if (choice !== 'tai' && choice !== 'xiu') {
        return api.sendMessage('Chỉ được chọn "tai" hoặc "xiu" nha!', threadID, event.messageID);
      }
      if (isNaN(bet) || bet <= 0) {
        return api.sendMessage('Số tiền cược phải lớn hơn 0 nha!', threadID, event.messageID);
      }
      if (user.money < bet) {
        return api.sendMessage(`Bạn chỉ có ${user.money} tiền, không đủ cược ${bet}! (Gõ /diemdanh để nhận 100 tiền)`, threadID, event.messageID);
      }

      const d1 = Math.floor(Math.random() * 6) + 1;
      const d2 = Math.floor(Math.random() * 6) + 1;
      const d3 = Math.floor(Math.random() * 6) + 1;
      const total = d1 + d2 + d3;
      const isTriple = (d1 === d2 && d2 === d3);

      let result = isTriple ? 'bao' : (total >= 11 ? 'tai' : 'xiu');
      const resultLabel = isTriple ? 'BÃO (3 mặt giống nhau - nhà cái ăn)' : (result === 'tai' ? 'TÀI' : 'XỈU');
      let out = `🎲 KẾT QUẢ TÀI XỈU 🎲\nXúc xắc: [ ${d1} - ${d2} - ${d3} ] = ${total} (${resultLabel})\n\n`;

      if (choice === result) {
        user.money += bet;
        out += `🎉 ${name} đoán đúng ${result === 'tai' ? 'TÀI' : 'XỈU'}!\n✅ Thắng: +${bet} tiền (Số dư: ${user.money})`;
      } else {
        user.money -= bet;
        out += `🥲 ${name} thua mất ${bet} tiền rồi!\n💰 Số dư hiện tại: ${user.money}`;
      }
      saveDB();
      return api.sendMessage(out, threadID, event.messageID);
    }
  });
});
