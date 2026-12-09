#!/usr/bin/env bash
# ============================================================================
# 八重山生き物図鑑 v0.4 — 一括デプロイスクリプト
# TTS・Gemini・Google Drive のシークレット登録 + Edge Functions 3本を一括デプロイ
#
# 使い方:
#   1. cp supabase/.env.example supabase/.env
#   2. supabase/.env に各キーを記入
#   3. supabase login
#   4. bash supabase/deploy.sh
#      （オプション: --write-config を付けると js/config.js の公開URLも自動更新）
# ============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
ENV_FILE="${SCRIPT_DIR}/.env"
WRITE_CONFIG=false

for arg in "$@"; do
  if [[ "$arg" == "--write-config" ]]; then
    WRITE_CONFIG=true
  fi
done

if ! command -v supabase >/dev/null 2>&1; then
  echo "エラー: Supabase CLI がインストールされていません。"
  echo "  npm install -g supabase  または  https://supabase.com/docs/guides/cli"
  exit 1
fi

if [[ ! -f "$ENV_FILE" ]]; then
  echo "エラー: supabase/.env が見つかりません。"
  echo "  cp supabase/.env.example supabase/.env"
  echo "を実行し、各シークレットキーを記入してから再実行してください。"
  exit 1
fi

set -a
# shellcheck source=/dev/null
source "$ENV_FILE"
set +a

if [[ -z "${SUPABASE_PROJECT_REF:-}" ]]; then
  echo "エラー: SUPABASE_PROJECT_REF が設定されていません。"
  exit 1
fi

echo "==> [1/4] Supabase Secrets を登録中（TTS / Gemini / Google Drive）..."
SECRET_ARGS=()
add_secret() {
  local key="$1"
  local val="${!key:-}"
  if [[ -n "$val" ]]; then
    SECRET_ARGS+=("${key}=${val}")
  fi
}

add_secret GOOGLE_CLOUD_TTS_API_KEY
add_secret GEMINI_API_KEY
add_secret GOOGLE_DRIVE_FOLDER_ID
add_secret GOOGLE_DRIVE_PUBLIC_VIEW
add_secret GOOGLE_OAUTH_CLIENT_ID
add_secret GOOGLE_OAUTH_CLIENT_SECRET
add_secret GOOGLE_OAUTH_REFRESH_TOKEN
add_secret GOOGLE_SERVICE_ACCOUNT_JSON
add_secret GOOGLE_CSE_API_KEY
add_secret GOOGLE_CSE_CX

if [[ ${#SECRET_ARGS[@]} -gt 0 ]]; then
  supabase secrets set --project-ref "$SUPABASE_PROJECT_REF" "${SECRET_ARGS[@]}"
  echo "    ${#SECRET_ARGS[@]} 件のシークレットを登録しました。"
else
  echo "    警告: 登録対象のシークレットが空です。supabase/.env を確認してください。"
fi

echo "==> [2/5] Edge Function 'tts'（Google Cloud TTS）をデプロイ中..."
supabase functions deploy tts --project-ref "$SUPABASE_PROJECT_REF" --no-verify-jwt

echo "==> [3/5] Edge Function 'ai-autofill'（Gemini AI）をデプロイ中..."
supabase functions deploy ai-autofill --project-ref "$SUPABASE_PROJECT_REF" --no-verify-jwt

echo "==> [4/5] Edge Function 'drive-upload'（Google Drive 保存）をデプロイ中..."
supabase functions deploy drive-upload --project-ref "$SUPABASE_PROJECT_REF" --no-verify-jwt

echo "==> [5/6] Edge Function 'image-search'（Google イメージ検索）をデプロイ中..."
supabase functions deploy image-search --project-ref "$SUPABASE_PROJECT_REF" --no-verify-jwt

echo "==> [6/6] Edge Function 'public-catalog'（閲覧者モード用・読み取り専用公開API）をデプロイ中..."
supabase functions deploy public-catalog --project-ref "$SUPABASE_PROJECT_REF" --no-verify-jwt

BASE_URL="https://${SUPABASE_PROJECT_REF}.supabase.co"
DRIVE_FOLDER="${GOOGLE_DRIVE_FOLDER_ID:-}"

if [[ "$WRITE_CONFIG" == "true" ]]; then
  cat > "${PROJECT_ROOT}/js/config.js" <<EOF
/**
 * 八重山生き物図鑑 v6.1 — フロントエンド公開設定（deploy.sh により生成）
 * ※ 秘密鍵は含みません。TTS・Gemini・Google Drive・画像検索の秘密鍵はすべて Supabase Secrets で管理されます。
 */
window.YAEYAMA_ENV_CONFIG = {
  supabaseUrl: '',
  supabaseAnonKey: '',
  supabaseBucket: 'yaeyama-media',

  // 閲覧者モード用・読み取り専用公開カタログAPI（キー不要・書き込み不可）
  publicCatalogUrl: '${BASE_URL}/functions/v1/public-catalog',

  // Edge Functions / GAS URL（管理者の端末設定でのみ指定）
  ttsProxyUrl: '',
  aiEndpointUrl: '',
  driveUploadUrl: '',
  imageSearchUrl: '',

  // メディア保存先（現行: Google Drive / 将来: Supabase Storage）
  mediaProvider: 'google_drive',
  driveFolderId: '',

  // 音声再生デフォルト設定
  ttsEngine: 'google-cloud-tts',
  ttsRate: '1.0'
};
EOF
  echo ""
  echo "==> js/config.js の公開URLを自動更新しました。"
fi

echo ""
echo "デプロイ完了！"
echo "  Supabase URL:       ${BASE_URL}"
echo "  Public Catalog API: ${BASE_URL}/functions/v1/public-catalog"
echo "  TTS Endpoint:       ${BASE_URL}/functions/v1/tts"
echo "  AI Endpoint:        ${BASE_URL}/functions/v1/ai-autofill"
echo "  Drive Upload URL:   ${BASE_URL}/functions/v1/drive-upload"
echo "  Image Search URL:   ${BASE_URL}/functions/v1/image-search"
