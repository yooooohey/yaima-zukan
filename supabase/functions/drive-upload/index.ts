// Supabase Edge Function: drive-upload
// 写真・動画をサーバー側シークレットのみで Google ドライブ（八重山図鑑/）へ安全にアップロードする
//
// 認証方式（いずれか一方を Supabase Secrets に設定）:
//   方式A（個人マイドライブ推奨・自動更新）:
//     GOOGLE_OAUTH_CLIENT_ID
//     GOOGLE_OAUTH_CLIENT_SECRET
//     GOOGLE_OAUTH_REFRESH_TOKEN
//   方式B（Google共有ドライブ / サービスアカウント）:
//     GOOGLE_SERVICE_ACCOUNT_JSON  (サービスアカウントJSON文字列)
//
// 共通 Secrets:
//   GOOGLE_DRIVE_FOLDER_ID=<YOUR_GOOGLE_DRIVE_FOLDER_ID>
//   GOOGLE_DRIVE_PUBLIC_VIEW=true  (true の場合、図鑑アプリから直接表示できるようリンク閲覧権限を付与)

import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const b64 = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

async function getAccessTokenFromRefreshToken(): Promise<string> {
  const clientId = Deno.env.get('GOOGLE_OAUTH_CLIENT_ID');
  const clientSecret = Deno.env.get('GOOGLE_OAUTH_CLIENT_SECRET');
  const refreshToken = Deno.env.get('GOOGLE_OAUTH_REFRESH_TOKEN');
  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error('OAuth Refresh Token シークレットが不足しています');
  }

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token'
    })
  });

  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`OAuth token exchange failed (${res.status}): ${detail}`);
  }
  const data = await res.json();
  if (!data.access_token) throw new Error('access_token が返却されませんでした');
  return data.access_token;
}

async function getAccessTokenFromServiceAccount(saJson: string): Promise<string> {
  const sa = JSON.parse(saJson);
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/drive.file',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600
    })
  );
  const signingInput = `${header}.${claim}`;
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToArrayBuffer(sa.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    new TextEncoder().encode(signingInput)
  );
  const assertion = `${signingInput}.${base64UrlEncode(new Uint8Array(signature))}`;

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion
    })
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`Service Account token exchange failed (${res.status}): ${detail}`);
  }
  const data = await res.json();
  return data.access_token;
}

async function getGoogleAccessToken(): Promise<string> {
  const refreshToken = Deno.env.get('GOOGLE_OAUTH_REFRESH_TOKEN');
  if (refreshToken) {
    return await getAccessTokenFromRefreshToken();
  }
  const saJson = Deno.env.get('GOOGLE_SERVICE_ACCOUNT_JSON');
  if (saJson) {
    return await getAccessTokenFromServiceAccount(saJson);
  }
  throw new Error(
    'Google Drive 認証シークレット（GOOGLE_OAUTH_REFRESH_TOKEN または GOOGLE_SERVICE_ACCOUNT_JSON）が未設定です'
  );
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
    });
  }

  try {
    const contentType = req.headers.get('content-type') || '';
    let fileBytes: Uint8Array;
    let mimeType = 'image/jpeg';
    let origName = 'image.jpg';
    let requestedFolderId = '';

    if (contentType.includes('application/json')) {
      const payload = await req.json();
      const imageUrl = String(payload?.imageUrl || '').trim();
      if (!imageUrl || !/^https?:\/\//i.test(imageUrl)) {
        return new Response(JSON.stringify({ error: '有効な imageUrl が必要です' }), {
          status: 400,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
        });
      }
      requestedFolderId = String(payload?.folderId || '').trim();
      origName = String(payload?.fileName || 'web_image.jpg').trim();

      const imgRes = await fetch(imageUrl);
      if (!imgRes.ok) {
        return new Response(JSON.stringify({ error: `画像取得エラー (${imgRes.status})` }), {
          status: 502,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
        });
      }
      mimeType = imgRes.headers.get('content-type')?.split(';')[0] || 'image/jpeg';
      fileBytes = new Uint8Array(await imgRes.arrayBuffer());
    } else {
      const formData = await req.formData();
      const file = formData.get('file');
      if (!(file instanceof File)) {
        return new Response(JSON.stringify({ error: 'file フィールドが必要です' }), {
          status: 400,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
        });
      }
      requestedFolderId = String(formData.get('folderId') || '').trim();
      mimeType = file.type || 'application/octet-stream';
      origName = file.name;
      fileBytes = new Uint8Array(await file.arrayBuffer());
    }

    const folderId =
      requestedFolderId ||
      Deno.env.get('GOOGLE_DRIVE_FOLDER_ID') ||
      '';
    if (!folderId) {
      return new Response(JSON.stringify({ error: 'GOOGLE_DRIVE_FOLDER_ID が設定されていません。' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    const accessToken = await getGoogleAccessToken();
    const safeName = origName.replace(/[^\w.\-\u3040-\u30ff\u4e00-\u9fff]/g, '_');
    const fileName = `yaeyama_${Date.now()}_${safeName}`;

    // Build multipart/related body for Google Drive API v3
    const boundary = `yaeyama_boundary_${crypto.randomUUID().replace(/-/g, '')}`;
    const metadataJson = JSON.stringify({
      name: fileName,
      parents: [folderId]
    });

    const enc = new TextEncoder();
    const part1 = enc.encode(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadataJson}\r\n` +
      `--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`
    );
    const part3 = enc.encode(`\r\n--${boundary}--`);

    const body = new Uint8Array(part1.length + fileBytes.length + part3.length);
    body.set(part1, 0);
    body.set(fileBytes, part1.length);
    body.set(part3, part1.length + fileBytes.length);

    const uploadRes = await fetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,mimeType,webViewLink,thumbnailLink',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': `multipart/related; boundary=${boundary}`
        },
        body
      }
    );

    if (!uploadRes.ok) {
      const detail = await uploadRes.text();
      return new Response(
        JSON.stringify({ error: `Google Drive upload error (${uploadRes.status})`, detail }),
        { status: 502, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } }
      );
    }

    const uploaded = await uploadRes.json();

    // Optional: make file readable by link so PWA <img> / <iframe> can display it directly
    if ((Deno.env.get('GOOGLE_DRIVE_PUBLIC_VIEW') || 'true').toLowerCase() === 'true') {
      await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(uploaded.id)}/permissions?supportsAllDrives=true`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ role: 'reader', type: 'anyone' })
        }
      );
    }

    const isVideo = mimeType.startsWith('video/');
    const mediaUrl = isVideo
      ? `https://drive.google.com/file/d/${uploaded.id}/preview`
      : `https://drive.google.com/thumbnail?id=${uploaded.id}&sz=w1200`;

    return new Response(
      JSON.stringify({
        ok: true,
        provider: 'google_drive',
        providerFileId: uploaded.id,
        name: uploaded.name,
        mimeType,
        mediaType: isVideo ? 'video' : 'image',
        url: mediaUrl,
        webViewLink: uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`
      }),
      { status: 200, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } }
    );
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
    });
  }
});
