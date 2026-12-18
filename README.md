# 簡單多人旅遊 Checklist

一個網站、一份共用清單。打開網站就能勾選或新增。等畫面顯示「已儲存」後，再把同一個連結傳給旅伴。對方讀到的是同一個資料庫裡已經存好的進度，之後雙方繼續使用同一份清單。

資料保存在 D1，關閉頁面、換手機或部署新版都不會因為這些操作重置；請保留同一個 D1 資料庫。有網站連結的人都能編輯。如果兩人同時勾選同一個品項，以最後寫入資料庫的狀態為準。每個部署只有一份清單。

## 我想改哪裡？

| 要改的內容 | 檔案 |
| --- | --- |
| 網頁標題、欄位、按鈕文字 | `src/index.js` 的第 7 段 |
| 網頁顏色、字型、按鈕位置 | `public/style.css` |
| 讀取、勾選、新增、複製連結 | `public/app.js` |
| 資料庫讀寫與輸入檢查 | `src/index.js` 的第 2～6 段 |
| 第一次部署時的預設項目 | `migrations/0001_checklist.sql` |
| 網站與資料庫設定 | `wrangler.jsonc` |
| GitHub 自動部署 | `.github/workflows/deploy.yml` |

已套用的 migration 不會重新執行。如果日後要透過程式新增一批品項，可以建立下一個 migration。平常新增一個品項，直接用網頁即可。

## Windows 本機預覽

把 ZIP 解壓縮到新資料夾，用 VS Code 開啟該資料夾。在 PowerShell 依序執行：

```powershell
npx.cmd wrangler@4 d1 migrations apply DB --local
npx.cmd wrangler@4 dev
```

終端機出現 Ready 後保持開啟，再逛 http://127.0.0.1:8787 。可以把網址貼到同一台電腦的無痕視窗測試同步。本機資料留在這個專案的 `.wrangler` 資料夾。

## 用 GitHub 部署給旅伴使用

1. 建立 Cloudflare D1 資料庫。Windows 可用：
   ```powershell
   npx.cmd wrangler@4 login
   npx.cmd wrangler@4 d1 create travel-checklist-simple
   ```
2. 把取得的 D1 ID 填入 `wrangler.jsonc` 的 `database_id`。
3. 把專案推到 GitHub，包含隱藏的 `.github` 資料夾。在 Repo 的 **Settings → Secrets and variables → Actions** 新增 `CLOUDFLARE_ACCOUNT_ID` 和 `CLOUDFLARE_API_TOKEN`。Token 使用 Cloudflare Workers 編輯和 D1 編輯權限，限定自己的帳號。
4. 執行 **Actions → Deploy checklist → Run workflow**。成功後從部署紀錄或 Cloudflare Workers 頁面取得公開網址。
5. 用部署後的網址勾選或新增，等到顯示「已儲存」再複製連結。線上 D1 和本機預覽各自儲存資料。

這個精簡版使用自己的資料表與預設項目，初次使用會從一份新的清單開始。GitHub 存放程式碼，Cloudflare Workers 執行網站及後端，D1 保存清單。部署後訪客不需要帳號。
