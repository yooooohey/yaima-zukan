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
    if (src.includes('中国') || src.includes('台湾') || src.includes('chinese') || src.includes('中文')) return 'zh-TW';
    if (src.includes('韓国') || src.includes('korean') || src.includes('한국어')) return 'ko-KR';
    if (src.includes('フランス') || src.includes('french') || src.includes('français')) return 'fr-FR';
    if (src.includes('ドイツ') || src.includes('german') || src.includes('deutsch')) return 'de-DE';
    if (src.includes('スペイン') || src.includes('spanish') || src.includes('español')) return 'es-ES';
    if (src.includes('ロシア') || src.includes('russian') || src.includes('русский')) return 'ru-RU';
    if (src.includes('イタリア') || src.includes('italian') || src.includes('italiano')) return 'it-IT';
    if (src.includes('ポルトガル') || src.includes('portuguese') || src.includes('português')) return 'pt-BR';
    if (src.includes('トルコ') || src.includes('turkish') || src.includes('türkçe')) return 'tr-TR';
    if (src.includes('アラビア') || src.includes('arabic') || src.includes('العربية')) return 'ar-XA';
    if (src.includes('ヒンディー') || src.includes('hindi') || src.includes('हिन्दी')) return 'hi-IN';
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

  function speciesToRow(sp, opts = {}) {
    const includeCommonCategory = typeof opts === 'boolean' ? opts : opts.includeCommonCategory !== false;
    const includeHabitatPlaces = typeof opts === 'boolean' ? true : opts.includeHabitatPlaces !== false;
    const includeStatusFlags = typeof opts === 'boolean' ? true : opts.includeStatusFlags !== false;
    const includeRarity = typeof opts === 'boolean' ? true : opts.includeRarity !== false;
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
      row.common_category = sp.commonCategory || '';
    }
    if (includeHabitatPlaces) {
      row.habitat_places = Array.isArray(sp.habitatPlaces) ? sp.habitatPlaces : [];
    }
    if (includeStatusFlags) {
      row.status_flags = Array.isArray(sp.statusFlags) ? sp.statusFlags : [];
    }
    if (includeRarity) {
      const rVal = Number(sp.rarity || 0);
      row.rarity = Number.isFinite(rVal) ? Math.max(0, Math.min(5, Math.round(rVal))) : 0;
    }
    return row;
  }

  // Cache per-Supabase-base column capabilities to avoid repeated HTTP 400 retries
  const supabaseColumnSupport = new Map();

  function getSupabaseColFlags(base) {
    if (!supabaseColumnSupport.has(base)) {
      supabaseColumnSupport.set(base, {
        commonCategory: true,
        habitatPlaces: true,
        statusFlags: true,
        rarity: true
      });
    }
    return supabaseColumnSupport.get(base);
  }

  function getSupabaseMissingColumns(settings) {
    if (!settings?.supabaseUrl) return [];
    const base = settings.supabaseUrl.replace(/\/+$/, '');
    const flags = supabaseColumnSupport.get(base);
    if (!flags) return [];
    const missing = [];
    if (!flags.habitatPlaces) missing.push('habitat_places');
    if (!flags.commonCategory) missing.push('common_category');
    if (!flags.statusFlags) missing.push('status_flags');
    if (!flags.rarity) missing.push('rarity');
    return missing;
  }

  function chunkArray(arr, size) {
    const out = [];
    for (let i = 0; i < arr.length; i += size) {
      out.push(arr.slice(i, i + size));
    }
    return out;
  }

  async function upsertSpeciesRowsChunk(base, headers, chunk) {
    const flags = getSupabaseColFlags(base);
    const postRows = () =>
      fetch(`${base}/rest/v1/species?on_conflict=slug`, {
        method: 'POST',
        headers,
        body: JSON.stringify(
          chunk.map((sp) =>
            speciesToRow(sp, {
              includeCommonCategory: flags.commonCategory,
              includeHabitatPlaces: flags.habitatPlaces,
              includeStatusFlags: flags.statusFlags,
              includeRarity: flags.rarity
            })
          )
        )
      });

    let res = await postRows();
    for (let attempt = 0; attempt < 4 && !res.ok && res.status === 400; attempt++) {
      const errText = await res.clone().text().catch(() => '');
      let changed = false;
      if (flags.habitatPlaces && errText.includes('habitat_places')) {
        flags.habitatPlaces = false;
        changed = true;
      }
      if (flags.commonCategory && errText.includes('common_category')) {
        flags.commonCategory = false;
        changed = true;
      }
      if (flags.statusFlags && errText.includes('status_flags')) {
        flags.statusFlags = false;
        changed = true;
      }
      if (flags.rarity && errText.includes('rarity')) {
        flags.rarity = false;
        changed = true;
      }
      if (!changed) break;
      res = await postRows();
    }
    return res;
  }

  async function upsertSpeciesRows(base, headers, speciesList) {
    if (!Array.isArray(speciesList) || speciesList.length === 0) {
      return { ok: true, status: 200, rows: [] };
    }
    const chunks = chunkArray(speciesList, 100);
    const allSaved = [];
    // Run first chunk first so column-capability cache warms up before any parallel chunks
    const firstRes = await upsertSpeciesRowsChunk(base, headers, chunks[0]);
    if (!firstRes.ok) {
      return { ok: false, status: firstRes.status, rows: [] };
    }
    const firstRows = await firstRes.json().catch(() => []);
    if (Array.isArray(firstRows)) allSaved.push(...firstRows);

    if (chunks.length > 1) {
      const restResults = await Promise.all(
        chunks.slice(1).map(async (chunk) => {
          const res = await upsertSpeciesRowsChunk(base, headers, chunk);
          if (!res.ok) throw new Error(`Supabase同期エラー (HTTP ${res.status})`);
          const rows = await res.json().catch(() => []);
          return Array.isArray(rows) ? rows : [];
        })
      );
      restResults.forEach((rows) => allSaved.push(...rows));
    }
    return { ok: true, status: 200, rows: allSaved };
  }

  function buildMediaRowsForSpecies(speciesUuid, sp) {
    const validMedia = (sp.media || []).filter((m) => m && m.src && !String(m.src).startsWith('blob:'));
    let hasThumb = false;
    return validMedia.map((m, idx) => {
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
  }

  function encodeSpotWithCoords(c) {
    const rawLoc = String(c?.locationName || c?.spot || '')
      .replace(/@-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?/g, '')
      .trim();
    const lat = c?.lat !== null && c?.lat !== '' && c?.lat !== undefined ? Number(c.lat) : NaN;
    const lng = c?.lng !== null && c?.lng !== '' && c?.lng !== undefined ? Number(c.lng) : NaN;
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      return rawLoc ? `${rawLoc} @${lat.toFixed(6)},${lng.toFixed(6)}` : `@${lat.toFixed(6)},${lng.toFixed(6)}`;
    }
    return rawLoc;
  }

  function decodeSpotWithCoords(rawSpot) {
    const str = String(rawSpot || '').trim();
    const m = str.match(/@(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
    if (!m) return { locationName: str, lat: NaN, lng: NaN };
    const lat = Number(m[1]);
    const lng = Number(m[2]);
    const locationName = str.replace(/@-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?/g, '').trim();
    return {
      locationName,
      lat: Number.isFinite(lat) ? lat : NaN,
      lng: Number.isFinite(lng) ? lng : NaN
    };
  }

  function buildCommentRowsForSpecies(speciesUuid, sp, includeExtended = true) {
    return (sp.comments || []).map((c) => {
      const encodedSpot = encodeSpotWithCoords(c);
      const baseRow = {
        species_id: speciesUuid,
        author: c.author || '探検家',
        spot: encodedSpot,
        body: c.text || ''
      };
      if (!includeExtended) return baseRow;
      return {
        ...baseRow,
        location_name: c.locationName || decodeSpotWithCoords(encodedSpot).locationName || '',
        lat: typeof c.lat === 'number' && Number.isFinite(c.lat) ? c.lat : null,
        lng: typeof c.lng === 'number' && Number.isFinite(c.lng) ? c.lng : null,
        map_url: c.mapUrl || '',
        media: Array.isArray(c.media) ? c.media : []
      };
    });
  }

  async function syncRelationsForSpecies(base, headers, speciesUuid, sp) {
    const encodedUuid = encodeURIComponent(speciesUuid);
    const mediaRows = buildMediaRowsForSpecies(speciesUuid, sp);
    const commentRows = buildCommentRowsForSpecies(speciesUuid, sp, true);

    const syncMedia = async () => {
      const delRes = await fetch(`${base}/rest/v1/species_media?species_id=eq.${encodedUuid}`, {
        method: 'DELETE',
        headers
      });
      if (!delRes.ok) throw new Error(`メディア削除同期エラー (HTTP ${delRes.status})`);
      if (mediaRows.length > 0) {
        const postRes = await fetch(`${base}/rest/v1/species_media`, {
          method: 'POST',
          headers,
          body: JSON.stringify(mediaRows)
        });
        if (!postRes.ok) throw new Error(`メディア保存同期エラー (HTTP ${postRes.status})`);
      }
    };

    const syncComments = async () => {
      const delRes = await fetch(`${base}/rest/v1/species_comments?species_id=eq.${encodedUuid}`, {
        method: 'DELETE',
        headers
      });
      if (!delRes.ok) throw new Error(`コメント削除同期エラー (HTTP ${delRes.status})`);
      if (commentRows.length > 0) {
        let postRes = await fetch(`${base}/rest/v1/species_comments`, {
          method: 'POST',
          headers,
          body: JSON.stringify(commentRows)
        });
        if (postRes.status === 400) {
          const baseRows = buildCommentRowsForSpecies(speciesUuid, sp, false);
          postRes = await fetch(`${base}/rest/v1/species_comments`, {
            method: 'POST',
            headers,
            body: JSON.stringify(baseRows)
          });
        }
        if (!postRes.ok) throw new Error(`コメント保存同期エラー (HTTP ${postRes.status})`);
      }
    };

    // Run media and comments sync concurrently
    await Promise.all([syncMedia(), syncComments()]);
  }

  async function syncRelationsBatch(base, headers, speciesList, uuidBySlug) {
    const targetUuids = [];
    const allMediaRows = [];
    const allCommentRows = [];

    speciesList.forEach((sp) => {
      const uuid = uuidBySlug.get(sp.id);
      if (!uuid) return;
      targetUuids.push(uuid);
      allMediaRows.push(...buildMediaRowsForSpecies(uuid, sp));
      allCommentRows.push(...buildCommentRowsForSpecies(uuid, sp));
    });

    if (targetUuids.length === 0) return;

    // 1. Batch DELETE media & comments in parallel (80 UUIDs per chunk to stay well under URL length limits)
    const uuidChunks = chunkArray(targetUuids, 80);
    await Promise.all(
      uuidChunks.flatMap((chunk) => {
        const inList = chunk.map((u) => encodeURIComponent(u)).join(',');
        return [
          fetch(`${base}/rest/v1/species_media?species_id=in.(${inList})`, {
            method: 'DELETE',
            headers
          }).then((r) => {
            if (!r.ok) throw new Error(`メディア一括削除エラー (HTTP ${r.status})`);
          }),
          fetch(`${base}/rest/v1/species_comments?species_id=in.(${inList})`, {
            method: 'DELETE',
            headers
          }).then((r) => {
            if (!r.ok) throw new Error(`コメント一括削除エラー (HTTP ${r.status})`);
          })
        ];
      })
    );

    // 2. Batch INSERT media & comments in parallel (200 rows per chunk)
    const insertTasks = [];
    chunkArray(allMediaRows, 200).forEach((chunk) => {
      insertTasks.push(
        fetch(`${base}/rest/v1/species_media`, {
          method: 'POST',
          headers,
          body: JSON.stringify(chunk)
        }).then((r) => {
          if (!r.ok) throw new Error(`メディア一括登録エラー (HTTP ${r.status})`);
        })
      );
    });
    chunkArray(allCommentRows, 200).forEach((chunk) => {
      insertTasks.push(
        fetch(`${base}/rest/v1/species_comments`, {
          method: 'POST',
          headers,
          body: JSON.stringify(chunk)
        }).then(async (r) => {
          if (r.status === 400) {
            const baseChunk = chunk.map((row) => ({
              species_id: row.species_id,
              author: row.author,
              spot: row.spot,
              body: row.body
            }));
            const r2 = await fetch(`${base}/rest/v1/species_comments`, {
              method: 'POST',
              headers,
              body: JSON.stringify(baseChunk)
            });
            if (!r2.ok) throw new Error(`コメント一括登録エラー (HTTP ${r2.status})`);
            return;
          }
          if (!r.ok) throw new Error(`コメント一括登録エラー (HTTP ${r.status})`);
        })
      );
    });
    if (insertTasks.length > 0) {
      await Promise.all(insertTasks);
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

  async function syncSingleSpeciesToSupabase(sp, settings, options = {}) {
    if (!isSupabaseReady(settings) || !sp) return false;
    const base = settings.supabaseUrl.replace(/\/+$/, '');
    const headers = getSupabaseHeaders(settings);
    const result = await upsertSpeciesRows(base, headers, [sp]);
    if (!result.ok) throw new Error(`Supabase自動同期エラー (HTTP ${result.status})`);
    if (options.includeRelations !== false && Array.isArray(result.rows) && result.rows[0]?.id) {
      await syncRelationsForSpecies(base, headers, result.rows[0].id, sp);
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

  async function syncPushToSupabase(speciesList, settings, options = {}) {
    if (!isSupabaseReady(settings)) {
      throw new Error('Supabase の接続情報が未設定です');
    }
    if (!Array.isArray(speciesList) || speciesList.length === 0) {
      return 0;
    }
    const base = settings.supabaseUrl.replace(/\/+$/, '');
    const headers = getSupabaseHeaders(settings);

    const result = await upsertSpeciesRows(base, headers, speciesList);
    if (!result.ok) {
      throw new Error(`Supabase同期エラー (HTTP ${result.status})`);
    }
    if (options.includeRelations !== false) {
      const uuidBySlug = new Map((result.rows || []).map((r) => [r.slug, r.id]));
      await syncRelationsBatch(base, headers, speciesList, uuidBySlug);
    }
    return speciesList.length;
  }

  function mapSupabaseSpeciesRow(r) {
    const media = (r.species_media || [])
      .slice()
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
      .slice()
      .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
      .map((c) => {
        const decodedSpot = decodeSpotWithCoords(c.spot);
        let lat = c.lat !== null && c.lat !== '' && c.lat !== undefined ? Number(c.lat) : NaN;
        let lng = c.lng !== null && c.lng !== '' && c.lng !== undefined ? Number(c.lng) : NaN;
        const mapUrl = c.map_url || '';
        if ((!Number.isFinite(lat) || !Number.isFinite(lng)) && Number.isFinite(decodedSpot.lat) && Number.isFinite(decodedSpot.lng)) {
          lat = decodedSpot.lat;
          lng = decodedSpot.lng;
        }
        if ((!Number.isFinite(lat) || !Number.isFinite(lng)) && mapUrl) {
          const m = mapUrl.match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
          if (m) {
            const pLat = Number(m[1]);
            const pLng = Number(m[2]);
            if (Number.isFinite(pLat) && Number.isFinite(pLng)) {
              lat = pLat;
              lng = pLng;
            }
          }
        }
        const locName = c.location_name || decodedSpot.locationName || '';
        return {
          id: c.id,
          author: c.author || '探検家',
          spot: decodedSpot.locationName || '',
          locationName: locName,
          lat: Number.isFinite(lat) ? lat : null,
          lng: Number.isFinite(lng) ? lng : null,
          mapUrl: mapUrl || (Number.isFinite(lat) && Number.isFinite(lng) ? `https://www.google.com/maps?q=${lat},${lng}` : ''),
          media: Array.isArray(c.media) ? c.media : [],
          createdAt: c.created_at ? c.created_at.slice(0, 16).replace('T', ' ') : '',
          text: c.body || ''
        };
      });

    return {
      id: r.slug,
      name: r.name,
      reading: r.reading || '',
      localName: r.local_name || '',
      realm: r.realm,
      category: r.category,
      commonCategory: r.common_category || '',
      habitatPlaces: Array.isArray(r.habitat_places) ? r.habitat_places : undefined,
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
      statusFlags: Array.isArray(r.status_flags) && r.status_flags.length > 0 ? r.status_flags : undefined,
      rarity: typeof r.rarity === 'number' && Number.isFinite(r.rarity) ? Math.max(0, Math.min(5, Math.round(r.rarity))) : 0,
      media,
      tags: Array.isArray(r.tags) ? r.tags : [],
      comments,
      updatedAt: r.updated_at || r.created_at || ''
    };
  }

  async function pullAllFromSupabase(settings) {
    if (!isSupabaseReady(settings)) return null;
    const base = settings.supabaseUrl.replace(/\/+$/, '');
    const baseHeaders = getSupabaseHeaders(settings);
    const pageSize = 1000;
    const maxPages = 20;
    const allRows = [];

    for (let page = 0; page < maxPages; page++) {
      const from = page * pageSize;
      const to = from + pageSize - 1;
      const res = await fetch(
        `${base}/rest/v1/species?select=*,species_media(*),species_comments(*)&order=updated_at.desc`,
        {
          headers: {
            ...baseHeaders,
            Range: `${from}-${to}`,
            'Range-Unit': 'items'
          }
        }
      );
      if (res.status === 416) break;
      if (!res.ok) return page === 0 ? null : allRows.map(mapSupabaseSpeciesRow);
      const chunk = await res.json();
      if (!Array.isArray(chunk) || chunk.length === 0) break;
      allRows.push(...chunk);
      if (chunk.length < pageSize) break;
    }

    return allRows.map(mapSupabaseSpeciesRow);
  }

  async function fetchPublicCatalogFromEndpoint(endpointUrl, timeoutMs = 8000) {
    const cleanUrl = String(endpointUrl || '').trim();
    if (!cleanUrl || !/^https?:\/\//i.test(cleanUrl)) return null;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const res = await fetch(cleanUrl, {
        method: 'GET',
        mode: 'cors',
        credentials: 'omit',
        cache: 'no-store',
        signal: controller?.signal
      });
      if (!res.ok) return null;
      const parsed = await res.json();
      const species = Array.isArray(parsed) ? parsed : parsed?.species;
      if (!Array.isArray(species) || species.length === 0) return null;
      return {
        species,
        commonCategories: parsed && typeof parsed === 'object' ? parsed.commonCategories || null : null,
        categoryThumbnails: parsed && typeof parsed === 'object' ? parsed.categoryThumbnails || null : null,
        fetchedAt: parsed?.fetchedAt || ''
      };
    } catch {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  let supabaseAppSettingsTableMissing = false;

  function isSupabaseAppSettingsTableMissing() {
    return supabaseAppSettingsTableMissing;
  }

  async function pullAppSettingsFromSupabase(settings) {
    if (!isSupabaseReady(settings)) return null;
    const base = settings.supabaseUrl.replace(/\/+$/, '');
    const headers = getSupabaseHeaders(settings);
    try {
      const res = await fetch(`${base}/rest/v1/app_settings?select=key,value`, { headers });
      if (res.status === 404) {
        supabaseAppSettingsTableMissing = true;
        return { missingTable: true, commonCategories: null, categoryThumbnails: null };
      }
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        if (/PGRST205|42P01|app_settings/i.test(text)) {
          supabaseAppSettingsTableMissing = true;
          return { missingTable: true, commonCategories: null, categoryThumbnails: null };
        }
        return null;
      }
      supabaseAppSettingsTableMissing = false;
      const rows = await res.json();
      const map = {};
      if (Array.isArray(rows)) {
        rows.forEach((row) => {
          if (row?.key && row.value !== undefined) map[row.key] = row.value;
        });
      }
      return {
        missingTable: false,
        commonCategories: map.common_categories && typeof map.common_categories === 'object' ? map.common_categories : null,
        categoryThumbnails:
          map.category_thumbnails && typeof map.category_thumbnails === 'object' ? map.category_thumbnails : null
      };
    } catch {
      return null;
    }
  }

  async function pushAppSettingsToSupabase(entries, settings) {
    if (!isSupabaseReady(settings)) return { ok: false, skipped: true };
    if (!entries || typeof entries !== 'object') return { ok: true, count: 0 };
    const rows = Object.entries(entries)
      .filter(([k, v]) => k && v !== undefined && v !== null)
      .map(([key, value]) => ({ key, value }));
    if (rows.length === 0) return { ok: true, count: 0 };

    const base = settings.supabaseUrl.replace(/\/+$/, '');
    const headers = {
      ...getSupabaseHeaders(settings),
      Prefer: 'resolution=merge-duplicates,return=minimal'
    };
    try {
      const res = await fetch(`${base}/rest/v1/app_settings?on_conflict=key`, {
        method: 'POST',
        headers,
        body: JSON.stringify(rows)
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        if (res.status === 404 || /PGRST205|42P01|app_settings/i.test(text)) {
          supabaseAppSettingsTableMissing = true;
          return { ok: false, missingTable: true };
        }
        throw new Error(`設定同期エラー (${res.status}): ${text.slice(0, 140)}`);
      }
      supabaseAppSettingsTableMissing = false;
      return { ok: true, count: rows.length };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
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

  function lookupVerifiedLocal(name, scientificName = '') {
    const norm = String(name || '').trim().replace(/\s+/g, '');
    const normSci = String(scientificName || '').trim().toLowerCase();
    const db = window.YAEYAMA_AI_VERIFIED_DB || {};
    if (norm && db[norm]) return normalizeAiResult(db[norm]);

    for (const [k, entry] of Object.entries(db)) {
      if (
        (normSci && String(entry.scientificName || '').trim().toLowerCase() === normSci) ||
        (norm && (k.includes(norm) || norm.includes(k) || entry.reading === norm))
      ) {
        return normalizeAiResult(entry);
      }
    }

    const existing = (window.YAEYAMA_INITIAL_SPECIES || []).find(
      (s) =>
        (normSci && String(s.scientificName || '').trim().toLowerCase() === normSci) ||
        (norm && (s.name === norm || s.name.includes(norm) || s.reading === norm))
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

  async function autofillSpeciesByName(name, settings, options = {}) {
    const query = (name || '').trim();
    const sci = String(options?.scientificName || '').trim();
    if (!query && !sci) {
      return { found: false, message: 'まず生き物の名前または学名を入力してください。', data: null };
    }

    // 1. サーバー側 Edge Function (ai-autofill -> Gemini)
    if (settings.aiEndpointUrl) {
      try {
        const payload = sci ? { name: query || sci, scientificName: sci } : { name: query };
        const res = await fetch(settings.aiEndpointUrl, {
          method: 'POST',
          headers: buildEdgeHeaders(settings, true),
          body: JSON.stringify(payload)
        });
        if (res.ok) {
          const data = normalizeAiResult(await res.json());
          return {
            found: data.verified,
            message: data.verified
              ? `AI（Gemini Edge Function）から確認済み項目のみ取得しました。${data.sourceNote ? `（${data.sourceNote}）` : ''}`
              : '信頼できるソースで該当する生物を特定できなかったため、空欄のままにしました。',
            data
          };
        }
      } catch {
        // fall through to verified local DB
      }
    }

    // 2. Edge Function 未接続時: 内蔵の検証済み八重山リファレンスを参照
    const localHit = lookupVerifiedLocal(query, sci);
    if (localHit) {
      return {
        found: true,
        message: `検証済み図鑑ソースから補完しました（${localHit.sourceNote}）。未確認の項目は空白のままです。`,
        data: localHit
      };
    }

    // 3. 信頼できるソースがない場合は絶対に推測せず全項目空白
    return {
      found: false,
      message: `「${query || sci}」のAI補完ソースが見つかりませんでした（不明な項目は推測せず空白のままにしています）。Supabase Edge Function (ai-autofill) をデプロイすると、さらに幅広い生物をAI補完できます。`,
      data: normalizeAiResult({ verified: false })
    };
  }

  function extractBinomialFromText(text) {
    const raw = String(text || '');
    if (!raw) return '';
    // 「学名：Amphiprion ocellaris」「学名: Mobula alfredi」形式を最優先
    const explicit = raw.match(/学名[：:\s]*([A-Z][a-z]+(?:\s+[a-z-]+){1,2})/);
    if (explicit && explicit[1]) return explicit[1].trim();
    // 括弧内の二名法（例: (Amphiprion ocellaris) / （Mobula alfredi））
    const paren = raw.match(/[（(]\s*(?:学名[：:\s]*)?([A-Z][a-z]+\s+[a-z-]+(?:\s+[a-z-]+)?)\s*(?:[、,）)]|\d{4})/);
    if (paren && paren[1]) return paren[1].trim();
    return '';
  }

  async function searchScientificNameCandidates(query) {
    const q = String(query || '').trim();
    if (!q) return [];

    const qLower = q.toLowerCase();
    const qCompact = q.replace(/\s+/g, '');
    const candidates = [];
    const seenSci = new Set();

    const pushCandidate = (cand) => {
      const sci = String(cand?.scientificName || '').trim();
      if (!sci) return;
      const key = sci.toLowerCase();
      if (seenSci.has(key)) return;
      seenSci.add(key);
      const jp = String(cand.japaneseName || '').trim();
      const exactMatch =
        key === qLower ||
        (jp && (jp === q || jp.replace(/\s+/g, '') === qCompact));
      candidates.push({
        scientificName: sci,
        japaneseName: jp,
        englishName: String(cand.englishName || '').trim(),
        rank: String(cand.rank || 'species'),
        iconicTaxonName: String(cand.iconicTaxonName || ''),
        thumbnailUrl: isValidPhotoUrl(cand.thumbnailUrl) ? cand.thumbnailUrl : '',
        source: cand.source || 'iNaturalist',
        exactMatch
      });
    };

    const fetchInatCandidates = async () => {
      try {
        const url =
          `https://api.inaturalist.org/v1/taxa?q=${encodeURIComponent(q)}` +
          `&rank=species,subspecies,variety,genus&per_page=8&locale=ja`;
        const res = await fetch(url, { mode: 'cors', credentials: 'omit' });
        if (!res.ok) return [];
        const data = await res.json();
        return (Array.isArray(data?.results) ? data.results : []).map((t) => ({
          scientificName: String(t.name || '').trim(),
          japaneseName: String(t.preferred_common_name || '').trim(),
          englishName: String(t.english_common_name || '').trim(),
          rank: String(t.rank || ''),
          iconicTaxonName: String(t.iconic_taxon_name || ''),
          thumbnailUrl: t.default_photo?.square_url || t.default_photo?.medium_url || '',
          source: 'iNaturalist'
        }));
      } catch {
        return [];
      }
    };

    const fetchWikiCandidates = async () => {
      try {
        const searchUrl =
          `https://ja.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}` +
          `&srlimit=4&format=json&origin=*`;
        const sRes = await fetch(searchUrl, { mode: 'cors', credentials: 'omit' });
        if (!sRes.ok) return [];
        const sData = await sRes.json();
        const hits = Array.isArray(sData?.query?.search) ? sData.query.search : [];
        const titles = hits.map((h) => h.title).filter(Boolean).slice(0, 3);
        if (titles.length === 0) return [];

        const detailUrl =
          `https://ja.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(titles.join('|'))}` +
          `&redirects=1&prop=extracts|pageimages|langlinks&exintro=1&explaintext=1&lllang=en&piprop=thumbnail&pithumbsize=180&format=json&origin=*`;
        const dRes = await fetch(detailUrl, { mode: 'cors', credentials: 'omit' });
        if (!dRes.ok) return [];
        const dData = await dRes.json();
        const pages = Object.values(dData?.query?.pages || {}).filter((p) => p && !p.missing && p.pageid);

        const out = [];
        for (const p of pages) {
          let sci = extractBinomialFromText(p.extract || '');
          const enTitle = p.langlinks?.[0]?.['*'] || '';
          if (!sci && /^[A-Z][a-z]+(?:\s+[a-z-]+){1,2}$/.test(enTitle)) {
            sci = enTitle;
          }
          if (sci) {
            out.push({
              scientificName: sci,
              japaneseName: String(p.title || '').trim(),
              englishName: enTitle && enTitle !== sci ? enTitle : '',
              rank: 'species',
              iconicTaxonName: '',
              thumbnailUrl: p.thumbnail?.source || '',
              source: 'Wikipedia'
            });
          }
        }
        return out;
      } catch {
        return [];
      }
    };

    const [inatRes, wikiRes] = await Promise.allSettled([fetchInatCandidates(), fetchWikiCandidates()]);
    const inatList = inatRes.status === 'fulfilled' ? inatRes.value : [];
    const wikiList = wikiRes.status === 'fulfilled' ? wikiRes.value : [];

    // 1. iNaturalist の結果を優先登録
    inatList.forEach(pushCandidate);
    // 2. Wikipedia 抽出候補を追加
    wikiList.forEach(pushCandidate);
    // 3. ローカル検証済みDB（オフライン・フォールバック）
    const localHit = lookupVerifiedLocal(q);
    if (localHit?.scientificName) {
      pushCandidate({
        scientificName: localHit.scientificName,
        japaneseName: q,
        englishName: (localHit.foreignNames || []).find((f) => String(f.langCode || '').startsWith('en'))?.name || '',
        rank: 'species',
        thumbnailUrl: '',
        source: 'ローカル図鑑'
      });
    }

    // 完全一致を先頭に並べる
    candidates.sort((a, b) => Number(b.exactMatch) - Number(a.exactMatch));
    return candidates.slice(0, 6);
  }

  // =========================================================================
  // 5. Google イメージ検索 & 選択画像の保存（Google Drive 優先 / URLフォールバック）
  // =========================================================================
  function getGoogleImageSearchPageUrl(query) {
    const q = (query || '').trim();
    return `https://www.google.com/search?tbm=isch&tbs=il:cl&q=${encodeURIComponent(q)}`;
  }

  function isValidPhotoUrl(url) {
    if (!url || !/^https?:\/\//i.test(url)) return false;
    if (/\.(svg|ogv|ogg|webm|pdf|tif|tiff)(\?|$)/i.test(url)) return false;
    if (/flag_of_|_map\.|range_map|distribution_map|commons-logo|wikipedia-logo|ambox/i.test(url)) return false;
    return true;
  }

  function upgradeInatPhotoUrl(url, size = 'large') {
    if (!url) return '';
    return String(url).replace(/\/(square|small|medium|thumb)\./i, `/${size}.`);
  }

  /**
   * 商用利用可能な「CC0」または「CC BY（NC/ND/SAなし）」のみを許可するライセンス判定
   */
  function classifyAllowedPhotoLicense(rawLicense, licenseUrl = '') {
    const text = String(rawLicense || '').trim();
    const url = String(licenseUrl || '').trim().toLowerCase();
    const combined = `${text} ${url}`.toLowerCase();
    if (!text && !url) return { allowed: false, type: '', label: '' };

    // 1. CC0（パブリックドメイン・クレジット不要）
    if (
      /^cc[\s_-]?0(?:[\s_-]?1\.0|[\s_-]?1_0)?(?:\s|$)/i.test(text) ||
      /creativecommons\.org\/publicdomain\/zero\b/i.test(combined)
    ) {
      return { allowed: true, type: 'CC0', label: 'CC0' };
    }

    // 2. 非商用(NC)・改変禁止(ND)・継承(SA)が含まれるライセンスは除外
    if (
      /(?:^|[\s\-\/_])(nc|nd|sa)(?:$|[\s\-\/_0-9.])/i.test(text) ||
      /(noncommercial|noderiv|sharealike|by[-_]sa|by[-_]nc|by[-_]nd)/i.test(combined)
    ) {
      return { allowed: false, type: '', label: '' };
    }

    // 3. CC BY（商用OK・クレジット表記あり）
    const textMatch = text.match(/^cc[\s_-]?by(?:[\s_-]?(\d[\._]\d))?(?:[\s_-]+(?:unported|generic|igo|[a-z]{2}))?$/i);
    if (textMatch) {
      const ver = textMatch[1] ? textMatch[1].replace('_', '.') : '';
      return { allowed: true, type: 'CC BY', label: ver ? `CC BY ${ver}` : 'CC BY' };
    }
    const urlMatch = combined.match(/creativecommons\.org\/licenses\/by\/(\d\.\d)/i);
    if (urlMatch) {
      return { allowed: true, type: 'CC BY', label: `CC BY ${urlMatch[1]}` };
    }

    return { allowed: false, type: '', label: '' };
  }

  function cleanPhotoAuthor(raw) {
    let s = String(raw || '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&copy;/gi, '')
      .replace(/^(?:\(c\)|©|copyright)\s*/i, '')
      .replace(/,?\s*(?:some|all|no)\s+rights\s+reserved.*$/i, '')
      .replace(/,?\s*uploaded\s+by\b.*$/i, '')
      .replace(/\(\s*cc[\s-]?by[^)]*\)\s*$/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (s.length > 60) s = s.slice(0, 60).trim();
    return s;
  }

  /**
   * 写真のメモ（caption）へ自動記録するクレジット表記を生成
   * - CC BY の場合: クレジット表記を返す（例: © Author / CC BY 4.0 (iNaturalist)）
   * - CC0 の場合: クレジット不要のため空文字を返す
   */
  function formatPhotoCreditMemo(item) {
    if (!item || item.licenseType !== 'CC BY') return '';
    const lic = item.licenseLabel || 'CC BY';
    const author = cleanPhotoAuthor(item.author || item.attribution || '');
    const src = String(item.source || '').trim();
    if (author) {
      return `© ${author} / ${lic}${src ? ` (${src})` : ''}`;
    }
    return src ? `${src} / ${lic}` : lic;
  }

  async function fetchINaturalistPhotos(scientificName, fallbackName) {
    const sci = String(scientificName || '').trim();
    const fallback = String(fallbackName || '').trim();
    const q = sci || fallback;
    if (!q) return [];

    try {
      const searchUrl =
        `https://api.inaturalist.org/v1/taxa?q=${encodeURIComponent(q)}` +
        `&rank=species,subspecies,variety,genus&per_page=5&locale=ja`;
      const res = await fetch(searchUrl, { mode: 'cors', credentials: 'omit' });
      if (!res.ok) return [];
      const data = await res.json();
      const results = Array.isArray(data?.results) ? data.results : [];
      if (results.length === 0) return [];

      // 学名の完全一致を最優先
      let taxon =
        (sci && results.find((r) => String(r.name || '').trim().toLowerCase() === sci.toLowerCase())) ||
        results[0];

      const seen = new Set();
      const items = [];
      const tryPushInatPhoto = (photo, authorFallback = '', contextUrl = '') => {
        if (!photo) return;
        const lic = classifyAllowedPhotoLicense(photo.license_code || '');
        if (!lic.allowed) return;
        const rawUrl = photo.large_url || photo.medium_url || photo.url || '';
        const imageUrl = upgradeInatPhotoUrl(rawUrl, 'large');
        const thumbUrl = upgradeInatPhotoUrl(photo.medium_url || rawUrl, 'medium');
        if (!isValidPhotoUrl(imageUrl) || seen.has(imageUrl)) return;
        seen.add(imageUrl);
        const author = cleanPhotoAuthor(photo.attribution || '') || cleanPhotoAuthor(authorFallback);
        items.push({
          title: `${taxon.preferred_common_name || taxon.name || q} (${taxon.name || ''})`.replace(/\s*\(\)$/, ''),
          imageUrl,
          thumbnailUrl: thumbUrl || imageUrl,
          contextLink: contextUrl || (taxon.id ? `https://www.inaturalist.org/taxa/${taxon.id}` : 'https://www.inaturalist.org/'),
          source: 'iNaturalist',
          licenseType: lic.type,
          licenseLabel: lic.label,
          author,
          attribution: photo.attribution || (author ? `© ${author} (${lic.label})` : lic.label)
        });
      };

      // 1. taxon_photos から CC0 / CC BY の写真を抽出
      if (taxon.id) {
        try {
          const detailRes = await fetch(`https://api.inaturalist.org/v1/taxa/${taxon.id}`, {
            mode: 'cors',
            credentials: 'omit'
          });
          if (detailRes.ok) {
            const detailData = await detailRes.json();
            const fullTaxon = detailData?.results?.[0];
            if (fullTaxon) {
              taxon = fullTaxon;
              if (Array.isArray(fullTaxon.taxon_photos)) {
                fullTaxon.taxon_photos.forEach((tp) => {
                  if (items.length < 8) tryPushInatPhoto(tp?.photo);
                });
              }
            }
          }
        } catch {}
      }
      if (items.length === 0 && taxon.default_photo) {
        tryPushInatPhoto(taxon.default_photo);
      }

      // 2. CC0 / CC BY の写真が不足する場合は、観察記録APIを photo_license=cc0,cc-by で直接検索
      if (items.length < 6 && taxon.id) {
        try {
          const obsUrl =
            `https://api.inaturalist.org/v1/observations?taxon_id=${taxon.id}` +
            `&photo_license=cc0,cc-by&photos=true&quality_grade=research&per_page=12&order_by=votes`;
          const obsRes = await fetch(obsUrl, { mode: 'cors', credentials: 'omit' });
          if (obsRes.ok) {
            const obsData = await obsRes.json();
            const obsList = Array.isArray(obsData?.results) ? obsData.results : [];
            for (const obs of obsList) {
              const userLabel = obs?.user?.name || obs?.user?.login || '';
              const obsLink = obs?.uri || (obs?.id ? `https://www.inaturalist.org/observations/${obs.id}` : '');
              for (const ph of obs?.photos || []) {
                tryPushInatPhoto(ph, userLabel, obsLink);
                if (items.length >= 8) break;
              }
              if (items.length >= 8) break;
            }
          }
        } catch {}
      }

      // CC0 を優先しつつ最大 8 件返却
      items.sort((a, b) => (a.licenseType === 'CC0' ? 0 : 1) - (b.licenseType === 'CC0' ? 0 : 1));
      return items.slice(0, 8);
    } catch {
      return [];
    }
  }

  async function fetchWikimediaFilesByNames(fileNames, sourceLabel = 'Wikimedia Commons', fallbackContextMap = new Map()) {
    const cleanNames = Array.from(
      new Set(
        (fileNames || [])
          .map((n) => String(n || '').trim().replace(/^(?:File|ファイル|Image|画像):/i, ''))
          .filter(Boolean)
          .map((n) => `File:${n}`)
      )
    ).slice(0, 15);
    if (cleanNames.length === 0) return [];

    try {
      const apiUrl =
        `https://commons.wikimedia.org/w/api.php?action=query&titles=${encodeURIComponent(cleanNames.join('|'))}` +
        `&prop=imageinfo&iiprop=url|mime|size|extmetadata&iiurlwidth=1000&format=json&origin=*`;
      const res = await fetch(apiUrl, { mode: 'cors', credentials: 'omit' });
      if (!res.ok) return [];
      const data = await res.json();
      const pages = Object.values(data?.query?.pages || {});
      const items = [];
      const seen = new Set();
      for (const p of pages) {
        const info = Array.isArray(p?.imageinfo) ? p.imageinfo[0] : null;
        if (!info) continue;
        const mime = String(info.mime || '').toLowerCase();
        if (!mime.startsWith('image/jpeg') && !mime.startsWith('image/png') && !mime.startsWith('image/webp')) continue;
        if ((info.width || 0) < 280 || (info.height || 0) < 180) continue;

        const lic = classifyAllowedPhotoLicense(
          info?.extmetadata?.LicenseShortName?.value || info?.extmetadata?.License?.value || '',
          info?.extmetadata?.LicenseUrl?.value || ''
        );
        if (!lic.allowed) continue;

        const imageUrl = info.thumburl || info.url || '';
        const thumbUrl = info.thumburl || imageUrl;
        if (!isValidPhotoUrl(imageUrl) || seen.has(imageUrl)) continue;
        seen.add(imageUrl);

        const author = cleanPhotoAuthor(
          info?.extmetadata?.Artist?.value || info?.extmetadata?.Credit?.value || ''
        );
        const titleClean = String(p.title || '').replace(/^File:/i, '');
        items.push({
          title: titleClean,
          imageUrl,
          thumbnailUrl: thumbUrl,
          contextLink: fallbackContextMap.get(titleClean) || info.descriptionurl || `https://commons.wikimedia.org/wiki/${encodeURIComponent(p.title || '')}`,
          source: sourceLabel,
          licenseType: lic.type,
          licenseLabel: lic.label,
          author,
          attribution: author ? `© ${author} (${lic.label})` : lic.label
        });
      }
      items.sort((a, b) => (a.licenseType === 'CC0' ? 0 : 1) - (b.licenseType === 'CC0' ? 0 : 1));
      return items;
    } catch {
      return [];
    }
  }

  async function fetchWikipediaPageImageNames(langSubdomain, title) {
    const clean = String(title || '').trim();
    if (!clean) return null;
    try {
      const apiUrl =
        `https://${langSubdomain}.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(clean)}` +
        `&redirects=1&prop=pageimages|images|info&piprop=name&imlimit=50&inprop=url&format=json&origin=*`;
      const res = await fetch(apiUrl, { mode: 'cors', credentials: 'omit' });
      if (!res.ok) return null;
      const data = await res.json();
      const pages = Object.values(data?.query?.pages || {});
      const page = pages.find((p) => p && !p.missing);
      if (!page) return null;
      const names = [];
      if (page.pageimage) names.push(String(page.pageimage).replace(/^(?:File|ファイル|Image|画像):/i, ''));
      if (Array.isArray(page.images)) {
        page.images.forEach((im) => {
          const t = String(im?.title || '').trim();
          if (!t) return;
          if (!/\.(jpe?g|png|webp)$/i.test(t)) return;
          if (/(map|range|distribution|status_iucn|commons-logo|wiki|icon|symbol|flag|diagram|cladogram)/i.test(t)) return;
          const cleanName = t.replace(/^(?:File|ファイル|Image|画像):/i, '');
          if (!names.includes(cleanName)) names.push(cleanName);
        });
      }
      if (names.length === 0) return null;
      return {
        fileNames: names.slice(0, 12),
        pageUrl: page.fullurl || `https://${langSubdomain}.wikipedia.org/wiki/${encodeURIComponent(page.title || clean)}`
      };
    } catch {
      return null;
    }
  }

  async function fetchWikipediaPhotos(scientificName, japaneseName) {
    const sci = String(scientificName || '').trim();
    const jp = String(japaneseName || '').trim();
    if (!sci && !jp) return [];

    // 記事の代表画像および本文内写真ファイル名を取得し、Wikimedia Commons の extmetadata で CC0 / CC BY のみ許可
    const tasks = [];
    if (sci) tasks.push(fetchWikipediaPageImageNames('en', sci));
    if (jp) tasks.push(fetchWikipediaPageImageNames('ja', jp));
    if (sci && !jp) tasks.push(fetchWikipediaPageImageNames('ja', sci));

    const settled = await Promise.allSettled(tasks);
    const fileNames = [];
    const ctxMap = new Map();
    settled.forEach((r) => {
      if (r.status === 'fulfilled' && Array.isArray(r.value?.fileNames)) {
        r.value.fileNames.forEach((fn) => {
          fileNames.push(fn);
          const key = fn.replace(/_/g, ' ');
          if (!ctxMap.has(key) && r.value.pageUrl) {
            ctxMap.set(key, r.value.pageUrl);
          }
        });
      }
    });
    if (fileNames.length === 0) return [];
    return fetchWikimediaFilesByNames(fileNames, 'Wikipedia', ctxMap);
  }

  async function fetchWikimediaCommonsPhotos(scientificName, fallbackName) {
    const sci = String(scientificName || '').trim();
    const fallback = String(fallbackName || '').trim();
    const q = sci || fallback;
    if (!q) return [];
    try {
      const apiUrl =
        `https://commons.wikimedia.org/w/api.php?action=query&generator=search` +
        `&gsrnamespace=6&gsrsearch=${encodeURIComponent(q)}&gsrlimit=20` +
        `&prop=imageinfo&iiprop=url|mime|size|extmetadata&iiurlwidth=1000&format=json&origin=*`;
      const res = await fetch(apiUrl, { mode: 'cors', credentials: 'omit' });
      if (!res.ok) return [];
      const data = await res.json();
      const pages = Object.values(data?.query?.pages || {}).sort((a, b) => (a.index || 0) - (b.index || 0));
      const items = [];
      const seen = new Set();
      for (const p of pages) {
        const info = Array.isArray(p?.imageinfo) ? p.imageinfo[0] : null;
        if (!info) continue;
        const mime = String(info.mime || '').toLowerCase();
        if (!mime.startsWith('image/jpeg') && !mime.startsWith('image/png') && !mime.startsWith('image/webp')) continue;
        if ((info.width || 0) < 320 || (info.height || 0) < 200) continue;

        const lic = classifyAllowedPhotoLicense(
          info?.extmetadata?.LicenseShortName?.value || info?.extmetadata?.License?.value || '',
          info?.extmetadata?.LicenseUrl?.value || ''
        );
        if (!lic.allowed) continue;

        const imageUrl = info.thumburl || info.url || '';
        const thumbUrl = info.thumburl || imageUrl;
        if (!isValidPhotoUrl(imageUrl) || seen.has(imageUrl)) continue;
        seen.add(imageUrl);
        const author = cleanPhotoAuthor(
          info?.extmetadata?.Artist?.value || info?.extmetadata?.Credit?.value || ''
        );
        items.push({
          title: String(p.title || q).replace(/^File:/i, ''),
          imageUrl,
          thumbnailUrl: thumbUrl,
          contextLink: info.descriptionurl || `https://commons.wikimedia.org/wiki/${encodeURIComponent(p.title || '')}`,
          source: 'Wikimedia Commons',
          licenseType: lic.type,
          licenseLabel: lic.label,
          author,
          attribution: author ? `© ${author} (${lic.label})` : lic.label
        });
        if (items.length >= 6) break;
      }
      items.sort((a, b) => (a.licenseType === 'CC0' ? 0 : 1) - (b.licenseType === 'CC0' ? 0 : 1));
      return items;
    } catch {
      return [];
    }
  }

  async function searchBioDatabasePhotos({ scientificName = '', name = '', query = '' } = {}) {
    const sci = String(scientificName || '').trim();
    const jp = String(name || '').trim();
    const q = String(query || '').trim();
    const inatQuerySci = sci || (/^[A-Za-z][a-z]+(?:\s+[a-z-]+){1,2}$/.test(q) ? q : '');
    const inatFallback = jp || q;

    const [inatRes, wikiRes, commonsRes] = await Promise.allSettled([
      fetchINaturalistPhotos(inatQuerySci, inatFallback),
      fetchWikipediaPhotos(inatQuerySci || q, jp || (!inatQuerySci ? q : '')),
      fetchWikimediaCommonsPhotos(inatQuerySci || q, jp || q)
    ]);

    const combined = [];
    const seen = new Set();
    const sources = [];

    if (inatRes.status === 'fulfilled' && inatRes.value.length > 0) {
      sources.push('iNaturalist');
      inatRes.value.forEach((it) => {
        if (!seen.has(it.imageUrl)) {
          seen.add(it.imageUrl);
          combined.push(it);
        }
      });
    }
    if (wikiRes.status === 'fulfilled' && wikiRes.value.length > 0) {
      sources.push('Wikipedia');
      wikiRes.value.forEach((it) => {
        if (!seen.has(it.imageUrl)) {
          seen.add(it.imageUrl);
          combined.push(it);
        }
      });
    }
    if (commonsRes.status === 'fulfilled' && commonsRes.value.length > 0) {
      sources.push('Commons');
      commonsRes.value.forEach((it) => {
        if (!seen.has(it.imageUrl)) {
          seen.add(it.imageUrl);
          combined.push(it);
        }
      });
    }

    return { items: combined, sources };
  }

  function isLikelyScientificName(text) {
    return /^[A-Za-z][a-z-]+(?:\s+[a-z-]+){0,2}$/.test(String(text || '').trim());
  }

  async function resolveScientificNameForBioDb(scientificName, fallbackName) {
    const sci = String(scientificName || '').trim();
    if (isLikelyScientificName(sci)) return sci;
    const fb = String(fallbackName || '').trim();
    if (isLikelyScientificName(fb)) return fb;
    const q = sci || fb;
    if (!q) return '';
    try {
      const cands = await searchScientificNameCandidates(q);
      const best = cands.find((c) => c.exactMatch) || cands[0];
      if (best?.scientificName) return String(best.scientificName).trim();
    } catch {}
    return q;
  }

  function buildFastThumbnailUrl(rawUrl) {
    const u = String(rawUrl || '').trim();
    if (!u) return '';
    if (/inaturalist-open-data\.s3\.amazonaws\.com\/photos\/\d+\/original\./i.test(u)) {
      return u.replace(/\/original\./i, '/medium.');
    }
    return u;
  }

  function isDirectImageUrl(rawUrl) {
    const u = String(rawUrl || '').trim();
    if (!/^https?:\/\//i.test(u)) return false;
    if (/\.(pdf|mp3|wav|ogg|mp4|mov|webm|zip|txt|xml|json)(?:[?#]|$)/i.test(u)) return false;
    return true;
  }

  /**
   * GBIF（Global Biodiversity Information Facility）から CC0 / CC BY 写真を取得
   */
  async function fetchGbifPhotos(scientificName, fallbackName, options = {}) {
    const sourceLabel = options.sourceLabel || 'GBIF';
    const limit = Math.min(24, Math.max(6, Number(options.limit) || 16));
    const targetSci = await resolveScientificNameForBioDb(scientificName, fallbackName);
    if (!targetSci) return { items: [], taxonUrl: '', matchedName: '' };

    try {
      let usageKey = null;
      let matchedName = targetSci;
      let taxonUrl = '';

      if (isLikelyScientificName(targetSci)) {
        const matchRes = await fetch(
          `https://api.gbif.org/v1/species/match?name=${encodeURIComponent(targetSci)}`,
          { mode: 'cors', credentials: 'omit' }
        );
        if (matchRes.ok) {
          const matchData = await matchRes.json();
          if (matchData && matchData.matchType !== 'NONE') {
            usageKey = matchData.usageKey || matchData.speciesKey || matchData.acceptedUsageKey || null;
            if (matchData.canonicalName || matchData.scientificName) {
              matchedName = matchData.canonicalName || matchData.scientificName;
            }
          }
        }
      }

      if (usageKey) {
        taxonUrl = `https://www.gbif.org/species/${usageKey}`;
      }

      const occParams = new URLSearchParams({
        mediaType: 'StillImage',
        limit: String(limit)
      });
      occParams.append('license', 'CC0_1_0');
      occParams.append('license', 'CC_BY_4_0');
      if (usageKey) {
        occParams.set('taxonKey', String(usageKey));
      } else {
        occParams.set('q', targetSci);
      }

      const occRes = await fetch(`https://api.gbif.org/v1/occurrence/search?${occParams.toString()}`, {
        mode: 'cors',
        credentials: 'omit'
      });
      if (!occRes.ok) return { items: [], taxonUrl, matchedName };
      const occData = await occRes.json();
      const results = Array.isArray(occData?.results) ? occData.results : [];

      const items = [];
      const seen = new Set();
      for (const rec of results) {
        const mediaArr = Array.isArray(rec?.media) ? rec.media : [];
        for (const m of mediaArr) {
          if (m?.type && String(m.type).toLowerCase() !== 'stillimage') continue;
          const imgUrl = String(m?.identifier || m?.references || '').trim();
          if (!isDirectImageUrl(imgUrl) || seen.has(imgUrl)) continue;
          const lic = classifyAllowedPhotoLicense(m?.license || rec?.license || '', m?.license || rec?.license || '');
          if (!lic.allowed) continue;
          seen.add(imgUrl);
          const author = cleanPhotoAuthor(m?.creator || m?.rightsHolder || rec?.recordedBy || rec?.datasetName || '');
          const title = rec?.species || rec?.scientificName || matchedName || fallbackName || targetSci;
          items.push({
            title: `${title} (${sourceLabel})`,
            imageUrl: imgUrl,
            thumbnailUrl: buildFastThumbnailUrl(imgUrl),
            source: sourceLabel,
            licenseType: lic.type,
            licenseLabel: lic.label,
            author,
            attribution: author ? `© ${author} (${lic.label})` : `${sourceLabel} (${lic.label})`
          });
          if (items.length >= 12) break;
        }
        if (items.length >= 12) break;
      }

      return { items, taxonUrl, matchedName };
    } catch {
      return { items: [], taxonUrl: '', matchedName: targetSci };
    }
  }

  /**
   * OBIS（Ocean Biodiversity Information System）で海洋分類群を照合し CC0 / CC BY 写真を取得
   */
  async function fetchObisPhotos(scientificName, fallbackName) {
    const targetSci = await resolveScientificNameForBioDb(scientificName, fallbackName);
    if (!targetSci) return { items: [], taxonUrl: '', matchedName: '' };

    let taxonId = null;
    let acceptedName = targetSci;
    let taxonUrl = '';
    const items = [];
    const seen = new Set();

    try {
      const taxRes = await fetch(
        `https://api.obis.org/v3/taxon/${encodeURIComponent(targetSci)}`,
        { mode: 'cors', credentials: 'omit' }
      );
      if (taxRes.ok) {
        const taxData = await taxRes.json();
        const results = Array.isArray(taxData?.results) ? taxData.results : [];
        const picked =
          results.find((r) => String(r.taxonomicStatus || '').toLowerCase() === 'accepted') ||
          results[0];
        if (picked) {
          taxonId = picked.taxonID || picked.acceptedNameUsageID || null;
          acceptedName = String(picked.acceptedNameUsage || picked.scientificName || targetSci).trim();
          if (taxonId) taxonUrl = `https://obis.org/taxon/${taxonId}`;
        }
      }

      // 1. OBIS オカレンスに直接添付された associatedMedia / multimedia があれば優先取得
      if (taxonId) {
        try {
          const occRes = await fetch(
            `https://api.obis.org/v3/occurrence?taxonid=${encodeURIComponent(taxonId)}&extensions=Multimedia&size=25`,
            { mode: 'cors', credentials: 'omit' }
          );
          if (occRes.ok) {
            const occData = await occRes.json();
            const rows = Array.isArray(occData?.results) ? occData.results : [];
            for (const row of rows) {
              const rawMedia = [];
              if (typeof row?.associatedMedia === 'string' && row.associatedMedia.trim()) {
                row.associatedMedia.split(/[|\s,;]+/).forEach((u) => rawMedia.push({ url: u.trim(), lic: row.license, author: row.rightsHolder || row.recordedBy }));
              }
              if (Array.isArray(row?.multimedia)) {
                row.multimedia.forEach((m) => rawMedia.push({ url: m?.identifier || m?.accessURI || '', lic: m?.license || row.license, author: m?.creator || m?.rightsHolder || row.rightsHolder }));
              }
              for (const rm of rawMedia) {
                if (!isDirectImageUrl(rm.url) || seen.has(rm.url)) continue;
                const lic = classifyAllowedPhotoLicense(rm.lic || '', rm.lic || '');
                if (!lic.allowed) continue;
                seen.add(rm.url);
                const author = cleanPhotoAuthor(rm.author || '');
                items.push({
                  title: `${acceptedName} (OBIS)`,
                  imageUrl: rm.url,
                  thumbnailUrl: buildFastThumbnailUrl(rm.url),
                  source: 'OBIS',
                  licenseType: lic.type,
                  licenseLabel: lic.label,
                  author,
                  attribution: author ? `© ${author} (${lic.label})` : `OBIS (${lic.label})`
                });
              }
            }
          }
        } catch {}
      }

      // 2. OBIS で特定した有効学名（acceptedName）を用いて GBIF / Wikimedia Commons から CC0 / CC BY 海洋写真を補完
      if (items.length < 8 && (taxonId || acceptedName)) {
        const [gbifRes, commonsRes] = await Promise.allSettled([
          fetchGbifPhotos(acceptedName, fallbackName, { sourceLabel: 'OBIS', limit: 14 }),
          fetchWikimediaCommonsPhotos(acceptedName, fallbackName)
        ]);
        const addMapped = (arr) => {
          (arr || []).forEach((it) => {
            if (!it?.imageUrl || seen.has(it.imageUrl)) return;
            if (it.licenseType !== 'CC0' && it.licenseType !== 'CC BY') return;
            seen.add(it.imageUrl);
            items.push({ ...it, source: 'OBIS' });
          });
        };
        if (gbifRes.status === 'fulfilled') addMapped(gbifRes.value?.items);
        if (commonsRes.status === 'fulfilled' && items.length < 10) addMapped(commonsRes.value);
      }

      return { items: items.slice(0, 12), taxonUrl, matchedName: acceptedName };
    } catch {
      return { items, taxonUrl, matchedName: acceptedName };
    }
  }

  /**
   * WoRMS（World Register of Marine Species）で海洋標準学名・シノニムを照合し CC0 / CC BY 写真を取得
   */
  async function fetchWormsPhotos(scientificName, fallbackName) {
    const targetSci = await resolveScientificNameForBioDb(scientificName, fallbackName);
    if (!targetSci) return { items: [], taxonUrl: '', matchedName: '' };

    let aphiaId = null;
    let validName = targetSci;
    let taxonUrl = '';
    const synonyms = [];

    try {
      const recRes = await fetch(
        `https://www.marinespecies.org/rest/AphiaRecordsByName/${encodeURIComponent(targetSci)}?like=true&marine_only=false`,
        { mode: 'cors', credentials: 'omit' }
      );
      if (recRes.ok && recRes.status !== 204) {
        const records = await recRes.json();
        if (Array.isArray(records) && records.length > 0) {
          const picked =
            records.find((r) => String(r.status || '').toLowerCase() === 'accepted' && String(r.scientificname || '').toLowerCase() === targetSci.toLowerCase()) ||
            records.find((r) => String(r.status || '').toLowerCase() === 'accepted') ||
            records[0];
          if (picked) {
            aphiaId = picked.valid_AphiaID || picked.AphiaID || null;
            validName = String(picked.valid_name || picked.scientificname || targetSci).trim();
            taxonUrl = picked.url || (aphiaId ? `https://www.marinespecies.org/aphia.php?p=taxdetails&id=${aphiaId}` : '');
            if (picked.scientificname && picked.scientificname.toLowerCase() !== validName.toLowerCase()) {
              synonyms.push(picked.scientificname);
            }
          }
        }
      }

      const items = [];
      const seen = new Set();
      const pushTagged = (arr) => {
        (arr || []).forEach((it) => {
          if (!it?.imageUrl || seen.has(it.imageUrl)) return;
          if (it.licenseType !== 'CC0' && it.licenseType !== 'CC BY') return;
          seen.add(it.imageUrl);
          items.push({ ...it, source: 'WoRMS' });
        });
      };

      // WoRMS 確定の有効学名で CC0 / CC BY 写真を並列取得
      const [gbifRes, commonsRes] = await Promise.allSettled([
        fetchGbifPhotos(validName, fallbackName, { sourceLabel: 'WoRMS', limit: 14 }),
        fetchWikimediaCommonsPhotos(validName, fallbackName)
      ]);
      if (gbifRes.status === 'fulfilled') pushTagged(gbifRes.value?.items);
      if (commonsRes.status === 'fulfilled') pushTagged(commonsRes.value);

      // 有効学名で候補が少ない場合は WoRMS のシノニム（旧学名）も照会
      if (items.length < 4 && aphiaId) {
        try {
          const synRes = await fetch(
            `https://www.marinespecies.org/rest/AphiaSynonymsByAphiaID/${encodeURIComponent(aphiaId)}`,
            { mode: 'cors', credentials: 'omit' }
          );
          if (synRes.ok && synRes.status !== 204) {
            const synList = await synRes.json();
            if (Array.isArray(synList)) {
              synList.slice(0, 3).forEach((s) => {
                const sn = String(s?.scientificname || '').trim();
                if (sn && sn.toLowerCase() !== validName.toLowerCase() && !synonyms.includes(sn)) {
                  synonyms.push(sn);
                }
              });
            }
          }
        } catch {}

        for (const syn of synonyms.slice(0, 2)) {
          if (items.length >= 8) break;
          const synGbif = await fetchGbifPhotos(syn, '', { sourceLabel: 'WoRMS', limit: 8 });
          pushTagged(synGbif?.items);
        }
      }

      return { items: items.slice(0, 12), taxonUrl, matchedName: validName };
    } catch {
      return { items: [], taxonUrl, matchedName: validName };
    }
  }

  /**
   * Catalogue of Life（ChecklistBank API）で正式分類名・シノニムを照合し CC0 / CC BY 写真を取得
   */
  async function fetchColPhotos(scientificName, fallbackName) {
    const rawQ = String(scientificName || fallbackName || '').trim();
    const targetSci = await resolveScientificNameForBioDb(scientificName, fallbackName);
    const searchQ = targetSci || rawQ;
    if (!searchQ) return { items: [], taxonUrl: '', matchedName: '' };

    let colId = '';
    let acceptedName = targetSci || rawQ;
    let taxonUrl = '';
    const items = [];
    const seen = new Set();

    const pushTagged = (arr) => {
      (arr || []).forEach((it) => {
        if (!it?.imageUrl || seen.has(it.imageUrl)) return;
        if (it.licenseType !== 'CC0' && it.licenseType !== 'CC BY') return;
        seen.add(it.imageUrl);
        items.push({ ...it, source: 'Catalogue of Life' });
      });
    };

    try {
      const srchRes = await fetch(
        `https://api.checklistbank.org/dataset/3LR/nameusage/search?q=${encodeURIComponent(searchQ)}&limit=5`,
        { mode: 'cors', credentials: 'omit' }
      );
      if (srchRes.ok) {
        const srchData = await srchRes.json();
        const list = Array.isArray(srchData?.result) ? srchData.result : [];
        const picked =
          list.find((r) => r?.usage?.status === 'accepted' && r?.usage?.name?.rank === 'species') ||
          list.find((r) => r?.usage?.status === 'accepted') ||
          list[0];
        if (picked) {
          const acceptedObj = picked.usage?.accepted || picked.usage;
          colId = String(acceptedObj?.id || picked.id || '').trim();
          const sciFromCol =
            acceptedObj?.name?.scientificName ||
            picked.usage?.name?.scientificName ||
            acceptedName;
          acceptedName = String(sciFromCol).trim();
          if (colId) {
            taxonUrl = `https://www.catalogueoflife.org/data/taxon/${encodeURIComponent(colId)}`;
          }
        }
      }

      // 1. COL 直接メディア API を確認
      if (colId) {
        try {
          const mediaRes = await fetch(
            `https://api.checklistbank.org/dataset/3LR/taxon/${encodeURIComponent(colId)}/media`,
            { mode: 'cors', credentials: 'omit' }
          );
          if (mediaRes.ok) {
            const mediaList = await mediaRes.json();
            if (Array.isArray(mediaList)) {
              mediaList.forEach((m) => {
                const imgUrl = String(m?.url || '').trim();
                if (!isDirectImageUrl(imgUrl) || seen.has(imgUrl)) return;
                const lic = classifyAllowedPhotoLicense(m?.license || '', m?.license || '');
                if (!lic.allowed) return;
                seen.add(imgUrl);
                const author = cleanPhotoAuthor(m?.capturedBy || m?.rightsHolder || '');
                items.push({
                  title: `${acceptedName} (Catalogue of Life)`,
                  imageUrl: imgUrl,
                  thumbnailUrl: buildFastThumbnailUrl(imgUrl),
                  source: 'Catalogue of Life',
                  licenseType: lic.type,
                  licenseLabel: lic.label,
                  author,
                  attribution: author ? `© ${author} (${lic.label})` : `Catalogue of Life (${lic.label})`
                });
              });
            }
          }
        } catch {}
      }

      // 2. COL で特定した正式学名を用いて GBIF / Wikimedia Commons から CC0 / CC BY 写真を補完
      if (items.length < 8 && acceptedName) {
        const [gbifRes, commonsRes] = await Promise.allSettled([
          fetchGbifPhotos(acceptedName, fallbackName, { sourceLabel: 'Catalogue of Life', limit: 14 }),
          fetchWikimediaCommonsPhotos(acceptedName, fallbackName)
        ]);
        if (gbifRes.status === 'fulfilled') pushTagged(gbifRes.value?.items);
        if (commonsRes.status === 'fulfilled') pushTagged(commonsRes.value);
      }

      return { items: items.slice(0, 12), taxonUrl, matchedName: acceptedName };
    } catch {
      return { items: items.slice(0, 12), taxonUrl, matchedName: acceptedName };
    }
  }

  // =========================================================================
  // 5b. 学名から空欄項目を一括補完（iNaturalist / Wikipedia / Commons / Google）
  // =========================================================================
  const TARGET_FOREIGN_LANGS = [
    {
      code: 'en',
      wiki: 'en',
      country: 'アメリカ・イギリス',
      language: '英語',
      langCode: 'en-US',
      inatLocales: ['en', 'en-us', 'en-gb', 'en-au', 'en-ca'],
      lexicons: ['english']
    },
    {
      code: 'fr',
      wiki: 'fr',
      country: 'フランス',
      language: 'フランス語',
      langCode: 'fr-FR',
      inatLocales: ['fr', 'fr-fr', 'fr-ca'],
      lexicons: ['french', 'français']
    },
    {
      code: 'it',
      wiki: 'it',
      country: 'イタリア',
      language: 'イタリア語',
      langCode: 'it-IT',
      inatLocales: ['it', 'it-it'],
      lexicons: ['italian', 'italiano']
    },
    {
      code: 'de',
      wiki: 'de',
      country: 'ドイツ',
      language: 'ドイツ語',
      langCode: 'de-DE',
      inatLocales: ['de', 'de-de', 'de-at', 'de-ch'],
      lexicons: ['german', 'deutsch']
    },
    {
      code: 'ru',
      wiki: 'ru',
      country: 'ロシア',
      language: 'ロシア語',
      langCode: 'ru-RU',
      inatLocales: ['ru', 'ru-ru'],
      lexicons: ['russian', 'русский']
    },
    {
      code: 'zh',
      wiki: 'zh',
      country: '中国・台湾',
      language: '中国語',
      langCode: 'zh-CN',
      inatLocales: ['zh-cn', 'zh', 'zh-hans', 'zh-tw', 'zh-hant', 'zh-hk'],
      lexicons: ['chinese (simplified)', 'chinese', 'chinese (traditional)', 'mandarin', '中文']
    },
    {
      code: 'ko',
      wiki: 'ko',
      country: '韓国',
      language: '韓国語',
      langCode: 'ko-KR',
      inatLocales: ['ko', 'ko-kr'],
      lexicons: ['korean', '한국어']
    },
    {
      code: 'pt',
      wiki: 'pt',
      country: 'ポルトガル・ブラジル',
      language: 'ポルトガル語',
      langCode: 'pt-PT',
      inatLocales: ['pt', 'pt-pt', 'pt-br'],
      lexicons: ['portuguese', 'portuguese (brazil)', 'português']
    }
  ];
  const WIKI_FOREIGN_LANGS = TARGET_FOREIGN_LANGS;

  function extractINaturalistForeignNames(taxon, scientificName = '') {
    if (!taxon || typeof taxon !== 'object') return [];
    const sci = String(scientificName || taxon.name || '').trim();
    const rawNames = Array.isArray(taxon.names) ? taxon.names : [];
    const results = [];

    TARGET_FOREIGN_LANGS.forEach((meta) => {
      // 1. 英語は iNaturalist が算出した english_common_name を最優先（なければ names 配列から抽出）
      if (meta.code === 'en' && taxon.english_common_name) {
        const cleanEn = cleanWikiForeignTitle(taxon.english_common_name, sci);
        if (cleanEn) {
          results.push({
            country: meta.country,
            language: meta.language,
            langCode: meta.langCode,
            name: cleanEn
          });
          return;
        }
      }

      const candidates = [];
      rawNames.forEach((entry) => {
        if (!entry || typeof entry !== 'object') return;
        const lexicon = String(entry.lexicon || '').trim().toLowerCase();
        if (lexicon === 'scientific names') return;

        const locale = String(entry.locale || '').trim().toLowerCase().replace(/_/g, '-');
        const localeMatches =
          locale &&
          (meta.inatLocales.includes(locale) || locale === meta.code || locale.startsWith(`${meta.code}-`));
        const lexiconMatches = lexicon && meta.lexicons.includes(lexicon);
        if (!localeMatches && !lexiconMatches) return;

        const cleanedName = cleanWikiForeignTitle(entry.name, sci);
        if (!cleanedName) return;

        let score = 0;
        if (entry.is_valid !== false) score += 1000;
        if (locale && meta.inatLocales.includes(locale)) {
          score += 300 - meta.inatLocales.indexOf(locale) * 15;
        } else if (localeMatches) {
          score += 200;
        }
        if (lexiconMatches) {
          score += 120 - meta.lexicons.indexOf(lexicon) * 10;
        }
        const hasPlaceOverride = Array.isArray(entry.place_taxon_names) && entry.place_taxon_names.length > 0;
        if (!hasPlaceOverride) score += 40;
        const pos = Number.isFinite(Number(entry.position)) ? Number(entry.position) : 9999;
        score -= Math.min(pos, 9999) * 0.01;

        let resolvedLangCode = meta.langCode;
        if (meta.code === 'zh') {
          if (locale === 'zh-tw' || locale === 'zh-hant' || locale === 'zh-hk' || lexicon.includes('traditional')) {
            resolvedLangCode = 'zh-TW';
          } else {
            resolvedLangCode = 'zh-CN';
          }
        } else if (meta.code === 'pt') {
          if (locale === 'pt-br' || lexicon.includes('brazil')) {
            resolvedLangCode = 'pt-BR';
          } else {
            resolvedLangCode = 'pt-PT';
          }
        }

        candidates.push({
          score,
          pos,
          item: {
            country: meta.country,
            language: meta.language,
            langCode: resolvedLangCode,
            name: cleanedName
          }
        });
      });

      if (candidates.length > 0) {
        candidates.sort((a, b) => b.score - a.score || a.pos - b.pos);
        results.push(candidates[0].item);
      }
    });

    return results;
  }

  function cleanWikiForeignTitle(rawTitle, scientificName) {
    const cleaned = String(rawTitle || '')
      .replace(/\s*\([^)]*\)\s*$/g, '')
      .replace(/\s*（[^）]*）\s*$/g, '')
      .trim();
    if (!cleaned) return '';
    if (scientificName && cleaned.toLowerCase() === String(scientificName).trim().toLowerCase()) {
      return '';
    }
    return cleaned;
  }

  function trimExtractText(text, maxLen = 360) {
    const clean = String(text || '')
      .replace(/\[\d+\]/g, '')
      .replace(/\n{2,}/g, '\n')
      .replace(/[ \t]+/g, ' ')
      .trim();
    if (!clean) return '';
    if (clean.length <= maxLen) return clean;
    const sliced = clean.slice(0, maxLen);
    const lastPeriod = Math.max(sliced.lastIndexOf('。'), sliced.lastIndexOf('. '));
    return lastPeriod > maxLen * 0.45 ? sliced.slice(0, lastPeriod + 1).trim() : `${sliced.trim()}…`;
  }

  function parseJapaneseWikipediaSections(fullExtract) {
    const raw = String(fullExtract || '').trim();
    if (!raw) return {};
    const lines = raw.split('\n');
    const sections = [];
    let currentTitle = '__lead__';
    let buf = [];
    for (const line of lines) {
      const m = line.match(/^={2,}\s*(.+?)\s*={2,}$/);
      if (m) {
        sections.push({ title: currentTitle, text: buf.join('\n').trim() });
        currentTitle = m[1].trim();
        buf = [];
      } else {
        buf.push(line);
      }
    }
    sections.push({ title: currentTitle, text: buf.join('\n').trim() });

    const lead = sections.find((s) => s.title === '__lead__')?.text || '';
    const findSec = (re) =>
      sections
        .filter((s) => s.title !== '__lead__' && re.test(s.title) && s.text)
        .map((s) => s.text)
        .join('\n');

    // 読み仮名（例: ナンヨウマンタ（なんようまんた、...） / サガリバナ（さがりばな、...））
    let reading = '';
    const readMatch = lead.match(/^[^（(]{1,40}[（(]([ぁ-んー・\s]{2,30})[、,）)]/);
    if (readMatch) {
      reading = readMatch[1].replace(/[・\s]/g, '').trim();
    }

    const habitatRaw = findSec(/分布|生息|生育|産地/);
    const ecologyRaw = findSec(/生態|行動|食性|繁殖|生活史|習性/);
    const morphRaw = findSec(/形態|特徴|外観/);
    const etymRaw = findSec(/名称|由来|語源|和名|呼称/);

    // サイズ抽出（形態セクション優先、なければ冒頭リード文から体長/全長/体盤幅/樹高/体重等の記述を抽出）
    let size = '';
    const sizeSource = `${morphRaw}\n${lead}`;
    const sizeSentences = sizeSource
      .split(/(?<=。)/)
      .map((s) => s.trim())
      .filter((s) => /(体長|全長|体盤幅|翼開長|甲長|殻長|殻高|頭胴長|樹高|高さ|長さ|直径|幅|体重)[^。]{0,40}(\d|数)\s*(mm|cm|m|km|g|kg|トン|ミリ|センチ|メートル)/i.test(s));
    if (sizeSentences.length > 0) {
      size = trimExtractText(sizeSentences.slice(0, 2).join(''), 140);
    }

    return {
      reading,
      basicInfo: trimExtractText(lead, 340),
      habitat: trimExtractText(habitatRaw, 300),
      ecology: trimExtractText(ecologyRaw, 340),
      size,
      etymology: trimExtractText(etymRaw, 260)
    };
  }

  async function fetchINaturalistTaxonDetails(scientificName, fallbackName) {
    const sci = String(scientificName || '').trim();
    const fallback = String(fallbackName || '').trim();
    const q = sci || fallback;
    if (!q) return null;

    try {
      const searchUrl =
        `https://api.inaturalist.org/v1/taxa?q=${encodeURIComponent(q)}` +
        `&rank=species,subspecies,variety,genus&per_page=5&locale=ja`;
      const res = await fetch(searchUrl, { mode: 'cors', credentials: 'omit' });
      if (!res.ok) return null;
      const data = await res.json();
      const results = Array.isArray(data?.results) ? data.results : [];
      if (results.length === 0) return null;

      let taxon =
        (sci && results.find((r) => String(r.name || '').trim().toLowerCase() === sci.toLowerCase())) ||
        results[0];

      if (taxon.id) {
        try {
          const detailRes = await fetch(`https://api.inaturalist.org/v1/taxa/${taxon.id}?locale=ja&all_names=true`, {
            mode: 'cors',
            credentials: 'omit'
          });
          if (detailRes.ok) {
            const detailData = await detailRes.json();
            if (detailData?.results?.[0]) taxon = detailData.results[0];
          }
        } catch {}
      }

      const taxonomy = { kingdom: '', phylum: '', class: '', order: '', family: '', genus: '' };
      const latinTaxonomy = { kingdom: '', phylum: '', class: '', order: '', family: '', genus: '' };
      const ancestorNames = [];
      const allNodes = [...(Array.isArray(taxon.ancestors) ? taxon.ancestors : []), taxon];
      allNodes.forEach((node) => {
        const rank = String(node?.rank || '').toLowerCase();
        const latinName = String(node?.name || '').trim();
        const commonJa = String(node?.preferred_common_name || '').trim();
        if (latinName) ancestorNames.push(latinName);
        if (commonJa) ancestorNames.push(commonJa);
        if (Object.prototype.hasOwnProperty.call(taxonomy, rank)) {
          if (!taxonomy[rank]) {
            const label = commonJa || latinName;
            if (label) taxonomy[rank] = label;
          }
          if (!latinTaxonomy[rank] && latinName) {
            latinTaxonomy[rank] = latinName;
          }
        }
      });

      const photos = [];
      const rawPhotos =
        Array.isArray(taxon.taxon_photos) && taxon.taxon_photos.length > 0
          ? taxon.taxon_photos.map((tp) => tp?.photo).filter(Boolean)
          : taxon.default_photo
          ? [taxon.default_photo]
          : [];
      for (const ph of rawPhotos) {
        const lic = classifyAllowedPhotoLicense(ph.license_code || '');
        if (!lic.allowed) continue;
        const imageUrl = upgradeInatPhotoUrl(ph.large_url || ph.medium_url || ph.url || '', 'large');
        if (isValidPhotoUrl(imageUrl)) {
          const author = cleanPhotoAuthor(ph.attribution || '');
          photos.push({
            imageUrl,
            source: 'iNaturalist',
            licenseType: lic.type,
            licenseLabel: lic.label,
            author,
            attribution: ph.attribution || (author ? `© ${author} (${lic.label})` : lic.label)
          });
          if (photos.length >= 3) break;
        }
      }

      const rawSummary = String(taxon.wikipedia_summary || '').replace(/<[^>]+>/g, '').trim();
      const resolvedSci = String(taxon.name || '').trim();
      const foreignNames = extractINaturalistForeignNames(taxon, resolvedSci || sci);

      return {
        source: 'iNaturalist',
        scientificName: resolvedSci,
        englishName: String(taxon.english_common_name || '').trim(),
        japaneseName: String(taxon.preferred_common_name || '').trim(),
        foreignNames,
        iconicTaxonName: String(taxon.iconic_taxon_name || '').trim(),
        taxonomy,
        latinTaxonomy,
        ancestorNames,
        summary: trimExtractText(rawSummary, 320),
        photos
      };
    } catch {
      return null;
    }
  }

  async function fetchWikipediaPageBundle(langSubdomain, title, fullExtract = false) {
    const clean = String(title || '').trim();
    if (!clean) return null;
    try {
      const apiUrl =
        `https://${langSubdomain}.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(clean)}` +
        `&redirects=1&prop=extracts|pageimages|langlinks&explaintext=1` +
        `${fullExtract ? '' : '&exintro=1'}&lllimit=100&piprop=original|thumbnail&pithumbsize=1000&format=json&origin=*`;
      const res = await fetch(apiUrl, { mode: 'cors', credentials: 'omit' });
      if (!res.ok) return null;
      const data = await res.json();
      const pages = Object.values(data?.query?.pages || {});
      const page = pages.find((p) => p && !p.missing && p.pageid);
      if (!page) return null;
      return page;
    } catch {
      return null;
    }
  }

  async function fetchWikipediaSpeciesDetails(scientificName, japaneseName) {
    const sci = String(scientificName || '').trim();
    const jp = String(japaneseName || '').trim();
    if (!sci && !jp) return null;

    const langLinksMap = new Map();
    const photos = [];
    const seenPhotos = new Set();
    const addPhotoFromPage = (page, sourceLabel) => {
      const url = page?.original?.source || page?.thumbnail?.source || '';
      if (isValidPhotoUrl(url) && !seenPhotos.has(url)) {
        seenPhotos.add(url);
        photos.push({
          imageUrl: url,
          source: sourceLabel,
          attribution: `${sourceLabel} (${page.title || ''})`
        });
      }
    };

    // 1. 英語Wikipediaを学名で引く（langlinks で ja と多言語タイトルが一気に取れる）
    let enPage = sci ? await fetchWikipediaPageBundle('en', sci, false) : null;
    let resolvedJaTitle = jp;
    let enIntro = '';

    if (enPage) {
      addPhotoFromPage(enPage, 'Wikipedia (EN)');
      enIntro = trimExtractText(enPage.extract || '', 300);
      if (enPage.title) {
        langLinksMap.set('en', enPage.title);
      }
      (enPage.langlinks || []).forEach((ll) => {
        if (ll?.lang && ll['*']) {
          langLinksMap.set(ll.lang, ll['*']);
        }
      });
      if (!resolvedJaTitle && langLinksMap.has('ja')) {
        resolvedJaTitle = langLinksMap.get('ja');
      }
    }

    // 2. 日本語Wikipediaを全文取得（セクション解析で基本情報・分布・生態・サイズ・由来・読みを抽出）
    let jaPage = null;
    if (resolvedJaTitle) {
      jaPage = await fetchWikipediaPageBundle('ja', resolvedJaTitle, true);
    }
    if (!jaPage && sci && sci !== resolvedJaTitle) {
      jaPage = await fetchWikipediaPageBundle('ja', sci, true);
    }

    let parsedJa = {};
    if (jaPage) {
      addPhotoFromPage(jaPage, 'Wikipedia (JA)');
      parsedJa = parseJapaneseWikipediaSections(jaPage.extract || '');
      (jaPage.langlinks || []).forEach((ll) => {
        if (ll?.lang && ll['*'] && !langLinksMap.has(ll.lang)) {
          langLinksMap.set(ll.lang, ll['*']);
        }
      });
      // 日本語ページに英語リンクがあれば en も追加
      if (!enPage && langLinksMap.has('en')) {
        enPage = await fetchWikipediaPageBundle('en', langLinksMap.get('en'), false);
        if (enPage) {
          addPhotoFromPage(enPage, 'Wikipedia (EN)');
          (enPage.langlinks || []).forEach((ll) => {
            if (ll?.lang && ll['*'] && !langLinksMap.has(ll.lang)) {
              langLinksMap.set(ll.lang, ll['*']);
            }
          });
        }
      }
    }

    const foreignNames = [];
    WIKI_FOREIGN_LANGS.forEach((meta) => {
      const raw = langLinksMap.get(meta.wiki);
      if (!raw) return;
      const name = cleanWikiForeignTitle(raw, sci);
      if (name) {
        foreignNames.push({
          country: meta.country,
          language: meta.language,
          langCode: meta.langCode,
          name
        });
      }
    });

    if (!jaPage && !enPage) return null;

    return {
      source: 'Wikipedia',
      reading: parsedJa.reading || '',
      basicInfo: parsedJa.basicInfo || enIntro || '',
      habitat: parsedJa.habitat || '',
      ecology: parsedJa.ecology || '',
      size: parsedJa.size || '',
      etymology: parsedJa.etymology || '',
      foreignNames,
      photos
    };
  }

  function inferClassificationsFromSources(species, inat, wiki, taxonomy = window.YAEYAMA_TAXONOMY) {
    const taxMaster = taxonomy || {};
    const marinePresets = Array.isArray(taxMaster.marineCommonCategories) ? taxMaster.marineCommonCategories : [];
    const terrMap = taxMaster.terrestrialCommonCategories || {};

    const iconic = String(inat?.iconicTaxonName || '').trim().toLowerCase();
    const mergedTax = {
      kingdom: inat?.taxonomy?.kingdom || species?.taxonomy?.kingdom || '',
      phylum: inat?.taxonomy?.phylum || species?.taxonomy?.phylum || '',
      class: inat?.taxonomy?.class || species?.taxonomy?.class || '',
      order: inat?.taxonomy?.order || species?.taxonomy?.order || '',
      family: inat?.taxonomy?.family || species?.taxonomy?.family || '',
      genus: inat?.taxonomy?.genus || species?.taxonomy?.genus || ''
    };
    const latinTax = inat?.latinTaxonomy || {};
    const ancestorParts = [
      ...(Array.isArray(inat?.ancestorNames) ? inat.ancestorNames : []),
      ...Object.values(latinTax),
      ...Object.values(mergedTax)
    ].filter(Boolean);
    const ancestorsText = ancestorParts.join(' ');
    const nameText = [
      species?.name,
      inat?.japaneseName,
      inat?.englishName,
      species?.scientificName,
      inat?.scientificName
    ]
      .filter(Boolean)
      .join(' ');
    const wikiLead = String(wiki?.basicInfo || inat?.summary || '').slice(0, 260);
    const wikiAll = `${wikiLead} ${wiki?.habitat || ''} ${wiki?.ecology || ''}`;
    const hasEvidence = Boolean(
      inat ||
        wiki ||
        Object.values(mergedTax).some(Boolean)
    );
    if (!hasEvidence) {
      return { realm: '', majorKind: '', aquaticCategory: '', marineCommonCategory: '', terrestrialGroup: '', source: '' };
    }

    const hasAnc = (re) => re.test(ancestorsText);
    const hasName = (re) => re.test(nameText);
    const hasLead = (re) => re.test(wikiLead);
    const hasAny = (re) => re.test(`${nameText} ${ancestorsText} ${wikiLead}`);

    // --- 1. 大区分 (realm + majorKind) & 水生分類グループ (aquaticCategory) ---
    let realm = '';
    let majorKind = '';
    let aquaticCategory = '';

    if (
      iconic === 'plantae' ||
      iconic === 'fungi' ||
      iconic === 'chromista' ||
      hasAnc(/\b(Plantae|Fungi|Chromista|Chlorophyta|Rhodophyta|Phaeophyceae|Ochrophyta)\b|植物界|菌界|褐藻|紅藻|緑藻/i)
    ) {
      const isMarineAlgaeOrSeagrass =
        hasAnc(/\b(Phaeophyceae|Rhodophyta|Chlorophyta|Ulvophyceae|Caulerpaceae|Sargassaceae|Laminariales|Zosteraceae|Cymodoceaceae|Posidoniaceae)\b|褐藻|紅藻|緑藻|ホンダワラ|コンブ|アマモ|ウミクサ|イワズタ/i) ||
        hasName(/海藻|海草|ウミブドウ|モズク|ワカメ|コンブ|アオサ|ヒジキ|アマモ|ウミヒルモ|リュウキュウスガモ/) ||
        (/海藻|海草|藻類/.test(wikiLead) && !/淡水/.test(wikiLead));
      if (isMarineAlgaeOrSeagrass) {
        realm = 'marine';
        majorKind = 'marine';
        aquaticCategory = '海藻・海草';
      } else {
        realm = 'terrestrial';
        majorKind = '植物';
      }
    } else if (iconic === 'aves' || hasAnc(/\bAves\b|鳥綱|鳥類/i)) {
      realm = 'terrestrial';
      majorKind = '鳥';
    } else if (iconic === 'insecta' || hasAnc(/\bInsecta\b|昆虫綱|昆虫/i)) {
      realm = 'terrestrial';
      majorKind = '昆虫';
    } else if (
      iconic === 'actinopterygii' ||
      hasAnc(/\b(Actinopterygii|Chondrichthyes|Elasmobranchii|Holocephali|Sarcopterygii|Cephalaspidomorphi|Myxini|Osteichthyes|Pisces)\b|条鰭綱|軟骨魚綱|硬骨魚|魚綱|魚類/i)
    ) {
      realm = 'marine';
      majorKind = 'marine';
      aquaticCategory = '魚類';
    } else if (hasAnc(/\bPorifera\b|海綿動物門|尋常海綿綱|石灰海綿綱|六放海綿綱/i)) {
      realm = 'marine';
      majorKind = 'marine';
      aquaticCategory = '海綿動物';
    } else if (hasAnc(/\bCnidaria\b|刺胞動物門|花虫綱|鉢虫綱|ヒドロ虫綱|箱虫綱/i)) {
      realm = 'marine';
      majorKind = 'marine';
      aquaticCategory = '刺胞動物';
    } else if (hasAnc(/\b(Platyhelminthes|Polycladida|Pseudocerotidae)\b|扁形動物門|多岐腸目|ヒラムシ/i)) {
      const isLandFlatworm = hasAnc(/\bGeoplanidae\b|コウガイビル/i) || hasName(/コウガイビル|リクウズムシ/);
      if (isLandFlatworm) {
        realm = 'terrestrial';
        majorKind = '動物';
      } else {
        realm = 'marine';
        majorKind = 'marine';
        aquaticCategory = '扁形動物';
      }
    } else if (hasAnc(/\b(Annelida|Polychaeta|Sabellidae|Serpulidae)\b|環形動物門|多毛綱|ケヤリムシ|カンザシゴカイ/i)) {
      const isLandAnnelid = hasAnc(/\b(Oligochaeta|Crassiclitellata|Hirudinea)\b|ミミズ|ヤマビル/i) || hasName(/ミミズ|ヤマビル/);
      if (isLandAnnelid) {
        realm = 'terrestrial';
        majorKind = '動物';
      } else {
        realm = 'marine';
        majorKind = 'marine';
        aquaticCategory = '環形動物';
      }
    } else if (hasAnc(/\b(Bryozoa|Ectoprocta|Brachiopoda|Phoronida)\b|外肛動物門|苔虫動物門|触手動物門|腕足動物門|コケムシ/i)) {
      realm = 'marine';
      majorKind = 'marine';
      aquaticCategory = '触手動物';
    } else if (hasAnc(/\bEchinodermata\b|棘皮動物門|ウニ綱|ヒトデ綱|ナマコ綱|クモヒトデ綱|ウミユリ綱/i)) {
      realm = 'marine';
      majorKind = 'marine';
      aquaticCategory = '棘皮動物';
    } else if (hasAnc(/\b(Tunicata|Urochordata|Ascidiacea|Thaliacea|Cephalochordata)\b|尾索動物亜門|原索動物|ホヤ綱|ホヤ/i)) {
      realm = 'marine';
      majorKind = 'marine';
      aquaticCategory = '原索動物';
    } else if (iconic === 'mammalia' || hasAnc(/\bMammalia\b|哺乳綱|哺乳類/i)) {
      const isMarineMammal =
        hasAnc(/\b(Cetacea|Odontoceti|Mysticeti|Delphinidae|Balaenopteridae|Physeteridae|Ziphiidae|Phocoenidae|Kogiidae|Monodontidae|Sirenia|Dugongidae|Trichechidae|Pinnipedia|Phocidae|Otariidae|Odobenidae|Enhydra)\b|クジラ目|クジラ下目|海牛目|ジュゴン科|鰭脚類|アシカ科|アザラシ科|マイルカ科/i) ||
        hasName(/クジラ|イルカ|シャチ|ジュゴン|マナティー|アザラシ|アシカ|オットセイ|トド|セイウチ|ラッコ/);
      if (isMarineMammal) {
        realm = 'marine';
        majorKind = 'marine';
        aquaticCategory = '哺乳類';
      } else {
        realm = 'terrestrial';
        majorKind = '動物';
      }
    } else if (iconic === 'reptilia' || hasAnc(/\bReptilia\b|爬虫綱|爬虫類/i)) {
      const isMarineReptile =
        hasAnc(/\b(Cheloniidae|Dermochelyidae|Hydrophiinae|Laticaudinae|Hydrophiidae)\b|ウミガメ科|オサガメ科|ウミヘビ亜科|エラブウミヘビ/i) ||
        hasName(/ウミガメ|アオウミガメ|アカウミガメ|タイマイ|オサガメ|ヒメウミガメ|ウミヘビ|エラブウミヘビ/);
      if (isMarineReptile) {
        realm = 'marine';
        majorKind = 'marine';
        aquaticCategory = '爬虫類';
      } else {
        realm = 'terrestrial';
        majorKind = '動物';
      }
    } else if (iconic === 'amphibia' || hasAnc(/\bAmphibia\b|両生綱|両生類/i)) {
      realm = 'terrestrial';
      majorKind = '動物';
    } else if (
      iconic === 'arachnida' ||
      hasAnc(/\b(Arachnida|Chilopoda|Diplopoda|Myriapoda)\b|クモ綱|ムカデ綱|ヤスデ綱/i)
    ) {
      realm = 'terrestrial';
      majorKind = '動物';
    } else if (
      hasAnc(/\b(Crustacea|Malacostraca|Decapoda|Maxillopoda|Thecostraca|Cirripedia|Stomatopoda|Isopoda|Amphipoda)\b|甲殻亜門|軟甲綱|十脚目|エビ目|シャコ目|フジツボ/i)
    ) {
      const isLandCrab =
        hasAnc(/\b(Coenobitidae|Gecarcinidae|Birgus|Coenobita|Cardisoma|Tuerkayana)\b|オカヤドカリ科|オカガニ科|ヤシガニ/i) ||
        hasName(/ヤシガニ|オカガニ|オカヤドカリ|ムラサキオカヤドカリ|ナキオカヤドカリ/);
      if (isLandCrab) {
        realm = 'terrestrial';
        majorKind = '動物';
      } else {
        realm = 'marine';
        majorKind = 'marine';
        aquaticCategory = '節足動物';
      }
    } else if (iconic === 'mollusca' || hasAnc(/\bMollusca\b|軟体動物門|腹足綱|二枚貝綱|頭足綱|多板綱/i)) {
      const isLandMollusk =
        hasAnc(/\b(Stylommatophora|Helicidae|Bradybaenidae|Camaenidae|Achatinidae|Limacidae|Philomycidae|Veronicellidae)\b|柄眼目|マイマイ科|ナンバンマイマイ科|アフリカマイマイ科|ナメクジ科/i) ||
        hasName(/カタツムリ|マイマイ|ナメクジ|キセルガイ|陸貝/);
      if (isLandMollusk) {
        realm = 'terrestrial';
        majorKind = '動物';
      } else {
        realm = 'marine';
        majorKind = 'marine';
        aquaticCategory = '軟体動物';
      }
    } else if (
      hasAnc(/\b(Ctenophora|Sipuncula|Nemertea|Hemichordata)\b|有櫛動物門|星口動物|紐形動物/i)
    ) {
      realm = 'marine';
      majorKind = 'marine';
      aquaticCategory = 'その他';
    } else if (hasAnc(/\b(Oligochaeta|Crassiclitellata|Geoplanidae)\b|ミミズ|コウガイビル/i)) {
      realm = 'terrestrial';
      majorKind = '動物';
    } else if (wikiLead) {
      // Wikipedia リード文からの補助推論（iNaturalist 未取得時）
      if (/魚類|海水魚|淡水魚|条鰭綱|軟骨魚綱|スズキ目|カサゴ目|フグ目|トビエイ目|メジロザメ目/.test(wikiLead)) {
        realm = 'marine';
        majorKind = 'marine';
        aquaticCategory = '魚類';
      } else if (/クジラ目|ハクジラ|ヒゲクジラ|海牛目|ジュゴン|イルカ科/.test(wikiLead)) {
        realm = 'marine';
        majorKind = 'marine';
        aquaticCategory = '哺乳類';
      } else if (/ウミガメ|ウミヘビ/.test(wikiLead)) {
        realm = 'marine';
        majorKind = 'marine';
        aquaticCategory = '爬虫類';
      } else if (/海綿動物|カイメン/.test(wikiLead)) {
        realm = 'marine';
        majorKind = 'marine';
        aquaticCategory = '海綿動物';
      } else if (/扁形動物|ヒラムシ/.test(wikiLead)) {
        realm = 'marine';
        majorKind = 'marine';
        aquaticCategory = '扁形動物';
      } else if (/環形動物|多毛綱|ケヤリムシ|カンザシゴカイ|ゴカイ/.test(wikiLead)) {
        realm = 'marine';
        majorKind = 'marine';
        aquaticCategory = '環形動物';
      } else if (/触手動物|外肛動物|苔虫|コケムシ/.test(wikiLead)) {
        realm = 'marine';
        majorKind = 'marine';
        aquaticCategory = '触手動物';
      } else if (/原索動物|尾索動物|ホヤ綱|ホヤ/.test(wikiLead)) {
        realm = 'marine';
        majorKind = 'marine';
        aquaticCategory = '原索動物';
      } else if (/甲殻類|節足動物.*(海|エビ|カニ|ヤドカリ|シャコ)|エビ目|十脚目|カニ下目|ヤドカリ下目|シャコ目/.test(wikiLead)) {
        if (/ヤシガニ|オカガニ|オカヤドカリ/.test(wikiLead)) {
          realm = 'terrestrial';
          majorKind = '動物';
        } else {
          realm = 'marine';
          majorKind = 'marine';
          aquaticCategory = '節足動物';
        }
      } else if (/軟体動物|頭足綱|二枚貝|巻貝|ウミウシ|裸鰓目/.test(wikiLead)) {
        if (/カタツムリ|マイマイ|ナメクジ|陸貝/.test(wikiLead)) {
          realm = 'terrestrial';
          majorKind = '動物';
        } else {
          realm = 'marine';
          majorKind = 'marine';
          aquaticCategory = '軟体動物';
        }
      } else if (/棘皮動物|ウニ綱|ヒトデ綱|ナマコ綱|ウミシダ/.test(wikiLead)) {
        realm = 'marine';
        majorKind = 'marine';
        aquaticCategory = '棘皮動物';
      } else if (/刺胞動物|サンゴ|イソギンチャク|クラゲ|ヒドロ虫|ウミトサカ|イソバナ/.test(wikiLead)) {
        realm = 'marine';
        majorKind = 'marine';
        aquaticCategory = '刺胞動物';
      } else if (/海藻|海草|紅藻|褐藻|緑藻/.test(wikiLead)) {
        realm = 'marine';
        majorKind = 'marine';
        aquaticCategory = '海藻・海草';
      } else if (/昆虫綱|チョウ目|甲虫目|コウチュウ目|トンボ目|バッタ目|カメムシ目|ハチ目|ハエ目/.test(wikiLead)) {
        realm = 'terrestrial';
        majorKind = '昆虫';
      } else if (/鳥綱|鳥類|スズメ目|タカ目|フクロウ目|ペリカン目|チドリ目|カモ目|ハト目|ブッポウソウ目/.test(wikiLead)) {
        realm = 'terrestrial';
        majorKind = '鳥';
      } else if (/被子植物|裸子植物|シダ植物|コケ植物|常緑高木|常緑低木|多年草|一年草|つる性|ラン科|キノコ|菌類/.test(wikiLead)) {
        realm = 'terrestrial';
        majorKind = '植物';
      } else if (/哺乳綱|哺乳類|爬虫綱|爬虫類|両生綱|両生類|クモ綱|クモ目|サソリ目|ムカデ/.test(wikiLead)) {
        realm = 'terrestrial';
        majorKind = '動物';
      }
    }

    // 既存の大分類・中分類がある場合はそれを優先コンテキストに使う（旧「甲殻類」は「節足動物」へ正規化）
    const normalizedExistingCat = species?.category === '甲殻類' ? '節足動物' : species?.category;
    const effectiveRealm = species?.realm || realm;
    const effectiveMajor =
      effectiveRealm === 'marine'
        ? 'marine'
        : (species?.realm === 'terrestrial' && species?.category) || majorKind;
    const effectiveAquaticCat =
      effectiveRealm === 'marine' ? aquaticCategory || normalizedExistingCat || '' : '';

    // --- 2. 水生生物の小分類 (marineCommonCategory) ---
    let marineCommonCategory = '';
    if (effectiveRealm === 'marine') {
      const resolveMarinePreset = (candidate, allowFallback = false) => {
        if (!candidate) return '';
        const hit = marinePresets.find((p) => p.id === candidate || p.label === candidate);
        if (hit) return hit.id;
        return allowFallback ? candidate : '';
      };

      const marineRules = [
        // 海綿動物
        { cat: '海綿動物', re: /\bPorifera\b|海綿動物|カイメン|海綿/i, pick: () => 'カイメン' },

        // 刺胞動物
        { cat: '刺胞動物', re: /\b(Hydrozoa|Anthoathecata|Leptothecata|Milleporidae|Stylasteridae)\b|ヒドロ虫綱|ウミヒドラ|シロガヤ|ハネガヤ|ガヤ|アナサンゴモドキ/i, pick: () => 'ウミヒドラ' },
        { cat: '刺胞動物', re: /\b(Scyphozoa|Cubozoa|Staurozoa|Siphonophorae)\b|鉢虫綱|箱虫綱|十文字クラゲ|管クラゲ|(?<!クシ)クラゲ/i, pick: () => 'クラゲ' },
        { cat: '刺胞動物', re: /\b(Gorgoniidae|Melithaeidae|Plexauridae|Ellisellidae|Subergorgiidae|Isididae|Acanthogorgiidae|Antipatharia)\b|ヤギ目|イソバナ|ウミウチワ|ムチカラマツ|ウミカラマツ|トゲトサカ|フトヤギ|ホソヤギ|ヤギ/i, pick: () => 'ヤギ、イソバナ' },
        { cat: '刺胞動物', re: /\b(Alcyoniidae|Nephtheidae|Xeniidae|Clavulariidae|Sarcophyton|Sinularia|Lobophytum|Dendronephthya)\b|ウミトサカ|ウミキノコ|チヂミトサカ|ウミアザミ|ソフトコーラル|ハナヅタ/i, pick: () => 'ウミトサカ' },
        { cat: '刺胞動物', re: /\b(Actiniaria|Corallimorpharia|Ceriantharia|Zoantharia)\b|イソギンチャク目|イソギンチャク|スナギンチャク|ハナギンチャク/i, pick: () => 'イソギンチャク' },
        { cat: '刺胞動物', re: /\b(Scleractinia|Acroporidae|Poritidae|Pocilloporidae|Merulinidae|Faviidae|Fungiidae|Euphylliidae|Dendrophylliidae)\b|イシサンゴ目|イシサンゴ|ミドリイシ|ハマサンゴ|ハナヤサイサンゴ|キクメイシ|クサビライシ|テーブルサンゴ|サンゴ/i, pick: () => 'イシサンゴ' },

        // 扁形動物
        { cat: '扁形動物', re: /\b(Platyhelminthes|Polycladida|Pseudocerotidae)\b|扁形動物|多岐腸目|ヒラムシ/i, pick: () => 'ヒラムシ' },

        // 環形動物
        { cat: '環形動物', re: /\b(Annelida|Polychaeta|Sabellidae|Serpulidae|Spirobranchus)\b|環形動物|多毛綱|ケヤリムシ|ケヤリ|カンザシゴカイ|イバラカンザシ|ゴカイ|ウミケムシ/i, pick: () => 'ケヤリムシ・カンザシゴカイ' },

        // 節足動物（旧：甲殻類）
        { cat: '節足動物', re: /\b(Paguroidea|Diogenidae|Paguridae|Coenobitidae|Porcellanidae|Galatheidae|Chirostylidae|Birgus)\b|ヤドカリ|ヤシガニ|カニダマシ|コシオリエビ/i, pick: () => 'ヤドカリ' },
        { cat: '節足動物', re: /\b(Brachyura|Portunidae|Xanthidae|Majidae|Ocypodidae|Grapsidae|Calappidae|Trapeziidae|Dromiidae)\b|短尾下目|カニ下目|ワタリガニ|ガザミ|カニ|ガニ/i, pick: () => 'カニ' },
        { cat: '節足動物', re: /\b(Caridea|Dendrobranchiata|Stenopodidea|Stomatopoda|Palinuridae|Scyllaridae|Penaeidae|Alpheidae|Palaemonidae|Hippolytidae|Rhynchocinetidae|Odontodactylidae|Astacidea|Cirripedia)\b|コエビ下目|シャコ目|エビ|シャコ|イセエビ|セミエビ|ザリガニ|フジツボ/i, pick: () => 'エビ・シャコ' },

        // 軟体動物
        { cat: '軟体動物', re: /\b(Nudibranchia|Sacoglossa|Cephalaspidea|Anaspidea|Pleurobranchomorpha|Chromodorididae|Phyllidiidae|Dorididae|Flabellinidae|Facelinidae|Polyceridae|Aplysiidae)\b|裸鰓目|嚢舌目|頭楯目|アメフラシ|ウミウシ|ウミコチョウ/i, pick: () => 'ウミウシ' },
        { cat: '軟体動物', re: /\b(Cephalopoda|Octopoda|Decapodiformes|Sepiida|Teuthida|Myopsida|Oegopsida|Octopodidae|Sepiidae|Loliginidae|Ommastrephidae|Nautilidae)\b|頭足綱|タコ目|コウイカ目|ツツイカ目|イカ|タコ|コブシメ|オウムガイ/i, pick: () => 'イカ・タコ' },
        { cat: '軟体動物', re: /\b(Bivalvia|Gastropoda|Polyplacophora|Tridacninae|Cypraeidae|Conidae|Haliotidae|Turbinidae|Ostreidae|Mytilidae|Veneridae|Pectinidae|Ovulidae|Strombidae|Muricidae)\b|二枚貝|巻貝|腹足綱|多板綱|シャコガイ|タカラガイ|イモガイ|ウミウサギ|アワビ|サザエ|アサリ|ハマグリ|カキ|シジミ|マテガイ|タニシ|ツブ|バイ|ニナ|ヒザラガイ|貝/i, pick: () => '二枚貝・巻貝' },

        // 触手動物
        { cat: '触手動物', re: /\b(Bryozoa|Ectoprocta|Brachiopoda|Phoronida)\b|触手動物|外肛動物|苔虫|コケムシ|ホウキムシ|シャミセンガイ/i, pick: () => 'コケムシ' },

        // 棘皮動物
        { cat: '棘皮動物', re: /\b(Crinoidea|Comatulida)\b|ウミユリ綱|ウミシダ/i, pick: () => 'ウミシダ' },
        { cat: '棘皮動物', re: /\b(Asteroidea|Ophiuroidea)\b|ヒトデ綱|クモヒトデ綱|ヒトデ|クモヒトデ/i, pick: () => 'ヒトデ' },
        { cat: '棘皮動物', re: /\bEchinoidea\b|ウニ綱|ウニ|ガンガゼ|タコノマクラ|カシパン/i, pick: () => 'ウニ' },
        { cat: '棘皮動物', re: /\bHolothuroidea\b|ナマコ綱|ナマコ/i, pick: () => 'ナマコ' },

        // 原索動物
        { cat: '原索動物', re: /\b(Tunicata|Urochordata|Ascidiacea|Thaliacea|Cephalochordata)\b|尾索動物|原索動物|ホヤ綱|ホヤ|サルパ/i, pick: () => 'ホヤ' },

        // 魚類（31分類 — 特異的な科・種を先に判定）
        { cat: '魚類', re: /\b(Chondrichthyes|Elasmobranchii|Selachimorpha|Batoidea|Myliobatiformes|Carcharhiniformes|Carcharhinidae|Orectolobiformes|Lamniformes|Squaliformes|Rajiformes|Rhinopristiformes|Torpediniformes|Mobulidae|Dasyatidae|Sphyrnidae|Stegostomatidae|Rhincodontidae|Triaenodon|Galeocerdo|Stegostoma|Rhincodon|Taeniura|Himantura|Aetobatus|Mobula)\b|軟骨魚綱|サメ|ザメ|フカ|ブカ|エイ|マンタ|カスベ/i, pick: () => 'サメ・エイ' },
        { cat: '魚類', re: /\b(Anguilliformes|Muraenidae|Ophichthidae|Congridae|Anguillidae|Muraenesocidae|Gymnothorax|Echidna|Rhinomuraena|Heteroconger|Gorgasia)\b|ウナギ目|ウツボ科|ウツボ|アナゴ|チンアナゴ|ニシキアナゴ|ウナギ|ハモ/i, pick: () => 'ウツボ' },
        { cat: '魚類', re: /\b(Aulopiformes|Synodontidae|Synodus|Saurida|Trachinocephalus)\b|ヒメ目|エソ科|エソ/i, pick: () => 'エソ' },
        { cat: '魚類', re: /\b(Antennariidae|Lophiiformes|Lophiidae|Gobiesocidae)\b|アンコウ目|カエルアンコウ科|カエルアンコウ|イザリウオ|ウバウオ|アンコウ/i, pick: () => 'イザリウオ・ウバウオ' },
        { cat: '魚類', re: /\b(Holocentridae|Zeidae|Zeiformes)\b|イットウダイ科|マトウダイ科|イットウダイ|アカマツカサ|マツカサ|エビスダイ|マトウダイ/i, pick: () => 'イットウダイ・アカマツカサ・マトウダイ' },
        { cat: '魚類', re: /\b(Syngnathiformes|Syngnathidae|Pegasidae|Solenostomidae|Fistulariidae|Aulostomidae|Centriscidae)\b|ヨウジウオ科|ウミテング科|カミソリウオ科|ヤガラ科|ヘコアユ科|ウミテング|ヨウジウオ|タツノオトシゴ|シーホース|カミソリウオ|ニシキフウライウオ|ヤガラ|ヘコアユ/i, pick: () => 'ウミテング・ヨウジウオ' },
        { cat: '魚類', re: /\b(Tripterygiidae|Pinguipedidae|Uranoscopidae|Trichonotidae)\b|ヘビギンポ科|トラギス科|ミシマオコゼ科|ヘビギンポ|トラギス|ミシマオコゼ|メガネウオ/i, pick: () => 'ヘビギンポ・トラギス・ミシマオコゼ' },
        { cat: '魚類', re: /\b(Blenniidae|Callionymidae|Chaenopsidae|Clinidae)\b|イソギンポ科|ネズッポ科|コケギンポ科|ギンポ|カエルウオ|テグリ|ヤマドリ|ネズミゴチ/i, pick: () => 'ギンポ・テグリ' },
        { cat: '魚類', re: /\b(Gobiidae|Oxudercidae|Microdesmidae|Ptereleotridae|Eleotridae)\b|ハゼ科|クロユリハゼ科|オオメワラスボ科|カワアナゴ科|ハゼ|ネジリンボウ|ダルマハゼ/i, pick: () => 'ハゼ' },
        { cat: '魚類', re: /\b(Scorpaenidae|Synanceiidae|Tetrarogidae|Sebastidae|Platycephalidae|Triglidae|Dactylopteridae|Caracanthidae|Aploactinidae|Hexagrammidae|Cottidae)\b|フサカサゴ科|オニオコゼ科|メバル科|コチ科|ホウボウ科|(?<!タ)カサゴ|ミノカサゴ|オコゼ|ハオコゼ|メバル|ソイ|メヌケ|キンキ|コチ|メゴチ|ホウボウ|アイナメ|ホッケ|カジカ/i, pick: () => 'カサゴ' },
        { cat: '魚類', re: /\b(Pseudochromidae|Plesiopidae|Priacanthidae|Opistognathidae)\b|メギス科|タナバタウオ科|キントキダイ科|アゴアマダイ科|メギス|ニセスズメ|タナバタウオ|キントキダイ|キントキ|ジョーフィッシュ|アゴアマダイ/i, pick: () => 'メギス・タナバタウオ・キントキダイ' },
        { cat: '魚類', re: /\b(Serranidae|Epinephelidae|Anthiadinae)\b|ハタ科|ハタ(?!ゴ|タテ|ンポ)|ミーバイ|ハナダイ|ハナゴイ|サクラダイ|スジアラ|ヌノサラシ/i, pick: () => 'ハタ' },
        { cat: '魚類', re: /\bApogonidae\b|テンジクダイ科|テンジクダイ|イシモチ/i, pick: () => 'テンジクダイ' },
        { cat: '魚類', re: /\b(Labracoglossidae|Sillaginidae|Malacanthidae|Branchiostegidae)\b|タカベ科|キス科|キツネアマダイ科|アマダイ科|タカベ|シロギス|(?<!ウ)キス|キツネアマダイ|サンゴアマダイ|アマダイ/i, pick: () => 'タカベ・キス・キツネアマダイ' },
        { cat: '魚類', re: /\b(Carangidae|Coryphaenidae|Rachycentridae)\b|アジ科|アジ|ヒラアジ|カイワリ|ブリ|カンパチ|ヒラマサ|シイラ/i, pick: () => 'アジ・ブリ' },
        { cat: '魚類', re: /\b(Oplegnathidae)\b|イシダイ科|イシダイ|イシガキダイ|ウマヅラハギ/i, pick: () => 'タカノハダイ・イシダイ・ウマヅラハギ' },
        { cat: '魚類', re: /\b(Cirrhitidae|Cheilodactylidae|Latridae)\b|ゴンベ科|タカノハダイ科|ゴンベ|タカノハダイ|ミギマキ/i, pick: () => 'ゴンベ・タカノハダイ' },
        { cat: '魚類', re: /\b(Pomacentridae|Amphiprion|Chromis|Dascyllus|Pomacentrus|Abudefduf|Chrysiptera)\b|スズメダイ科|スズメダイ|クマノミ|オヤビッチャ/i, pick: () => 'スズメダイ' },
        { cat: '魚類', re: /\b(Pomacanthidae)\b|キンチャクダイ科|キンチャクダイ|ヤッコ|ウズマキ/i, pick: () => 'キンチャクダイ' },
        { cat: '魚類', re: /\b(Chaetodontidae)\b|チョウチョウウオ科|チョウチョウウオ|ハタタテダイ|フエヤッコダイ/i, pick: () => 'チョウチョウウオ' },
        { cat: '魚類', re: /\b(Ephippidae|Platax)\b|マンジュウダイ科|ツバメウオ|アカククリ/i, pick: () => 'ツバメウオ' },
        { cat: '魚類', re: /\b(Berycidae|Pempheridae|Kyphosidae|Girellidae|Microcanthidae|Monodactylidae)\b|キンメダイ科|ハタンポ科|イスズミ科|メジナ科|カゴカキダイ科|キンメダイ|ハタンポ|イスズミ|テンジクイサキ|メジナ|カゴカキダイ/i, pick: () => 'キンメダイ・ハタンポ・イスズミ' },
        { cat: '魚類', re: /\bMullidae\b|ヒメジ科|ヒメジ|オジサン/i, pick: () => 'ヒメジ' },
        { cat: '魚類', re: /\b(Lutjanidae|Caesionidae|Haemulidae|Lethrinidae|Nemipteridae|Sparidae)\b|フエダイ科|タカサゴ科|イサキ科|フエフキダイ科|イトヨリダイ科|タイ科|フエダイ|タカサゴ|グルクン|クマササハナムロ|ウメイロ|イサキ|コショウダイ|フエフキダイ|フエフキ|タマン|ノコギリダイ|イトヨリ|タマガシラ|チビキ|タイ(?!マイ|ワン)/i, pick: () => 'フエダイ・タカサゴ・イサキ・クマササハナムロ・イットウダイ・フエフキダイ' },
        { cat: '魚類', re: /\b(Scaridae|Scarinae|Scarus|Chlorurus|Bolbometopon|Cetoscarus)\b|ブダイ科|ブダイ|イラブチャー/i, pick: () => 'ブダイ' },
        { cat: '魚類', re: /\bLabridae\b|ベラ科|ベラ|モチノウオ|ナポレオン|キュウセン|イラ|コブダイ/i, pick: () => 'ベラ' },
        { cat: '魚類', re: /\b(Siganidae|Siganus)\b|アイゴ科|アイゴ|カーエー/i, pick: () => 'アイゴ' },
        { cat: '魚類', re: /\b(Balistidae|Monacanthidae)\b|モンガラカワハギ科|カワハギ科|モンガラカワハギ|モンガラ|カワハギ|アミメハギ|ソウシハギ|ノコギリハギ/i, pick: () => 'モンガラカワハギ・カワハギ' },
        { cat: '魚類', re: /\b(Acanthuridae|Zanclidae)\b|ニザダイ科|ツノダシ科|ニザダイ|ツノダシ|テングハギ|ハギ/i, pick: () => 'ハギ' },
        { cat: '魚類', re: /\b(Sphyraenidae|Scombridae|Istiophoridae|Xiphiidae|Echeneidae|Bothidae|Paralichthyidae|Pleuronectidae|Soleidae|Cynoglossidae|Trichiuridae|Belonidae|Exocoetidae)\b|カマス科|サバ科|マカジキ科|メカジキ科|コバンザメ科|ダルマガレイ科|ヒラメ科|カレイ科|ウシノシタ科|タチウオ科|ダツ科|トビウオ科|カマス|サバ|マグロ|カツオ|サワラ|ツナ|カジキ|コバンザメ|カレイ|ヒラメ|ウシノシタ|シタビラメ|タチウオ|ダツ|トビウオ/i, pick: () => 'カマス・サバ・コバンザメ・カレイ' },
        { cat: '魚類', re: /\b(Tetraodontidae|Diodontidae|Ostraciidae|Molidae|Tetraodontiformes)\b|フグ目|フグ科|ハリセンボン科|ハコフグ科|マンボウ科|フグ|ハリセンボン|ハコフグ|キタマクラ|マンボウ/i, pick: () => 'フグ' },

        // 哺乳類（既存維持）
        { cat: '哺乳類', re: /\b(Cetacea|Odontoceti|Mysticeti|Delphinidae|Balaenopteridae|Physeteridae)\b|クジラ|イルカ|シャチ/i, pick: () => 'クジラ' },
        { cat: '哺乳類', re: /\b(Sirenia|Dugongidae)\b|ジュゴン/i, pick: () => resolveMarinePreset('ジュゴン', true), raw: true },
        // 爬虫類（既存維持）
        { cat: '爬虫類', re: /\b(Cheloniidae|Dermochelyidae)\b|ウミガメ|アオウミガメ|アカウミガメ|タイマイ|オサガメ/i, pick: () => resolveMarinePreset('ウミガメ', true), raw: true },
        { cat: '爬虫類', re: /\b(Hydrophiinae|Laticaudinae|Hydrophiidae)\b|ウミヘビ/i, pick: () => resolveMarinePreset('ウミヘビ', true), raw: true },
        // 海藻・海草（既存維持）
        { cat: '海藻・海草', re: /海藻|海草|ウミブドウ|モズク|アマモ|リュウキュウスガモ|\b(Phaeophyceae|Rhodophyta|Chlorophyta|Zosteraceae)\b/i, pick: () => resolveMarinePreset('海藻・海草', true), raw: true },
        // その他
        { cat: 'その他', re: /.*/, pick: () => (effectiveAquaticCat === 'その他' ? 'その他' : '') }
      ];

      // まず該当中分類のルールを優先し、次に全ルールを確認
      // 1st pass: 生き物自身の名前・学名・生物学的分類（説明文中の他種名による誤判定を防止）
      // 2nd pass: 1st pass で一致しなかった場合のみ基本情報リード文を参照
      const orderedRules = effectiveAquaticCat
        ? [
            ...marineRules.filter((r) => r.cat === effectiveAquaticCat),
            ...marineRules.filter((r) => r.cat !== effectiveAquaticCat && r.cat !== 'その他')
          ]
        : marineRules.filter((r) => r.cat !== 'その他');

      const ownText = `${nameText} ${ancestorsText}`;
      const matchMarineRules = (targetText) => {
        for (const rule of orderedRules) {
          if (rule.re.test(targetText)) {
            const picked = rule.pick();
            if (!picked) continue;
            const resolved = rule.raw ? picked : resolveMarinePreset(picked, false);
            if (resolved) {
              marineCommonCategory = resolved;
              if (!aquaticCategory && rule.cat) aquaticCategory = rule.cat;
              return true;
            }
          }
        }
        return false;
      };

      if (!matchMarineRules(ownText) && wikiLead) {
        matchMarineRules(wikiLead);
      }

      // ユーザー追加カスタム分類も含めた最長一致フォールバック
      if (!marineCommonCategory) {
        const genericSkip = new Set(['その他', '外来魚・移入種', '外来・移入種', '磯もの・潮干狩り']);
        const hay = `${species?.name || ''} ${inat?.japaneseName || ''} ${mergedTax.family || ''} ${mergedTax.order || ''} ${mergedTax.genus || ''}`;
        const candidates = marinePresets
          .filter((p) => p && p.id && p.id.length >= 2 && !genericSkip.has(p.id))
          .filter((p) => !effectiveAquaticCat || p.group === effectiveAquaticCat || p.parentCategory === effectiveAquaticCat)
          .sort((a, b) => b.id.length - a.id.length);
        const directHit = candidates.find((p) => hay.includes(p.id));
        if (directHit) {
          marineCommonCategory = directHit.id;
        }
      }

      if (!marineCommonCategory && effectiveAquaticCat === 'その他') {
        marineCommonCategory = resolveMarinePreset('その他', true);
      }
    }

    // --- 3. 陸生生物の分類グループ (terrestrialGroup -> commonCategory) ---
    let terrestrialGroup = '';
    if (effectiveRealm === 'terrestrial' && effectiveMajor && terrMap[effectiveMajor]) {
      const presets = terrMap[effectiveMajor] || [];
      const resolveTerr = (id) => {
        const hit = presets.find((p) => p.id === id || p.label === id);
        return hit ? hit.id : '';
      };
      const textForTerr = `${nameText} ${ancestorsText} ${wikiAll}`;

      if (effectiveMajor === '昆虫') {
        if (/\bOdonata\b|トンボ目|トンボ|ヤンマ|イトトンボ/i.test(textForTerr)) {
          terrestrialGroup = resolveTerr('トンボ');
        } else if (/\bLepidoptera\b|チョウ目|鱗翅目/i.test(textForTerr) || hasName(/チョウ|アゲハ|マダラ|シジミ|セセリ|タテハ|ヨナグニサン|スズメガ|ヤママユ|ガ$/)) {
          const isButterfly =
            /\b(Papilionoidea|Hesperiidae|Papilionidae|Pieridae|Nymphalidae|Lycaenidae|Riodinidae)\b|アゲハチョウ科|シロチョウ科|タテハチョウ科|シジミチョウ科|セセリチョウ科/i.test(ancestorsText) ||
            hasName(/チョウ|アゲハ|マダラ|シジミ|セセリ|タテハ/);
          terrestrialGroup = resolveTerr(isButterfly ? 'チョウ' : 'ガ');
        } else if (/\b(Lucanidae|Dynastinae)\b|クワガタムシ科|クワガタ|カブトムシ/i.test(textForTerr)) {
          terrestrialGroup = resolveTerr('カブトムシ・クワガタ');
        } else if (/\b(Dytiscidae|Hydrophilidae|Belostomatidae|Nepidae|Gerridae|Notonectidae)\b|ゲンゴロウ|タガメ|タイコウチ|ミズカマキリ|アメンボ|マツモムシ/i.test(textForTerr)) {
          terrestrialGroup = resolveTerr('水生昆虫');
        } else if (/\bColeoptera\b|コウチュウ目|甲虫目|ホタル|タマムシ|カミキリ|コガネムシ|テントウムシ|ゾウムシ|オサムシ|ハンミョウ/i.test(textForTerr)) {
          terrestrialGroup = resolveTerr('コガネムシ・カミキリ・甲虫');
        } else if (/\b(Orthoptera|Mantodea|Phasmatodea)\b|バッタ目|カマキリ目|ナナフシ目|バッタ|キリギリス|コオロギ|カマキリ|ナナフシ|イナゴ|スズムシ/i.test(textForTerr)) {
          terrestrialGroup = resolveTerr('バッタ・コオロギ・カマキリ');
        } else if (/\b(Hemiptera|Cicadidae)\b|カメムシ目|半翅目|セミ科|セミ|カメムシ|アブラムシ|ウンカ|ヨコバイ|ツノゼミ/i.test(textForTerr)) {
          terrestrialGroup = resolveTerr('セミ・カメムシ');
        } else if (/\bHymenoptera\b|ハチ目|膜翅目|スズメバチ|ミツバチ|アシナガバチ|クマバチ|ハチ|アリ/i.test(textForTerr)) {
          terrestrialGroup = resolveTerr('ハチ・アリ');
        } else if (/\bDiptera\b|ハエ目|双翅目|ハナアブ|ムシヒキアブ|ガガンボ|ミバエ|ハエ|アブ|カ/i.test(textForTerr)) {
          terrestrialGroup = resolveTerr('ハエ・アブ・カ');
        } else if (iconic === 'insecta' || hasAnc(/\bInsecta\b|昆虫綱/i)) {
          terrestrialGroup = resolveTerr('その他の昆虫');
        }
      } else if (effectiveMajor === '動物') {
        if (/\bChiroptera\b|コウモリ目|翼手目|コウモリ/i.test(textForTerr)) {
          terrestrialGroup = resolveTerr('コウモリ');
        } else if (iconic === 'mammalia' || hasAnc(/\bMammalia\b|哺乳綱/i) || hasName(/ヤマネコ|ネコ|イノシシ|シカ|ネズミ|リス|サル|イヌ|キツネ|タヌキ|ウサギ/)) {
          terrestrialGroup = resolveTerr('ネコ・ケモノ');
        } else if (/\bTestudines\b|カメ目|ハコガメ|イシガメ|リクガメ|スッポン|カメ|ガメ/i.test(textForTerr)) {
          terrestrialGroup = resolveTerr('カメ');
        } else if (/\bSerpentes\b|ヘビ亜目|クサリヘビ科|ナミヘビ科|コブラ科|ヘビ|ハブ|マムシ|アオダイショウ|ヤマカガシ/i.test(textForTerr)) {
          terrestrialGroup = resolveTerr('ヘビ');
        } else if (/\b(Squamata|Lacertilia|Scincidae|Gekkonidae|Agamidae|Lacertidae)\b|トカゲ|ヤモリ|カナヘビ/i.test(textForTerr)) {
          terrestrialGroup = resolveTerr('トカゲ・ヤモリ');
        } else if (iconic === 'amphibia' || /\b(Amphibia|Anura|Caudata)\b|両生綱|カエル|ガエル|イモリ|サンショウウオ/i.test(textForTerr)) {
          terrestrialGroup = resolveTerr('カエル・イモリ');
        } else if (/\b(Decapoda|Crustacea|Coenobitidae|Gecarcinidae)\b|ヤシガニ|オカガニ|オカヤドカリ|サワガニ|カニ|ヤドカリ/i.test(textForTerr)) {
          terrestrialGroup = resolveTerr('カニ・ヤドカリ（陸・川）');
        } else if (iconic === 'arachnida' || /\b(Arachnida|Chilopoda|Diplopoda|Araneae|Scorpiones)\b|クモ|グモ|サソリ|ムカデ|ヤスデ/i.test(textForTerr)) {
          terrestrialGroup = resolveTerr('クモ・サソリ・ムカデ');
        } else if (iconic === 'mollusca' || /\b(Mollusca|Stylommatophora|Annelida)\b|カタツムリ|マイマイ|ナメクジ|ミミズ|ヒル/i.test(textForTerr)) {
          terrestrialGroup = resolveTerr('カタツムリ・その他の小動物');
        }
      } else if (effectiveMajor === '植物') {
        if (iconic === 'fungi' || hasAnc(/\bFungi\b|菌界/i) || hasName(/キノコ|ヤコウタケ|タケ$/)) {
          terrestrialGroup = resolveTerr('キノコ・菌類');
        } else if (/\bOrchidaceae\b|ラン科|ナリヤラン|ツルラン|ラン/i.test(`${nameText} ${ancestorsText}`)) {
          terrestrialGroup = resolveTerr('ラン');
        } else if (/\b(Polypodiopsida|Pteridophyta|Bryophyta|Marchantiophyta)\b|シダ植物|コケ植物|ヘゴ|タニワタリ|シダ|ワラビ|ゼンマイ|コケ/i.test(textForTerr)) {
          terrestrialGroup = resolveTerr('シダ・コケ');
        } else if (/\b(Arecaceae|Poaceae|Bambusoideae)\b|ヤシ科|イネ科|ヤシ|タケ|ササ|ススキ|クロツグ/i.test(`${nameText} ${ancestorsText} ${wikiLead}`)) {
          terrestrialGroup = resolveTerr('ヤシ・タケ・ススキ');
        } else if (/\b(Rhizophoraceae|Sonneratia|Avicennia|Barringtonia|Pandanus|Heliotropium foertherianum|Heritiera)\b|マングローブ|ヒルギ|サガリバナ|アダン|モンパノキ|ハマボウ|グンバイヒルガオ|海岸林|汽水域|マングローブ林/i.test(textForTerr)) {
          terrestrialGroup = resolveTerr('マングローブ・海辺の植物');
        } else if (/\b(Nymphaeaceae|Potamogeton)\b|水草|湿地|水辺|抽水植物|浮葉植物|沈水植物|スイレン|ハス|アシ/i.test(`${nameText} ${ancestorsText} ${wikiLead}`)) {
          terrestrialGroup = resolveTerr('水辺・湿地の植物');
        } else if (/つる性|蔓性|つる植物|カズラ|モダマ|イルカンダ|ツタ|アサガオ|ヒルガオ/i.test(`${nameText} ${wikiLead}`)) {
          terrestrialGroup = resolveTerr('つる植物');
        } else if (/果樹|食用|薬草|シークヮーサー|パパイヤ|マンゴー|長命草|ボタンボウフウ/i.test(`${nameText} ${wikiLead}`)) {
          terrestrialGroup = resolveTerr('食用・薬草・果樹');
        } else if (/\b(Hibiscus|Bougainvillea|Ixora)\b|低木|花木|ハイビスカス|ブーゲンビリア|サンダンカ|ツツジ/i.test(`${nameText} ${ancestorsText} ${wikiLead}`)) {
          terrestrialGroup = resolveTerr('低木・花木（花が目立つ木）');
        } else if (/\b(Ficus|Moraceae|Fagaceae|Lauraceae|Pinaceae)\b|常緑高木|落葉高木|高木|亜高木|ガジュマル|アコウ|デイゴ|アカギ|イタジイ/i.test(`${nameText} ${ancestorsText} ${wikiLead}`)) {
          terrestrialGroup = resolveTerr('亜熱帯の森の木・高木');
        } else if (/多年草|一年草|二年草|草本|野草|ユリ|スミレ|月桃|ゲットウ/i.test(`${nameText} ${wikiLead}`)) {
          terrestrialGroup = resolveTerr('草花・野草');
        } else if (/外来種|外来植物|帰化植物/i.test(wikiLead)) {
          terrestrialGroup = resolveTerr('外来植物・その他の植物');
        }
      } else if (effectiveMajor === '鳥') {
        if (/\b(Accipitriformes|Falconiformes|Strigiformes|Accipitridae|Falconidae|Strigidae)\b|タカ目|ハヤブサ目|フクロウ目|ワシ|タカ|ハヤブサ|フクロウ|ミミズク|コノハズク|サシバ|トビ|ノスリ/i.test(textForTerr)) {
          terrestrialGroup = resolveTerr('ワシ・タカ・フクロウ（猛禽類）');
        } else if (/\b(Ardeidae|Gruidae|Ciconiidae|Threskiornithidae)\b|サギ科|ツル科|コウノトリ科|トキ科|サギ|ツル|ミゾゴイ|コウノトリ|ヘラサギ/i.test(textForTerr)) {
          terrestrialGroup = resolveTerr('サギ・ツル・水辺の大きな鳥');
        } else if (/\b(Charadriidae|Scolopacidae|Recurvirostridae|Haematopodidae)\b|チドリ科|シギ科|チドリ|シギ|ミヤコドリ/i.test(textForTerr)) {
          terrestrialGroup = resolveTerr('シギ・チドリ（干潟・砂浜の鳥）');
        } else if (/\b(Anatidae|Laridae|Sulidae|Procellariidae|Podicipedidae|Phalacrocoracidae)\b|カモ目|カモ科|カモメ科|アジサシ|カモ|ガン|ハクチョウ|カモメ|ウミネコ|カツオドリ|ミズナギドリ|カイツブリ/i.test(textForTerr)) {
          terrestrialGroup = resolveTerr('カモ・カモメ・アジサシ（海・湖の鳥）');
        } else if (/\bAlcedinidae\b|カワセミ科|カワセミ|ショウビン|ヤマセミ/i.test(textForTerr)) {
          terrestrialGroup = resolveTerr('カワセミ・アカショウビン');
        } else if (/\b(Columbidae|Rallidae)\b|ハト目|ハト科|クイナ科|ハト|バト|クイナ|バン/i.test(textForTerr)) {
          terrestrialGroup = resolveTerr('ハト・クイナ');
        } else if (/\b(Hirundinidae|Apodidae)\b|ツバメ科|アマツバメ科|ツバメ|アマツバメ/i.test(textForTerr)) {
          terrestrialGroup = resolveTerr('ツバメ・アマツバメ');
        } else if (/\b(Corvidae|Sturnidae|Pycnonotidae|Laniidae|Turdidae)\b|カラス科|ムクドリ科|ヒヨドリ科|モズ科|カラス|ムクドリ|ヒヨドリ|シロガシラ|モズ|ツグミ|イソヒヨドリ/i.test(textForTerr)) {
          terrestrialGroup = resolveTerr('カラス・ムクドリ・ヒヨドリ（中型の鳥）');
        } else if (/\bPasseriformes\b|スズメ目|スズメ|メジロ|ウグイス|セッカ|サンコウチョウ|シジュウカラ|ヤマガラ|ヒタキ|セキレイ|ホオジロ/i.test(textForTerr)) {
          terrestrialGroup = resolveTerr('スズメ・メジロ・ウグイス（小鳥）');
        } else if (/渡り鳥|旅鳥|迷鳥/i.test(wikiLead)) {
          terrestrialGroup = resolveTerr('渡り鳥・旅鳥・迷鳥');
        } else if (iconic === 'aves' || hasAnc(/\bAves\b|鳥綱/i)) {
          terrestrialGroup = resolveTerr('その他の鳥');
        }
      }
    }

    const source = inat ? (inat.source || 'iNaturalist') : wiki ? 'Wikipedia' : '';
    return { realm, majorKind, aquaticCategory, marineCommonCategory, terrestrialGroup, source };
  }

  const LATIN_TAXON_JA_MAP = {
    Animalia: '動物界',
    Plantae: '植物界',
    Fungi: '菌界',
    Chromista: 'クロミスタ界',
    Protozoa: '原生動物界',
    Chordata: '脊索動物門',
    Arthropoda: '節足動物門',
    Mollusca: '軟体動物門',
    Cnidaria: '刺胞動物門',
    Echinodermata: '棘皮動物門',
    Porifera: '海綿動物門',
    Annelida: '環形動物門',
    Platyhelminthes: '扁形動物門',
    Bryozoa: '苔虫動物門',
    Tracheophyta: '維管束植物門',
    Chlorophyta: '緑藻植物門',
    Rhodophyta: '紅藻植物門',
    Ochrophyta: '不等毛植物門',
    Basidiomycota: '担子菌門',
    Ascomycota: '子嚢菌門',
    Actinopterygii: '条鰭綱',
    Actinopteri: '条鰭綱',
    Teleostei: '条鰭綱',
    Elasmobranchii: '軟骨魚綱',
    Chondrichthyes: '軟骨魚綱',
    Aves: '鳥綱',
    Mammalia: '哺乳綱',
    Reptilia: '爬虫綱',
    Amphibia: '両生綱',
    Insecta: '昆虫綱',
    Arachnida: 'クモ綱',
    Malacostraca: '軟甲綱',
    Gastropoda: '腹足綱',
    Bivalvia: '二枚貝綱',
    Cephalopoda: '頭足綱',
    Polyplacophora: '多板綱',
    Anthozoa: '花虫綱',
    Hydrozoa: 'ヒドロ虫綱',
    Scyphozoa: '鉢虫綱',
    Cubozoa: '箱虫綱',
    Asteroidea: 'ヒトデ綱',
    Echinoidea: 'ウニ綱',
    Holothuroidea: 'ナマコ綱',
    Ophiuroidea: 'クモヒトデ綱',
    Crinoidea: 'ウミユリ綱',
    Ascidiacea: 'ホヤ綱',
    Demospongiae: '尋常海綿綱',
    Polychaeta: '多毛綱',
    Magnoliopsida: 'モクレン綱',
    Liliopsida: 'ユリ綱',
    Polypodiopsida: 'シダ綱',
    Agaricomycetes: 'ハラタケ綱'
  };

  function buildNormalizedTaxonBundle(sourceName, rawSci, rawTax = {}, extra = {}) {
    const taxonomy = { kingdom: '', phylum: '', class: '', order: '', family: '', genus: '' };
    const latinTaxonomy = { kingdom: '', phylum: '', class: '', order: '', family: '', genus: '' };
    const ancestorNames = [];
    ['kingdom', 'phylum', 'class', 'order', 'family', 'genus'].forEach((rank) => {
      const latin = String(rawTax[rank] || '').trim();
      if (!latin) return;
      latinTaxonomy[rank] = latin;
      const ja = LATIN_TAXON_JA_MAP[latin] || '';
      taxonomy[rank] = ja || latin;
      ancestorNames.push(latin);
      if (ja) ancestorNames.push(ja);
    });
    const sci = String(rawSci || '').trim();
    if (sci) ancestorNames.push(sci);
    return {
      source: sourceName,
      scientificName: sci,
      taxonomy,
      latinTaxonomy,
      ancestorNames,
      isMarine: extra.isMarine === true,
      foreignNames: Array.isArray(extra.foreignNames) ? extra.foreignNames : []
    };
  }

  async function fetchGbifTaxonDetails(scientificName, fallbackName) {
    const targetSci = await resolveScientificNameForBioDb(scientificName, fallbackName);
    if (!targetSci) return null;
    try {
      const res = await fetch(
        `https://api.gbif.org/v1/species/match?name=${encodeURIComponent(targetSci)}`,
        { mode: 'cors', credentials: 'omit' }
      );
      if (!res.ok) return null;
      const d = await res.json();
      if (!d || d.matchType === 'NONE') return null;
      return buildNormalizedTaxonBundle('GBIF', d.canonicalName || d.species || d.scientificName || targetSci, {
        kingdom: d.kingdom,
        phylum: d.phylum,
        class: d.class,
        order: d.order,
        family: d.family,
        genus: d.genus
      });
    } catch {
      return null;
    }
  }

  async function fetchObisTaxonDetails(scientificName, fallbackName) {
    const targetSci = await resolveScientificNameForBioDb(scientificName, fallbackName);
    if (!targetSci) return null;
    try {
      const res = await fetch(
        `https://api.obis.org/v3/taxon/${encodeURIComponent(targetSci)}`,
        { mode: 'cors', credentials: 'omit' }
      );
      if (!res.ok) return null;
      const d = await res.json();
      const results = Array.isArray(d?.results) ? d.results : [];
      const picked =
        results.find((r) => String(r.taxonomicStatus || '').toLowerCase() === 'accepted') || results[0];
      if (!picked) return null;
      return buildNormalizedTaxonBundle(
        'OBIS',
        picked.acceptedNameUsage || picked.scientificName || targetSci,
        {
          kingdom: picked.kingdom,
          phylum: picked.phylum,
          class: picked.class,
          order: picked.order,
          family: picked.family,
          genus: picked.genus
        },
        { isMarine: Boolean(picked.is_marine) }
      );
    } catch {
      return null;
    }
  }

  async function fetchWormsTaxonDetails(scientificName, fallbackName) {
    const targetSci = await resolveScientificNameForBioDb(scientificName, fallbackName);
    if (!targetSci) return null;
    try {
      const res = await fetch(
        `https://www.marinespecies.org/rest/AphiaRecordsByName/${encodeURIComponent(targetSci)}?like=true&marine_only=false`,
        { mode: 'cors', credentials: 'omit' }
      );
      if (!res.ok || res.status === 204) return null;
      const records = await res.json();
      if (!Array.isArray(records) || records.length === 0) return null;
      const picked =
        records.find(
          (r) =>
            String(r.status || '').toLowerCase() === 'accepted' &&
            String(r.scientificname || '').toLowerCase() === targetSci.toLowerCase()
        ) ||
        records.find((r) => String(r.status || '').toLowerCase() === 'accepted') ||
        records[0];
      if (!picked) return null;
      return buildNormalizedTaxonBundle(
        'WoRMS',
        picked.valid_name || picked.scientificname || targetSci,
        {
          kingdom: picked.kingdom,
          phylum: picked.phylum,
          class: picked.class,
          order: picked.order,
          family: picked.family,
          genus: picked.genus
        },
        { isMarine: Boolean(picked.isMarine) }
      );
    } catch {
      return null;
    }
  }

  const COL_ISO3_TO_META = {
    eng: { code: 'en', country: 'アメリカ・イギリス', language: '英語', langCode: 'en-US' },
    fra: { code: 'fr', country: 'フランス', language: 'フランス語', langCode: 'fr-FR' },
    fre: { code: 'fr', country: 'フランス', language: 'フランス語', langCode: 'fr-FR' },
    ita: { code: 'it', country: 'イタリア', language: 'イタリア語', langCode: 'it-IT' },
    deu: { code: 'de', country: 'ドイツ', language: 'ドイツ語', langCode: 'de-DE' },
    ger: { code: 'de', country: 'ドイツ', language: 'ドイツ語', langCode: 'de-DE' },
    rus: { code: 'ru', country: 'ロシア', language: 'ロシア語', langCode: 'ru-RU' },
    zho: { code: 'zh', country: '中国・台湾', language: '中国語', langCode: 'zh-CN' },
    chi: { code: 'zh', country: '中国・台湾', language: '中国語', langCode: 'zh-CN' },
    kor: { code: 'ko', country: '韓国', language: '韓国語', langCode: 'ko-KR' },
    por: { code: 'pt', country: 'ポルトガル・ブラジル', language: 'ポルトガル語', langCode: 'pt-PT' }
  };

  async function fetchColTaxonDetails(scientificName, fallbackName) {
    const targetSci = await resolveScientificNameForBioDb(scientificName, fallbackName);
    const searchQ = targetSci || String(scientificName || fallbackName || '').trim();
    if (!searchQ) return null;
    try {
      const srchRes = await fetch(
        `https://api.checklistbank.org/dataset/3LR/nameusage/search?q=${encodeURIComponent(searchQ)}&limit=5`,
        { mode: 'cors', credentials: 'omit' }
      );
      if (!srchRes.ok) return null;
      const srchData = await srchRes.json();
      const list = Array.isArray(srchData?.result) ? srchData.result : [];
      const picked =
        list.find((r) => r?.usage?.status === 'accepted' && r?.usage?.name?.rank === 'species') ||
        list.find((r) => r?.usage?.status === 'accepted') ||
        list[0];
      if (!picked) return null;

      const acceptedObj = picked.usage?.accepted || picked.usage;
      const colId = String(acceptedObj?.id || picked.id || '').trim();
      const resolvedSci = String(
        acceptedObj?.name?.scientificName || picked.usage?.name?.scientificName || targetSci
      ).trim();

      const rawTax = {};
      const foreignNames = [];
      const seenLang = new Set();

      if (colId) {
        try {
          const infoRes = await fetch(
            `https://api.checklistbank.org/dataset/3LR/taxon/${encodeURIComponent(colId)}/info`,
            { mode: 'cors', credentials: 'omit' }
          );
          if (infoRes.ok) {
            const info = await infoRes.json();
            (Array.isArray(info?.classification) ? info.classification : []).forEach((node) => {
              const rank = String(node?.rank || '').toLowerCase();
              const nm = String(node?.name || '').trim();
              if (nm && ['kingdom', 'phylum', 'class', 'order', 'family', 'genus'].includes(rank) && !rawTax[rank]) {
                rawTax[rank] = nm;
              }
            });
            (Array.isArray(info?.vernacularNames) ? info.vernacularNames : []).forEach((v) => {
              const langKey = String(v?.language || '').toLowerCase().trim();
              const meta = COL_ISO3_TO_META[langKey];
              if (!meta || seenLang.has(meta.code)) return;
              const cleaned = cleanWikiForeignTitle(v?.name || '', resolvedSci);
              if (!cleaned) return;
              seenLang.add(meta.code);
              foreignNames.push({
                country: meta.country,
                language: meta.language,
                langCode: meta.langCode,
                name: cleaned
              });
            });
          }
        } catch {}
      }

      return buildNormalizedTaxonBundle('Catalogue of Life', resolvedSci, rawTax, { foreignNames });
    } catch {
      return null;
    }
  }

  async function enrichSpeciesFromSources(species, options = {}, settings = {}) {
    const sources = {
      inaturalist: options.sources?.inaturalist !== false,
      wikipedia: options.sources?.wikipedia !== false,
      gbif: options.sources?.gbif !== false,
      obis: options.sources?.obis !== false,
      worms: options.sources?.worms !== false,
      col: options.sources?.col !== false,
      google: options.sources?.google !== false,
      commons: options.sources?.commons !== false
    };
    const fields = {
      majorKind: options.fields?.majorKind !== false,
      categoryGroup: options.fields?.categoryGroup !== false,
      commonCategory: options.fields?.commonCategory !== false,
      photo: options.fields?.photo !== false,
      scientificName: options.fields?.scientificName !== false,
      reading: options.fields?.reading !== false,
      taxonomy: options.fields?.taxonomy !== false,
      foreignNames: options.fields?.foreignNames !== false,
      basicInfo: options.fields?.basicInfo !== false,
      size: options.fields?.size !== false,
      habitat: options.fields?.habitat !== false,
      ecology: options.fields?.ecology !== false,
      etymology: options.fields?.etymology !== false
    };

    const sci = String(species?.scientificName || '').trim();
    const jp = String(species?.name || '').trim();
    if (!sci && !jp) {
      return { ok: false, skipped: true, reason: '学名・名前が未入力', filledFields: [], sourcesUsed: [], patch: {} };
    }

    const taxMaster = options.taxonomy || window.YAEYAMA_TAXONOMY || {};
    const terrestrialMajors = (taxMaster.terrestrialCategories || []).map((c) => c.id);
    const curRealm = String(species.realm || '').trim();
    const curCat = String(species.category || '').trim();
    const curCommon = String(species.commonCategory || '').trim();

    const hasValidMajorKind =
      curRealm === 'marine' || (curRealm === 'terrestrial' && terrestrialMajors.includes(curCat));
    const needsMajorKind = fields.majorKind && !hasValidMajorKind;
    const needsCategoryGroup =
      fields.categoryGroup &&
      (curRealm === 'marine'
        ? !curCat
        : curRealm === 'terrestrial'
        ? !curCommon
        : !curCat || !curCommon);
    const needsCommonCategory =
      fields.commonCategory && !curCommon;

    const needsPhoto =
      fields.photo &&
      !(species.media || []).some(
        (m) =>
          m &&
          m.type === 'image' &&
          m.src &&
          !String(m.src).endsWith('/icon.svg') &&
          m.caption !== '画像未設定' &&
          m.caption !== '画像未登録'
      );
    const needsSci = fields.scientificName && !sci;
    const needsReading = fields.reading && !String(species.reading || '').trim();
    const needsTaxonomy =
      fields.taxonomy &&
      ['kingdom', 'phylum', 'class', 'order', 'family', 'genus'].some((k) => !String(species.taxonomy?.[k] || '').trim());
    const existingLangCodes = new Set(
      (species.foreignNames || []).map((f) => String(f.langCode || inferLangCode(f.language, f.country)).split('-')[0].toLowerCase())
    );
    const needsForeign = fields.foreignNames && TARGET_FOREIGN_LANGS.some((meta) => !existingLangCodes.has(meta.code));
    const needsBasic = fields.basicInfo && !String(species.basicInfo || '').trim();
    const needsSize = fields.size && !String(species.size || '').trim();
    const needsHabitat = fields.habitat && !String(species.habitat || '').trim();
    const needsEcology = fields.ecology && !String(species.ecology || '').trim();
    const needsEtymology = fields.etymology && !String(species.etymology || '').trim();

    if (
      !needsMajorKind &&
      !needsCategoryGroup &&
      !needsCommonCategory &&
      !needsPhoto &&
      !needsSci &&
      !needsReading &&
      !needsTaxonomy &&
      !needsForeign &&
      !needsBasic &&
      !needsSize &&
      !needsHabitat &&
      !needsEcology &&
      !needsEtymology
    ) {
      return { ok: true, skipped: true, reason: '対象項目に空欄なし', filledFields: [], sourcesUsed: [], patch: {} };
    }

    const [inatRes, wikiRes, commonsRes] = await Promise.allSettled([
      sources.inaturalist ? fetchINaturalistTaxonDetails(sci, jp) : Promise.resolve(null),
      sources.wikipedia ? fetchWikipediaSpeciesDetails(sci, jp) : Promise.resolve(null),
      sources.commons && needsPhoto ? fetchWikimediaCommonsPhotos(sci, jp) : Promise.resolve([])
    ]);

    const inat = inatRes.status === 'fulfilled' ? inatRes.value : null;
    const wiki = wikiRes.status === 'fulfilled' ? wikiRes.value : null;
    const commonsPhotos = commonsRes.status === 'fulfilled' && Array.isArray(commonsRes.value) ? commonsRes.value : [];

    // 必要に応じて GBIF / OBIS / WoRMS / Catalogue of Life の分類・学名・外国語名情報を並列照会
    const effectiveSciForExt = sci || inat?.scientificName || '';
    const needExtraTaxon =
      (needsSci && !inat?.scientificName) ||
      (needsTaxonomy &&
        ['kingdom', 'phylum', 'class', 'order', 'family', 'genus'].some(
          (k) => !String(species.taxonomy?.[k] || '').trim() && !inat?.taxonomy?.[k]
        )) ||
      ((needsMajorKind || needsCategoryGroup || needsCommonCategory) && !inat) ||
      needsForeign;

    const [gbifTaxRes, obisTaxRes, wormsTaxRes, colTaxRes] = needExtraTaxon
      ? await Promise.allSettled([
          sources.gbif ? fetchGbifTaxonDetails(effectiveSciForExt, jp) : Promise.resolve(null),
          sources.obis ? fetchObisTaxonDetails(effectiveSciForExt, jp) : Promise.resolve(null),
          sources.worms ? fetchWormsTaxonDetails(effectiveSciForExt, jp) : Promise.resolve(null),
          sources.col ? fetchColTaxonDetails(effectiveSciForExt, jp) : Promise.resolve(null)
        ])
      : [
          { status: 'fulfilled', value: null },
          { status: 'fulfilled', value: null },
          { status: 'fulfilled', value: null },
          { status: 'fulfilled', value: null }
        ];

    const gbifTax = gbifTaxRes.status === 'fulfilled' ? gbifTaxRes.value : null;
    const obisTax = obisTaxRes.status === 'fulfilled' ? obisTaxRes.value : null;
    const wormsTax = wormsTaxRes.status === 'fulfilled' ? wormsTaxRes.value : null;
    const colTax = colTaxRes.status === 'fulfilled' ? colTaxRes.value : null;
    const extraTaxonBundles = [gbifTax, obisTax, wormsTax, colTax].filter(Boolean);

    const patch = {};
    const filledFields = [];
    const sourcesUsed = new Set();

    // 0. 種類 / 分類 / 形（空欄項目のみ推論して補完）
    if (needsMajorKind || needsCategoryGroup || needsCommonCategory) {
      const primaryTaxonForInfer = inat || extraTaxonBundles[0] || null;
      const inferred = inferClassificationsFromSources(species, primaryTaxonForInfer, wiki, taxMaster);
      const classSrc =
        inferred.source ||
        primaryTaxonForInfer?.source ||
        (wiki ? 'Wikipedia' : '');

      // OBIS / WoRMS が明示的に海洋種と判定している場合の補完
      if (needsMajorKind && !inferred.realm && (obisTax?.isMarine || wormsTax?.isMarine)) {
        inferred.realm = 'marine';
      }

      // 種類
      if (needsMajorKind && inferred.realm) {
        patch.realm = inferred.realm;
        if (inferred.realm === 'terrestrial' && inferred.majorKind) {
          patch.category = inferred.majorKind;
        }
        filledFields.push('種類');
        if (classSrc) sourcesUsed.add(classSrc);
      }

      const effectiveRealm = patch.realm || curRealm;

      // 分類（水生生物）
      if (needsCategoryGroup) {
        if (effectiveRealm === 'marine' && !curCat && inferred.aquaticCategory) {
          patch.category = inferred.aquaticCategory;
          filledFields.push('分類');
          if (classSrc) sourcesUsed.add(classSrc);
        } else if (effectiveRealm === 'terrestrial' && !curCommon && inferred.terrestrialGroup) {
          patch.commonCategory = inferred.terrestrialGroup;
          filledFields.push('形');
          if (classSrc) sourcesUsed.add(classSrc);
        }
      }

      // 形
      if (needsCommonCategory && !curCommon && !patch.commonCategory) {
        if (effectiveRealm === 'marine' && inferred.marineCommonCategory) {
          patch.commonCategory = inferred.marineCommonCategory;
          filledFields.push('形');
          if (classSrc) sourcesUsed.add(classSrc);
        } else if (effectiveRealm === 'terrestrial' && inferred.terrestrialGroup) {
          patch.commonCategory = inferred.terrestrialGroup;
          filledFields.push('形');
          if (classSrc) sourcesUsed.add(classSrc);
        }
      }
    }

    // 1. 学名（iNaturalist -> GBIF -> OBIS -> WoRMS -> Catalogue of Life）
    if (needsSci) {
      const sciProvider = [inat, gbifTax, obisTax, wormsTax, colTax].find((src) => src?.scientificName);
      if (sciProvider?.scientificName) {
        patch.scientificName = sciProvider.scientificName;
        filledFields.push('学名');
        sourcesUsed.add(sciProvider.source || 'iNaturalist');
      }
    }

    // 2. 読み仮名
    if (needsReading && wiki?.reading) {
      patch.reading = wiki.reading;
      filledFields.push('読み仮名');
      sourcesUsed.add('Wikipedia');
    }

    // 3. 生物学的グループ（6階級：空欄の階級のみ iNaturalist -> GBIF -> OBIS -> WoRMS -> COL の順で補完）
    if (needsTaxonomy) {
      const nextTax = { ...(species.taxonomy || {}) };
      let addedTax = 0;
      const taxSources = [inat, gbifTax, obisTax, wormsTax, colTax].filter((src) => src?.taxonomy);
      ['kingdom', 'phylum', 'class', 'order', 'family', 'genus'].forEach((k) => {
        if (String(nextTax[k] || '').trim()) return;
        for (const src of taxSources) {
          if (src.taxonomy[k]) {
            nextTax[k] = src.taxonomy[k];
            addedTax += 1;
            sourcesUsed.add(src.source || 'iNaturalist');
            break;
          }
        }
      });
      if (addedTax > 0) {
        patch.taxonomy = nextTax;
        filledFields.push(`生物学的グループ(+${addedTax})`);
      }
    }

    // 4. 外国語名（英語・フランス語・イタリア語・ドイツ語・ロシア語・中国語・韓国語・ポルトガル語を iNaturalist -> Wikipedia -> Catalogue of Life の順で補完）
    if (needsForeign) {
      const mergedForeign = Array.isArray(species.foreignNames) ? structuredClone(species.foreignNames) : [];
      const targetCodeSet = new Set(TARGET_FOREIGN_LANGS.map((m) => m.code));
      let addedForeign = 0;
      const tryAddForeign = (entry, srcName) => {
        if (!entry || !entry.name) return;
        const shortCode = String(entry.langCode || inferLangCode(entry.language, entry.country)).split('-')[0].toLowerCase();
        if (!targetCodeSet.has(shortCode) || existingLangCodes.has(shortCode)) return;
        existingLangCodes.add(shortCode);
        mergedForeign.push(entry);
        addedForeign += 1;
        sourcesUsed.add(srcName);
      };

      // ① iNaturalist を最優先で取り込む（all_names=true から8言語を抽出）
      if (Array.isArray(inat?.foreignNames)) {
        inat.foreignNames.forEach((f) => tryAddForeign(f, 'iNaturalist'));
      }
      if (inat?.englishName) {
        const cleanEn = cleanWikiForeignTitle(inat.englishName, sci || patch.scientificName);
        if (cleanEn) {
          tryAddForeign(
            { country: 'アメリカ・イギリス', language: '英語', langCode: 'en-US', name: cleanEn },
            'iNaturalist'
          );
        }
      }
      // ② 未登録だった言語を Wikipedia から補完
      if (Array.isArray(wiki?.foreignNames)) {
        wiki.foreignNames.forEach((f) => tryAddForeign(f, 'Wikipedia'));
      }
      // ③ 未登録だった言語を Catalogue of Life から補完
      if (Array.isArray(colTax?.foreignNames)) {
        colTax.foreignNames.forEach((f) => tryAddForeign(f, 'Catalogue of Life'));
      }
      if (addedForeign > 0) {
        patch.foreignNames = mergedForeign;
        filledFields.push(`外国語名(+${addedForeign})`);
      }
    }

    // 5. テキスト系（空欄のみ補完）
    if (needsBasic) {
      const val = wiki?.basicInfo || inat?.summary || '';
      if (val) {
        patch.basicInfo = val;
        filledFields.push('基本情報');
        sourcesUsed.add(wiki?.basicInfo ? 'Wikipedia' : 'iNaturalist');
      }
    }
    if (needsSize && wiki?.size) {
      patch.size = wiki.size;
      filledFields.push('サイズ');
      sourcesUsed.add('Wikipedia');
    }
    if (needsHabitat && wiki?.habitat) {
      patch.habitat = wiki.habitat;
      filledFields.push('生息域');
      sourcesUsed.add('Wikipedia');
    }
    if (needsEcology && wiki?.ecology) {
      patch.ecology = wiki.ecology;
      filledFields.push('生態');
      sourcesUsed.add('Wikipedia');
    }
    if (needsEtymology && wiki?.etymology) {
      patch.etymology = wiki.etymology;
      filledFields.push('命名由来');
      sourcesUsed.add('Wikipedia');
    }

    // 6. 写真（CC0 / CC BY のみ：iNaturalist -> Wikipedia -> GBIF -> OBIS -> WoRMS -> Catalogue of Life -> Google -> Commons の優先順で未登録時のみ取得・保存）
    if (needsPhoto) {
      const photoSci = sci || patch.scientificName || '';
      let bestPhoto = (sources.inaturalist && inat?.photos && inat.photos[0]) || null;

      if (!bestPhoto && sources.inaturalist) {
        try {
          const inatPhotos = await fetchINaturalistPhotos(photoSci, jp);
          if (inatPhotos.length > 0) bestPhoto = inatPhotos[0];
        } catch {}
      }

      if (!bestPhoto && sources.wikipedia) {
        try {
          const wikiPhotos = await fetchWikipediaPhotos(photoSci, jp);
          if (wikiPhotos.length > 0) bestPhoto = wikiPhotos[0];
        } catch {}
      }

      if (!bestPhoto && sources.gbif) {
        try {
          const gbifRes = await fetchGbifPhotos(photoSci, jp, { limit: 8 });
          if (gbifRes?.items?.length > 0) bestPhoto = gbifRes.items[0];
        } catch {}
      }

      if (!bestPhoto && sources.obis) {
        try {
          const obisRes = await fetchObisPhotos(photoSci, jp);
          if (obisRes?.items?.length > 0) bestPhoto = obisRes.items[0];
        } catch {}
      }

      if (!bestPhoto && sources.worms) {
        try {
          const wormsRes = await fetchWormsPhotos(photoSci, jp);
          if (wormsRes?.items?.length > 0) bestPhoto = wormsRes.items[0];
        } catch {}
      }

      if (!bestPhoto && sources.col) {
        try {
          const colRes = await fetchColPhotos(photoSci, jp);
          if (colRes?.items?.length > 0) bestPhoto = colRes.items[0];
        } catch {}
      }

      if (!bestPhoto && sources.google && settings.imageSearchUrl) {
        try {
          const gRes = await searchImages(photoSci || jp, settings, {
            scientificName: photoSci,
            name: jp,
            source: 'google'
          });
          if (gRes?.items && gRes.items.length > 0) {
            bestPhoto = gRes.items[0];
          }
        } catch {}
      }

      if (!bestPhoto && sources.commons) {
        if (commonsPhotos.length > 0) {
          bestPhoto = commonsPhotos[0];
        } else {
          try {
            const cPhotos = await fetchWikimediaCommonsPhotos(photoSci, jp);
            if (cPhotos.length > 0) bestPhoto = cPhotos[0];
          } catch {}
        }
      }

      if (bestPhoto && bestPhoto.imageUrl) {
        try {
          const mediaItem = await importImageUrlToMedia(bestPhoto.imageUrl, jp || photoSci, settings);
          delete mediaItem.uploadWarning;
          mediaItem.isThumbnail = true;
          mediaItem.caption = formatPhotoCreditMemo(bestPhoto);
          patch.media = [
            mediaItem,
            ...(species.media || []).filter(
              (m) => !(m.caption === '画像未設定' || m.caption === '画像未登録' || String(m.src).endsWith('/icon.svg'))
            )
          ];
          filledFields.push('写真');
          sourcesUsed.add(bestPhoto.source.startsWith('Wikipedia') ? 'Wikipedia' : bestPhoto.source);
        } catch {}
      }
    }

    return {
      ok: true,
      skipped: filledFields.length === 0,
      reason: filledFields.length === 0 ? '該当する新規情報なし' : '',
      filledFields,
      sourcesUsed: Array.from(sourcesUsed),
      patch
    };
  }

  async function autoFetchSpeciesPhoto(species, settings) {
    const sci = String(species?.scientificName || '').trim();
    const jp = String(species?.name || '').trim();
    if (!sci && !jp) {
      return { ok: false, message: '学名または名前を入力してください。', media: null, candidates: [] };
    }

    const bio = await searchBioDatabasePhotos({ scientificName: sci, name: jp });
    if (!bio.items || bio.items.length === 0) {
      return {
        ok: false,
        message: `iNaturalist / Wikipedia / Commons から「${sci || jp}」の CC0 / CC BY 写真が見つかりませんでした。`,
        media: null,
        candidates: []
      };
    }

    const best = bio.items[0];
    const media = await importImageUrlToMedia(best.imageUrl, jp || sci, settings);
    media.caption = formatPhotoCreditMemo(best);

    return {
      ok: true,
      media,
      picked: best,
      candidates: bio.items,
      sources: bio.sources,
      warning: media.uploadWarning || ''
    };
  }

  async function searchImages(query, settings, options = {}) {
    const q = (query || '').trim();
    const sci = String(options.scientificName || '').trim();
    const jp = String(options.name || '').trim();
    const mode = options.source || 'all'; // 'all' | 'biodb' | 'google' | 'gbif' | 'obis' | 'worms' | 'col'
    const googleImagesUrl = getGoogleImageSearchPageUrl(q || sci || jp);
    if (!q && !sci && !jp) {
      return { provider: 'none', googleImagesUrl, externalLinks: [], items: [] };
    }

    const items = [];
    const seen = new Set();
    const providersUsed = [];
    const externalLinks = [];
    const pushUnique = (list) => {
      (list || []).forEach((it) => {
        if (!it || !it.imageUrl || seen.has(it.imageUrl)) return;
        // 厳格な CC0 / CC BY チェック（商用OKのみ許可）
        if (it.licenseType !== 'CC0' && it.licenseType !== 'CC BY') return;
        seen.add(it.imageUrl);
        items.push(it);
      });
    };
    const pushProvider = (name) => {
      if (name && !providersUsed.includes(name)) providersUsed.push(name);
    };
    const pushExtLink = (label, url) => {
      if (url && !externalLinks.some((l) => l.url === url)) {
        externalLinks.push({ label, url });
      }
    };

    const querySci = sci || (isLikelyScientificName(q) ? q : '');
    const queryFallback = jp || q;

    // 単独ソース選択モード（iNaturalist / Wikipedia / GBIF / OBIS / WoRMS / Catalogue of Life）
    if (mode === 'inaturalist') {
      const inatList = await fetchINaturalistPhotos(querySci, queryFallback);
      const inatSearchQ = querySci || queryFallback;
      if (inatSearchQ) {
        pushExtLink('iNaturalistで見る ↗', `https://www.inaturalist.org/taxa/search?q=${encodeURIComponent(inatSearchQ)}`);
      }
      if (inatList.length > 0) {
        pushUnique(inatList);
        pushProvider('iNaturalist');
      }
      return {
        provider: providersUsed.length > 0 ? providersUsed.join(' + ') : 'iNaturalist',
        googleImagesUrl,
        externalLinks,
        items
      };
    }

    if (mode === 'wikipedia') {
      const wikiList = await fetchWikipediaPhotos(querySci || q, jp || (!querySci ? q : ''));
      const wikiUrl =
        wikiList.find((it) => it.contextLink && it.contextLink.includes('wikipedia.org'))?.contextLink ||
        (querySci || jp || q
          ? `https://${jp && !querySci ? 'ja' : 'en'}.wikipedia.org/wiki/Special:Search?search=${encodeURIComponent(querySci || jp || q)}`
          : '');
      if (wikiUrl) pushExtLink('Wikipediaで見る ↗', wikiUrl);
      if (wikiList.length > 0) {
        pushUnique(wikiList);
        pushProvider('Wikipedia');
      }
      return {
        provider: providersUsed.length > 0 ? providersUsed.join(' + ') : 'Wikipedia',
        googleImagesUrl,
        externalLinks,
        items
      };
    }

    if (mode === 'gbif') {
      const gbif = await fetchGbifPhotos(querySci || q, queryFallback);
      if (gbif.taxonUrl) pushExtLink('GBIFで見る ↗', gbif.taxonUrl);
      if (gbif.items.length > 0) {
        pushUnique(gbif.items);
        pushProvider('GBIF');
      }
      return {
        provider: providersUsed.length > 0 ? providersUsed.join(' + ') : 'GBIF',
        googleImagesUrl,
        externalLinks,
        items
      };
    }

    if (mode === 'obis') {
      const obis = await fetchObisPhotos(querySci || q, queryFallback);
      if (obis.taxonUrl) pushExtLink('OBISで見る ↗', obis.taxonUrl);
      if (obis.items.length > 0) {
        pushUnique(obis.items);
        pushProvider('OBIS');
      }
      return {
        provider: providersUsed.length > 0 ? providersUsed.join(' + ') : 'OBIS',
        googleImagesUrl,
        externalLinks,
        items
      };
    }

    if (mode === 'worms') {
      const worms = await fetchWormsPhotos(querySci || q, queryFallback);
      if (worms.taxonUrl) pushExtLink('WoRMSで見る ↗', worms.taxonUrl);
      if (worms.items.length > 0) {
        pushUnique(worms.items);
        pushProvider('WoRMS');
      }
      return {
        provider: providersUsed.length > 0 ? providersUsed.join(' + ') : 'WoRMS',
        googleImagesUrl,
        externalLinks,
        items
      };
    }

    if (mode === 'col') {
      const col = await fetchColPhotos(querySci || q, queryFallback);
      if (col.taxonUrl) pushExtLink('Catalogue of Lifeで見る ↗', col.taxonUrl);
      if (col.items.length > 0) {
        pushUnique(col.items);
        pushProvider('Catalogue of Life');
      }
      return {
        provider: providersUsed.length > 0 ? providersUsed.join(' + ') : 'Catalogue of Life',
        googleImagesUrl,
        externalLinks,
        items
      };
    }

    // 1. iNaturalist + Wikipedia + Commons（+ 'all' 時は GBIF も並列取得）
    if (mode === 'all' || mode === 'biodb') {
      const [bioRes, gbifRes] = await Promise.allSettled([
        searchBioDatabasePhotos({ scientificName: sci, name: jp, query: q }),
        mode === 'all' ? fetchGbifPhotos(querySci || q, queryFallback, { limit: 10 }) : Promise.resolve(null)
      ]);
      if (bioRes.status === 'fulfilled' && bioRes.value?.items?.length > 0) {
        pushUnique(bioRes.value.items);
        bioRes.value.sources.forEach(pushProvider);
      }
      if (gbifRes.status === 'fulfilled' && gbifRes.value) {
        if (gbifRes.value.taxonUrl) pushExtLink('GBIF ↗', gbifRes.value.taxonUrl);
        if (gbifRes.value.items?.length > 0) {
          pushUnique(gbifRes.value.items);
          pushProvider('GBIF');
        }
      }
    }

    // 2. サーバー側 Edge Function (image-search -> Google Custom Search API, CC0 / CC BY のみ許可)
    if ((mode === 'all' || mode === 'google') && settings.imageSearchUrl) {
      try {
        const res = await fetch(settings.imageSearchUrl, {
          method: 'POST',
          headers: buildEdgeHeaders(settings, true),
          body: JSON.stringify({
            query: q || sci || jp,
            license: 'cc0_ccby',
            rights: 'cc_publicdomain,cc_attribute'
          })
        });
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.items) && data.items.length > 0) {
            const verified = data.items
              .map((it) => {
                const lic = classifyAllowedPhotoLicense(
                  it.licenseLabel || it.licenseType || it.license || it.licenseCode || it.licenseShortName || '',
                  it.licenseUrl || ''
                );
                if (!lic.allowed) return null;
                const author = cleanPhotoAuthor(it.author || it.attribution || '');
                return {
                  ...it,
                  source: it.source || 'Google',
                  licenseType: lic.type,
                  licenseLabel: lic.label,
                  author,
                  attribution: it.attribution || (author ? `© ${author} (${lic.label})` : lic.label)
                };
              })
              .filter(Boolean);
            if (verified.length > 0) {
              pushUnique(verified);
              pushProvider('Google');
            }
          }
        }
      } catch {
        // fall through
      }
    }

    // 3. Google / Commons タブ時または候補が少ない場合: Wikimedia Commons（CC0 / CC BY のみ）
    if ((mode === 'google' || items.length < 4) && (mode === 'all' || mode === 'google')) {
      try {
        const wikiCommons = await fetchWikimediaCommonsPhotos(sci || q, jp || q);
        if (wikiCommons.length > 0) {
          pushUnique(wikiCommons);
          if (!providersUsed.includes('Commons') && !providersUsed.includes('Wikimedia Commons')) {
            pushProvider('Wikimedia Commons');
          }
        }
      } catch {}
    }

    return {
      provider: providersUsed.length > 0 ? providersUsed.join(' + ') : 'web_link',
      googleImagesUrl,
      externalLinks,
      items
    };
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
              : '写真から生物を確実に特定できなかったため、各項目は空白のままにしました。名前を入力して「AIで空欄を補完」もお試しください。',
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
      message: '撮影した写真を添付しました。写真からのAI自動判定を使うには ai-autofill Edge Function のデプロイが必要です（名前を入力して「AIで空欄を補完」も利用できます）。',
      data: normalizeAiResult({ verified: false })
    };
  }

  // =========================================================================
  // 6. CSV / Googleスプレッドシート インポート・エクスポート
  // =========================================================================
  function detectDelimiter(text) {
    const firstLineEnd = text.search(/\r?\n/);
    const sample = firstLineEnd >= 0 ? text.slice(0, firstLineEnd) : text;
    let inQuotes = false;
    let tabs = 0;
    let commas = 0;
    for (let i = 0; i < sample.length; i++) {
      const ch = sample[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (!inQuotes) {
        if (ch === '\t') tabs++;
        else if (ch === ',') commas++;
      }
    }
    return tabs > commas ? '\t' : ',';
  }

  function parseDelimitedText(rawText) {
    const cleaned = String(rawText || '').replace(/^\uFEFF/, '');
    if (!cleaned.trim()) return { delimiter: ',', rows: [] };
    const delimiter = detectDelimiter(cleaned);
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;

    for (let i = 0; i < cleaned.length; i++) {
      const ch = cleaned[i];
      const next = cleaned[i + 1];
      if (inQuotes) {
        if (ch === '"' && next === '"') {
          field += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          field += ch;
        }
      } else if (ch === '"' && field.length === 0) {
        inQuotes = true;
      } else if (ch === delimiter) {
        row.push(field);
        field = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
    if (field.length > 0 || row.length > 0) {
      row.push(field);
      rows.push(row);
    }

    // 完全に空の末尾行などを除外
    const nonEmptyRows = rows.filter((r) => r.some((cell) => String(cell || '').trim() !== ''));
    return { delimiter, rows: nonEmptyRows };
  }

  async function decodeSpreadsheetFile(file) {
    const buffer = await file.arrayBuffer();
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch {
      try {
        return new TextDecoder('shift_jis').decode(buffer);
      } catch {
        return new TextDecoder('utf-8').decode(buffer);
      }
    }
  }

  function buildGoogleSheetCsvUrls(rawUrl) {
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed) {
      throw new Error('URLを入力してください。');
    }
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new Error('URLの形式が正しくありません。https:// から始まるURLを入力してください。');
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('http:// または https:// のURLのみ対応しています。');
    }

    // Google スプレッドシートの「ウェブに公開」URL (/d/e/<PUB_ID>/...)
    const pubMatch = parsed.pathname.match(/\/spreadsheets\/d\/e\/([a-zA-Z0-9_-]+)/);
    if (parsed.hostname.includes('docs.google.com') && pubMatch) {
      const pubId = pubMatch[1];
      const gid = parsed.searchParams.get('gid') || (parsed.hash.match(/gid=(\d+)/) || [])[1] || '';
      const params = new URLSearchParams({ output: 'csv' });
      if (gid) {
        params.set('gid', gid);
        params.set('single', 'true');
      }
      return [`https://docs.google.com/spreadsheets/d/e/${pubId}/pub?${params.toString()}`];
    }

    // 通常の Google スプレッドシート URL (/d/<SHEET_ID>/...)
    const sheetMatch = parsed.pathname.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
    if (parsed.hostname.includes('docs.google.com') && sheetMatch) {
      const sheetId = sheetMatch[1];
      const gid = parsed.searchParams.get('gid') || (parsed.hash.match(/gid=(\d+)/) || [])[1] || '';
      const gidParam = gid ? `&gid=${encodeURIComponent(gid)}` : '';
      return [
        `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv${gidParam}`,
        `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv${gidParam}`
      ];
    }

    // その他の直接 CSV URL
    return [trimmed];
  }

  async function fetchGoogleSheetCsv(rawUrl) {
    const urls = buildGoogleSheetCsvUrls(rawUrl);
    let lastError = null;

    for (const url of urls) {
      try {
        const res = await fetch(url, { mode: 'cors', credentials: 'omit' });
        if (!res.ok) {
          lastError = new Error(`HTTP ${res.status}`);
          continue;
        }
        const text = await res.text();
        const head = text.trimStart().slice(0, 200).toLowerCase();
        if (head.startsWith('<!doctype html') || head.startsWith('<html') || head.includes('accounts.google.com')) {
          lastError = new Error('スプレッドシートが非公開のためログイン画面が返されました。');
          continue;
        }
        return text;
      } catch (err) {
        lastError = err;
      }
    }

    throw new Error(
      `スプレッドシートを読み込めませんでした（${lastError?.message || '接続エラー'}）。` +
      '共有設定を「リンクを知っている全員（閲覧者）」にするか、「ファイル → 共有 → ウェブに公開（CSV）」のURLを使用してください。非公開のまま取り込む場合は「貼り付け」タブからコピー＆ペーストできます。'
    );
  }

  function normalizeHeaderKey(rawHeader) {
    return String(rawHeader || '')
      .replace(/^\uFEFF/, '')
      .replace(/[＊*]/g, '')
      .replace(/[（(][^）)]*[）)]/g, '')
      .replace(/[\s　_-]+/g, '')
      .trim()
      .toLowerCase();
  }

  const CSV_HEADER_MAP = {
    // ID
    id: 'id',
    slug: 'id',
    識別子: 'id',
    // 名前
    名前: 'name',
    和名: 'name',
    種名: 'name',
    生物名: 'name',
    生き物名: 'name',
    名称: 'name',
    name: 'name',
    species: 'name',
    // 読み
    読み: 'reading',
    よみ: 'reading',
    よみがな: 'reading',
    読み仮名: 'reading',
    ふりがな: 'reading',
    フリガナ: 'reading',
    カナ: 'reading',
    reading: 'reading',
    kana: 'reading',
    // 方言名
    方言名: 'localName',
    八重山方言: 'localName',
    沖縄方言: 'localName',
    方言: 'localName',
    地方名: 'localName',
    localname: 'localName',
    dialect: 'localName',
    // 大分類 / 種類（旧列名: 大区分も互換対応）
    大分類: 'realm',
    大区分: 'realm',
    区分: 'realm',
    種類: 'realm',
    海陸: 'realm',
    '海・陸': 'realm',
    realm: 'realm',
    // 中分類（旧列名: 分類グループも互換対応）
    中分類: 'category',
    分類: 'category',
    分類グループ: 'category',
    生物分類: 'category',
    カテゴリ: 'category',
    カテゴリー: 'category',
    category: 'category',
    // 小分類 / 形（旧列名: 小分類・一般的な分類も互換対応）
    形: 'commonCategory',
    かたち: 'commonCategory',
    shape: 'commonCategory',
    小分類: 'commonCategory',
    一般的な分類: 'commonCategory',
    一般分類: 'commonCategory',
    通称分類: 'commonCategory',
    グループ: 'commonCategory',
    ぼうず分類: 'commonCategory',
    commoncategory: 'commonCategory',
    commongroup: 'commonCategory',
    // 生息場所（複数可）
    生息場所: 'habitatPlaces',
    habitatplaces: 'habitatPlaces',
    habitats: 'habitatPlaces',
    // サイズ
    サイズ: 'size',
    大きさ: 'size',
    体長: 'size',
    全長: 'size',
    size: 'size',
    // 学名
    学名: 'scientificName',
    scientificname: 'scientificName',
    scientific: 'scientificName',
    // 6段階分類
    界: 'taxKingdom',
    kingdom: 'taxKingdom',
    taxkingdom: 'taxKingdom',
    門: 'taxPhylum',
    phylum: 'taxPhylum',
    taxphylum: 'taxPhylum',
    綱: 'taxClass',
    class: 'taxClass',
    taxclass: 'taxClass',
    目: 'taxOrder',
    order: 'taxOrder',
    taxorder: 'taxOrder',
    科: 'taxFamily',
    family: 'taxFamily',
    taxfamily: 'taxFamily',
    属: 'taxGenus',
    genus: 'taxGenus',
    taxgenus: 'taxGenus',
    // 外国語名
    外国語名: 'foreignNames',
    外国語: 'foreignNames',
    foreignnames: 'foreignNames',
    英語名: 'englishName',
    英名: 'englishName',
    英語: 'englishName',
    english: 'englishName',
    englishname: 'englishName',
    en: 'englishName',
    中国語名: 'chineseName',
    中国名: 'chineseName',
    中国語: 'chineseName',
    chinese: 'chineseName',
    chinesename: 'chineseName',
    zh: 'chineseName',
    韓国語名: 'koreanName',
    韓国名: 'koreanName',
    韓国語: 'koreanName',
    korean: 'koreanName',
    koreanname: 'koreanName',
    ko: 'koreanName',
    // 本文系
    基本情報: 'basicInfo',
    特徴: 'basicInfo',
    説明: 'basicInfo',
    解説: 'basicInfo',
    概要: 'basicInfo',
    basicinfo: 'basicInfo',
    description: 'basicInfo',
    命名由来: 'etymology',
    名前の由来: 'etymology',
    由来: 'etymology',
    語源: 'etymology',
    etymology: 'etymology',
    生息域: 'habitat',
    生息地: 'habitat',
    分布: 'habitat',
    環境: 'habitat',
    habitat: 'habitat',
    生態: 'ecology',
    行動: 'ecology',
    習性: 'ecology',
    食性: 'ecology',
    ecology: 'ecology',
    注意点: 'caution',
    保護状況: 'caution',
    '保護状況・観察時の注意': 'caution',
    観察時の注意: 'caution',
    危険: 'caution',
    毒: 'caution',
    備考: 'caution',
    caution: 'caution',
    // タグ
    タグ: 'tags',
    tags: 'tags',
    tag: 'tags',
    // 画像URL
    画像url: 'imageUrl',
    写真url: 'imageUrl',
    サムネイルurl: 'imageUrl',
    画像: 'imageUrl',
    写真: 'imageUrl',
    メディア: 'imageUrl',
    imageurl: 'imageUrl',
    photo: 'imageUrl',
    photourl: 'imageUrl',
    media: 'imageUrl'
  };

  const CATEGORY_ALIASES = {
    海綿動物: '海綿動物',
    カイメン: '海綿動物',
    海綿: '海綿動物',
    sponge: '海綿動物',
    刺胞動物: '刺胞動物',
    サンゴ: '刺胞動物',
    イシサンゴ: '刺胞動物',
    ウミトサカ: '刺胞動物',
    ウミヒドラ: '刺胞動物',
    イソバナ: '刺胞動物',
    クラゲ: '刺胞動物',
    イソギンチャク: '刺胞動物',
    cnidarian: '刺胞動物',
    扁形動物: '扁形動物',
    ヒラムシ: '扁形動物',
    flatworm: '扁形動物',
    環形動物: '環形動物',
    ケヤリムシ: '環形動物',
    カンザシゴカイ: '環形動物',
    ゴカイ: '環形動物',
    annelid: '環形動物',
    節足動物: '節足動物',
    甲殻類: '節足動物',
    エビ: '節足動物',
    シャコ: '節足動物',
    カニ: '節足動物',
    ヤドカリ: '節足動物',
    crustacean: '節足動物',
    arthropod: '節足動物',
    軟体動物: '軟体動物',
    貝: '軟体動物',
    貝類: '軟体動物',
    イカ: '軟体動物',
    タコ: '軟体動物',
    ウミウシ: '軟体動物',
    mollusk: '軟体動物',
    触手動物: '触手動物',
    コケムシ: '触手動物',
    bryozoan: '触手動物',
    棘皮動物: '棘皮動物',
    ウミシダ: '棘皮動物',
    ウニ: '棘皮動物',
    ヒトデ: '棘皮動物',
    ナマコ: '棘皮動物',
    echinoderm: '棘皮動物',
    原索動物: '原索動物',
    ホヤ: '原索動物',
    tunicate: '原索動物',
    ascidian: '原索動物',
    魚: '魚類',
    魚類: '魚類',
    さかな: '魚類',
    fish: '魚類',
    哺乳類: '哺乳類',
    イルカ: '哺乳類',
    クジラ: '哺乳類',
    mammal: '哺乳類',
    爬虫類: '爬虫類',
    ウミガメ: '爬虫類',
    カメ: '爬虫類',
    ウミヘビ: '爬虫類',
    reptile: '爬虫類',
    '海藻・海草': '海藻・海草',
    海藻: '海藻・海草',
    海草: '海藻・海草',
    seaweed: '海藻・海草',
    その他: 'その他',
    動物: '動物',
    陸生動物: '動物',
    animal: '動物',
    昆虫: '昆虫',
    虫: '昆虫',
    insect: '昆虫',
    植物: '植物',
    花: '植物',
    木: '植物',
    草: '植物',
    plant: '植物',
    鳥: '鳥',
    鳥類: '鳥',
    野鳥: '鳥',
    bird: '鳥'
  };

  function parseForeignNamesCell(rawCell, englishName, chineseName, koreanName) {
    const list = [];
    const text = String(rawCell || '').trim();
    if (text) {
      if (text.startsWith('[')) {
        try {
          const parsed = JSON.parse(text);
          if (Array.isArray(parsed)) {
            parsed.forEach((f) => {
              if (f && f.name) {
                list.push({
                  country: String(f.country || '').trim(),
                  language: String(f.language || '外国語').trim(),
                  langCode: f.langCode || inferLangCode(f.language, f.country),
                  name: String(f.name).trim()
                });
              }
            });
          }
        } catch {
          // fall through to line parser
        }
      }
      if (list.length === 0) {
        text
          .split(/\r?\n|；|;/)
          .map((l) => l.trim())
          .filter(Boolean)
          .forEach((line) => {
            const pipeParts = line.split(/\s*[|｜]\s*/).filter(Boolean);
            if (pipeParts.length >= 3) {
              list.push({
                country: pipeParts[0],
                language: pipeParts[1],
                langCode: inferLangCode(pipeParts[1], pipeParts[0]),
                name: pipeParts.slice(2).join(' ')
              });
            } else if (pipeParts.length === 2) {
              list.push({
                country: '',
                language: pipeParts[0],
                langCode: inferLangCode(pipeParts[0], ''),
                name: pipeParts[1]
              });
            } else {
              const colonMatch = line.match(/^([^:：]+)[:：]\s*(.+)$/);
              if (colonMatch) {
                const lang = colonMatch[1].trim();
                list.push({
                  country: '',
                  language: lang,
                  langCode: inferLangCode(lang, ''),
                  name: colonMatch[2].trim()
                });
              } else {
                list.push({
                  country: 'アメリカ・イギリス',
                  language: '英語',
                  langCode: 'en-US',
                  name: line
                });
              }
            }
          });
      }
    }

    const pushIfMissing = (nameVal, country, language, langCode) => {
      const clean = String(nameVal || '').trim();
      if (!clean) return;
      if (list.some((f) => f.name.toLowerCase() === clean.toLowerCase())) return;
      list.push({ country, language, langCode, name: clean });
    };

    pushIfMissing(englishName, 'アメリカ・イギリス', '英語', 'en-US');
    pushIfMissing(chineseName, '台湾・中国', '中国語', 'zh-TW');
    pushIfMissing(koreanName, '韓国', '韓国語', 'ko-KR');
    return list;
  }

  function parseMediaCell(rawCell, idPrefix) {
    const text = String(rawCell || '').trim();
    if (!text) return [];
    const urls = text
      .split(/\r?\n|\s*[|｜]\s*/)
      .map((u) => u.trim())
      .filter((u) => /^https?:\/\//i.test(u));

    return urls.map((url, idx) => {
      const drive = parseGoogleDriveUrl(url);
      if (drive) {
        return {
          id: `m-csv-${idPrefix}-${idx}`,
          type: 'image',
          src: drive.imageSrc,
          caption: '',
          isThumbnail: idx === 0,
          storageProvider: 'google_drive',
          providerFileId: drive.fileId
        };
      }
      const isVideo = /\.(mp4|webm|mov)(\?|$)/i.test(url);
      return {
        id: `m-csv-${idPrefix}-${idx}`,
        type: isVideo ? 'video' : 'image',
        src: url,
        caption: '',
        isThumbnail: !isVideo && idx === 0,
        storageProvider: 'url',
        providerFileId: ''
      };
    });
  }

  function parseSpeciesFromDelimited(rawText, taxonomy = window.YAEYAMA_TAXONOMY) {
    const { delimiter, rows } = parseDelimitedText(rawText);
    if (rows.length < 2) {
      throw new Error('1行目にヘッダー（列名）、2行目以降にデータが必要です。');
    }

    const headerRow = rows[0];
    const colFieldByIndex = [];
    const recognizedColumns = [];
    const unrecognizedColumns = [];

    headerRow.forEach((rawHeader, idx) => {
      const key = normalizeHeaderKey(rawHeader);
      const field = CSV_HEADER_MAP[key] || null;
      colFieldByIndex[idx] = field;
      if (field) {
        recognizedColumns.push({ index: idx, header: String(rawHeader || '').trim(), field });
      } else if (String(rawHeader || '').trim()) {
        unrecognizedColumns.push(String(rawHeader || '').trim());
      }
    });

    if (!colFieldByIndex.includes('name')) {
      throw new Error('「名前」（または 和名 / name）の列が見つかりません。1行目に列名を入れてください。');
    }

    const marineCategories = (taxonomy?.marineCategories || []).map((c) => c.id);
    const terrestrialCategories = (taxonomy?.terrestrialCategories || []).map((c) => c.id);
    const commonPresets = taxonomy?.marineCommonCategories || [];
    const terrestrialCommonMap = taxonomy?.terrestrialCommonCategories || {};

    const findTerrestrialCommonCat = (val) => {
      if (!val) return null;
      for (const [catId, list] of Object.entries(terrestrialCommonMap)) {
        if ((list || []).some((p) => p.id === val || p.label === val)) {
          return catId;
        }
      }
      return null;
    };

    const parsedItems = [];
    const warnings = [];
    const now = Date.now();

    for (let r = 1; r < rows.length; r++) {
      const row = rows[r];
      const rec = {};
      colFieldByIndex.forEach((field, idx) => {
        if (!field) return;
        const val = row[idx] !== undefined ? String(row[idx]).trim() : '';
        if (val !== '' && !rec[field]) {
          rec[field] = val;
        }
      });

      if (!rec.name) {
        warnings.push(`${r + 1}行目: 「名前」が空欄のためスキップしました。`);
        continue;
      }

      // 区分・分類・一般的な分類の自動推論
      const rawRealm = (rec.realm || '').trim();
      const rawCat = (rec.category || '').trim();
      const rawCommon = (rec.commonCategory || '').trim().replace(/の仲間(?=$|（)/g, '');

      let realm = '';
      let category = CATEGORY_ALIASES[rawCat] || CATEGORY_ALIASES[rawCat.toLowerCase()] || rawCat;
      const matchedPreset = commonPresets.find(
        (p) => p.id === rawCommon || p.label === rawCommon
      );
      const matchedTerrestrialCat = findTerrestrialCommonCat(rawCommon);

      if (/^(marine|aquatic|海|海洋|海洋生物|海の生き物|水生|水生生物)$/i.test(rawRealm)) {
        realm = 'marine';
      } else if (/^(terrestrial|陸|陸生|陸生生物|陸の生き物)$/i.test(rawRealm)) {
        realm = 'terrestrial';
      } else if (terrestrialCategories.includes(CATEGORY_ALIASES[rawRealm] || rawRealm)) {
        realm = 'terrestrial';
        if (!category) category = CATEGORY_ALIASES[rawRealm] || rawRealm;
      } else if (marineCategories.includes(CATEGORY_ALIASES[rawRealm] || rawRealm)) {
        realm = 'marine';
        if (!category) category = CATEGORY_ALIASES[rawRealm] || rawRealm;
      }

      if (!realm) {
        if (terrestrialCategories.includes(category) || matchedTerrestrialCat) {
          realm = 'terrestrial';
        } else if (marineCategories.includes(category) || matchedPreset || rawCommon) {
          realm = 'marine';
        } else {
          realm = 'marine';
        }
      }

      if (realm === 'marine') {
        if (!marineCategories.includes(category)) {
          if (matchedPreset && matchedPreset.parentCategory) {
            category = matchedPreset.parentCategory;
          } else {
            category = '魚類';
          }
        }
      } else {
        if (!terrestrialCategories.includes(category)) {
          category = matchedTerrestrialCat || '動物';
        }
      }

      const commonCategory = rawCommon;
      const idBase = rec.id || `sp-csv-${now}-${r}`;
      const habitatPlaces = rec.habitatPlaces
        ? Array.from(
            new Set(
              rec.habitatPlaces
                .split(/[,、;；|｜\s]+/)
                .map((h) => h.trim())
                .filter(Boolean)
            )
          )
        : inferHabitatPlacesFromText(rec.habitat || '', realm);
      const tags = rec.tags
        ? Array.from(
            new Set(
              rec.tags
                .split(/[,、;；|｜\s]+/)
                .map((t) => t.trim())
                .filter(Boolean)
            )
          )
        : [];
      const foreignNames = parseForeignNamesCell(
        rec.foreignNames,
        rec.englishName,
        rec.chineseName,
        rec.koreanName
      );
      const media = parseMediaCell(rec.imageUrl, `${now}-${r}`);

      const hasExplicitRealm = Boolean(rawRealm || rawCat || rawCommon);
      const hasExplicitCategory = Boolean(
        rawCat ||
          (rawRealm &&
            (terrestrialCategories.includes(CATEGORY_ALIASES[rawRealm] || rawRealm) ||
              marineCategories.includes(CATEGORY_ALIASES[rawRealm] || rawRealm))) ||
          matchedPreset ||
          matchedTerrestrialCat
      );

      parsedItems.push({
        _rowNumber: r + 1,
        _hasExplicitId: Boolean(rec.id),
        _hasExplicitRealm: hasExplicitRealm,
        _hasExplicitCategory: hasExplicitCategory,
        item: {
          id: idBase,
          name: rec.name,
          reading: rec.reading || '',
          localName: rec.localName || '',
          realm,
          category,
          commonCategory,
          habitatPlaces,
          marineZone: null,
          size: rec.size || '',
          taxonomy: {
            kingdom: rec.taxKingdom || '',
            phylum: rec.taxPhylum || '',
            class: rec.taxClass || '',
            order: rec.taxOrder || '',
            family: rec.taxFamily || '',
            genus: rec.taxGenus || ''
          },
          scientificName: rec.scientificName || '',
          foreignNames,
          basicInfo: rec.basicInfo || '',
          etymology: rec.etymology || '',
          habitat: rec.habitat || '',
          ecology: rec.ecology || '',
          caution: rec.caution || '',
          tags,
          media,
          comments: []
        }
      });
    }

    if (parsedItems.length === 0) {
      throw new Error('取り込み可能なデータ行がありませんでした。');
    }

    return {
      delimiter,
      items: parsedItems,
      recognizedColumns,
      unrecognizedColumns,
      warnings
    };
  }

  function inferHabitatPlacesFromText(habitatText = '', realm = 'marine') {
    const text = String(habitatText || '').trim();
    if (!text) return [];
    const found = [];
    const add = (label) => {
      if (!found.includes(label)) found.push(label);
    };
    const rules = [
      { label: 'サンゴ礁', re: /サンゴ礁|サンゴ|礁池|礁湖|リーフ|枝サンゴ|テーブルサンゴ/ },
      { label: '砂地', re: /砂地|砂礫|礫底|砂底/ },
      { label: '岩礁', re: /岩礁|岩陰|岩場|転石|オーバーハング|亀裂|タイドプール|潮だまり|岩穴|石灰岩/ },
      { label: '外洋・ドロップオフ', re: /外洋|ドロップオフ|チャネル|水路|礁外縁|潮通し|沖合|深場/ },
      { label: '藻場', re: /藻場|海草|アマモ/ },
      { label: '干潟・河口', re: /干潟|河口|汽水|泥干潟|アンパル/ },
      { label: 'マングローブ', re: /マングローブ|ヒルギ/ },
      { label: '川・沢', re: /河川|渓流|沢沿い|川沿い|流域|川\b|渓谷/ },
      { label: '湿地・水辺', re: /湿地|水田|水辺|池|沼/ },
      { label: '砂浜・海岸', re: /砂浜|ビーチ|内湾|浅瀬|潮間帯|磯|沿岸/ },
      { label: '海岸林', re: /海岸林|アダン|防風林|林縁/ },
      { label: '森・林', re: /森林|照葉樹林|林床|山林|ジャングル|樹林|森/ },
      { label: '草地・農地', re: /農耕地|農地|牧草地|草地|草原|畑/ },
      { label: '市街地・公園', re: /市街地|公園|集落|庭|電柱|人里/ }
    ];
    rules.forEach((rule) => {
      if (rule.re.test(text)) add(rule.label);
    });
    if (found.length === 0 && realm === 'marine' && /海|水深/.test(text)) {
      add('サンゴ礁');
    }
    return found;
  }

  function escapeCsvCell(val) {
    const str = String(val === undefined || val === null ? '' : val);
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  const CSV_EXPORT_HEADERS = [
    'ID',
    '名前',
    '読み',
    '方言名',
    '種類',
    '生息場所',
    '形',
    '分類',
    'サイズ',
    '学名',
    '界',
    '門',
    '綱',
    '目',
    '科',
    '属',
    '外国語名',
    '基本情報',
    '命名由来',
    '生息域',
    '生態',
    '注意点',
    'タグ',
    '画像URL'
  ];

  function speciesListToCsv(speciesList) {
    const lines = [CSV_EXPORT_HEADERS.map(escapeCsvCell).join(',')];
    (speciesList || []).forEach((sp) => {
      const tax = sp.taxonomy || {};
      const foreignText = (sp.foreignNames || [])
        .map((f) => [f.country || '', f.language || '外国語', f.name || ''].join(' | '))
        .join('\n');
      const mediaText = (sp.media || [])
        .map((m) => m.src || '')
        .filter((u) => /^https?:\/\//i.test(u))
        .join('\n');
      const row = [
        sp.id || '',
        sp.name || '',
        sp.reading || '',
        sp.localName || '',
        sp.realm === 'terrestrial' ? (sp.category || '陸生生物') : '水生生物',
        Array.isArray(sp.habitatPlaces) ? sp.habitatPlaces.join(', ') : '',
        sp.commonCategory || '',
        sp.realm === 'marine' ? (sp.category || '') : '',
        sp.size || '',
        sp.scientificName || '',
        tax.kingdom || '',
        tax.phylum || '',
        tax.class || '',
        tax.order || '',
        tax.family || '',
        tax.genus || '',
        foreignText,
        sp.basicInfo || '',
        sp.etymology || '',
        sp.habitat || '',
        sp.ecology || '',
        sp.caution || '',
        (sp.tags || []).join(', '),
        mediaText
      ];
      lines.push(row.map(escapeCsvCell).join(','));
    });
    return '\uFEFF' + lines.join('\r\n');
  }

  function buildCsvTemplate() {
    const samples = [
      {
        id: 'debasuzumedai',
        name: 'デバスズメダイ',
        reading: 'でばすずめだい',
        localName: 'アオビチャー',
        realm: 'marine',
        category: '魚類',
        commonCategory: 'スズメダイ',
        habitatPlaces: ['サンゴ礁'],
        size: '全長 約8cm',
        scientificName: 'Chromis viridis',
        taxonomy: {
          kingdom: '動物界',
          phylum: '脊索動物門',
          class: '条鰭綱',
          order: 'スズキ目',
          family: 'スズメダイ科',
          genus: 'スズメダイ属'
        },
        foreignNames: [
          { country: 'アメリカ・イギリス', language: '英語', name: 'Blue-green Chromis' }
        ],
        basicInfo: '淡い青緑色に輝く小型の熱帯魚。枝サンゴの上で大きな群れをつくる。',
        etymology: '口先の歯がわずかに突き出して見えることに由来。',
        habitat: '石垣島・竹富島周辺の浅いサンゴ礁（礁池・礁原）',
        ecology: '動物プランクトンを食べ、危険が迫ると一斉に枝サンゴの隙間へ隠れる。',
        caution: '',
        tags: ['石垣島', 'サンゴ礁', '群れ'],
        media: []
      },
      {
        id: 'ryukyu-akashobin',
        name: 'リュウキュウアカショウビン',
        reading: 'りゅうきゅうあかしょうびん',
        localName: 'クカル',
        realm: 'terrestrial',
        category: '鳥',
        commonCategory: 'カワセミ・アカショウビン',
        size: '全長 約27cm',
        scientificName: 'Halcyon coromanda bangsi',
        taxonomy: {
          kingdom: '動物界',
          phylum: '脊索動物門',
          class: '鳥綱',
          order: 'ブッポウソウ目',
          family: 'カワセミ科',
          genus: 'ショウビン属'
        },
        foreignNames: [
          { country: 'アメリカ・イギリス', language: '英語', name: 'Ruddy Kingfisher' }
        ],
        basicInfo: '全身が燃えるような赤橙色の夏鳥。「キョロロロー」という特徴的な声で鳴く。',
        etymology: '赤い体色と、カワセミ類の古名「ショウビン」に由来。',
        habitat: '石垣島・西表島の亜熱帯林・渓流沿い',
        ecology: '春〜夏に渡来して繁殖し、カニ・カエル・トカゲ・昆虫などを捕食する。',
        caution: '',
        tags: ['石垣島', '西表島', '夏鳥', '森'],
        media: []
      }
    ];
    return speciesListToCsv(samples);
  }

  const EXTERNAL_LINK_CACHE = new Map();
  const VALID_WIKI_LANGS = new Set(['ja', 'en', 'fr', 'es', 'de', 'it', 'ru', 'pt', 'tr', 'ar', 'hi', 'zh', 'ko']);

  function getExternalSpeciesSearchUrls(scientificName, lang = 'ja') {
    const sci = String(scientificName || '').trim();
    const wikiLang = VALID_WIKI_LANGS.has(lang) ? lang : 'ja';
    if (!sci) {
      return { inatUrl: '', wikiUrl: '', wikiLang };
    }
    return {
      inatUrl: `https://www.inaturalist.org/taxa/search?q=${encodeURIComponent(sci)}`,
      wikiUrl: `https://${wikiLang}.wikipedia.org/w/index.php?search=${encodeURIComponent(sci)}`,
      wikiLang
    };
  }

  async function resolveExternalSpeciesLinks(scientificName, lang = 'ja') {
    const sci = String(scientificName || '').trim();
    const base = getExternalSpeciesSearchUrls(sci, lang);
    if (!sci) return { ...base, inatResolved: false, wikiResolved: false, wikiTitle: '' };

    const cacheKey = `${sci.toLowerCase()}::${base.wikiLang}`;
    if (EXTERNAL_LINK_CACHE.has(cacheKey)) {
      return EXTERNAL_LINK_CACHE.get(cacheKey);
    }

    const result = {
      inatUrl: base.inatUrl,
      wikiUrl: base.wikiUrl,
      wikiLang: base.wikiLang,
      inatResolved: false,
      wikiResolved: false,
      wikiTitle: ''
    };

    const resolveInat = async () => {
      try {
        const res = await fetch(
          `https://api.inaturalist.org/v1/taxa?q=${encodeURIComponent(sci)}&rank=species,subspecies,variety,genus&per_page=5&locale=${encodeURIComponent(base.wikiLang)}`,
          { mode: 'cors', credentials: 'omit' }
        );
        if (!res.ok) return;
        const data = await res.json();
        const list = Array.isArray(data?.results) ? data.results : [];
        if (list.length === 0) return;
        const exact =
          list.find((r) => String(r.name || '').trim().toLowerCase() === sci.toLowerCase()) || list[0];
        if (exact && exact.id) {
          result.inatUrl = `https://www.inaturalist.org/taxa/${exact.id}`;
          result.inatResolved = true;
        }
      } catch {}
    };

    const resolveWiki = async () => {
      try {
        // 1. まず英語Wikipediaを学名で引き、指定言語の langlink を優先取得
        const enUrl =
          `https://en.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(sci)}` +
          `&redirects=1&prop=langlinks&lllang=${encodeURIComponent(base.wikiLang)}&format=json&origin=*`;
        const enRes = await fetch(enUrl, { mode: 'cors', credentials: 'omit' });
        if (enRes.ok) {
          const enData = await enRes.json();
          const pages = Object.values(enData?.query?.pages || {});
          const page = pages.find((p) => p && !p.missing && p.pageid);
          if (page) {
            if (base.wikiLang === 'en' && page.title) {
              result.wikiUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, '_'))}`;
              result.wikiTitle = page.title;
              result.wikiResolved = true;
              return;
            }
            const ll = Array.isArray(page.langlinks) ? page.langlinks[0] : null;
            if (ll && ll['*']) {
              const targetTitle = String(ll['*']).trim();
              result.wikiUrl = `https://${base.wikiLang}.wikipedia.org/wiki/${encodeURIComponent(targetTitle.replace(/ /g, '_'))}`;
              result.wikiTitle = targetTitle;
              result.wikiResolved = true;
              return;
            }
            // 指定言語版がない場合は英語版記事へ直接リンク
            if (page.title) {
              result.wikiUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, '_'))}`;
              result.wikiTitle = page.title;
              result.wikiResolved = true;
              return;
            }
          }
        }

        // 2. フォールバック：指定言語Wikipediaで学名検索（先頭ヒット記事へ）
        const localUrl =
          `https://${base.wikiLang}.wikipedia.org/w/api.php?action=query&list=search` +
          `&srsearch=${encodeURIComponent(sci)}&srlimit=1&format=json&origin=*`;
        const localRes = await fetch(localUrl, { mode: 'cors', credentials: 'omit' });
        if (localRes.ok) {
          const localData = await localRes.json();
          const hit = localData?.query?.search?.[0];
          if (hit && hit.title) {
            result.wikiUrl = `https://${base.wikiLang}.wikipedia.org/wiki/${encodeURIComponent(hit.title.replace(/ /g, '_'))}`;
            result.wikiTitle = hit.title;
            result.wikiResolved = true;
          }
        }
      } catch {}
    };

    await Promise.allSettled([resolveInat(), resolveWiki()]);
    EXTERNAL_LINK_CACHE.set(cacheKey, result);
    return result;
  }

  // =========================================================================
  // 7. ユーザーアカウント認証（名前＋パスワード／登録時メール必須・自動ログイン・お気に入りフォルダ同期）
  // =========================================================================
  function getUserAuthEndpoint(settings = {}) {
    const explicit = String(settings?.userAuthUrl || window.YAEYAMA_ENV_CONFIG?.userAuthUrl || '').trim();
    if (explicit && /^https?:\/\//i.test(explicit)) return explicit;
    if (settings?.supabaseUrl && /^https?:\/\//i.test(settings.supabaseUrl)) {
      return `${settings.supabaseUrl.replace(/\/+$/, '')}/functions/v1/user-auth`;
    }
    return '';
  }

  function getLocalAuthStoragePrefix() {
    return (window.YAEYAMA_CONFIG && window.YAEYAMA_CONFIG.storagePrefix) || 'yaeyama_zukan_v1_';
  }

  function bytesToHexStr(bytes) {
    return Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  function hexStrToBytes(hex) {
    const clean = String(hex || '').trim();
    const out = new Uint8Array(Math.floor(clean.length / 2));
    for (let i = 0; i < out.length; i++) {
      out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
  }

  async function hashPasswordClient(password, existingSaltHex = '') {
    const cleanPw = String(password || '');
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const salt = existingSaltHex ? hexStrToBytes(existingSaltHex) : crypto.getRandomValues(new Uint8Array(16));
      const key = await crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(cleanPw),
        'PBKDF2',
        false,
        ['deriveBits']
      );
      const bits = await crypto.subtle.deriveBits(
        { name: 'PBKDF2', salt, iterations: 60000, hash: 'SHA-256' },
        key,
        256
      );
      return `pbkdf2_sha256$60000$${bytesToHexStr(salt)}$${bytesToHexStr(new Uint8Array(bits))}`;
    }
    const salt = existingSaltHex || Math.random().toString(16).slice(2, 18);
    let h = 2166136261;
    const str = `${salt}:${cleanPw}`;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return `fnv1a$${salt}$${(h >>> 0).toString(16)}`;
  }

  async function verifyPasswordClient(password, storedHash) {
    const raw = String(storedHash || '');
    if (raw.startsWith('pbkdf2_sha256$')) {
      const parts = raw.split('$');
      if (parts.length !== 4) return false;
      const derived = await hashPasswordClient(password, parts[2]);
      return derived === raw;
    }
    if (raw.startsWith('fnv1a$')) {
      const parts = raw.split('$');
      if (parts.length !== 3) return false;
      const derived = await hashPasswordClient(password, parts[1]);
      return derived === raw;
    }
    return false;
  }

  function loadLocalUsersDb() {
    try {
      const raw = localStorage.getItem(`${getLocalAuthStoragePrefix()}local_users_db`);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveLocalUsersDb(users) {
    try {
      localStorage.setItem(`${getLocalAuthStoragePrefix()}local_users_db`, JSON.stringify(users));
    } catch {}
  }

  function sanitizeFavoriteFoldersList(list) {
    if (!Array.isArray(list)) return [];
    const seenIds = new Set();
    return list
      .map((f, idx) => {
        if (!f || typeof f !== 'object') return null;
        let id = String(f.id || '').trim();
        if (!id || seenIds.has(id)) {
          id =
            typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
              ? crypto.randomUUID()
              : `fav-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`;
        }
        seenIds.add(id);
        const name = String(f.name || 'お気に入り').trim().slice(0, 50) || 'お気に入り';
        const speciesIds = Array.isArray(f.speciesIds)
          ? Array.from(new Set(f.speciesIds.map((s) => String(s || '').trim()).filter(Boolean)))
          : [];
        return { id, name, speciesIds, sortOrder: idx };
      })
      .filter(Boolean);
  }

  function loadLocalFoldersForUser(userId) {
    try {
      const raw = localStorage.getItem(`${getLocalAuthStoragePrefix()}local_fav_folders_${userId}`);
      const parsed = raw ? JSON.parse(raw) : [];
      return sanitizeFavoriteFoldersList(parsed);
    } catch {
      return [];
    }
  }

  function saveLocalFoldersForUser(userId, folders) {
    const clean = sanitizeFavoriteFoldersList(folders);
    try {
      localStorage.setItem(`${getLocalAuthStoragePrefix()}local_fav_folders_${userId}`, JSON.stringify(clean));
    } catch {}
    return clean;
  }

  async function callUserAuthRemote(endpoint, payload, token = '', timeoutMs = 8000) {
    if (!endpoint || window.location.protocol === 'file:') {
      return { unavailable: true };
    }
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(endpoint, {
        method: 'POST',
        mode: 'cors',
        credentials: 'omit',
        headers,
        body: JSON.stringify(payload),
        signal: controller?.signal
      });
      if (res.status === 404 || res.status === 503) {
        return { unavailable: true, status: res.status };
      }
      const data = await res.json().catch(() => ({}));
      return { unavailable: false, ok: res.ok && Boolean(data?.ok), status: res.status, data };
    } catch {
      return { unavailable: true };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function loadLocalLikesMap() {
    try {
      const raw = localStorage.getItem(`${getLocalAuthStoragePrefix()}local_species_likes_v1`);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  function saveLocalLikesMap(map) {
    try {
      localStorage.setItem(`${getLocalAuthStoragePrefix()}local_species_likes_v1`, JSON.stringify(map || {}));
    } catch {}
  }

  function computeLocalLikesSummary(userId = '') {
    const map = loadLocalLikesMap();
    const likeCounts = {};
    Object.values(map).forEach((ids) => {
      if (!Array.isArray(ids)) return;
      const uniq = new Set(ids.map((s) => String(s || '').trim()).filter(Boolean));
      uniq.forEach((sid) => {
        likeCounts[sid] = (likeCounts[sid] || 0) + 1;
      });
    });
    const myLikedIds =
      userId && Array.isArray(map[userId])
        ? Array.from(new Set(map[userId].map((s) => String(s || '').trim()).filter(Boolean)))
        : [];
    return { likeCounts, myLikedIds };
  }

  function cacheLikeCountsSnapshot(likeCounts) {
    if (!likeCounts || typeof likeCounts !== 'object') return;
    try {
      localStorage.setItem(`${getLocalAuthStoragePrefix()}cached_like_counts_v1`, JSON.stringify(likeCounts));
    } catch {}
  }

  function getCachedLikeCounts() {
    try {
      const raw = localStorage.getItem(`${getLocalAuthStoragePrefix()}cached_like_counts_v1`);
      const cached = raw ? JSON.parse(raw) : null;
      if (cached && typeof cached === 'object') return cached;
    } catch {}
    return computeLocalLikesSummary('').likeCounts;
  }

  function isDeveloperEmail(email) {
    const list = Array.isArray(window.YAEYAMA_CONFIG?.developerEmails)
      ? window.YAEYAMA_CONFIG.developerEmails
      : ['yooooohey@gmail.com'];
    const normalized = String(email || '').trim().toLowerCase();
    return Boolean(normalized && list.some((e) => String(e || '').trim().toLowerCase() === normalized));
  }

  function normalizeAuthUser(u) {
    if (!u) return null;
    const email = String(u.email || '').trim().toLowerCase();
    const rawBirth = String(u.birthDate || u.birth_date || '').trim();
    const birthDate = /^\d{4}-\d{2}-\d{2}$/.test(rawBirth) ? rawBirth : '';
    const avatarUrl = String(u.avatarUrl || u.avatar_url || '').trim();
    return {
      id: String(u.id || ''),
      username: String(u.username || ''),
      email,
      birthDate,
      avatarUrl,
      isDeveloper: Boolean(u.isDeveloper === true || isDeveloperEmail(email))
    };
  }

  async function userRegister({ username, email, birthDate, password }, settings = {}) {
    const cleanName = String(username || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();
    const rawBirth = String(birthDate || '').trim();
    const cleanBirth = /^\d{4}-\d{2}-\d{2}$/.test(rawBirth) ? rawBirth : '';
    const cleanPw = String(password || '');

    if (cleanName.length < 1 || cleanName.length > 40) {
      return { ok: false, error: '名前は1〜40文字で入力してください' };
    }
    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return { ok: false, error: '有効なメールアドレスを入力してください' };
    }
    if (rawBirth && !cleanBirth) {
      return { ok: false, error: '生年月日を正しく入力してください' };
    }
    if (cleanPw.length < 4 || cleanPw.length > 100) {
      return { ok: false, error: 'パスワードは4文字以上で入力してください' };
    }

    const endpoint = getUserAuthEndpoint(settings);
    const remote = await callUserAuthRemote(endpoint, {
      action: 'register',
      username: cleanName,
      email: cleanEmail || undefined,
      birthDate: cleanBirth || undefined,
      password: cleanPw
    });
    if (!remote.unavailable) {
      if (remote.ok && remote.data?.user && remote.data?.token) {
        const user = normalizeAuthUser({ ...remote.data.user, birthDate: remote.data.user.birthDate || cleanBirth });
        const folders = sanitizeFavoriteFoldersList(remote.data.folders || []);
        saveLocalFoldersForUser(user.id, folders);
        const likeCounts = remote.data.likeCounts && typeof remote.data.likeCounts === 'object' ? remote.data.likeCounts : {};
        const myLikedIds = Array.isArray(remote.data.myLikedIds) ? remote.data.myLikedIds : [];
        cacheLikeCountsSnapshot(likeCounts);
        return {
          ok: true,
          mode: 'cloud',
          token: remote.data.token,
          user,
          folders,
          likeCounts,
          myLikedIds
        };
      }
      return { ok: false, error: remote.data?.error || '新規登録に失敗しました' };
    }

    const normalizeUsernameKey = (s) => String(s || '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
    const users = loadLocalUsersDb();
    if (users.some((u) => normalizeUsernameKey(u.username) === normalizeUsernameKey(cleanName))) {
      return { ok: false, error: 'この名前はすでに登録されています。別の名前かログインをお試しください。' };
    }
    if (cleanEmail && users.some((u) => String(u.email || '').toLowerCase() === cleanEmail.toLowerCase())) {
      return { ok: false, error: 'このメールアドレスはすでに登録されています。ログインをお試しください。' };
    }
    const id =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `local-u-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const passwordHash = await hashPasswordClient(cleanPw);
    const newUser = {
      id,
      username: cleanName,
      email: cleanEmail,
      birthDate: cleanBirth,
      passwordHash,
      createdAt: new Date().toISOString()
    };
    users.push(newUser);
    saveLocalUsersDb(users);

    const defaultFolders = saveLocalFoldersForUser(id, [
      {
        id:
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `fav-${Date.now()}`,
        name: 'お気に入り',
        speciesIds: [],
        sortOrder: 0
      }
    ]);
    const localLikes = computeLocalLikesSummary(id);
    return {
      ok: true,
      mode: 'local',
      token: `local:${id}`,
      user: normalizeAuthUser({ id, username: cleanName, email: cleanEmail, birthDate: cleanBirth }),
      folders: defaultFolders,
      likeCounts: localLikes.likeCounts,
      myLikedIds: localLikes.myLikedIds
    };
  }

  async function userLogin({ username, password }, settings = {}) {
    const cleanId = String(username || '').trim();
    const cleanPw = String(password || '');
    if (!cleanId || !cleanPw) {
      return { ok: false, error: '名前とパスワードを入力してください' };
    }

    const endpoint = getUserAuthEndpoint(settings);
    const remote = await callUserAuthRemote(endpoint, {
      action: 'login',
      username: cleanId,
      password: cleanPw
    });
    if (!remote.unavailable) {
      if (remote.ok && remote.data?.user && remote.data?.token) {
        const user = normalizeAuthUser(remote.data.user);
        const folders = sanitizeFavoriteFoldersList(remote.data.folders || []);
        saveLocalFoldersForUser(user.id, folders);
        const likeCounts = remote.data.likeCounts && typeof remote.data.likeCounts === 'object' ? remote.data.likeCounts : {};
        const myLikedIds = Array.isArray(remote.data.myLikedIds) ? remote.data.myLikedIds : [];
        cacheLikeCountsSnapshot(likeCounts);
        return {
          ok: true,
          mode: 'cloud',
          token: remote.data.token,
          user,
          folders,
          likeCounts,
          myLikedIds
        };
      }
      if (remote.status === 401 || remote.status >= 500) {
        const localUsers = loadLocalUsersDb();
        const localMatch = localUsers.find(
          (u) =>
            String(u.username || '').toLowerCase() === cleanId.toLowerCase() ||
            String(u.email || '').toLowerCase() === cleanId.toLowerCase()
        );
        if (localMatch && (await verifyPasswordClient(cleanPw, localMatch.passwordHash))) {
          const localLikes = computeLocalLikesSummary(localMatch.id);
          return {
            ok: true,
            mode: 'local',
            token: `local:${localMatch.id}`,
            user: normalizeAuthUser(localMatch),
            folders: loadLocalFoldersForUser(localMatch.id),
            likeCounts: localLikes.likeCounts,
            myLikedIds: localLikes.myLikedIds
          };
        }
      }
      return { ok: false, error: remote.data?.error || '名前またはパスワードが正しくありません' };
    }

    const users = loadLocalUsersDb();
    const matched = users.find(
      (u) =>
        String(u.username || '').toLowerCase() === cleanId.toLowerCase() ||
        String(u.email || '').toLowerCase() === cleanId.toLowerCase()
    );
    if (!matched || !(await verifyPasswordClient(cleanPw, matched.passwordHash))) {
      return { ok: false, error: '名前またはパスワードが正しくありません' };
    }
    const localLikes = computeLocalLikesSummary(matched.id);
    return {
      ok: true,
      mode: 'local',
      token: `local:${matched.id}`,
      user: normalizeAuthUser(matched),
      folders: loadLocalFoldersForUser(matched.id),
      likeCounts: localLikes.likeCounts,
      myLikedIds: localLikes.myLikedIds
    };
  }

  async function userCheckSession(token, settings = {}) {
    const cleanToken = String(token || '').trim();
    if (!cleanToken) return { ok: false, invalid: true };

    if (cleanToken.startsWith('local:')) {
      const uid = cleanToken.slice('local:'.length);
      const users = loadLocalUsersDb();
      const matched = users.find((u) => u.id === uid);
      if (!matched) return { ok: false, invalid: true };
      const localLikes = computeLocalLikesSummary(matched.id);
      return {
        ok: true,
        mode: 'local',
        user: normalizeAuthUser(matched),
        folders: loadLocalFoldersForUser(matched.id),
        likeCounts: localLikes.likeCounts,
        myLikedIds: localLikes.myLikedIds
      };
    }

    const endpoint = getUserAuthEndpoint(settings);
    const remote = await callUserAuthRemote(endpoint, { action: 'session' }, cleanToken);
    if (remote.unavailable) {
      return { ok: false, offline: true };
    }
    if (remote.ok && remote.data?.user) {
      const user = normalizeAuthUser(remote.data.user);
      const folders = sanitizeFavoriteFoldersList(remote.data.folders || []);
      saveLocalFoldersForUser(user.id, folders);
      const likeCounts = remote.data.likeCounts && typeof remote.data.likeCounts === 'object' ? remote.data.likeCounts : {};
      const myLikedIds = Array.isArray(remote.data.myLikedIds) ? remote.data.myLikedIds : [];
      cacheLikeCountsSnapshot(likeCounts);
      return {
        ok: true,
        mode: 'cloud',
        user,
        folders,
        likeCounts,
        myLikedIds
      };
    }
    return { ok: false, invalid: remote.status === 401 };
  }

  async function userLogout(token, settings = {}) {
    const cleanToken = String(token || '').trim();
    if (!cleanToken || cleanToken.startsWith('local:')) {
      return { ok: true };
    }
    const endpoint = getUserAuthEndpoint(settings);
    await callUserAuthRemote(endpoint, { action: 'logout' }, cleanToken).catch(() => {});
    return { ok: true };
  }

  async function userSyncFavoriteFolders(userId, token, folders, settings = {}) {
    const cleanFolders = saveLocalFoldersForUser(userId, folders);
    const cleanToken = String(token || '').trim();
    if (!cleanToken || cleanToken.startsWith('local:')) {
      return { ok: true, mode: 'local', folders: cleanFolders };
    }
    const endpoint = getUserAuthEndpoint(settings);
    const remote = await callUserAuthRemote(
      endpoint,
      { action: 'sync_folders', folders: cleanFolders },
      cleanToken
    );
    if (!remote.unavailable && remote.ok && Array.isArray(remote.data?.folders)) {
      const synced = saveLocalFoldersForUser(userId, remote.data.folders);
      return { ok: true, mode: 'cloud', folders: synced };
    }
    return { ok: false, mode: 'local', folders: cleanFolders };
  }

  async function userFetchLikesSummary(token = '', settings = {}) {
    const cleanToken = String(token || '').trim();
    const localUid = cleanToken.startsWith('local:') ? cleanToken.slice('local:'.length) : '';
    if (!cleanToken.startsWith('local:')) {
      const endpoint = getUserAuthEndpoint(settings);
      const remote = await callUserAuthRemote(endpoint, { action: 'likes_summary' }, cleanToken);
      if (!remote.unavailable && remote.ok && remote.data?.likeCounts) {
        cacheLikeCountsSnapshot(remote.data.likeCounts);
        return {
          ok: true,
          mode: 'cloud',
          likeCounts: remote.data.likeCounts,
          myLikedIds: Array.isArray(remote.data.myLikedIds) ? remote.data.myLikedIds : []
        };
      }
    }
    const local = computeLocalLikesSummary(localUid);
    return {
      ok: true,
      mode: 'local',
      likeCounts: local.likeCounts,
      myLikedIds: local.myLikedIds
    };
  }

  async function userToggleSpeciesLike(userId, token, speciesId, settings = {}) {
    const sid = String(speciesId || '').trim();
    if (!userId || !sid) return { ok: false, error: '不正なリクエストです' };

    const cleanToken = String(token || '').trim();
    if (cleanToken && !cleanToken.startsWith('local:')) {
      const endpoint = getUserAuthEndpoint(settings);
      const remote = await callUserAuthRemote(
        endpoint,
        { action: 'toggle_like', speciesId: sid },
        cleanToken
      );
      if (!remote.unavailable) {
        if (remote.ok) {
          const likeCounts = remote.data.likeCounts && typeof remote.data.likeCounts === 'object' ? remote.data.likeCounts : {};
          const myLikedIds = Array.isArray(remote.data.myLikedIds) ? remote.data.myLikedIds : [];
          cacheLikeCountsSnapshot(likeCounts);
          return {
            ok: true,
            mode: 'cloud',
            speciesId: sid,
            liked: Boolean(remote.data.liked),
            count: Number(remote.data.count || likeCounts[sid] || 0),
            likeCounts,
            myLikedIds
          };
        }
        return { ok: false, error: remote.data?.error || 'いいねの更新に失敗しました' };
      }
    }

    const map = loadLocalLikesMap();
    const cur = Array.isArray(map[userId]) ? map[userId].map((s) => String(s || '').trim()).filter(Boolean) : [];
    const set = new Set(cur);
    let liked = false;
    if (set.has(sid)) {
      set.delete(sid);
      liked = false;
    } else {
      set.add(sid);
      liked = true;
    }
    map[userId] = Array.from(set);
    saveLocalLikesMap(map);
    const summary = computeLocalLikesSummary(userId);
    cacheLikeCountsSnapshot(summary.likeCounts);
    return {
      ok: true,
      mode: 'local',
      speciesId: sid,
      liked,
      count: summary.likeCounts[sid] || 0,
      likeCounts: summary.likeCounts,
      myLikedIds: summary.myLikedIds
    };
  }

  async function userUpdateProfile(token, { username, avatarUrl, email, birthDate }, settings = {}) {
    const cleanName = username !== undefined ? String(username || '').trim() : undefined;
    const cleanAvatar = avatarUrl !== undefined ? String(avatarUrl || '').trim() : undefined;
    const cleanEmail = email !== undefined ? String(email || '').trim().toLowerCase() : undefined;
    const rawBirth = birthDate !== undefined ? String(birthDate || '').trim() : undefined;
    const cleanBirth = rawBirth !== undefined ? (/^\d{4}-\d{2}-\d{2}$/.test(rawBirth) ? rawBirth : '') : undefined;

    if (cleanName !== undefined && (cleanName.length < 1 || cleanName.length > 40)) {
      return { ok: false, error: '名前は1〜40文字で入力してください' };
    }
    if (cleanEmail !== undefined && cleanEmail !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return { ok: false, error: '有効なメールアドレスを入力してください' };
    }
    if (rawBirth !== undefined && rawBirth !== '' && !cleanBirth) {
      return { ok: false, error: '生年月日を正しく入力してください' };
    }

    const endpoint = getUserAuthEndpoint(settings);
    if (token && !String(token).startsWith('local:') && endpoint) {
      const remote = await callUserAuthRemote(endpoint, {
        action: 'update_profile',
        token,
        username: cleanName,
        avatarUrl: cleanAvatar,
        email: cleanEmail,
        birthDate: cleanBirth
      });
      if (!remote.unavailable) {
        if (remote.ok && remote.data?.user) {
          return { ok: true, mode: 'cloud', user: normalizeAuthUser(remote.data.user) };
        }
        return { ok: false, error: remote.data?.error || 'プロフィールの更新に失敗しました' };
      }
    }

    const uid = String(token || '').startsWith('local:') ? String(token).slice(6) : '';
    const users = loadLocalUsersDb();
    const idx = users.findIndex((u) => u.id === uid);
    if (idx < 0) {
      return { ok: true, mode: 'local', user: null };
    }
    const normalizeUsernameKey = (s) => String(s || '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
    if (
      cleanName !== undefined &&
      users.some((u, i) => i !== idx && normalizeUsernameKey(u.username) === normalizeUsernameKey(cleanName))
    ) {
      return { ok: false, error: 'この名前はすでに使われています' };
    }
    if (
      cleanEmail !== undefined &&
      cleanEmail !== '' &&
      users.some((u, i) => i !== idx && String(u.email || '').toLowerCase() === cleanEmail.toLowerCase())
    ) {
      return { ok: false, error: 'このメールアドレスはすでに使われています' };
    }
    if (cleanName !== undefined) users[idx].username = cleanName;
    if (cleanAvatar !== undefined) users[idx].avatarUrl = cleanAvatar;
    if (cleanEmail !== undefined) users[idx].email = cleanEmail;
    if (cleanBirth !== undefined) users[idx].birthDate = cleanBirth || null;
    saveLocalUsersDb(users);
    return { ok: true, mode: 'local', user: normalizeAuthUser(users[idx]) };
  }

  async function userChangePassword(token, { currentPassword, newPassword }, settings = {}) {
    const curPw = String(currentPassword || '');
    const nextPw = String(newPassword || '');
    if (nextPw.length < 4 || nextPw.length > 100) {
      return { ok: false, error: '新しいパスワードは4文字以上で入力してください' };
    }

    const endpoint = getUserAuthEndpoint(settings);
    if (token && !String(token).startsWith('local:') && endpoint) {
      const remote = await callUserAuthRemote(endpoint, {
        action: 'change_password',
        token,
        currentPassword: curPw,
        newPassword: nextPw
      });
      if (!remote.unavailable) {
        if (remote.ok) return { ok: true, mode: 'cloud' };
        return { ok: false, error: remote.data?.error || 'パスワードの変更に失敗しました' };
      }
    }

    const uid = String(token || '').startsWith('local:') ? String(token).slice(6) : '';
    const users = loadLocalUsersDb();
    const idx = users.findIndex((u) => u.id === uid);
    if (idx < 0) {
      return { ok: false, error: 'ユーザー情報が見つかりません' };
    }
    if (!(await verifyPasswordClient(curPw, users[idx].passwordHash))) {
      return { ok: false, error: '現在のパスワードが正しくありません' };
    }
    users[idx].passwordHash = await hashPasswordClient(nextPw);
    saveLocalUsersDb(users);
    return { ok: true, mode: 'local' };
  }

  async function postDiscoveryComment(speciesSlug, comment, settings = {}) {
    const endpoint = getUserAuthEndpoint(settings);
    if (!endpoint) return { ok: false, unavailable: true };
    const encodedSpot = encodeSpotWithCoords(comment);
    const remote = await callUserAuthRemote(endpoint, {
      action: 'post_discovery',
      speciesSlug: String(speciesSlug || '').trim(),
      author: comment?.author || '探検家',
      spot: encodedSpot,
      locationName: comment?.locationName || '',
      lat: typeof comment?.lat === 'number' && Number.isFinite(comment.lat) ? comment.lat : null,
      lng: typeof comment?.lng === 'number' && Number.isFinite(comment.lng) ? comment.lng : null,
      mapUrl: comment?.mapUrl || '',
      media: Array.isArray(comment?.media) ? comment.media : [],
      text: comment?.text || ''
    });
    if (remote.unavailable) return { ok: false, unavailable: true };
    if (!remote.ok) return { ok: false, error: remote.data?.error || '発見の保存に失敗しました' };
    return { ok: true, comment: remote.data?.comment || null };
  }

  async function deleteDiscoveryComment(speciesSlug, commentId, settings = {}) {
    const endpoint = getUserAuthEndpoint(settings);
    if (!endpoint) return { ok: false, unavailable: true };
    const remote = await callUserAuthRemote(endpoint, {
      action: 'delete_discovery',
      speciesSlug: String(speciesSlug || '').trim(),
      commentId: String(commentId || '').trim()
    });
    if (remote.unavailable) return { ok: false, unavailable: true };
    return { ok: Boolean(remote.ok) };
  }

  function getLocalDiariesKey(userId) {
    return `${getLocalAuthStoragePrefix()}diaries_${String(userId || 'guest')}`;
  }

  function loadLocalDiariesForUser(userId) {
    try {
      const raw = localStorage.getItem(getLocalDiariesKey(userId));
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveLocalDiariesForUser(userId, list) {
    const clean = (Array.isArray(list) ? list : [])
      .slice()
      .sort((a, b) => String(b?.date || '').localeCompare(String(a?.date || '')) || String(b?.createdAt || '').localeCompare(String(a?.createdAt || '')));
    try {
      localStorage.setItem(getLocalDiariesKey(userId), JSON.stringify(clean));
    } catch {}
    return clean;
  }

  async function userFetchDiaries(userId, token, settings = {}) {
    const localList = loadLocalDiariesForUser(userId);
    const cleanToken = String(token || '').trim();
    if (!cleanToken || cleanToken.startsWith('local:')) {
      return { ok: true, mode: 'local', diaries: localList };
    }
    const endpoint = getUserAuthEndpoint(settings);
    if (!endpoint) return { ok: true, mode: 'local', diaries: localList };
    const remote = await callUserAuthRemote(endpoint, { action: 'list_diaries' }, cleanToken);
    if (remote.unavailable || remote.data?.tableMissing) {
      return { ok: true, mode: 'local', diaries: localList };
    }
    if (remote.ok && Array.isArray(remote.data?.diaries)) {
      const merged = saveLocalDiariesForUser(userId, remote.data.diaries);
      return { ok: true, mode: 'cloud', diaries: merged };
    }
    return { ok: true, mode: 'local', diaries: localList };
  }

  async function userSaveDiary(userId, token, diary, settings = {}) {
    const nowIso = new Date().toISOString();
    const item = {
      id: diary?.id || `diary-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: String(diary?.title || '').trim() || '無題の調査記録',
      date: /^\d{4}-\d{2}-\d{2}$/.test(String(diary?.date || '')) ? diary.date : nowIso.slice(0, 10),
      weather: String(diary?.weather || '').trim(),
      location: String(diary?.location || '').trim(),
      speciesId: String(diary?.speciesId || '').trim(),
      speciesName: String(diary?.speciesName || '').trim(),
      body: String(diary?.body || '').trim(),
      photos: Array.isArray(diary?.photos) ? diary.photos.slice(0, 6) : [],
      createdAt: diary?.createdAt || nowIso,
      updatedAt: nowIso
    };
    const existing = loadLocalDiariesForUser(userId);
    const idx = existing.findIndex((d) => d.id === item.id);
    const nextLocal = idx >= 0 ? existing.map((d, i) => (i === idx ? item : d)) : [item, ...existing];
    saveLocalDiariesForUser(userId, nextLocal);

    const cleanToken = String(token || '').trim();
    if (!cleanToken || cleanToken.startsWith('local:')) {
      return { ok: true, mode: 'local', diary: item, diaries: loadLocalDiariesForUser(userId) };
    }
    const endpoint = getUserAuthEndpoint(settings);
    if (!endpoint) return { ok: true, mode: 'local', diary: item, diaries: loadLocalDiariesForUser(userId) };
    const remote = await callUserAuthRemote(endpoint, { action: 'save_diary', diary: item }, cleanToken);
    if (remote.ok && remote.data?.diary) {
      const saved = remote.data.diary;
      const updated = loadLocalDiariesForUser(userId).map((d) => (d.id === item.id ? saved : d));
      return { ok: true, mode: 'cloud', diary: saved, diaries: saveLocalDiariesForUser(userId, updated) };
    }
    return { ok: true, mode: 'local', diary: item, diaries: loadLocalDiariesForUser(userId) };
  }

  async function userDeleteDiary(userId, token, diaryId, settings = {}) {
    const existing = loadLocalDiariesForUser(userId);
    const nextLocal = saveLocalDiariesForUser(userId, existing.filter((d) => d.id !== diaryId));
    const cleanToken = String(token || '').trim();
    if (!cleanToken || cleanToken.startsWith('local:')) {
      return { ok: true, mode: 'local', diaries: nextLocal };
    }
    const endpoint = getUserAuthEndpoint(settings);
    if (endpoint) {
      await callUserAuthRemote(endpoint, { action: 'delete_diary', diaryId }, cleanToken).catch(() => {});
    }
    return { ok: true, mode: 'cloud', diaries: nextLocal };
  }

  return {
    TARGET_FOREIGN_LANGS,
    extractINaturalistForeignNames,
    inferLangCode,
    speak,
    stopTts,
    uploadMediaFile,
    testDriveUploadConnection,
    getDriveFolderUrl,
    parseGoogleDriveUrl,
    getGoogleImageSearchPageUrl,
    getExternalSpeciesSearchUrls,
    resolveExternalSpeciesLinks,
    fetchWikimediaCommonsPhotos,
    searchBioDatabasePhotos,
    inferClassificationsFromSources,
    inferHabitatPlacesFromText,
    enrichSpeciesFromSources,
    autoFetchSpeciesPhoto,
    classifyAllowedPhotoLicense,
    formatPhotoCreditMemo,
    searchImages,
    importImageUrlToMedia,
    testSupabaseConnection,
    syncSingleSpeciesToSupabase,
    deleteSpeciesFromSupabase,
    syncPushToSupabase,
    pullAllFromSupabase,
    fetchPublicCatalogFromEndpoint,
    pullAppSettingsFromSupabase,
    pushAppSettingsToSupabase,
    isSupabaseAppSettingsTableMissing,
    getSupabaseMissingColumns,
    autofillSpeciesByName,
    searchScientificNameCandidates,
    identifySpeciesFromImage,
    parseDelimitedText,
    decodeSpreadsheetFile,
    buildGoogleSheetCsvUrls,
    fetchGoogleSheetCsv,
    parseSpeciesFromDelimited,
    speciesListToCsv,
    buildCsvTemplate,
    isDeveloperEmail,
    userRegister,
    userLogin,
    userCheckSession,
    userLogout,
    userUpdateProfile,
    userChangePassword,
    userSyncFavoriteFolders,
    getCachedLikeCounts,
    userFetchLikesSummary,
    userToggleSpeciesLike,
    postDiscoveryComment,
    deleteDiscoveryComment,
    decodeSpotWithCoords,
    userFetchDiaries,
    userSaveDiary,
    userDeleteDiary
  };
})();
