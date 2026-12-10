# 八重山生き物図鑑

沖縄県八重山諸島の海の生き物・動物・昆虫・植物・鳥を分類・検索・観察記録できるシンプルな PWA 図鑑アプリです。

## 主な機能
- **種類タブ（海の生き物 / 動物 / 昆虫 / 植物 / 鳥）**：PC は上部タブ、スマホ（幅 640px 以下）は画面下部に固定表示
- **海の生き物 8分類 & 一般的な分類**（魚類・哺乳類・爬虫類・甲殻類・軟体動物・棘皮動物・刺胞動物・海藻・海草 ＋ ぼうずコンニャク風の一般的な分類フィルタ・自由入力対応）
- **6段階の生物学的グループ検索**（界・門・綱・目・科・属）
- **外国語名のタップ音声再生**（Google Cloud TTS / Web Speech API）
- **ライトモード / ダークモード切替 & 文字の大きさ設定（小・中・大）**（ハンバーガーメニュー内）
- **CSV / Googleスプレッドシート一括取込 & CSVエクスポート**（CSV/TSVファイル選択・GoogleスプレッドシートURL読込・コピー＆貼り付けに対応、プレビュー付き追加/更新/全置換・テンプレートDL可）
- **一般公開（閲覧専用モード）× 開発者モード分離**
  - 一般の訪問者はログイン不要でそのまま図鑑を閲覧でき、アカウント登録でお気に入りフォルダも利用できます（登録・編集ボタンや接続設定は非表示）。
  - 開発者アカウント（`yooooohey@gmail.com`）でログインするか、手元の設定 JSON（`yaeyama-admin-config.json`）をブラウザから読み込むことで、開発者モード（登録・撮影から自動入力・編集・Supabase DB 自動同期・Google ドライブ保存）が有効になります。

## セキュリティ設計（GitHub 公開時の秘匿）
このリポジトリおよび公開サイトには、**Supabase URL / Anon Key / Google ドライブフォルダ ID / GAS アップロード URL / 各種 API キーを一切含めていません**（`js/config.js` は空欄）。

- **開発者端末での初回設定**：
  1. 公開サイト（GitHub Pages 等）を開き、開発者アカウント（`yooooohey@gmail.com`）でログイン（次回から自動ログイン＋開発者モード有効）
  2. DB同期やGoogleドライブ保存を行う場合は、右上の設定メニュー→「開発者モード」→ **「開発者設定JSONを読み込む」** から、手元で保管している `yaeyama-admin-config.json` を選択
  3. 設定はその端末のブラウザ内（`localStorage`）にのみ保存され、次回以降も自動で開発者モードとして接続されます
- **公開図鑑の更新**：
  - 開発者モードで生き物を追加・編集した後、Supabase DB に自動同期されるほか、メニューの **「公開用catalog.json出力」** から `catalog.json` を書き出すこともできます。

## ディレクトリ構成
- `index.html`, `css/styles.css`, `js/{config,icons,data,services,app}.js`, `manifest.webmanifest`, `sw.js` — PWA フロントエンド
- `data/catalog.json` — 一般公開用の図鑑データ（接続情報や秘密鍵を含まない）
- `gas/DriveUpload.gs` — Google ドライブ保存用 Google Apps Script テンプレート
- `supabase/schema.sql`, `supabase/functions/` — Supabase DB スキーマおよび Edge Functions（`tts`, `ai-autofill`, `drive-upload`, `image-search`）
