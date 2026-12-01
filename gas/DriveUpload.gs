/**
 * ============================================================================
 * 八重山生き物図鑑 v0.8 — Google Apps Script (GAS) Googleドライブ保存Webアプリ
 * ============================================================================
 * 【デプロイ手順（約3分）】
 * 1. https://script.google.com/ を開き「新しいプロジェクト」を作成
 * 2. 既存のコードをすべて削除し、このファイルの中身をそのまま貼り付けて保存
 * 3. 右上の「デプロイ」→「新しいデプロイ」をクリック
 * 4. 種類の選択（歯車アイコン）→「ウェブアプリ」を選択
 *    - 説明: 八重山図鑑ドライブ保存
 *    - 次のユーザーとして実行: 「自分」
 *    - アクセスできるユーザー: 「全員」
 * 5. 「デプロイ」→ 権限を承認 → 表示された「ウェブアプリ URL（https://script.google.com/macros/s/.../exec）」をコピー
 * 6. 八重山生き物図鑑アプリの設定（ハンバーガーメニュー ☰）→「Google Drive アップロード URL（GAS）」へ貼り付けて「保存」＆「Drive接続テスト」
 */

const DEFAULT_FOLDER_ID = ''; // ご自身のGoogleドライブフォルダIDを設定（アプリ設定からも上書き可）

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  try {
    const folder = DriveApp.getFolderById(DEFAULT_FOLDER_ID);
    return jsonResponse({
      ok: true,
      app: '八重山生き物図鑑 Google Drive Uploader',
      folderId: DEFAULT_FOLDER_ID,
      folderName: folder.getName()
    });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err) });
  }
}

function doPost(e) {
  try {
    const raw = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    const payload = JSON.parse(raw);
    const action = payload.action || 'uploadBase64';
    const folderId = String(payload.folderId || DEFAULT_FOLDER_ID).trim() || DEFAULT_FOLDER_ID;
    const folder = DriveApp.getFolderById(folderId);

    // 1. 接続テスト
    if (action === 'ping') {
      return jsonResponse({
        ok: true,
        folderId: folder.getId(),
        folderName: folder.getName(),
        message: 'Googleドライブ（' + folder.getName() + '）へ正常に接続できました'
      });
    }

    // 2. 端末からの写真・動画アップロード（Base64）
    if (action === 'uploadBase64') {
      const base64Data = String(payload.base64Data || '');
      if (!base64Data) {
        return jsonResponse({ ok: false, error: 'base64Data が空です' });
      }
      const mimeType = String(payload.mimeType || 'image/jpeg');
      const safeName = sanitizeFileName(payload.fileName || 'yaeyama_media.jpg');
      const fileName = 'yaeyama_' + Date.now() + '_' + safeName;
      const bytes = Utilities.base64Decode(base64Data);
      const blob = Utilities.newBlob(bytes, mimeType, fileName);
      const created = folder.createFile(blob);
      return buildSuccessFileResponse(created, mimeType);
    }

    // 3. Google イメージ検索等で選択した画像URLをドライブへ恒久保存
    if (action === 'importUrl') {
      const imageUrl = String(payload.imageUrl || '').trim();
      if (!/^https?:\/\//i.test(imageUrl)) {
        return jsonResponse({ ok: false, error: '有効な imageUrl が必要です' });
      }
      const res = UrlFetchApp.fetch(imageUrl, {
        muteHttpExceptions: true,
        followRedirects: true,
        headers: { 'User-Agent': 'YaeyamaZukan/0.8' }
      });
      const code = res.getResponseCode();
      if (code < 200 || code >= 300) {
        return jsonResponse({ ok: false, error: '画像URLの取得に失敗しました (HTTP ' + code + ')' });
      }
      const blob = res.getBlob();
      const mimeType = blob.getContentType() || 'image/jpeg';
      const safeName = sanitizeFileName(payload.fileName || 'yaeyama_web.jpg');
      blob.setName('yaeyama_' + Date.now() + '_' + safeName);
      const created = folder.createFile(blob);
      return buildSuccessFileResponse(created, mimeType);
    }

    return jsonResponse({ ok: false, error: '未対応の action です: ' + action });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err) });
  }
}

function sanitizeFileName(name) {
  return String(name).replace(/[^\w.\-\u3040-\u30ff\u4e00-\u9fff]/g, '_');
}

function buildSuccessFileResponse(file, mimeType) {
  const fileId = file.getId();
  const isVideo = String(mimeType).indexOf('video/') === 0;
  const mediaUrl = isVideo
    ? 'https://drive.google.com/file/d/' + fileId + '/preview'
    : 'https://drive.google.com/thumbnail?id=' + fileId + '&sz=w1200';

  return jsonResponse({
    ok: true,
    provider: 'google_drive',
    providerFileId: fileId,
    name: file.getName(),
    mimeType: mimeType,
    mediaType: isVideo ? 'video' : 'image',
    url: mediaUrl,
    webViewLink: file.getUrl()
  });
}
