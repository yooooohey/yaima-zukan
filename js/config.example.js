/**
 * 八重山生き物図鑑 v0.4 — フロントエンド公開設定テンプレート
 * 公開可能なURL・Anon Keyのみ記入してください。
 * TTS・Gemini・Google Drive の秘密鍵はすべて supabase/.env -> Supabase Secrets で安全管理します。
 */
window.YAEYAMA_ENV_CONFIG = {
  // Supabase 公開接続情報
  supabaseUrl: '',       // 例: 'https://xxxxxxxxxxxx.supabase.co'
  supabaseAnonKey: '',   // 例: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...'
  supabaseBucket: 'yaeyama-media',

  // Edge Functions 公開URL（supabaseUrl を設定すると自動補完されますが個別指定も可）
  ttsProxyUrl: '',       // 例: 'https://xxxxxxxxxxxx.supabase.co/functions/v1/tts'
  aiEndpointUrl: '',     // 例: 'https://xxxxxxxxxxxx.supabase.co/functions/v1/ai-autofill'
  driveUploadUrl: '',    // 例: 'https://xxxxxxxxxxxx.supabase.co/functions/v1/drive-upload'
  imageSearchUrl: '',    // 例: 'https://xxxxxxxxxxxx.supabase.co/functions/v1/image-search'

  // メディア保存先（現行: Google Drive Edge Function経由 / 将来: Supabase Storage）
  mediaProvider: 'google_drive', // 'google_drive' | 'supabase'
  driveFolderId: '',             // 例: 'YOUR_GOOGLE_DRIVE_FOLDER_ID'

  // 音声再生設定（デフォルト: Google Cloud TTS）
  ttsEngine: 'google-cloud-tts', // 'google-cloud-tts' | 'web-speech' | 'off'
  ttsRate: '1.0'
};
