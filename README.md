# 聽力卡句筆記本

搭配 ListenLeap 精聽使用的英文聽力筆記：只記聽不懂的句子和卡住的原因，間隔複習、弱點分析，兩個人共用一本、互相看得到。

## 功能
- **記一句**：原句、卡住原因（生字片語／連音弱讀／語速太快／組不起來／口音）、中文、自己造句、出處與時間點
- **AI 補完**：自動填中文、標連音弱讀、給情境例句（經 Cloudflare Worker 呼叫 Claude）
- **今日複習**：1 → 3 → 7 → 14 → 30 → 60 天間隔；看中文說英文、聽音辨句、看英文說意思
- **弱點分析**：最近 30 天最常卡住的原因、連續天數、14 天活動
- **兩人共用**：上排點名字看對方的筆記，可「加到我的卡片」；只能改自己的
- **同步與離線**：Firebase Firestore，手機電腦同一份，離線也能記
- **像 App**：可「加到主畫面」（PWA）

## 架構
| 部分 | 服務 |
|---|---|
| 網頁 | GitHub Pages |
| 資料、登入 | Firebase Firestore + Google 登入 |
| 朗讀 | 瀏覽器內建語音（Web Speech API） |
| AI | Cloudflare Worker → Anthropic API |

## 設定步驟
1. **Firebase**：建立專案 → 新增網頁應用程式（設定貼進 `config.js`）→ Authentication 啟用 Google → 建立 Firestore（asia-east1）→ 規則貼上 `firestore.rules`（把兩個 Email 改成你們的）→ Authentication「授權網域」加入 `你的帳號.github.io`。
2. **GitHub Pages**：repo → Settings → Pages → Source 選 `Deploy from a branch`，Branch 選 `main` / `(root)`。
3. **AI（選用）**：Cloudflare → Workers & Pages → 建立 Worker → 貼上 `worker/worker.js` → 設定 Worker 檔頭註解裡的變數 → 把 Worker 網址填進 `config.js` 的 `WORKER_URL`。

`config.js` 裡的 Firebase 設定不是密碼；資料安全由 Firestore 規則把關。Email 名單只放在 Firebase 規則和 Cloudflare 變數裡，不在這個 repo。
