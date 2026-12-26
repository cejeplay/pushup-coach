# 掌上壓教練 v1

離線 PWA。用家只撳三個掣：太輕鬆、啱啱好、太辛苦。
節奏、休息、下數、set 數全部由預設 program 決定。

## 原則
- 公仔同節奏 bar 同步：bar 由右邊行入，掂到中間線開始動作，兩秒落、兩秒推。
- 理想三 set，最多四 set；第四 set 只喺頭三 set 全部太輕鬆時出現，係過渡。
- 做到一半撳太辛苦，program 由節奏時間知道完成咗幾多下、第幾下做唔完。
- 原始紀錄完整保存喺電話（localStorage）；基準同建議由紀錄推算，算法可以更新後重播歷史。
- 備份係一段文字：匯出存低，恢復時貼返入嚟，先預覽後合併。
- 歷史紀錄可以刪除成次訓練，刪除後重新推算。

## 檔案
- `index.html` / `styles.css` / `app.js`：app 本體，冇外部依賴。
- `manifest.webmanifest` / `sw.js`：PWA 安裝同離線快取。
- `icon.svg` / `icon-512.png`：圖示。

## 安裝
需要經 HTTPS 開一次（例如 GitHub Pages / Cloudflare Pages），
喺 iPhone Safari 撳「加入主畫面」。之後飛行模式都開到，數據只存喺電話。
直接開 `index.html` 檔案都可以試流程，但離線安裝需要 HTTPS。
