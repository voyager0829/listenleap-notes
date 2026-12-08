// Firebase 網頁設定：這不是密碼，公開放在 GitHub 上沒關係。
// 資料的安全靠 Firestore 規則（見 firestore.rules）。
export const firebaseConfig = {
  apiKey: "AIzaSyBkGg6Pk-GhOoOabljARVFIr55E5HxXzrA",
  authDomain: "listenleap-notes.firebaseapp.com",
  projectId: "listenleap-notes",
  storageBucket: "listenleap-notes.firebasestorage.app",
  messagingSenderId: "883660204405",
  appId: "1:883660204405:web:247ddc08802e9b900c8b3c"
};

// Cloudflare Worker 網址（AI 補完用）。部署好 worker/ 之後填進來，
// 例如 "https://listenleap-ai.你的帳號.workers.dev"。留空就會隱藏 AI 按鈕。
export const WORKER_URL = "";
