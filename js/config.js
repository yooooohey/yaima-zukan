/**
 * 八重山生き物図鑑 — 公開ビルド用デフォルト設定（URL・キー・フォルダIDはすべて空欄）
 *
 * GitHub / 公開サイト上には Supabase URL / Anon Key / Google ドライブフォルダ ID /
 * GAS アップロード URL を一切含めません。
 * 開発者端末では、開発者アカウント（yooooohey@gmail.com）でのログイン、または
 * ハンバーガーメニューの「開発者設定JSONを読み込む」から
 * 手元の yaeyama-admin-config.json を1回読み込むだけで自動接続されます。
 */
window.YAEYAMA_ENV_CONFIG = {
  supabaseUrl: '',
  supabaseAnonKey: '',
  supabaseBucket: 'yaeyama-media',

  // 閲覧者モード用・読み取り専用公開カタログAPI（キー不要・GETのみ／未デプロイ時は data/catalog.json へ自動フォールバック）
  publicCatalogUrl: 'https://dmruruiknxnszofjepqc.supabase.co/functions/v1/public-catalog',

  // ユーザーログイン・お気に入りフォルダ同期API（キー不要／未デプロイ時は端末内アカウントへ自動フォールバック）
  userAuthUrl: 'https://dmruruiknxnszofjepqc.supabase.co/functions/v1/user-auth',

  // Edge Functions / GAS URL（開発者の端末設定でのみ指定）
  ttsProxyUrl: '',
  aiEndpointUrl: '',
  driveUploadUrl: '',
  imageSearchUrl: '',

  // メディア保存先（現行: Google Drive / 将来: Supabase Storage）
  mediaProvider: 'google_drive',
  driveFolderId: '',

  // 音声再生デフォルト設定（公開閲覧時はブラウザ標準音声へ自動フォールバック）
  ttsEngine: 'google-cloud-tts',
  ttsRate: '1.0'
};
