// Supabase Edge Function: user-auth
// 名前＋パスワードログイン・初期登録（メールアドレス必須）・端末自動ログインセッション・お気に入りフォルダ同期
//
// サーバー側で Supabase が自動注入する SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY のみを使用し、
// フロントエンドへ秘密鍵や他ユーザーの個人情報（メール・パスワードハッシュ等）は一切返しません。

import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

const SESSION_DAYS = 180;
const PBKDF2_ITERATIONS = 100000;
const DEVELOPER_EMAILS = ['yooooohey@gmail.com'];

function isDeveloperEmail(email: unknown): boolean {
  const normalized = String(email || '').trim().toLowerCase();
  return Boolean(normalized && DEVELOPER_EMAILS.includes(normalized));
}

function jsonRes(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  });
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const out = new Uint8Array(Math.floor(clean.length / 2));
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

async function hashPassword(password: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    key,
    256
  );
  return `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${bytesToHex(salt)}$${bytesToHex(new Uint8Array(bits))}`;
}

async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = String(stored || '').split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') return false;
  const iterations = Number(parts[1]);
  const saltHex = parts[2];
  const expectedHex = parts[3];
  if (!iterations || !saltHex || !expectedHex) return false;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: hexToBytes(saltHex), iterations, hash: 'SHA-256' },
    key,
    256
  );
  return timingSafeEqualHex(bytesToHex(new Uint8Array(bits)), expectedHex);
}

function generateSessionToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

function getBearerToken(req: Request): string {
  const auth = req.headers.get('authorization') || '';
  const m = auth.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : '';
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function mapFolderRow(row: Record<string, unknown>) {
  return {
    id: String(row.id || ''),
    name: String(row.name || 'お気に入り'),
    speciesIds: Array.isArray(row.species_ids)
      ? Array.from(new Set(row.species_ids.map((s) => String(s || '').trim()).filter(Boolean)))
      : [],
    sortOrder: Number(row.sort_order ?? 0)
  };
}

async function sbFetch(
  supabaseUrl: string,
  serviceKey: string,
  path: string,
  init: RequestInit = {}
) {
  const headers: Record<string, string> = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'Content-Type': 'application/json',
    ...((init.headers as Record<string, string>) || {})
  };
  return fetch(`${supabaseUrl}/rest/v1/${path}`, { ...init, headers });
}

async function fetchUserFolders(supabaseUrl: string, serviceKey: string, userId: string) {
  const res = await sbFetch(
    supabaseUrl,
    serviceKey,
    `user_favorite_folders?user_id=eq.${encodeURIComponent(userId)}&order=sort_order.asc,created_at.asc`
  );
  if (!res.ok) return [];
  const rows = await res.json();
  return Array.isArray(rows) ? rows.map(mapFolderRow) : [];
}

async function fetchLikesSummary(supabaseUrl: string, serviceKey: string, userId = '') {
  const likeCounts: Record<string, number> = {};
  const mySet = new Set<string>();
  const pageSize = 1000;
  for (let page = 0; page < 20; page++) {
    const offset = page * pageSize;
    const res = await sbFetch(
      supabaseUrl,
      serviceKey,
      `species_likes?select=species_id,user_id&limit=${pageSize}&offset=${offset}`
    );
    if (!res.ok) {
      return { likeCounts, myLikedIds: Array.from(mySet) };
    }
    const rows = await res.json();
    if (!Array.isArray(rows) || rows.length === 0) break;
    for (const r of rows) {
      const sid = String(r?.species_id || '').trim();
      if (!sid) continue;
      likeCounts[sid] = (likeCounts[sid] || 0) + 1;
      if (userId && String(r?.user_id || '') === userId) {
        mySet.add(sid);
      }
    }
    if (rows.length < pageSize) break;
  }
  return { likeCounts, myLikedIds: Array.from(mySet) };
}

async function createSession(supabaseUrl: string, serviceKey: string, userId: string) {
  const token = generateSessionToken();
  const tokenHash = await sha256Hex(token);
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const res = await sbFetch(supabaseUrl, serviceKey, 'app_user_sessions', {
    method: 'POST',
    body: JSON.stringify({ token_hash: tokenHash, user_id: userId, expires_at: expiresAt })
  });
  if (!res.ok) throw new Error('セッションの作成に失敗しました');
  return token;
}

async function resolveSessionUser(supabaseUrl: string, serviceKey: string, token: string) {
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const res = await sbFetch(
    supabaseUrl,
    serviceKey,
    `app_user_sessions?token_hash=eq.${encodeURIComponent(tokenHash)}&select=token_hash,user_id,expires_at`
  );
  if (!res.ok) return null;
  const rows = await res.json();
  const session = Array.isArray(rows) ? rows[0] : null;
  if (!session || !session.user_id) return null;
  if (session.expires_at && new Date(session.expires_at).getTime() < Date.now()) {
    await sbFetch(supabaseUrl, serviceKey, `app_user_sessions?token_hash=eq.${encodeURIComponent(tokenHash)}`, {
      method: 'DELETE'
    });
    return null;
  }

  // スライディング有効期限延長（その端末で自動ログインを継続）
  const nextExp = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  sbFetch(supabaseUrl, serviceKey, `app_user_sessions?token_hash=eq.${encodeURIComponent(tokenHash)}`, {
    method: 'PATCH',
    body: JSON.stringify({ expires_at: nextExp })
  }).catch(() => {});

  const userRes = await sbFetch(
    supabaseUrl,
    serviceKey,
    `app_users?id=eq.${encodeURIComponent(session.user_id)}&select=*`
  );
  if (!userRes.ok) return null;
  const users = await userRes.json();
  return Array.isArray(users) && users[0] ? users[0] : null;
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }
  if (req.method !== 'POST') {
    return jsonRes({ ok: false, error: 'Method Not Allowed' }, 405);
  }

  try {
    const supabaseUrl = (Deno.env.get('SUPABASE_URL') || '').replace(/\/+$/, '');
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
    if (!supabaseUrl || !serviceKey) {
      return jsonRes({ ok: false, error: 'サーバー環境変数が未設定です' }, 500);
    }

    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || '').trim();

    if (action === 'register') {
      const username = String(body?.username || '').trim();
      const email = String(body?.email || '').trim().toLowerCase();
      const password = String(body?.password || '');
      const rawBirthDate = String(body?.birthDate || body?.birth_date || '').trim();
      const birthDate = /^\d{4}-\d{2}-\d{2}$/.test(rawBirthDate) ? rawBirthDate : null;

      if (username.length < 1 || username.length > 40) {
        return jsonRes({ ok: false, error: '名前は1〜40文字で入力してください' }, 400);
      }
      if (email && !isValidEmail(email)) {
        return jsonRes({ ok: false, error: '有効なメールアドレスを入力してください' }, 400);
      }
      if (password.length < 4 || password.length > 100) {
        return jsonRes({ ok: false, error: 'パスワードは4文字以上で入力してください' }, 400);
      }
      if (rawBirthDate && !birthDate) {
        return jsonRes({ ok: false, error: '生年月日を正しく入力してください' }, 400);
      }

      // 名前・メール重複確認（大文字小文字区別なし）
      const checkQuery = email
        ? `app_users?select=id,username,email&or=(username.ilike.${encodeURIComponent(username)},email.ilike.${encodeURIComponent(email)})`
        : `app_users?select=id,username,email&username=ilike.${encodeURIComponent(username)}`;
      const checkRes = await sbFetch(supabaseUrl, serviceKey, checkQuery);
      if (!checkRes.ok) {
        const errText = await checkRes.text();
        if (errText.includes('does not exist') || checkRes.status === 404) {
          return jsonRes({ ok: false, error: 'app_users テーブルが未作成です（schema.sql を実行してください）' }, 503);
        }
        return jsonRes({ ok: false, error: 'ユーザー確認に失敗しました' }, 500);
      }
      const existing = await checkRes.json();
      if (Array.isArray(existing) && existing.length > 0) {
        const dupName = existing.some((u) => String(u.username || '').toLowerCase() === username.toLowerCase());
        return jsonRes(
          {
            ok: false,
            error: dupName
              ? 'この名前はすでに登録されています。別の名前かログインをお試しください。'
              : 'このメールアドレスはすでに登録されています。ログインをお試しください。'
          },
          409
        );
      }

      const passwordHash = await hashPassword(password);
      const insertBody: Record<string, unknown> = { username, email: email || '', password_hash: passwordHash };
      if (birthDate) insertBody.birth_date = birthDate;
      let createRes = await sbFetch(supabaseUrl, serviceKey, 'app_users?select=*', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify(insertBody)
      });
      if (createRes.status === 400 && insertBody.birth_date) {
        const fallbackBody = { username, email: email || '', password_hash: passwordHash };
        createRes = await sbFetch(supabaseUrl, serviceKey, 'app_users?select=*', {
          method: 'POST',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify(fallbackBody)
        });
      }
      if (!createRes.ok) {
        return jsonRes({ ok: false, error: 'アカウント登録に失敗しました' }, 500);
      }
      const createdArr = await createRes.json();
      const user = Array.isArray(createdArr) ? createdArr[0] : null;
      if (!user?.id) {
        return jsonRes({ ok: false, error: 'アカウント作成結果を取得できませんでした' }, 500);
      }

      // 初期お気に入りフォルダを1つ作成
      await sbFetch(supabaseUrl, serviceKey, 'user_favorite_folders', {
        method: 'POST',
        body: JSON.stringify({
          user_id: user.id,
          name: 'お気に入り',
          species_ids: [],
          sort_order: 0
        })
      }).catch(() => {});

      const token = await createSession(supabaseUrl, serviceKey, user.id);
      const [folders, likes] = await Promise.all([
        fetchUserFolders(supabaseUrl, serviceKey, user.id),
        fetchLikesSummary(supabaseUrl, serviceKey, user.id)
      ]);
      return jsonRes({
        ok: true,
        token,
        user: {
          id: user.id,
          username: user.username,
          email: user.email,
          birthDate: user.birth_date || birthDate || null,
          isDeveloper: isDeveloperEmail(user.email)
        },
        folders,
        likeCounts: likes.likeCounts,
        myLikedIds: likes.myLikedIds
      });
    }

    if (action === 'login') {
      const identifier = String(body?.username || '').trim();
      const password = String(body?.password || '');
      if (!identifier || !password) {
        return jsonRes({ ok: false, error: '名前とパスワードを入力してください' }, 400);
      }

      const lookupRes = await sbFetch(
        supabaseUrl,
        serviceKey,
        `app_users?select=*&or=(username.ilike.${encodeURIComponent(identifier)},email.ilike.${encodeURIComponent(identifier)})`
      );
      if (!lookupRes.ok) {
        return jsonRes({ ok: false, error: 'ログイン照会に失敗しました' }, 500);
      }
      const rows = await lookupRes.json();
      const user = Array.isArray(rows)
        ? rows.find(
            (u) =>
              String(u.username || '').toLowerCase() === identifier.toLowerCase() ||
              String(u.email || '').toLowerCase() === identifier.toLowerCase()
          )
        : null;

      if (!user || !(await verifyPassword(password, user.password_hash))) {
        return jsonRes({ ok: false, error: '名前またはパスワードが正しくありません' }, 401);
      }

      const token = await createSession(supabaseUrl, serviceKey, user.id);
      const [folders, likes] = await Promise.all([
        fetchUserFolders(supabaseUrl, serviceKey, user.id),
        fetchLikesSummary(supabaseUrl, serviceKey, user.id)
      ]);
      return jsonRes({
        ok: true,
        token,
        user: {
          id: user.id,
          username: user.username,
          email: user.email,
          birthDate: user.birth_date || null,
          avatarUrl: user.avatar_url || '',
          isDeveloper: isDeveloperEmail(user.email)
        },
        folders,
        likeCounts: likes.likeCounts,
        myLikedIds: likes.myLikedIds
      });
    }

    if (action === 'session') {
      const token = getBearerToken(req) || String(body?.token || '').trim();
      const user = await resolveSessionUser(supabaseUrl, serviceKey, token);
      if (!user) {
        return jsonRes({ ok: false, error: 'セッションが無効または期限切れです' }, 401);
      }
      const [folders, likes] = await Promise.all([
        fetchUserFolders(supabaseUrl, serviceKey, user.id),
        fetchLikesSummary(supabaseUrl, serviceKey, user.id)
      ]);
      return jsonRes({
        ok: true,
        user: {
          id: user.id,
          username: user.username,
          email: user.email,
          birthDate: user.birth_date || null,
          avatarUrl: user.avatar_url || '',
          isDeveloper: isDeveloperEmail(user.email)
        },
        folders,
        likeCounts: likes.likeCounts,
        myLikedIds: likes.myLikedIds
      });
    }

    if (action === 'logout') {
      const token = getBearerToken(req) || String(body?.token || '').trim();
      if (token) {
        const tokenHash = await sha256Hex(token);
        await sbFetch(supabaseUrl, serviceKey, `app_user_sessions?token_hash=eq.${encodeURIComponent(tokenHash)}`, {
          method: 'DELETE'
        }).catch(() => {});
      }
      return jsonRes({ ok: true });
    }

    if (action === 'update_profile') {
      const token = getBearerToken(req) || String(body?.token || '').trim();
      const user = await resolveSessionUser(supabaseUrl, serviceKey, token);
      if (!user) {
        return jsonRes({ ok: false, error: 'ログインが必要です' }, 401);
      }
      const nextName = body?.username !== undefined ? String(body.username || '').trim() : user.username;
      const nextAvatar = body?.avatarUrl !== undefined ? String(body.avatarUrl || '').trim() : (user.avatar_url || '');
      const hasEmail = body?.email !== undefined;
      const nextEmail = hasEmail ? String(body.email || '').trim().toLowerCase() : (user.email || '');
      const hasBirth = body?.birthDate !== undefined || body?.birth_date !== undefined;
      const rawBirth = hasBirth ? String(body?.birthDate ?? body?.birth_date ?? '').trim() : '';
      const nextBirth = /^\d{4}-\d{2}-\d{2}$/.test(rawBirth) ? rawBirth : null;
      if (nextName.length < 1 || nextName.length > 40) {
        return jsonRes({ ok: false, error: '名前は1〜40文字で入力してください' }, 400);
      }
      if (hasEmail && nextEmail !== '' && !isValidEmail(nextEmail)) {
        return jsonRes({ ok: false, error: '有効なメールアドレスを入力してください' }, 400);
      }
      if (hasBirth && rawBirth !== '' && !nextBirth) {
        return jsonRes({ ok: false, error: '生年月日を正しく入力してください' }, 400);
      }
      if (nextName.toLowerCase() !== String(user.username || '').toLowerCase()) {
        const dupRes = await sbFetch(
          supabaseUrl,
          serviceKey,
          `app_users?select=id&username=ilike.${encodeURIComponent(nextName)}&id=neq.${encodeURIComponent(user.id)}`
        );
        if (!dupRes.ok) {
          return jsonRes({ ok: false, error: '名前の重複確認に失敗しました' }, 500);
        }
        const dups = await dupRes.json();
        if (Array.isArray(dups) && dups.length > 0) {
          return jsonRes({ ok: false, error: 'この名前はすでに使われています' }, 409);
        }
      }
      if (hasEmail && nextEmail && nextEmail !== String(user.email || '').toLowerCase()) {
        const dupEmailRes = await sbFetch(
          supabaseUrl,
          serviceKey,
          `app_users?select=id&email=ilike.${encodeURIComponent(nextEmail)}&id=neq.${encodeURIComponent(user.id)}`
        );
        if (dupEmailRes.ok) {
          const dups = await dupEmailRes.json();
          if (Array.isArray(dups) && dups.length > 0) {
            return jsonRes({ ok: false, error: 'このメールアドレスはすでに使われています' }, 409);
          }
        }
      }
      const patchBody: Record<string, unknown> = { username: nextName, avatar_url: nextAvatar };
      if (hasEmail) patchBody.email = nextEmail;
      if (hasBirth) patchBody.birth_date = nextBirth;
      let patchRes = await sbFetch(
        supabaseUrl,
        serviceKey,
        `app_users?id=eq.${encodeURIComponent(user.id)}&select=*`,
        {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify(patchBody)
        }
      );
      if (patchRes.status === 400) {
        const minPatch: Record<string, unknown> = { username: nextName };
        if (hasEmail) minPatch.email = nextEmail;
        patchRes = await sbFetch(
          supabaseUrl,
          serviceKey,
          `app_users?id=eq.${encodeURIComponent(user.id)}&select=*`,
          {
            method: 'PATCH',
            headers: { Prefer: 'return=representation' },
            body: JSON.stringify(minPatch)
          }
        );
      }
      if (!patchRes.ok) {
        return jsonRes({ ok: false, error: 'プロフィールの更新に失敗しました' }, 500);
      }
      const updated = (await patchRes.json())?.[0] || { ...user, username: nextName, avatar_url: nextAvatar };
      return jsonRes({
        ok: true,
        user: {
          id: updated.id,
          username: updated.username,
          email: updated.email,
          birthDate: updated.birth_date || null,
          avatarUrl: updated.avatar_url || '',
          isDeveloper: isDeveloperEmail(updated.email)
        }
      });
    }

    if (action === 'change_password') {
      const token = getBearerToken(req) || String(body?.token || '').trim();
      const user = await resolveSessionUser(supabaseUrl, serviceKey, token);
      if (!user) {
        return jsonRes({ ok: false, error: 'ログインが必要です' }, 401);
      }
      const currentPw = String(body?.currentPassword || '');
      const nextPw = String(body?.newPassword || '');
      if (nextPw.length < 4 || nextPw.length > 100) {
        return jsonRes({ ok: false, error: '新しいパスワードは4文字以上で入力してください' }, 400);
      }
      const pwLookup = await sbFetch(
        supabaseUrl,
        serviceKey,
        `app_users?id=eq.${encodeURIComponent(user.id)}&select=id,password_hash`
      );
      const pwRow = pwLookup.ok ? (await pwLookup.json())?.[0] : null;
      if (!pwRow || !(await verifyPassword(currentPw, pwRow.password_hash))) {
        return jsonRes({ ok: false, error: '現在のパスワードが正しくありません' }, 401);
      }
      const nextHash = await hashPassword(nextPw);
      const patchRes = await sbFetch(supabaseUrl, serviceKey, `app_users?id=eq.${encodeURIComponent(user.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ password_hash: nextHash })
      });
      if (!patchRes.ok) {
        return jsonRes({ ok: false, error: 'パスワードの変更に失敗しました' }, 500);
      }
      return jsonRes({ ok: true });
    }

    if (action === 'sync_folders') {
      const token = getBearerToken(req) || String(body?.token || '').trim();
      const user = await resolveSessionUser(supabaseUrl, serviceKey, token);
      if (!user) {
        return jsonRes({ ok: false, error: 'ログインが必要です' }, 401);
      }
      const incoming = Array.isArray(body?.folders) ? body.folders : [];
      const sanitized = incoming
        .map((f: Record<string, unknown>, idx: number) => ({
          id:
            typeof f?.id === 'string' &&
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(f.id)
              ? f.id
              : crypto.randomUUID(),
          user_id: user.id,
          name: String(f?.name || 'お気に入り').trim().slice(0, 50) || 'お気に入り',
          species_ids: Array.isArray(f?.speciesIds)
            ? Array.from(new Set(f.speciesIds.map((s) => String(s || '').trim()).filter(Boolean)))
            : [],
          sort_order: idx
        }))
        .slice(0, 50);

      // ユーザーのフォルダ一覧をクリーンに同期
      await sbFetch(
        supabaseUrl,
        serviceKey,
        `user_favorite_folders?user_id=eq.${encodeURIComponent(user.id)}`,
        { method: 'DELETE' }
      );
      if (sanitized.length > 0) {
        const insRes = await sbFetch(supabaseUrl, serviceKey, 'user_favorite_folders', {
          method: 'POST',
          body: JSON.stringify(sanitized)
        });
        if (!insRes.ok) {
          return jsonRes({ ok: false, error: 'お気に入りフォルダの保存に失敗しました' }, 500);
        }
      }
      const folders = await fetchUserFolders(supabaseUrl, serviceKey, user.id);
      return jsonRes({ ok: true, folders });
    }

    if (action === 'likes_summary') {
      const token = getBearerToken(req) || String(body?.token || '').trim();
      const user = token ? await resolveSessionUser(supabaseUrl, serviceKey, token) : null;
      const likes = await fetchLikesSummary(supabaseUrl, serviceKey, user?.id || '');
      return jsonRes({
        ok: true,
        likeCounts: likes.likeCounts,
        myLikedIds: likes.myLikedIds
      });
    }

    if (action === 'toggle_like') {
      const token = getBearerToken(req) || String(body?.token || '').trim();
      const user = await resolveSessionUser(supabaseUrl, serviceKey, token);
      if (!user) {
        return jsonRes({ ok: false, error: 'いいねを押すにはログインが必要です' }, 401);
      }
      const speciesId = String(body?.speciesId || '').trim().slice(0, 200);
      if (!speciesId) {
        return jsonRes({ ok: false, error: '対象の生き物IDが不正です' }, 400);
      }

      const existRes = await sbFetch(
        supabaseUrl,
        serviceKey,
        `species_likes?species_id=eq.${encodeURIComponent(speciesId)}&user_id=eq.${encodeURIComponent(user.id)}&select=species_id`
      );
      if (!existRes.ok) {
        const errText = await existRes.text();
        if (errText.includes('does not exist') || existRes.status === 404) {
          return jsonRes({ ok: false, error: 'species_likes テーブルが未作成です（schema.sql を実行してください）' }, 503);
        }
        return jsonRes({ ok: false, error: 'いいね状態の確認に失敗しました' }, 500);
      }
      const existing = await existRes.json();
      let liked = false;
      if (Array.isArray(existing) && existing.length > 0) {
        await sbFetch(
          supabaseUrl,
          serviceKey,
          `species_likes?species_id=eq.${encodeURIComponent(speciesId)}&user_id=eq.${encodeURIComponent(user.id)}`,
          { method: 'DELETE' }
        );
        liked = false;
      } else {
        const insRes = await sbFetch(supabaseUrl, serviceKey, 'species_likes', {
          method: 'POST',
          headers: { Prefer: 'resolution=ignore-duplicates' },
          body: JSON.stringify({ species_id: speciesId, user_id: user.id })
        });
        if (!insRes.ok) {
          return jsonRes({ ok: false, error: 'いいねの保存に失敗しました' }, 500);
        }
        liked = true;
      }

      const likes = await fetchLikesSummary(supabaseUrl, serviceKey, user.id);
      return jsonRes({
        ok: true,
        speciesId,
        liked,
        count: likes.likeCounts[speciesId] || 0,
        likeCounts: likes.likeCounts,
        myLikedIds: likes.myLikedIds
      });
    }

    if (action === 'post_discovery') {
      const slug = String(body?.speciesSlug || '').trim();
      const text = String(body?.text || '').trim();
      if (!slug || !text) {
        return jsonRes({ ok: false, error: '対象種と内容が必要です' }, 400);
      }
      const spRes = await sbFetch(supabaseUrl, serviceKey, `species?slug=eq.${encodeURIComponent(slug)}&select=id`);
      if (!spRes.ok) return jsonRes({ ok: false, error: '対象種の取得に失敗しました' }, 500);
      const spRows = await spRes.json();
      const speciesUuid = Array.isArray(spRows) && spRows[0]?.id ? spRows[0].id : null;
      if (!speciesUuid) {
        return jsonRes({ ok: false, error: '対象の生き物がDBに未登録です' }, 404);
      }
      const author = String(body?.author || '探検家').trim().slice(0, 60) || '探検家';
      const spot = String(body?.spot || '').trim().slice(0, 200);
      const locationName = String(body?.locationName || '').trim().slice(0, 120);
      const lat = typeof body?.lat === 'number' && Number.isFinite(body.lat) ? body.lat : null;
      const lng = typeof body?.lng === 'number' && Number.isFinite(body.lng) ? body.lng : null;
      const mapUrl = String(body?.mapUrl || '').trim().slice(0, 400);
      const media = Array.isArray(body?.media) ? body.media : [];

      const extRow = {
        species_id: speciesUuid,
        author,
        spot,
        body: text,
        location_name: locationName,
        lat,
        lng,
        map_url: mapUrl,
        media
      };
      let insRes = await sbFetch(supabaseUrl, serviceKey, 'species_comments?select=*', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify(extRow)
      });
      if (insRes.status === 400) {
        insRes = await sbFetch(supabaseUrl, serviceKey, 'species_comments?select=*', {
          method: 'POST',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify({ species_id: speciesUuid, author, spot, body: text })
        });
      }
      if (!insRes.ok) {
        return jsonRes({ ok: false, error: '発見のDB保存に失敗しました' }, 500);
      }
      const inserted = await insRes.json();
      const row = Array.isArray(inserted) ? inserted[0] : inserted;
      return jsonRes({ ok: true, comment: row || null });
    }

    if (action === 'delete_discovery') {
      const commentId = String(body?.commentId || '').trim();
      if (!commentId) return jsonRes({ ok: false, error: 'commentIdが必要です' }, 400);
      const delRes = await sbFetch(
        supabaseUrl,
        serviceKey,
        `species_comments?id=eq.${encodeURIComponent(commentId)}`,
        { method: 'DELETE' }
      );
      if (!delRes.ok) return jsonRes({ ok: false, error: '発見の削除に失敗しました' }, 500);
      return jsonRes({ ok: true });
    }

    if (action === 'list_diaries') {
      const token = getBearerToken(req) || String(body?.token || '').trim();
      const user = await resolveSessionUser(supabaseUrl, serviceKey, token);
      if (!user) return jsonRes({ ok: false, error: 'ログインが必要です' }, 401);
      const res = await sbFetch(
        supabaseUrl,
        serviceKey,
        `user_diaries?user_id=eq.${encodeURIComponent(user.id)}&select=*&order=diary_date.desc,created_at.desc`
      );
      if (!res.ok) {
        const errText = await res.text();
        if (errText.includes('does not exist') || res.status === 404) {
          return jsonRes({ ok: true, diaries: [], tableMissing: true });
        }
        return jsonRes({ ok: false, error: '調査日記の取得に失敗しました' }, 500);
      }
      const rows = await res.json();
      const diaries = (Array.isArray(rows) ? rows : []).map((r) => ({
        id: r.id,
        title: r.title || '',
        date: r.diary_date || '',
        weather: r.weather || '',
        location: r.location || '',
        speciesId: r.species_id || '',
        speciesName: r.species_name || '',
        body: r.body || '',
        photos: Array.isArray(r.photos) ? r.photos : [],
        createdAt: r.created_at || '',
        updatedAt: r.updated_at || ''
      }));
      return jsonRes({ ok: true, diaries });
    }

    if (action === 'save_diary') {
      const token = getBearerToken(req) || String(body?.token || '').trim();
      const user = await resolveSessionUser(supabaseUrl, serviceKey, token);
      if (!user) return jsonRes({ ok: false, error: 'ログインが必要です' }, 401);
      const d = body?.diary || body || {};
      const title = String(d?.title || '').trim().slice(0, 120);
      const diaryBody = String(d?.body || '').trim().slice(0, 10000);
      if (!title && !diaryBody) {
        return jsonRes({ ok: false, error: 'タイトルまたは調査内容を入力してください' }, 400);
      }
      const diaryId = String(d?.id || '').trim();
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(diaryId);
      const payload = {
        user_id: user.id,
        title: title || '無題の調査記録',
        diary_date: /^\d{4}-\d{2}-\d{2}$/.test(String(d?.date || '')) ? d.date : new Date().toISOString().slice(0, 10),
        weather: String(d?.weather || '').trim().slice(0, 80),
        location: String(d?.location || '').trim().slice(0, 120),
        species_id: String(d?.speciesId || '').trim().slice(0, 120),
        species_name: String(d?.speciesName || '').trim().slice(0, 120),
        body: diaryBody,
        photos: Array.isArray(d?.photos) ? d.photos.slice(0, 6) : []
      };

      let saveRes;
      if (isUuid) {
        saveRes = await sbFetch(
          supabaseUrl,
          serviceKey,
          `user_diaries?id=eq.${encodeURIComponent(diaryId)}&user_id=eq.${encodeURIComponent(user.id)}&select=*`,
          { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify(payload) }
        );
      } else {
        saveRes = await sbFetch(
          supabaseUrl,
          serviceKey,
          'user_diaries?select=*',
          { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify(payload) }
        );
      }
      if (!saveRes.ok) {
        const errText = await saveRes.text();
        if (errText.includes('does not exist') || saveRes.status === 404) {
          return jsonRes({ ok: true, tableMissing: true, diary: null });
        }
        return jsonRes({ ok: false, error: '調査日記の保存に失敗しました' }, 500);
      }
      const rows = await saveRes.json();
      const r = Array.isArray(rows) ? rows[0] : rows;
      return jsonRes({
        ok: true,
        diary: r
          ? {
              id: r.id,
              title: r.title || '',
              date: r.diary_date || '',
              weather: r.weather || '',
              location: r.location || '',
              speciesId: r.species_id || '',
              speciesName: r.species_name || '',
              body: r.body || '',
              photos: Array.isArray(r.photos) ? r.photos : [],
              createdAt: r.created_at || '',
              updatedAt: r.updated_at || ''
            }
          : null
      });
    }

    if (action === 'delete_diary') {
      const token = getBearerToken(req) || String(body?.token || '').trim();
      const user = await resolveSessionUser(supabaseUrl, serviceKey, token);
      if (!user) return jsonRes({ ok: false, error: 'ログインが必要です' }, 401);
      const diaryId = String(body?.diaryId || '').trim();
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(diaryId);
      if (!isUuid) return jsonRes({ ok: true });
      const delRes = await sbFetch(
        supabaseUrl,
        serviceKey,
        `user_diaries?id=eq.${encodeURIComponent(diaryId)}&user_id=eq.${encodeURIComponent(user.id)}`,
        { method: 'DELETE' }
      );
      if (!delRes.ok) {
        const errText = await delRes.text();
        if (errText.includes('does not exist') || delRes.status === 404) {
          return jsonRes({ ok: true, tableMissing: true });
        }
        return jsonRes({ ok: false, error: '調査日記の削除に失敗しました' }, 500);
      }
      return jsonRes({ ok: true });
    }

    return jsonRes({ ok: false, error: '不明なアクションです' }, 400);
  } catch (err) {
    return jsonRes({ ok: false, error: String(err instanceof Error ? err.message : err) }, 500);
  }
});
