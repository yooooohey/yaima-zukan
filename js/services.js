/**
 * 八重山生き物図鑑 v0.4 — サーバー側シークレット連携サービス層
 * - 音声再生: Supabase Edge Function (tts -> Google Cloud TTS) ※デフォルト / ブラウザ音声フォールバック
 * - メディア保存: Supabase Edge Function (drive-upload -> Google Drive) / 将来 Supabase Storage 切替対応
 * - AI自動入力: Supabase Edge Function (ai-autofill -> Gemini) + 検証済みリファレンス（不明項目は常に空白）
 * ※ 秘密鍵（TTS / Gemini / Google Drive認証）はブラウザに保持せず、すべて Supabase Secrets で管理します。
 */
window.YAEYAMA_SERVICES = (function () {
  'use strict';

  function inferLangCode(language = '', country = '') {
    const src = `${language} ${country}`.toLowerCase();
    if (src.includes('英語') || src.includes('english') || src.includes('アメリカ') || src.includes('イギリス')) {
      return src.includes('オーストラリア') ? 'en-AU' : 'en-US';
    }
    if (src.includes('中国') || src.includes('台湾') || src.includes('chinese')) return 'zh-TW';
    if (src.includes('韓国') || src.includes('korean')) return 'ko-KR';
    if (src.includes('フランス') || src.includes('french')) return 'fr-FR';
    if (src.includes('ドイツ') || src.includes('german')) return 'de-DE';
    if (src.includes('スペイン') || src.includes('spanish')) return 'es-ES';
    if (src.includes('イタリア') || src.includes('italian')) return 'it-IT';
    if (src.includes('ポルトガル') || src.includes('portuguese')) return 'pt-BR';
    if (src.includes('タガログ') || src.includes('フィリピン')) return 'fil-PH';
    if (src.includes('インドネシア')) return 'id-ID';
    if (src.includes('タイ')) return 'th-TH';
    if (src.includes('ベトナム')) return 'vi-VN';
    return 'en-US';
  }

  function buildEdgeHeaders(settings, includeJson = true) {
    const headers = {};
    if (includeJson) headers['Content-Type'] = 'application/json';
    if (settings.supabaseAnonKey) {
      headers.apikey = settings.supabaseAnonKey;
      headers.Authorization = `Bearer ${settings.supabaseAnonKey}`;
    }
    return headers;
  }

  // =========================================================================
  // 1. 音声再生サービス（デフォルト: Google Cloud TTS via Edge Function）
  // =========================================================================
  const ttsCache = new Map();
  let currentAudio = null;
  let currentAudioUrl = null;
  let audioCtx = null;
  let currentSource = null;

  function unlockAudioContext() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
      return audioCtx;
    } catch {
      return null;
    }
  }

  function base64ToArrayBuffer(b64) {
    const binary = atob(b64);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes.buffer;
  }

  function stopTts() {
    if (currentSource) {
      try {
        currentSource.onended = null;
        currentSource.stop();
      } catch {}
      currentSource = null;
    }
    if (currentAudio) {
      try {
        currentAudio.pause();
        currentAudio.currentTime = 0;
      } catch {}
      currentAudio = null;
    }
    if (currentAudioUrl) {
      try {
        URL.revokeObjectURL(currentAudioUrl);
      } catch {}
      currentAudioUrl = null;
    }
    if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
    }
  }

  function speakWebSpeech(text, langCode, rate) {
    return new Promise((resolve, reject) => {
      if (!('speechSynthesis' in window)) {
        reject(new Error('このブラウザは音声合成に対応していません'));
        return;
      }
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = langCode;
      utter.rate = Number(rate) || 1.0;

      const voices = window.speechSynthesis.getVoices();
      const exact = voices.find((v) => v.lang.toLowerCase() === langCode.toLowerCase());
      const prefix = voices.find((v) => v.lang.toLowerCase().startsWith(langCode.split('-')[0].toLowerCase()));
      if (exact || prefix) utter.voice = exact || prefix;

      utter.onend = () => resolve({ engineUsed: 'web-speech', fallback: false });
      utter.onerror = (e) => reject(new Error(e.error || '音声再生エラー'));
      window.speechSynthesis.speak(utter);
    });
  }

  async function playMp3Base64(base64Str, ctx) {
    // 1. iOS Safari 対策：タップ時に同期アンロックした AudioContext でデコード再生
    if (ctx) {
      try {
        if (ctx.state === 'suspended') {
          await ctx.resume();
        }
        const buf = base64ToArrayBuffer(base64Str);
        const decoded = await ctx.decodeAudioData(buf.slice(0));
        return await new Promise((resolve) => {
          const source = ctx.createBufferSource();
          source.buffer = decoded;
          source.connect(ctx.destination);
          currentSource = source;
          source.onended = () => {
            if (currentSource === source) currentSource = null;
            resolve({ engineUsed: 'google-cloud-tts', fallback: false });
          };
          source.start(0);
        });
      } catch {
        // AudioContext デコード不可時は HTMLAudioElement へフォールバック
      }
    }

    // 2. HTMLAudioElement（audio/mpeg Blob URL）
    const blob = new Blob([base64ToArrayBuffer(base64Str)], { type: 'audio/mpeg' });
    const blobUrl = URL.createObjectURL(blob);
    currentAudioUrl = blobUrl;
    return new Promise((resolve, reject) => {
      const audio = new Audio(blobUrl);
      currentAudio = audio;
      audio.onended = () => {
        currentAudio = null;
        if (currentAudioUrl === blobUrl) {
          URL.revokeObjectURL(blobUrl);
          currentAudioUrl = null;
        }
        resolve({ engineUsed: 'google-cloud-tts', fallback: false });
      };
      audio.onerror = () => {
        currentAudio = null;
        reject(new Error('音声ファイルの再生に失敗しました'));
      };
      audio.play().catch(reject);
    });
  }

  async function speakGoogleCloudTts(text, langCode, rate, settings, ctx) {
    if (!settings.ttsProxyUrl) {
      throw new Error('NO_TTS_ENDPOINT');
    }
    const cacheKey = `${langCode}|${rate}|${text}`;
    let audioContent = ttsCache.get(cacheKey);

    if (!audioContent) {
      const res = await fetch(settings.ttsProxyUrl, {
        method: 'POST',
        headers: buildEdgeHeaders(settings, true),
        body: JSON.stringify({ text, languageCode: langCode, speakingRate: Number(rate) || 1.0 })
      });
      if (!res.ok) {
        let serverErr = '';
        try {
          const errBody = await res.json();
          serverErr = errBody.error || errBody.message || '';
        } catch {}
        throw new Error(`HTTP ${res.status}${serverErr ? `: ${serverErr}` : ''}`);
      }
      const data = await res.json();
      if (!data.audioContent) {
        throw new Error('音声データ(audioContent)が空でした');
      }
      audioContent = data.audioContent;
      ttsCache.set(cacheKey, audioContent);
    }

    return playMp3Base64(audioContent, ctx);
  }

  async function speak(text, langCode, settings) {
    stopTts();
    const engine = settings.ttsEngine || 'google-cloud-tts';
    const rate = Number(settings.ttsRate) || 1.0;

    if (engine === 'off') {
      return { engineUsed: 'off', muted: true };
    }

    if (engine === 'google-cloud-tts') {
      // iOS Safari で非同期 fetch 後も音声再生できるようタップ直後に同期アンロック
      const ctx = unlockAudioContext();
      try {
        return await speakGoogleCloudTts(text, langCode, rate, settings, ctx);
      } catch (err) {
        const result = await speakWebSpeech(text, langCode, rate);
        return {
          ...result,
          fallback: true,
          fallbackReason:
            err.message === 'NO_TTS_ENDPOINT'
              ? 'TTS Edge Function 未設定のためブラウザ標準音声で再生'
              : `Google Cloud TTS 失敗（${err.message}）のためブラウザ標準音声で再生`
        };
      }
    }

    return await speakWebSpeech(text, langCode, rate);
  }

  // =========================================================================
  // 2. メディア保存アダプター（Google Drive Edge Function / 将来 Supabase Storage）
  // =========================================================================
  function compressImageFile(file, maxWidth = 960, quality = 0.8) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const scale = Math.min(1, maxWidth / img.width);
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(img.width * scale);
          canvas.height = Math.round(img.height * scale);
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', quality));
        };
        img.onerror = reject;
        img.src = reader.result;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  function isGasUrl(url) {
    return typeof url === 'string' && url.includes('script.google.com');
  }

  function fileToRawBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const res = String(reader.result || '');
        const comma = res.indexOf(',');
        resolve(comma >= 0 ? res.slice(comma + 1) : res);
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  async function postGas(url, payload) {
    // GAS Web AppはCORSプリフライト(OPTIONS)非対応のため text/plain でJSONを送信する
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify(payload)
    });
    if (!res.ok) {
      throw new Error(`GAS HTTP ${res.status}`);
    }
    const text = await res.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error('GASの応答がJSONではありません（デプロイ設定「アクセスできるユーザー: 全員」を確認してください）');
    }
    if (!data.ok) {
      throw new Error(data.error || 'GAS処理エラー');
    }
    return data;
  }

  async function testDriveUploadConnection(settings) {
    const url = (settings.driveUploadUrl || '').trim();
    if (!url) {
      return {
        ok: false,
        message: 'Google Drive アップロード URL（GASウェブアプリURL）を入力してください'
      };
    }
    try {
      if (isGasUrl(url)) {
        const data = await postGas(url, {
          action: 'ping',
          folderId: settings.driveFolderId || window.YAEYAMA_CONFIG.defaultDriveFolderId
        });
        return {
          ok: true,
          message: data.message || `Googleドライブ（${data.folderName || '八重山図鑑'}）へ接続できました！`
        };
      }
      const res = await fetch(url, {
        method: 'POST',
        headers: buildEdgeHeaders(settings, true),
        body: JSON.stringify({})
      });
      if (res.status === 404) {
        return { ok: false, message: 'HTTP 404: drive-upload が未デプロイです（GAS URL の利用をおすすめします）' };
      }
      return { ok: res.ok || res.status === 400, message: `エンドポイント応答確認 (HTTP ${res.status})` };
    } catch (err) {
      return { ok: false, message: `Drive接続エラー: ${err.message}` };
    }
  }

  async function uploadToGoogleDrive(file, settings) {
    const url = (settings.driveUploadUrl || '').trim();
    if (!url) {
      throw new Error('Google Drive アップロード URL（GAS）が未設定です');
    }

    const folderId = settings.driveFolderId || window.YAEYAMA_CONFIG.defaultDriveFolderId;

    // 方式B: Google Apps Script Web App
    if (isGasUrl(url)) {
      let mimeType = file.type || 'application/octet-stream';
      let base64Data = '';
      if (mimeType.startsWith('image/') && file.size > 1400 * 1024) {
        const dataUrl = await compressImageFile(file, 1600, 0.86);
        base64Data = dataUrl.slice(dataUrl.indexOf(',') + 1);
        mimeType = 'image/jpeg';
      } else {
        base64Data = await fileToRawBase64(file);
      }
      const uploaded = await postGas(url, {
        action: 'uploadBase64',
        folderId,
        fileName: file.name,
        mimeType,
        base64Data
      });
      return {
        provider: 'google_drive',
        providerFileId: uploaded.providerFileId,
        url: uploaded.url
      };
    }

    // 方式A: Supabase Edge Function
    const form = new FormData();
    form.append('file', file);
    if (folderId) form.append('folderId', folderId);

    const res = await fetch(url, {
      method: 'POST',
      headers: buildEdgeHeaders(settings, false),
      body: form
    });
    if (!res.ok) {
      throw new Error(`Google Drive Upload Edge Function HTTP ${res.status}`);
    }
    const uploaded = await res.json();
    if (!uploaded.ok || !uploaded.url) {
      throw new Error(uploaded.error || 'Google Drive アップロード応答が不正です');
    }
    return {
      provider: 'google_drive',
      providerFileId: uploaded.providerFileId,
      url: uploaded.url
    };
  }

  async function uploadToSupabaseStorage(file, settings) {
    if (!settings.supabaseUrl || !settings.supabaseAnonKey) {
      throw new Error('NO_SUPABASE_CONFIG');
    }
    const bucket = settings.supabaseBucket || 'yaeyama-media';
    const cleanName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const objectPath = `uploads/${Date.now()}_${cleanName}`;
    const base = settings.supabaseUrl.replace(/\/+$/, '');

    const res = await fetch(`${base}/storage/v1/object/${encodeURIComponent(bucket)}/${objectPath}`, {
      method: 'POST',
      headers: {
        apikey: settings.supabaseAnonKey,
        Authorization: `Bearer ${settings.supabaseAnonKey}`,
        'Content-Type': file.type || 'application/octet-stream'
      },
      body: file
    });
    if (!res.ok) throw new Error(`Supabase Storage Upload Error ${res.status}`);
    return {
      provider: 'supabase',
      providerFileId: objectPath,
      url: `${base}/storage/v1/object/public/${encodeURIComponent(bucket)}/${objectPath}`
    };
  }

  async function uploadMediaFile(file, settings, captionNow) {
    const isVideo = file.type.startsWith('video/');
    const provider = settings.mediaProvider || 'google_drive';
    let uploadWarning = '';

    if (provider === 'google_drive') {
      if (settings.driveUploadUrl) {
        try {
          const res = await uploadToGoogleDrive(file, settings);
          return {
            id: 'm-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
            type: isVideo ? 'video' : 'image',
            src: res.url,
            providerFileId: res.providerFileId,
            storageProvider: 'google_drive',
            caption: '',
            isThumbnail: false
          };
        } catch (err) {
          uploadWarning = `Googleドライブ保存に失敗（${err.message}）したため端末ローカルに一時保存しました`;
        }
      } else {
        uploadWarning = 'Googleドライブの GAS URL が未設定のため端末ローカルに一時保存しました';
      }
    } else if (provider === 'supabase' && settings.supabaseUrl && settings.supabaseAnonKey) {
      try {
        const res = await uploadToSupabaseStorage(file, settings);
        return {
          id: 'm-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
          type: isVideo ? 'video' : 'image',
          src: res.url,
          providerFileId: res.providerFileId,
          storageProvider: 'supabase',
          caption: '',
          isThumbnail: false
        };
      } catch (err) {
        uploadWarning = `Supabase Storage保存に失敗（${err.message}）したため端末ローカルに一時保存しました`;
      }
    }

    if (isVideo) {
      return {
        id: 'm-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
        type: 'video',
        src: URL.createObjectURL(file),
        storageProvider: 'local',
        caption: '',
        isThumbnail: false,
        uploadWarning
      };
    }

    const dataUrl = await compressImageFile(file);
    return {
      id: 'm-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      type: 'image',
      src: dataUrl,
      storageProvider: 'local',
      caption: '',
      isThumbnail: false,
      uploadWarning
    };
  }

  // =========================================================================
  // 3. Supabase DB 同期サービス
  // =========================================================================
  function getDriveFolderUrl(folderId) {
    const id = (folderId || window.YAEYAMA_CONFIG.defaultDriveFolderId || '').trim();
    return id ? `https://drive.google.com/drive/folders/${encodeURIComponent(id)}` : '';
  }

  function parseGoogleDriveUrl(url) {
    if (!url || typeof url !== 'string') return null;
    const patterns = [
      /drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/,
      /drive\.google\.com\/open\?[^#]*id=([a-zA-Z0-9_-]+)/,
      /drive\.google\.com\/uc\?[^#]*id=([a-zA-Z0-9_-]+)/,
      /drive\.google\.com\/thumbnail\?[^#]*id=([a-zA-Z0-9_-]+)/
    ];
    for (const re of patterns) {
      const m = url.match(re);
      if (m && m[1]) {
        const fileId = m[1];
        return {
          fileId,
          viewUrl: `https://drive.google.com/file/d/${fileId}/view`,
          imageSrc: `https://drive.google.com/thumbnail?id=${fileId}&sz=w1200`,
          videoSrc: `https://drive.google.com/file/d/${fileId}/preview`
        };
      }
    }
    return null;
  }

  function getSupabaseHeaders(settings) {
    return {
      apikey: settings.supabaseAnonKey,
      Authorization: `Bearer ${settings.supabaseAnonKey}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=representation'
    };
  }

  function isSupabaseReady(settings) {
    return Boolean(settings.supabaseUrl && settings.supabaseAnonKey);
  }

  function speciesToRow(sp, includeCommonCategory = true) {
    const row = {
      slug: sp.id,
      name: sp.name,
      reading: sp.reading || '',
      local_name: sp.localName || '',
      realm: sp.realm,
      category: sp.category,
      marine_zone: sp.marineZone || null,
      size: sp.size || '',
      tax_kingdom: sp.taxonomy?.kingdom || '',
      tax_phylum: sp.taxonomy?.phylum || '',
      tax_class: sp.taxonomy?.class || '',
      tax_order: sp.taxonomy?.order || '',
      tax_family: sp.taxonomy?.family || '',
      tax_genus: sp.taxonomy?.genus || '',
      scientific_name: sp.scientificName || '',
      foreign_names: sp.foreignNames || [],
      basic_info: sp.basicInfo || '',
      etymology: sp.etymology || '',
      habitat: sp.habitat || '',
      ecology: sp.ecology || '',
      caution: sp.caution || '',
      tags: sp.tags || []
    };
    if (includeCommonCategory) {
      row.common_category = sp.realm === 'marine' ? (sp.commonCategory || '') : '';
    }
    return row;
  }

  async function upsertSpeciesRows(base, headers, speciesList) {
    const postRows = (includeCommon) =>
      fetch(`${base}/rest/v1/species?on_conflict=slug`, {
        method: 'POST',
        headers,
        body: JSON.stringify(speciesList.map((sp) => speciesToRow(sp, includeCommon)))
      });

    let res = await postRows(true);
    if (!res.ok && res.status === 400) {
      const errText = await res.clone().text().catch(() => '');
      if (errText.includes('common_category')) {
        res = await postRows(false);
      }
    }
    return res;
  }

  async function syncRelationsForSpecies(base, headers, speciesUuid, sp) {
    // 1. Sync species_media (skip ephemeral blob: URLs)
    const validMedia = (sp.media || []).filter((m) => m && m.src && !String(m.src).startsWith('blob:'));
    await fetch(`${base}/rest/v1/species_media?species_id=eq.${encodeURIComponent(speciesUuid)}`, {
      method: 'DELETE',
      headers
    });
    if (validMedia.length > 0) {
      let hasThumb = false;
      const mediaRows = validMedia.map((m, idx) => {
        const isThumb = m.type === 'image' && Boolean(m.isThumbnail) && !hasThumb;
        if (isThumb) hasThumb = true;
        return {
          species_id: speciesUuid,
          media_type: m.type === 'video' ? 'video' : 'image',
          storage_provider: ['google_drive', 'supabase', 'url', 'local'].includes(m.storageProvider)
            ? m.storageProvider
            : 'google_drive',
          provider_file_id: m.providerFileId || null,
          url: m.src,
          caption: m.caption || '',
          is_thumbnail: isThumb,
          sort_order: idx
        };
      });
      await fetch(`${base}/rest/v1/species_media`, {
        method: 'POST',
        headers,
        body: JSON.stringify(mediaRows)
      });
    }

    // 2. Sync species_comments
    await fetch(`${base}/rest/v1/species_comments?species_id=eq.${encodeURIComponent(speciesUuid)}`, {
      method: 'DELETE',
      headers
    });
    const comments = sp.comments || [];
    if (comments.length > 0) {
      const commentRows = comments.map((c) => ({
        species_id: speciesUuid,
        author: c.author || '観察者',
        spot: c.spot || '',
        body: c.text || ''
      }));
      await fetch(`${base}/rest/v1/species_comments`, {
        method: 'POST',
        headers,
        body: JSON.stringify(commentRows)
      });
    }
  }

  async function testSupabaseConnection(settings) {
    if (!isSupabaseReady(settings)) {
      return { ok: false, message: 'Supabase URL と Anon Key を入力してください' };
    }
    try {
      const base = settings.supabaseUrl.replace(/\/+$/, '');
      const res = await fetch(`${base}/rest/v1/species?select=id&limit=1`, {
        headers: getSupabaseHeaders(settings)
      });
      if (!res.ok) {
        let detail = '';
        try {
          const errJson = await res.json();
          detail = errJson.message || errJson.hint || errJson.code || '';
        } catch {}
        if (res.status === 404) {
          return {
            ok: false,
            message: `HTTP 404: public.species テーブルが未作成またはキャッシュ未反映です。Supabase の SQL Editor で supabase/schema.sql を実行してください。${detail ? `（${detail}）` : ''}`
          };
        }
        return {
          ok: false,
          message: `接続エラー (HTTP ${res.status})${detail ? `: ${detail}` : ''}`
        };
      }
      return { ok: true, message: 'Supabase DB（public.species）への接続を確認しました！' };
    } catch (err) {
      return { ok: false, message: `ネットワークエラー: ${err.message}` };
    }
  }

  async function syncSingleSpeciesToSupabase(sp, settings) {
    if (!isSupabaseReady(settings) || !sp) return false;
    const base = settings.supabaseUrl.replace(/\/+$/, '');
    const headers = getSupabaseHeaders(settings);
    const res = await upsertSpeciesRows(base, headers, [sp]);
    if (!res.ok) throw new Error(`Supabase自動同期エラー (HTTP ${res.status})`);
    const saved = await res.json();
    if (Array.isArray(saved) && saved[0]?.id) {
      await syncRelationsForSpecies(base, headers, saved[0].id, sp);
    }
    return true;
  }

  async function deleteSpeciesFromSupabase(slug, settings) {
    if (!isSupabaseReady(settings) || !slug) return false;
    const base = settings.supabaseUrl.replace(/\/+$/, '');
    const headers = getSupabaseHeaders(settings);
    const res = await fetch(`${base}/rest/v1/species?slug=eq.${encodeURIComponent(slug)}`, {
      method: 'DELETE',
      headers
    });
    if (!res.ok) throw new Error(`Supabase削除同期エラー (HTTP ${res.status})`);
    return true;
  }

  async function syncPushToSupabase(speciesList, settings) {
    if (!isSupabaseReady(settings)) {
      throw new Error('Supabase の接続情報が未設定です');
    }
    const base = settings.supabaseUrl.replace(/\/+$/, '');
    const headers = getSupabaseHeaders(settings);

    const res = await upsertSpeciesRows(base, headers, speciesList);
    if (!res.ok) {
      throw new Error(`Supabase同期エラー (HTTP ${res.status})`);
    }
    const savedRows = await res.json();
    const uuidBySlug = new Map((savedRows || []).map((r) => [r.slug, r.id]));
    for (const sp of speciesList) {
      const uuid = uuidBySlug.get(sp.id);
      if (uuid) {
        await syncRelationsForSpecies(base, headers, uuid, sp);
      }
    }
    return speciesList.length;
  }

  async function pullAllFromSupabase(settings) {
    if (!isSupabaseReady(settings)) return null;
    const base = settings.supabaseUrl.replace(/\/+$/, '');
    const headers = getSupabaseHeaders(settings);
    const res = await fetch(
      `${base}/rest/v1/species?select=*,species_media(*),species_comments(*)&order=updated_at.desc`,
      { headers }
    );
    if (!res.ok) return null;
    const rows = await res.json();
    if (!Array.isArray(rows) || rows.length === 0) return [];

    return rows.map((r) => {
      const media = (r.species_media || [])
        .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
        .map((m) => ({
          id: m.id,
          type: m.media_type === 'video' ? 'video' : 'image',
          src: m.url,
          caption: m.caption || '',
          isThumbnail: Boolean(m.is_thumbnail),
          storageProvider: m.storage_provider || 'google_drive',
          providerFileId: m.provider_file_id || ''
        }));
      const comments = (r.species_comments || [])
        .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
        .map((c) => ({
          id: c.id,
          author: c.author || '観察者',
          spot: c.spot || '',
          createdAt: c.created_at ? c.created_at.slice(0, 16).replace('T', ' ') : '',
          text: c.body || ''
        }));

      return {
        id: r.slug,
        name: r.name,
        reading: r.reading || '',
        localName: r.local_name || '',
        realm: r.realm,
        category: r.category,
        commonCategory: r.common_category || '',
        marineZone: r.marine_zone || null,
        size: r.size || '',
        taxonomy: {
          kingdom: r.tax_kingdom || '',
          phylum: r.tax_phylum || '',
          class: r.tax_class || '',
          order: r.tax_order || '',
          family: r.tax_family || '',
          genus: r.tax_genus || ''
        },
        scientificName: r.scientific_name || '',
        foreignNames: Array.isArray(r.foreign_names) ? r.foreign_names : [],
        basicInfo: r.basic_info || '',
        etymology: r.etymology || '',
        habitat: r.habitat || '',
        ecology: r.ecology || '',
        caution: r.caution || '',
        media,
        tags: Array.isArray(r.tags) ? r.tags : [],
        comments
      };
    });
  }

  // =========================================================================
  // 4. AI自動入力サービス（Supabase Edge Function -> Gemini / 不明項目は必ず空白）
  // =========================================================================
  function normalizeAiResult(raw) {
    const clean = (v) => (typeof v === 'string' ? v.trim() : '');
    const tax = raw?.taxonomy || {};
    const foreign = Array.isArray(raw?.foreignNames)
      ? raw.foreignNames
          .filter((f) => f && f.name)
          .map((f) => ({
            country: clean(f.country),
            language: clean(f.language),
            langCode: clean(f.langCode) || inferLangCode(f.language, f.country),
            name: clean(f.name)
          }))
      : [];
    const tags = Array.isArray(raw?.tags) ? raw.tags.map(clean).filter(Boolean) : [];

    return {
      verified: Boolean(raw?.verified),
      name: clean(raw?.name),
      sourceNote: clean(raw?.sourceNote),
      reading: clean(raw?.reading),
      localName: clean(raw?.localName),
      realm: raw?.realm === 'marine' || raw?.realm === 'terrestrial' ? raw.realm : '',
      category: clean(raw?.category),
      commonCategory: clean(raw?.commonCategory),
      marineZone: ['プランクトン', 'ネクトン', 'ベントス'].includes(raw?.marineZone) ? raw.marineZone : '',
      size: clean(raw?.size),
      taxonomy: {
        kingdom: clean(tax.kingdom),
        phylum: clean(tax.phylum),
        class: clean(tax.class),
        order: clean(tax.order),
        family: clean(tax.family),
        genus: clean(tax.genus)
      },
      scientificName: clean(raw?.scientificName),
      foreignNames: foreign,
      basicInfo: clean(raw?.basicInfo),
      etymology: clean(raw?.etymology),
      habitat: clean(raw?.habitat),
      ecology: clean(raw?.ecology),
      caution: clean(raw?.caution),
      tags
    };
  }

  function lookupVerifiedLocal(name) {
    const norm = name.trim().replace(/\s+/g, '');
    const db = window.YAEYAMA_AI_VERIFIED_DB || {};
    if (db[norm]) return normalizeAiResult(db[norm]);

    for (const [k, entry] of Object.entries(db)) {
      if (k.includes(norm) || norm.includes(k) || entry.reading === norm) {
        return normalizeAiResult(entry);
      }
    }

    const existing = (window.YAEYAMA_INITIAL_SPECIES || []).find(
      (s) => s.name === norm || s.name.includes(norm) || s.reading === norm
    );
    if (existing) {
      return normalizeAiResult({
        ...existing,
        verified: true,
        sourceNote: '八重山生き物図鑑 検証済みマスタデータより参照'
      });
    }
    return null;
  }

  async function autofillSpeciesByName(name, settings) {
    const query = (name || '').trim();
    if (!query) {
      return { found: false, message: 'まず生き物の名前を入力してください。', data: null };
    }

    // 1. サーバー側 Edge Function (ai-autofill -> Gemini)
    if (settings.aiEndpointUrl) {
      try {
        const res = await fetch(settings.aiEndpointUrl, {
          method: 'POST',
          headers: buildEdgeHeaders(settings, true),
          body: JSON.stringify({ name: query })
        });
        if (res.ok) {
          const data = normalizeAiResult(await res.json());
          return {
            found: data.verified,
            message: data.verified
              ? `AI（Gemini Edge Function）から確認済み項目のみ自動入力しました。不明な項目は空白のままにしています。${data.sourceNote ? `（${data.sourceNote}）` : ''}`
              : '信頼できるソースで該当する生物を特定できなかったため、全項目を空白のままにしました。',
            data
          };
        }
      } catch {
        // fall through to verified local DB
      }
    }

    // 2. Edge Function 未接続時: 内蔵の検証済み八重山リファレンスを参照
    const localHit = lookupVerifiedLocal(query);
    if (localHit) {
      return {
        found: true,
        message: `検証済み図鑑ソースから自動入力しました（${localHit.sourceNote}）。未確認の項目は空白のままです。`,
        data: localHit
      };
    }

    // 3. 信頼できるソースがない場合は絶対に推測せず全項目空白
    return {
      found: false,
      message: `「${query}」の信頼できるソースが見つかりませんでした（不明な項目は推測せず空白のままにしています）。Supabase Edge Function (ai-autofill) をデプロイすると、さらに幅広い生物をAI検索できます。`,
      data: normalizeAiResult({ verified: false })
    };
  }

  // =========================================================================
  // 5. Google イメージ検索 & 選択画像の保存（Google Drive 優先 / URLフォールバック）
  // =========================================================================
  function getGoogleImageSearchPageUrl(query) {
    const q = (query || '').trim();
    return `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(q)}`;
  }

  async function searchImages(query, settings) {
    const q = (query || '').trim();
    const googleImagesUrl = getGoogleImageSearchPageUrl(q);
    if (!q) {
      return { provider: 'none', googleImagesUrl, items: [] };
    }

    // 1. サーバー側 Edge Function (image-search -> Google Custom Search API)
    if (settings.imageSearchUrl) {
      try {
        const res = await fetch(settings.imageSearchUrl, {
          method: 'POST',
          headers: buildEdgeHeaders(settings, true),
          body: JSON.stringify({ query: q })
        });
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.items) && data.items.length > 0) {
            return {
              provider: data.provider || 'google_cse',
              googleImagesUrl,
              items: data.items
            };
          }
        }
      } catch {
        // fall through to public Wikimedia search
      }
    }

    // 2. フォールバック: Wikimedia Commons 公開画像検索API（CORS対応）
    try {
      const apiUrl =
        `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6` +
        `&gsrsearch=${encodeURIComponent(q)}&gsrlimit=8&prop=imageinfo&iiprop=url|mime` +
        `&iiurlwidth=640&format=json&origin=*`;
      const res = await fetch(apiUrl);
      if (res.ok) {
        const data = await res.json();
        const pages = Object.values(data?.query?.pages || {});
        const items = pages
          .map((p) => {
            const info = p.imageinfo?.[0];
            if (!info || !info.mime?.startsWith('image/')) return null;
            return {
              title: String(p.title || '').replace(/^File:/, ''),
              imageUrl: info.thumburl || info.url,
              thumbnailUrl: info.thumburl || info.url,
              contextLink: info.descriptionurl || '',
              source: 'Wikimedia Commons'
            };
          })
          .filter(Boolean);
        if (items.length > 0) {
          return { provider: 'wikimedia', googleImagesUrl, items };
        }
      }
    } catch {
      // offline or blocked
    }

    return { provider: 'web_link', googleImagesUrl, items: [] };
  }

  async function importImageUrlToMedia(imageUrl, label, settings) {
    const cleanUrl = (imageUrl || '').trim();
    const safeFileName = `${(label || 'yaeyama_image').replace(/[^\w.\-\u3040-\u30ff\u4e00-\u9fff]/g, '_')}.jpg`;
    const folderId = settings.driveFolderId || window.YAEYAMA_CONFIG.defaultDriveFolderId;
    let uploadWarning = '';

    // GAS Web App または drive-upload Edge Function が設定されていれば Google ドライブへ恒久保存
    if (settings.mediaProvider === 'google_drive' && settings.driveUploadUrl && /^https?:\/\//i.test(cleanUrl)) {
      try {
        let uploaded;
        if (isGasUrl(settings.driveUploadUrl)) {
          uploaded = await postGas(settings.driveUploadUrl, {
            action: 'importUrl',
            imageUrl: cleanUrl,
            fileName: safeFileName,
            folderId
          });
        } else {
          const res = await fetch(settings.driveUploadUrl, {
            method: 'POST',
            headers: buildEdgeHeaders(settings, true),
            body: JSON.stringify({ imageUrl: cleanUrl, fileName: safeFileName, folderId })
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          uploaded = await res.json();
        }
        if (uploaded && uploaded.ok && uploaded.url) {
          return {
            id: 'm-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
            type: 'image',
            src: uploaded.url,
            providerFileId: uploaded.providerFileId || '',
            storageProvider: 'google_drive',
            caption: '',
            isThumbnail: false
          };
        }
      } catch (err) {
        uploadWarning = `Googleドライブ保存に失敗（${err.message}）したためURL参照で登録しました`;
      }
    } else if (settings.mediaProvider === 'google_drive' && !settings.driveUploadUrl) {
      uploadWarning = 'GAS URL未設定のためURL参照で登録しました（設定でGAS URLを登録するとドライブに自動保存されます）';
    }

    const drive = parseGoogleDriveUrl(cleanUrl);
    if (drive) {
      return {
        id: 'm-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
        type: 'image',
        src: drive.imageSrc,
        providerFileId: drive.fileId,
        storageProvider: 'google_drive',
        caption: '',
        isThumbnail: false
      };
    }

    return {
      id: 'm-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
      type: 'image',
      src: cleanUrl,
      providerFileId: '',
      storageProvider: 'url',
      caption: '',
      isThumbnail: false,
      uploadWarning
    };
  }

  async function identifySpeciesFromImage(file, settings) {
    if (!file) {
      return { found: false, message: '画像が選択されていません。', data: null };
    }

    // 1. サーバー側 Edge Function (ai-autofill -> Gemini Vision)
    if (settings.aiEndpointUrl) {
      try {
        const dataUrl = await compressImageFile(file, 1024, 0.82);
        const comma = dataUrl.indexOf(',');
        const imageBase64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
        const res = await fetch(settings.aiEndpointUrl, {
          method: 'POST',
          headers: buildEdgeHeaders(settings, true),
          body: JSON.stringify({
            imageBase64,
            mimeType: 'image/jpeg',
            name: ''
          })
        });
        if (res.ok) {
          const data = normalizeAiResult(await res.json());
          return {
            found: data.verified,
            message: data.verified
              ? `撮影した写真から「${data.name || '生き物'}」を判定して自動入力しました。不明な項目は空白にしています。${data.sourceNote ? `（${data.sourceNote}）` : ''}`
              : '写真から生物を確実に特定できなかったため、各項目は空白のままにしました。名前を入力して「AI自動入力」もお試しください。',
            data
          };
        }
      } catch {
        // fall through to filename hint fallback
      }
    }

    // 2. フォールバック: ファイル名に既知の種名が含まれていれば検証済みデータで補完
    const stem = String(file.name || '')
      .replace(/\.[^.]+$/, '')
      .replace(/[_\-\d]+/g, ' ')
      .trim();
    if (stem) {
      const hit = lookupVerifiedLocal(stem);
      if (hit) {
        const matchedName = hit.name || stem;
        return {
          found: true,
          message: `撮影した写真を添付し、検証済みデータから自動入力しました（${hit.sourceNote}）。不明項目は空白です。`,
          data: { ...hit, name: matchedName }
        };
      }
    }

    return {
      found: false,
      message: '撮影した写真を添付しました。写真からのAI自動判定を使うには ai-autofill Edge Function のデプロイが必要です（名前を入力して「AI自動入力」も利用できます）。',
      data: normalizeAiResult({ verified: false })
    };
  }

  return {
    inferLangCode,
    speak,
    stopTts,
    uploadMediaFile,
    testDriveUploadConnection,
    getDriveFolderUrl,
    parseGoogleDriveUrl,
    getGoogleImageSearchPageUrl,
    searchImages,
    importImageUrlToMedia,
    testSupabaseConnection,
    syncSingleSpeciesToSupabase,
    deleteSpeciesFromSupabase,
    syncPushToSupabase,
    pullAllFromSupabase,
    autofillSpeciesByName,
    identifySpeciesFromImage
  };
})();
