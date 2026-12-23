/**
 * 八重山生き物図鑑 v0.2 — アプリケーション本体
 * - 固定パスワード (8800 / 変更不可 / 端末の初回起動時のみ要求)
 * - 分類アイコン
 * - 6段階生物学的グループ（界・門・綱・目・科・属）の検索・絞り込み
 * - 写真・動画の複数添付 & サムネイル選択（Google Drive保存 / 将来Supabase移行対応）
 * - AI自動入力（信頼できるソースがない不明項目は空白）
 * - 詳細モーダルの外国語名タップで音声再生（選択可能・デフォルト Google Cloud TTS）
 */
(function () {
  'use strict';

  const CONFIG = window.YAEYAMA_CONFIG;
  const TAXONOMY = window.YAEYAMA_TAXONOMY;
  const ICONS = window.YAEYAMA_ICONS;
  const I18N = window.YAEYAMA_I18N;
  const RUBY = window.YAEYAMA_RUBY;
  const SERVICES = window.YAEYAMA_SERVICES;

  const KEYS = {
    species: CONFIG.storagePrefix + 'species_v2',
    theme: CONFIG.storagePrefix + 'theme',
    fontSize: CONFIG.storagePrefix + 'font_size',
    lang: CONFIG.storagePrefix + 'lang',
    gridCols: CONFIG.storagePrefix + 'grid_cols',
    deviceVerified: CONFIG.storagePrefix + 'device_verified',
    adminMode: CONFIG.storagePrefix + 'admin_mode',
    adminByUser: CONFIG.storagePrefix + 'admin_by_user',
    uiMode: CONFIG.storagePrefix + 'ui_mode_v1',
    elementaryGrade: CONFIG.storagePrefix + 'elementary_grade_v1',
    elementaryRuby: CONFIG.storagePrefix + 'elementary_ruby_v1',
    cloudSettings: CONFIG.storagePrefix + 'cloud_settings',
    commonCategories: CONFIG.storagePrefix + 'common_categories_v1',
    habitatPlaces: CONFIG.storagePrefix + 'habitat_places_v1',
    marineTaxonomyMigrated: CONFIG.storagePrefix + 'marine_taxonomy_v5_migrated',
    categoryThumbnails: CONFIG.storagePrefix + 'category_thumbnails_v1',
    statusBadges: CONFIG.storagePrefix + 'status_badges_v1',
    statusPresetsVersion: CONFIG.storagePrefix + 'status_presets_ver',
    sortBy: CONFIG.storagePrefix + 'sort_by',
    userSession: CONFIG.storagePrefix + 'user_session_v1',
    deletedComments: CONFIG.storagePrefix + 'deleted_comments_v1'
  };

  function getDeletedCommentSignatureSet() {
    try {
      const raw = localStorage.getItem(KEYS.deletedComments);
      const arr = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(arr) ? arr : []);
    } catch {
      return new Set();
    }
  }

  function recordDeletedComment(comment) {
    if (!comment) return;
    try {
      const set = getDeletedCommentSignatureSet();
      if (comment.id) set.add(`id:${comment.id}`);
      if (comment.text) set.add(`ta:${comment.author || ''}::${comment.text}`);
      const trimmed = Array.from(set).slice(-200);
      localStorage.setItem(KEYS.deletedComments, JSON.stringify(trimmed));
    } catch {}
  }

  function mergeRemoteCommentsWithLocal(remoteComments, localComments) {
    const deleted = getDeletedCommentSignatureSet();
    const isDeleted = (c) =>
      (c?.id && deleted.has(`id:${c.id}`)) ||
      (c?.text && deleted.has(`ta:${c.author || ''}::${c.text}`));

    const remoteList = Array.isArray(remoteComments) ? remoteComments : [];
    const localList = Array.isArray(localComments) ? localComments : [];

    const merged = remoteList
      .filter((rc) => !isDeleted(rc))
      .map((rc) => {
        if (typeof rc.lat === 'number' && typeof rc.lng === 'number') return rc;
        const match = localList.find(
          (lc) =>
            (lc.id && rc.id && lc.id === rc.id) ||
            (lc.text === rc.text && (lc.author || '') === (rc.author || ''))
        );
        if (!match) return rc;
        return {
          ...rc,
          locationName: rc.locationName || match.locationName || '',
          lat: typeof rc.lat === 'number' ? rc.lat : match.lat ?? null,
          lng: typeof rc.lng === 'number' ? rc.lng : match.lng ?? null,
          mapUrl: rc.mapUrl || match.mapUrl || '',
          media: Array.isArray(rc.media) && rc.media.length > 0 ? rc.media : match.media || []
        };
      });

    // Preserve local-only comments (e.g. posted while offline / non-admin / before DB schema migration)
    localList.forEach((lc) => {
      if (!lc || isDeleted(lc)) return;
      const alreadyInRemote = merged.some(
        (rc) =>
          (lc.id && rc.id && lc.id === rc.id) ||
          (lc.text === rc.text && (lc.author || '') === (rc.author || ''))
      );
      if (!alreadyInRemote) {
        merged.unshift(lc);
      }
    });

    return merged;
  }

  const MARINE_TAXONOMY_VERSION = '2026-12-v5.8';
  const STATUS_PRESETS_VERSION = '2026-12-v7.5';

  function stripNoNakama(str) {
    return String(str || '').trim().replace(/の仲間(?=$|（)/g, '');
  }

  // 初期プリセットの複製（区分リセット用）
  const DEFAULT_COMMON_CATEGORIES = {
    marine: structuredClone(TAXONOMY.marineCommonCategories || []),
    terrestrial: structuredClone(TAXONOMY.terrestrialCommonCategories || {})
  };
  const DEFAULT_HABITAT_PLACES = structuredClone(TAXONOMY.habitatPlaces || []);
  const DEFAULT_KINDS = structuredClone(TAXONOMY.kinds || []);

  // =========================================================================
  // Application State
  // =========================================================================
  const state = {
    species: [],
    theme: CONFIG.defaultTheme, // Initial default: 'light'
    fontSize: CONFIG.defaultFontSize || 'medium', // 'small' | 'medium' | 'large'
    lang: 'ja', // 'ja' | 'en' | 'fr' | 'es' | 'de' | 'ru' | 'zh' | 'ko'
    sortBy: 'category', // 'category' | 'likes-desc' | 'name-asc' | 'name-desc' | 'default'
    gridCols: null, // Dynamic grid columns (mobile: 1-4 via pinch, desktop: 2-6)
    justPinchedUntil: 0,
    justSwipedUntil: 0,
    initialLoading: false,
    deviceVerified: false,
    adminMode: false, // Default: Explorer Mode (true only on owner/identifier authorized device)
    uiMode: 'explorer', // 'developer' | 'identifier' | 'explorer' | 'elementary'
    elementaryGrade: 3, // 1..6 (default: 小学3年生まで漢字、小4以上ルビ)
    elementaryRuby: true,
    commentDraft: {
      locationName: '',
      lat: null,
      lng: null,
      mapUrl: '',
      media: []
    },
    mapPicker: {
      lat: 24.34,
      lng: 124.155,
      hasPin: false,
      name: '',
      layer: 'standard',
      leafletMap: null,
      leafletMarker: null,
      tileLayer: null
    },
    activeMainView: 'map',
    zukanSubView: 'search',
    notebook: {
      entries: [],
      draftPhotos: [],
      formOpen: false,
      searchQuery: ''
    },
    discoveryMap: {
      collapsed: false,
      layer: 'standard',
      leafletMap: null,
      markersLayer: null,
      tileLayer: null
    },
    myPage: {
      activeTab: 'profile',
      draftAvatar: ''
    },
    unlocked: true,
    pinBuffer: '',
    userAuth: {
      user: null,
      token: '',
      mode: 'local',
      folders: [],
      pendingFavSpeciesId: null,
      pendingLikeSpeciesId: null,
      activeAssignSpeciesId: null
    },
    likes: {
      counts: {},
      myLikedIds: new Set(),
      busyIds: new Set()
    },
    settings: {
      ttsEngine: CONFIG.defaultTtsEngine, // Default: 'google-cloud-tts'
      ttsRate: '1.0',
      ttsProxyUrl: '',
      mediaProvider: CONFIG.defaultMediaProvider, // Default: 'google_drive'
      driveFolderId: CONFIG.defaultDriveFolderId,
      driveUploadUrl: '',
      imageSearchUrl: '',
      supabaseUrl: '',
      supabaseAnonKey: '',
      supabaseBucket: 'yaeyama-media',
      publicCatalogUrl: '',
      userAuthUrl: '',
      aiEndpointUrl: ''
    },
    filters: {
      search: '',
      kinds: ['marine'],
      favoriteFolderId: '',
      habitatPlaces: [],
      categories: [],
      commonCategories: [],
      statusFlags: [],
      rarities: [],
      tag: 'all',
      bio: {
        kingdom: 'all',
        phylum: 'all',
        class: 'all',
        order: 'all',
        family: 'all',
        genus: 'all'
      }
    },
    bioFilterOpen: false,
    expandedChipGroups: {
      kind: false,
      habitat: false,
      category: false,
      commonCategory: false,
      tag: false
    },
    collapsedGridSections: new Set(),
    categoryThumbnails: {},
    catThumbPicker: {
      section: 'kind', // 'kind' | 'habitat' | 'shape'
      groupKind: 'marine', // 'marine' | '昆虫' | '植物' | '動物' | '鳥'
      marineGroup: 'all', // 'all' | '魚類' | ...
      catSearch: '',
      target: null, // { key, label, subLabel, isLand, matchFn }
      scope: 'category', // 'category' | 'all'
      speciesSearch: ''
    },
    activeSpeciesId: null,
    activeMediaIndex: 0,
    editorMedia: [], // Staging list for multi-photo/video + thumbnail selection in editor
    editorHabitatPlaces: [], // Staging list for multi-select 生息場所 in editor
    sheetImport: {
      tab: 'file',
      mode: 'merge',
      parsed: null,
      sourceLabel: ''
    },
    commonCatManager: {
      activeKind: 'habitat',
      activeMarineGroup: '魚類',
      search: '',
      editingId: null,
      armedDeleteId: null,
      dragFromIdx: null
    },
    assignSpecies: {
      target: null,
      tab: 'candidates',
      search: '',
      replaceHabitat: false,
      selectedIds: new Set(),
      candidates: []
    },
    lightbox: {
      items: [],
      index: 0,
      zoomed: false
    },
    bulkEnrich: {
      kindFilter: 'all',
      search: '',
      onlyIncomplete: false,
      selectedIds: new Set(),
      running: false,
      cancelRequested: false
    },
    bulkEdit: {
      selectMode: false,
      selectedIds: new Set(),
      contextMajor: 'marine',
      addHabitats: new Set(),
      removeHabitats: new Set(),
      addTags: new Set(),
      removeTags: new Set()
    },
    badgeManager: {
      editId: '',
      color: 'marine',
      icon: 'star',
      assignBadgeId: '',
      assignSelectedIds: new Set(),
      assignSearch: ''
    },
    editorBioState: {
      candidates: [],
      selectedSciName: '',
      bioFilledClassification: false
    },
    syncStatus: {
      text: 'ローカル保存',
      tone: 'idle',
      updatedAt: ''
    },
    imageSearchSource: 'all',
    deferredInstallPrompt: null
  };

  // =========================================================================
  // Storage Helpers
  // =========================================================================
  function safeStorageGet(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? fallback : raw;
    } catch {
      return fallback;
    }
  }

  function cleanupOldPreviewStorageKeys() {
    try {
      const currentPrefix = String(CONFIG.storagePrefix || '');
      const toRemove = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const k = localStorage.key(i);
        if (!k) continue;
        if (k.startsWith('yaeyama_zukan_preview_') && (!currentPrefix || !k.startsWith(currentPrefix))) {
          toRemove.push(k);
        }
      }
      toRemove.forEach((k) => localStorage.removeItem(k));
      return toRemove.length;
    } catch {
      return 0;
    }
  }

  let storageQuotaWarned = false;
  function safeStorageSet(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {
      cleanupOldPreviewStorageKeys();
      try {
        localStorage.setItem(key, value);
      } catch {
        // Also prune any legacy species_v1 / large stale cache if present
        try {
          const toRemove = [];
          for (let i = 0; i < localStorage.length; i += 1) {
            const k = localStorage.key(i);
            if (k && k !== key && (k.endsWith('species_v1') || k.startsWith('yaeyama_zukan_preview_'))) {
              if (!k.startsWith(String(CONFIG.storagePrefix || ''))) toRemove.push(k);
            }
          }
          toRemove.forEach((k) => localStorage.removeItem(k));
          localStorage.setItem(key, value);
          return;
        } catch {}
        if (!storageQuotaWarned) {
          storageQuotaWarned = true;
          showToast('端末保存容量の上限のため一部保存できませんでした');
        }
      }
    }
  }

  // Clean up stale preview caches on boot
  cleanupOldPreviewStorageKeys();

  function getDefaultCommonCategory(sp) {
    if (!sp) return '';
    const seeds = Array.isArray(window.YAEYAMA_INITIAL_SPECIES) ? window.YAEYAMA_INITIAL_SPECIES : [];
    const matched = seeds.find(
      (item) => (sp.slug && item.slug === sp.slug) || (sp.id && item.id === sp.id) || (sp.name && item.name === sp.name)
    );
    return matched && matched.commonCategory ? matched.commonCategory : '';
  }

  function normalizeHabitatPlacesList(rawList, fallbackHabitatText = '', realm = 'marine') {
    if (Array.isArray(rawList)) {
      return Array.from(
        new Set(rawList.map((h) => String(h || '').trim()).filter(Boolean))
      );
    }
    if (typeof rawList === 'string' && rawList.trim()) {
      return Array.from(
        new Set(
          rawList
            .split(/[,、;；|｜\s]+/)
            .map((h) => h.trim())
            .filter(Boolean)
        )
      );
    }
    if (rawList === undefined && typeof SERVICES?.inferHabitatPlacesFromText === 'function') {
      return SERVICES.inferHabitatPlacesFromText(fallbackHabitatText, realm);
    }
    return [];
  }

  const BADGE_ICON_LIBRARY = [
    {
      key: 'shield',
      label: '盾（保護）',
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M12 8v4"/><circle cx="12" cy="16" r="0.8" fill="currentColor"/></svg>'
    },
    {
      key: 'crown',
      label: '王冠（記念物）',
      svg: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M5 17h14l1.5-9.5-4.7 3.3L12 5l-3.8 5.8L3.5 7.5 5 17zm0 2a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-1H5v1z"/></svg>'
    },
    {
      key: 'warning',
      label: '警告（危険）',
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><circle cx="12" cy="17" r="0.8" fill="currentColor"/></svg>'
    },
    {
      key: 'star',
      label: '星',
      svg: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.5 14.9 8.4l6.5.9-4.7 4.6 1.1 6.5L12 17.3l-5.8 3.1 1.1-6.5L2.6 9.3l6.5-.9L12 2.5z"/></svg>'
    },
    {
      key: 'leaf',
      label: '葉（固有・自然）',
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z"/><path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12"/></svg>'
    },
    {
      key: 'sparkle',
      label: 'キラリ（人気・注目）',
      svg: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l2.2 6.8L21 11l-6.8 2.2L12 20l-2.2-6.8L3 11l6.8-2.2L12 2z"/></svg>'
    },
    {
      key: 'moon',
      label: '月（夜行性）',
      svg: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>'
    },
    {
      key: 'heart',
      label: 'ハート',
      svg: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg>'
    },
    {
      key: 'camera',
      label: 'カメラ（撮影人気）',
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/></svg>'
    },
    {
      key: 'wave',
      label: '波（海）',
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 8c2-2 4-2 6 0s4 2 6 0 4-2 6 0"/><path d="M2 15c2-2 4-2 6 0s4 2 6 0 4-2 6 0"/></svg>'
    },
    {
      key: 'fish',
      label: '魚（食用・代表）',
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 12c.94-3.46 4.94-6 8.5-6 3.56 0 6.06 2.54 7 6-.94 3.47-3.44 6-7 6s-7.56-2.53-8.5-6Z"/><path d="M6.5 12 2 8v8l4.5-4Z"/><circle cx="17" cy="11.5" r="0.8" fill="currentColor"/></svg>'
    },
    {
      key: 'flag',
      label: '旗（固有・特記）',
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 22V4"/><path d="M4 4h14l-2.5 4.5L18 13H4"/></svg>'
    }
  ];
  const BADGE_ICON_MAP = new Map(BADGE_ICON_LIBRARY.map((i) => [i.key, i]));
  const BADGE_COLOR_KEYS = ['red', 'gold', 'orange', 'green', 'marine', 'purple', 'pink', 'slate'];

  const DEFAULT_STATUS_BADGES = [
    { id: 'endangered', label: '絶滅危惧種', icon: 'shield', color: 'red' },
    { id: 'monument', label: '天然記念物', icon: 'crown', color: 'gold' },
    { id: 'dangerous', label: '危険種', icon: 'warning', color: 'orange' }
  ];

  function getBadgeSvg(iconKey) {
    return (BADGE_ICON_MAP.get(iconKey) || BADGE_ICON_LIBRARY[0]).svg;
  }

  function getBadgeColorClass(colorKey) {
    return BADGE_COLOR_KEYS.includes(colorKey) ? `badge-col-${colorKey}` : 'badge-col-marine';
  }

  function sanitizeStatusBadgeItem(item) {
    if (!item || typeof item !== 'object') return null;
    const id = String(item.id || '').trim();
    const label = String(item.label || '').trim().slice(0, 24);
    if (!id || !label) return null;
    const icon = BADGE_ICON_MAP.has(item.icon) ? item.icon : 'star';
    const color = BADGE_COLOR_KEYS.includes(item.color) ? item.color : 'marine';
    return { id, label, icon, color };
  }

  function getStatusBadgeDefs() {
    if (!Array.isArray(TAXONOMY.statusBadges) || TAXONOMY.statusBadges.length === 0) {
      TAXONOMY.statusBadges = structuredClone(DEFAULT_STATUS_BADGES);
    }
    return TAXONOMY.statusBadges;
  }

  function getStatusBadgeById(id) {
    return getStatusBadgeDefs().find((b) => b.id === id) || null;
  }

  function applyCustomStatusBadges(rawList) {
    if (!Array.isArray(rawList)) return false;
    const seen = new Set();
    const cleaned = [];
    rawList.forEach((item) => {
      const norm = sanitizeStatusBadgeItem(item);
      if (norm && !seen.has(norm.id)) {
        seen.add(norm.id);
        cleaned.push(norm);
      }
    });
    if (cleaned.length > 0) {
      TAXONOMY.statusBadges = cleaned;
      return true;
    }
    return false;
  }

  function saveStatusBadges({ skipCloud = false } = {}) {
    safeStorageSet(KEYS.statusBadges, JSON.stringify(getStatusBadgeDefs()));
    safeStorageSet(KEYS.commonCategories, JSON.stringify(exportCommonCategoriesSnapshot()));
    if (!skipCloud) {
      schedulePushAppSettingsToCloud({ categories: true });
    }
  }

  const RARITY_LEVELS =
    Array.isArray(TAXONOMY.rarityLevels) && TAXONOMY.rarityLevels.length === 5
      ? TAXONOMY.rarityLevels
      : [
          { level: 1, label: 'よく見かける', stars: '★☆☆☆☆' },
          { level: 2, label: '見かけやすい', stars: '★★☆☆☆' },
          { level: 3, label: 'やや珍しい', stars: '★★★☆☆' },
          { level: 4, label: '珍しい', stars: '★★★★☆' },
          { level: 5, label: '超レア', stars: '★★★★★' }
        ];

  function getRarityMeta(level) {
    const n = normalizeRarity(level);
    return n > 0 ? RARITY_LEVELS.find((r) => r.level === n) || null : null;
  }

  function normalizeRarity(raw) {
    const n = Number(raw || 0);
    if (!Number.isFinite(n)) return 0;
    const rounded = Math.round(n);
    return rounded >= 1 && rounded <= 5 ? rounded : 0;
  }

  const SPECIES_STATUS_PRESET_SETS = (() => {
    const src = window.YAEYAMA_SPECIES_STATUS_PRESETS || {};
    const makeSet = (arr) => new Set((Array.isArray(arr) ? arr : []).map((s) => String(s || '').trim()).filter(Boolean));
    return {
      monument: makeSet(src.monument),
      endangered: makeSet(src.endangered),
      dangerous: makeSet(src.dangerous)
    };
  })();

  function inferStatusFlagsFromSpecies(sp) {
    const found = new Set();
    const rawName = String(sp?.name || '').trim();
    const baseName = rawName.replace(/[（(][^）)]*[）)]/g, '').trim();
    const candidates = [rawName, baseName].filter(Boolean);

    ['endangered', 'monument', 'dangerous'].forEach((flagId) => {
      const presetSet = SPECIES_STATUS_PRESET_SETS[flagId];
      if (presetSet && candidates.some((c) => presetSet.has(c))) {
        found.add(flagId);
      }
    });

    const tagsText = Array.isArray(sp?.tags) ? sp.tags.join(' ') : '';
    const cautionText = String(sp?.caution || '');
    const combined = `${tagsText} ${cautionText}`;
    if (combined.trim()) {
      if (/絶滅危惧|レッドリスト|絶滅のおそれ|絶滅の恐れ|危急種|準絶滅危惧/i.test(combined)) {
        found.add('endangered');
      }
      if (/天然記念物/i.test(combined)) {
        found.add('monument');
      }
      if (/危険|猛毒|有毒|毒棘|毒針|刺毒|咬傷|毒を持|毒があ|毒腺|シガテラ|食中毒|刺され|噛まれ/i.test(combined)) {
        found.add('dangerous');
      }
    }

    const definedIds = getStatusBadgeDefs().map((b) => b.id);
    return definedIds.filter((id) => found.has(id));
  }

  function normalizeStatusFlags(raw, fallbackSp, isExplicitlyEdited = false) {
    const defIds = getStatusBadgeDefs().map((b) => b.id);
    const validIds = new Set(defIds);
    if (Array.isArray(raw)) {
      const kept = raw.filter((id) => validIds.has(id));
      if (isExplicitlyEdited) {
        const set = new Set(kept);
        return defIds.filter((id) => set.has(id));
      }
      // 未手動編集の場合は既存フラグ＋プリセット・テキスト推定をマージ（v7.5 天然記念物・絶滅危惧種拡充を即反映）
      const mergedSet = new Set([...kept, ...inferStatusFlagsFromSpecies(fallbackSp)]);
      return defIds.filter((id) => mergedSet.has(id));
    }
    return inferStatusFlagsFromSpecies(fallbackSp);
  }

  function renderCardStatusBadgesHtml(sp) {
    const flags = Array.isArray(sp?.statusFlags) ? sp.statusFlags : [];
    if (flags.length === 0) return '';
    const iconsHtml = flags
      .map((id) => {
        const meta = getStatusBadgeById(id);
        if (!meta) return '';
        const colCls = getBadgeColorClass(meta.color);
        return `<span class="card-status-icon ${colCls}" data-card-badge="${escapeHtml(meta.id)}" title="${escapeHtml(meta.label)}" aria-label="${escapeHtml(meta.label)}">${getBadgeSvg(meta.icon)}</span>`;
      })
      .filter(Boolean)
      .join('');
    return iconsHtml ? `<div class="card-status-badges" aria-label="バッジ">${iconsHtml}</div>` : '';
  }

  function renderCardRarityBadgeHtml(sp) {
    const r = normalizeRarity(sp?.rarity);
    if (!r) return '';
    const meta = getRarityMeta(r);
    const stars = '★'.repeat(r);
    const label = meta ? `レア度 ${r}/5（${meta.label}）` : `レア度 ${r}/5`;
    return `<span class="card-rarity-badge is-rarity-${r}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${stars}</span>`;
  }

  function renderDetailStatusAndRarityBadgesHtml(sp) {
    const parts = [];
    const flags = Array.isArray(sp?.statusFlags) ? sp.statusFlags : [];
    flags.forEach((id) => {
      const meta = getStatusBadgeById(id);
      if (!meta) return;
      const colCls = getBadgeColorClass(meta.color);
      parts.push(
        `<button type="button" class="badge badge-status ${colCls}" data-jump-status="${escapeHtml(meta.id)}" title="「${escapeHtml(meta.label)}」で一覧を絞り込む">${getBadgeSvg(meta.icon)}<span>${escapeHtml(meta.label)}</span></button>`
      );
    });
    const r = normalizeRarity(sp?.rarity);
    if (r > 0) {
      const meta = getRarityMeta(r);
      parts.push(
        `<button type="button" class="badge badge-rarity" data-jump-rarity="${r}" title="レア度${r}（${escapeHtml(meta?.label || '')}）で一覧を絞り込む"><span class="badge-rarity-stars">${escapeHtml(meta?.stars || '★'.repeat(r))}</span><span>${escapeHtml(meta?.label || `レア度${r}`)}</span></button>`
      );
    }
    return parts.join('');
  }

  function normalizeSpeciesItem(sp) {
    const media = Array.isArray(sp.media)
      ? sp.media.map((m, idx) => ({
          id: m.id || `m-${sp.id}-${idx}`,
          type: m.type === 'video' ? 'video' : 'image',
          src: m.src,
          caption: m.caption || '',
          isThumbnail: Boolean(m.isThumbnail),
          storageProvider: m.storageProvider || 'google_drive',
          providerFileId: m.providerFileId || ''
        }))
      : [];

    // Ensure at least one image is marked as thumbnail if images exist
    const firstImg = media.find((m) => m.type === 'image');
    if (firstImg && !media.some((m) => m.type === 'image' && m.isThumbnail)) {
      firstImg.isThumbnail = true;
    }

    const tax = sp.taxonomy || {};
    const foreignNames = Array.isArray(sp.foreignNames)
      ? sp.foreignNames.map((f) => ({
          country: f.country || '',
          language: f.language || '外国語',
          langCode: f.langCode || SERVICES.inferLangCode(f.language, f.country),
          name: f.name || ''
        }))
      : [];

    const rawCommonCategory = typeof sp.commonCategory === 'string' ? sp.commonCategory.trim() : '';
    const commonCategory =
      rawCommonCategory || (sp.commonCategory === undefined ? getDefaultCommonCategory(sp) : '');
    const habitatPlaces = normalizeHabitatPlacesList(sp.habitatPlaces, sp.habitat || '', sp.realm || 'marine');
    const statusFlagsEdited = Boolean(sp.statusFlagsEdited);
    const statusFlags = normalizeStatusFlags(sp.statusFlags, sp, statusFlagsEdited);
    const rarity = normalizeRarity(sp.rarity);

    return {
      ...sp,
      commonCategory,
      habitatPlaces,
      statusFlags,
      statusFlagsEdited,
      rarity,
      taxonomy: {
        kingdom: tax.kingdom || '',
        phylum: tax.phylum || '',
        class: tax.class || '',
        order: tax.order || '',
        family: tax.family || '',
        genus: tax.genus || ''
      },
      foreignNames,
      media,
      tags: Array.isArray(sp.tags) ? sp.tags : [],
      comments: Array.isArray(sp.comments)
        ? sp.comments.map((c) => {
            if (!c || typeof c !== 'object') return c;
            const decoded =
              typeof SERVICES?.decodeSpotWithCoords === 'function'
                ? SERVICES.decodeSpotWithCoords(c.spot)
                : { locationName: String(c.spot || ''), lat: NaN, lng: NaN };
            const lat = typeof c.lat === 'number' && Number.isFinite(c.lat) ? c.lat : Number.isFinite(decoded.lat) ? decoded.lat : null;
            const lng = typeof c.lng === 'number' && Number.isFinite(c.lng) ? c.lng : Number.isFinite(decoded.lng) ? decoded.lng : null;
            const locationName = c.locationName || decoded.locationName || '';
            return {
              ...c,
              spot: decoded.locationName || '',
              locationName,
              lat,
              lng,
              mapUrl: c.mapUrl || (lat !== null && lng !== null ? `https://www.google.com/maps?q=${lat},${lng}` : '')
            };
          })
        : []
    };
  }

  function applyDerivedEndpoints() {
    const base = (state.settings.supabaseUrl || '').replace(/\/+$/, '');
    if (base) {
      if (!state.settings.ttsProxyUrl) state.settings.ttsProxyUrl = `${base}/functions/v1/tts`;
      if (!state.settings.aiEndpointUrl) state.settings.aiEndpointUrl = `${base}/functions/v1/ai-autofill`;
      if (!state.settings.imageSearchUrl) state.settings.imageSearchUrl = `${base}/functions/v1/image-search`;
    }
  }

  function getMarineParentCategoryForGroup(group) {
    const valid = (TAXONOMY.marineCategories || []).map((c) => c.id);
    if (valid.includes(group)) return group;
    if (group === '甲殻類') return '節足動物';
    if (group === '軟体類・貝類') return '軟体動物';
    if (group === 'その他水生生物') return 'その他';
    return '魚類';
  }

  function sanitizeCommonCategoryItem(item, isMarine, fallbackGroup = '魚類', stripSuffix = true) {
    if (!item || typeof item !== 'object') return null;
    const rawLabel = String(item.label || item.id || '').trim();
    const label = stripSuffix ? stripNoNakama(rawLabel) : rawLabel;
    if (!label) return null;
    const hint = String(item.hint || '').trim();
    if (isMarine) {
      const validGroups = (TAXONOMY.marineCategories || []).map((c) => c.id);
      let rawGroup = String(item.group || '').trim();
      let rawParent = String(item.parentCategory || '').trim();
      if (rawGroup === '甲殻類') rawGroup = '節足動物';
      if (rawParent === '甲殻類') rawParent = '節足動物';
      if (rawGroup === '軟体類・貝類') {
        rawGroup = '軟体動物';
      } else if (rawGroup === 'その他水生生物') {
        rawGroup = validGroups.includes(rawParent) ? rawParent : 'その他';
      }
      const group = validGroups.includes(rawGroup)
        ? rawGroup
        : validGroups.includes(rawParent)
        ? rawParent
        : fallbackGroup;
      return { id: label, label, group, parentCategory: group, hint };
    }
    return { id: label, label, hint };
  }

  function applyCustomHabitatPlaces(list) {
    if (!Array.isArray(list)) return;
    const seen = new Set();
    const cleaned = [];
    list.forEach((item) => {
      const norm = sanitizeCommonCategoryItem(item, false, '魚類', false);
      if (norm && !seen.has(norm.id)) {
        seen.add(norm.id);
        cleaned.push(norm);
      }
    });
    TAXONOMY.habitatPlaces = cleaned;
  }

  function saveHabitatPlacePresets() {
    safeStorageSet(KEYS.habitatPlaces, JSON.stringify(TAXONOMY.habitatPlaces || []));
  }

  function loadHabitatPlacePresets() {
    const raw = safeStorageGet(KEYS.habitatPlaces, null);
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) applyCustomHabitatPlaces(parsed);
    } catch {}
  }

  function ensureCommonCategoryPresetExists(realm, category, commonCategory) {
    const clean = String(commonCategory || '').trim();
    if (!clean) return false;
    if (realm === 'marine') {
      if (!Array.isArray(TAXONOMY.marineCommonCategories)) TAXONOMY.marineCommonCategories = [];
      if (TAXONOMY.marineCommonCategories.some((p) => p.id === clean)) return false;
      const validGroups = (TAXONOMY.marineCategories || []).map((c) => c.id);
      const grp = validGroups.includes(category) ? category : '魚類';
      TAXONOMY.marineCommonCategories.push({
        id: clean,
        label: clean,
        group: grp,
        parentCategory: grp,
        hint: grp
      });
      saveCommonCategoryPresets();
      return true;
    }
    const kindKey = category || '動物';
    if (!TAXONOMY.terrestrialCommonCategories) TAXONOMY.terrestrialCommonCategories = {};
    if (!Array.isArray(TAXONOMY.terrestrialCommonCategories[kindKey])) {
      TAXONOMY.terrestrialCommonCategories[kindKey] = [];
    }
    if (TAXONOMY.terrestrialCommonCategories[kindKey].some((p) => p.id === clean)) return false;
    TAXONOMY.terrestrialCommonCategories[kindKey].push({ id: clean, label: clean, hint: '' });
    saveCommonCategoryPresets();
    return true;
  }

  function syncKindSelectOptions() {
    const kinds = Array.isArray(TAXONOMY.kinds) && TAXONOMY.kinds.length > 0 ? TAXONOMY.kinds : DEFAULT_KINDS;
    TAXONOMY.terrestrialCategories = kinds
      .filter((k) => k.id !== 'marine')
      .map((k) => ({ id: k.id, label: k.label, hint: k.hint || '' }));

    const editRealmSel = document.getElementById('edit-realm');
    if (editRealmSel) {
      const prev = editRealmSel.value;
      editRealmSel.innerHTML = kinds
        .map((k) => `<option value="${escapeHtml(k.id)}">${escapeHtml(k.label)}</option>`)
        .join('');
      if (prev && kinds.some((k) => k.id === prev)) {
        editRealmSel.value = prev;
      }
    }

    const bulkMajorSel = document.getElementById('bulk-edit-major');
    if (bulkMajorSel) {
      const prev = bulkMajorSel.value;
      const keepLabel = bulkMajorSel.dataset.keepLabel || '— 変更しない —';
      bulkMajorSel.innerHTML = [
        `<option value="">${escapeHtml(keepLabel)}</option>`,
        ...kinds.map((k) => `<option value="${escapeHtml(k.id)}">${escapeHtml(k.label)}</option>`)
      ].join('');
      if (prev === '' || kinds.some((k) => k.id === prev)) {
        bulkMajorSel.value = prev;
      } else {
        bulkMajorSel.value = '';
      }
    }
  }

  function applyCustomKinds(list) {
    if (!Array.isArray(list) || list.length === 0) return;
    const seen = new Set();
    const cleaned = [];
    list.forEach((item) => {
      if (!item || typeof item !== 'object') return;
      const id = String(item.id || item.label || '').trim();
      const label = String(item.label || item.id || '').trim();
      if (!id || !label || seen.has(id)) return;
      seen.add(id);
      cleaned.push({
        id,
        label,
        icon: item.icon || (id === 'marine' ? '水生生物' : ['昆虫', '植物', '動物', '鳥'].includes(id) ? id : '動物'),
        hint: String(item.hint || '').trim()
      });
    });
    if (!cleaned.some((k) => k.id === 'marine')) {
      const defMarine = DEFAULT_KINDS.find((k) => k.id === 'marine') || { id: 'marine', label: '水生生物', icon: '水生生物' };
      cleaned.unshift(structuredClone(defMarine));
    }
    if (cleaned.length > 0) {
      TAXONOMY.kinds = cleaned;
      syncKindSelectOptions();
    }
  }

  function applyCustomCommonCategories(data) {
    if (!data || typeof data !== 'object') return false;
    if (Array.isArray(data.statusBadges)) {
      applyCustomStatusBadges(data.statusBadges);
      safeStorageSet(KEYS.statusBadges, JSON.stringify(getStatusBadgeDefs()));
    }
    if (Array.isArray(data.kinds)) {
      applyCustomKinds(data.kinds);
    }
    if (Array.isArray(data.habitatPlaces)) {
      applyCustomHabitatPlaces(data.habitatPlaces);
    }
    if (Array.isArray(data.marine)) {
      const seen = new Set();
      const cleaned = [];
      data.marine.forEach((item) => {
        const norm = sanitizeCommonCategoryItem(item, true, '魚類', false);
        if (norm && !seen.has(norm.id)) {
          seen.add(norm.id);
          cleaned.push(norm);
        }
      });
      TAXONOMY.marineCommonCategories = cleaned;
    }
    if (data.terrestrial && typeof data.terrestrial === 'object') {
      if (!TAXONOMY.terrestrialCommonCategories) {
        TAXONOMY.terrestrialCommonCategories = {};
      }
      const allTerrKeys = Array.from(
        new Set([
          ...Object.keys(data.terrestrial),
          ...(TAXONOMY.kinds || []).filter((k) => k.id !== 'marine').map((k) => k.id)
        ])
      );
      allTerrKeys.forEach((kindKey) => {
        if (Array.isArray(data.terrestrial[kindKey])) {
          const seen = new Set();
          const cleaned = [];
          data.terrestrial[kindKey].forEach((item) => {
            const norm = sanitizeCommonCategoryItem(item, false, '魚類', false);
            if (norm && !seen.has(norm.id)) {
              seen.add(norm.id);
              cleaned.push(norm);
            }
          });
          TAXONOMY.terrestrialCommonCategories[kindKey] = cleaned;
        }
      });
    }
    return false;
  }

  function exportCommonCategoriesSnapshot() {
    return {
      marineTaxonomyVersion: MARINE_TAXONOMY_VERSION,
      kinds: structuredClone(TAXONOMY.kinds || []),
      habitatPlaces: structuredClone(TAXONOMY.habitatPlaces || []),
      marine: structuredClone(TAXONOMY.marineCommonCategories || []),
      terrestrial: structuredClone(TAXONOMY.terrestrialCommonCategories || {}),
      statusBadges: structuredClone(getStatusBadgeDefs())
    };
  }

  let appSettingsPushTimer = null;
  let appSettingsPendingFlags = { categories: false, thumbnails: false, forceEmptyThumbnails: false };
  let appSettingsMissingWarned = false;

  async function pushAppSettingsToCloudNow({
    categories = true,
    thumbnails = true,
    forceEmptyThumbnails = false,
    silent = false
  } = {}) {
    if (!state.adminMode || !state.settings.supabaseUrl || !state.settings.supabaseAnonKey) {
      return { ok: false, skipped: true };
    }
    if (typeof SERVICES.pushAppSettingsToSupabase !== 'function') {
      return { ok: false, skipped: true };
    }
    const entries = {};
    if (categories) entries.common_categories = exportCommonCategoriesSnapshot();
    const localThumbs = state.categoryThumbnails || {};
    if (thumbnails && (forceEmptyThumbnails || Object.keys(localThumbs).length > 0)) {
      entries.category_thumbnails = localThumbs;
    }
    if (Object.keys(entries).length === 0) {
      return { ok: true, count: 0 };
    }
    const res = await SERVICES.pushAppSettingsToSupabase(entries, state.settings);
    if (res?.missingTable && !appSettingsMissingWarned && !silent) {
      appSettingsMissingWarned = true;
      showToast('Supabaseに app_settings テーブルが未作成です（schema.sql を実行すると種類・形・サムネイルも同期されます）');
    }
    return res;
  }

  function schedulePushAppSettingsToCloud({ categories = false, thumbnails = false, forceEmptyThumbnails = false } = {}) {
    if (!state.adminMode || !state.settings.supabaseUrl || !state.settings.supabaseAnonKey) return;
    if (categories) appSettingsPendingFlags.categories = true;
    if (thumbnails) appSettingsPendingFlags.thumbnails = true;
    if (forceEmptyThumbnails) appSettingsPendingFlags.forceEmptyThumbnails = true;
    if (appSettingsPushTimer) clearTimeout(appSettingsPushTimer);
    appSettingsPushTimer = setTimeout(async () => {
      appSettingsPushTimer = null;
      const flags = { ...appSettingsPendingFlags };
      appSettingsPendingFlags = { categories: false, thumbnails: false, forceEmptyThumbnails: false };
      if (!flags.categories && !flags.thumbnails) return;
      await pushAppSettingsToCloudNow(flags);
    }, 350);
  }

  function saveCommonCategoryPresets(options = {}) {
    safeStorageSet(KEYS.commonCategories, JSON.stringify(exportCommonCategoriesSnapshot()));
    saveHabitatPlacePresets();
    if (!options.skipCloud) {
      schedulePushAppSettingsToCloud({ categories: true });
    }
  }

  function loadCommonCategoryPresets() {
    loadHabitatPlacePresets();
    const raw = safeStorageGet(KEYS.commonCategories, null);
    if (!raw) {
      syncKindSelectOptions();
      return;
    }
    try {
      const parsed = JSON.parse(raw);
      applyCustomCommonCategories(parsed);
    } catch {}
    syncKindSelectOptions();
  }

  function saveCategoryThumbnails(options = {}) {
    safeStorageSet(KEYS.categoryThumbnails, JSON.stringify(state.categoryThumbnails || {}));
    if (!options.skipCloud) {
      schedulePushAppSettingsToCloud({ thumbnails: true, forceEmptyThumbnails: true });
    }
  }

  function loadCategoryThumbnails() {
    const raw = safeStorageGet(KEYS.categoryThumbnails, null);
    if (!raw) {
      state.categoryThumbnails = {};
      return;
    }
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const cleaned = {};
        let migrated = false;
        Object.entries(parsed).forEach(([k, v]) => {
          if (v && typeof v === 'object' && (v.src || v.speciesId)) {
            let nextKey = k;
            if (k.startsWith('marineCommon:') || k.startsWith('terrGroup:')) {
              nextKey = stripNoNakama(k);
              if (nextKey !== k) migrated = true;
            }
            if (!cleaned[nextKey]) {
              cleaned[nextKey] = {
                speciesId: String(v.speciesId || ''),
                src: String(v.src || ''),
                speciesName: String(v.speciesName || '')
              };
            }
          }
        });
        state.categoryThumbnails = cleaned;
        if (migrated) saveCategoryThumbnails({ skipCloud: true });
      }
    } catch {
      state.categoryThumbnails = {};
    }
  }

  function makeKindThumbKey(kindId) {
    return `kind:${kindId}`;
  }

  function makeHabitatThumbKey(habId) {
    return `habitat:${habId}`;
  }

  function makeMarineCatThumbKey(catId) {
    return `marineCat:${catId}`;
  }

  function makeTerrestrialGroupThumbKey(kindId, groupId) {
    return `terrGroup:${kindId}:${groupId}`;
  }

  function makeMarineCommonThumbKey(commonId) {
    return `marineCommon:${commonId}`;
  }

  function getSpeciesRealPhotos(sp) {
    return (sp?.media || []).filter(
      (m) =>
        m &&
        m.type === 'image' &&
        m.src &&
        !String(m.src).endsWith('/icon.svg') &&
        m.caption !== '画像未設定' &&
        m.caption !== '画像未登録'
    );
  }

  function resolveCategoryThumbnail(thumbKey, fallbackPool = []) {
    const custom = state.categoryThumbnails && state.categoryThumbnails[thumbKey];
    if (custom) {
      let resolvedSrc = custom.src || '';
      let resolvedName = custom.speciesName || '';
      if (custom.speciesId) {
        const sp = state.species.find((s) => s.id === custom.speciesId);
        if (sp) {
          resolvedName = sp.name || resolvedName;
          const photos = getSpeciesRealPhotos(sp);
          if (photos.length > 0) {
            const exact = photos.find((p) => p.src === custom.src);
            resolvedSrc = exact ? exact.src : (getThumbnailMedia(sp).src || photos[0].src);
          }
        }
      }
      if (resolvedSrc) {
        return {
          src: resolvedSrc,
          isCustom: true,
          speciesId: custom.speciesId || '',
          speciesName: resolvedName
        };
      }
    }

    for (const sp of fallbackPool || []) {
      if (hasRealImage(sp.media)) {
        const thumb = getThumbnailMedia(sp);
        if (thumb && thumb.type === 'image' && thumb.src) {
          return {
            src: thumb.src,
            isCustom: false,
            speciesId: sp.id,
            speciesName: sp.name || ''
          };
        }
      }
    }

    return { src: '', isCustom: false, speciesId: '', speciesName: '' };
  }

  function loadState() {
    loadCommonCategoryPresets();
    loadCategoryThumbnails();
    const savedBadgesRaw = safeStorageGet(KEYS.statusBadges, null);
    if (savedBadgesRaw) {
      try {
        applyCustomStatusBadges(JSON.parse(savedBadgesRaw));
      } catch {}
    }

    const savedTheme = safeStorageGet(KEYS.theme, CONFIG.defaultTheme);
    state.theme = savedTheme === 'dark' ? 'dark' : 'light';

    const savedFontSize = safeStorageGet(KEYS.fontSize, CONFIG.defaultFontSize || 'medium');
    state.fontSize = savedFontSize === 'small' || savedFontSize === 'large' ? savedFontSize : 'medium';

    const savedLang = safeStorageGet(KEYS.lang, 'ja');
    state.lang = I18N ? I18N.normalizeLang(savedLang) : 'ja';

    const savedSort = safeStorageGet(KEYS.sortBy, 'category');
    state.sortBy = ['category', 'updated-desc', 'rarity-desc', 'likes-desc', 'name-asc', 'name-desc'].includes(savedSort) ? savedSort : 'category';

    // 開発者モード（開発者アカウントログイン or 設定JSON読み込み済み or PIN認証済みの端末で有効）
    state.deviceVerified = safeStorageGet(KEYS.deviceVerified, 'false') === 'true';
    const savedAdminFlag = safeStorageGet(KEYS.adminMode, null);

    // 1. まず js/config.js の公開初期設定を反映
    const envCfg = window.YAEYAMA_ENV_CONFIG || {};
    Object.entries(envCfg).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') {
        state.settings[k] = v;
      }
    });

    // 2. 端末内の個別上書き設定があればマージ
    const savedSettings = safeStorageGet(KEYS.cloudSettings, null);
    if (savedSettings) {
      try {
        const parsed = JSON.parse(savedSettings);
        Object.entries(parsed).forEach(([k, v]) => {
          if (
            k === 'driveUploadUrl' &&
            typeof v === 'string' &&
            v.includes('/functions/v1/drive-upload') &&
            typeof envCfg.driveUploadUrl === 'string' &&
            envCfg.driveUploadUrl.includes('script.google.com')
          ) {
            return;
          }
          if (v !== undefined && v !== null && (v !== '' || !envCfg[k])) {
            state.settings[k] = v;
          }
        });
      } catch {}
    }
    applyDerivedEndpoints();

    // 開発者モード判定: 明示フラグ優先、旧バージョンで認証＋DB設定済みの端末は自動引き継ぎ
    if (savedAdminFlag !== null) {
      state.adminMode = savedAdminFlag === 'true';
    } else {
      state.adminMode = Boolean(state.deviceVerified && (state.settings.supabaseUrl || state.settings.driveUploadUrl));
    }

    const rawUiMode = safeStorageGet(KEYS.uiMode, '');
    const savedUiMode = rawUiMode === 'viewer' ? 'explorer' : rawUiMode;
    if (['developer', 'identifier', 'explorer', 'elementary'].includes(savedUiMode)) {
      state.uiMode = savedUiMode;
      state.adminMode = savedUiMode === 'developer' || savedUiMode === 'identifier';
    } else {
      state.uiMode = state.adminMode ? 'developer' : 'explorer';
    }

    const savedGrade = Number.parseInt(safeStorageGet(KEYS.elementaryGrade, '3'), 10);
    state.elementaryGrade = Number.isFinite(savedGrade) && savedGrade >= 1 && savedGrade <= 6 ? savedGrade : 3;
    state.elementaryRuby = safeStorageGet(KEYS.elementaryRuby, 'true') !== 'false';

    const willFetchRemoteOnBoot = window.location.protocol !== 'file:';

    const savedSpecies = safeStorageGet(KEYS.species, null);
    let loadedLocalSpecies = false;
    if (savedSpecies) {
      try {
        const parsed = JSON.parse(savedSpecies);
        if (Array.isArray(parsed) && parsed.length > 0) {
          state.species = parsed.map(normalizeSpeciesItem);
          loadedLocalSpecies = true;
        }
      } catch {}
    }
    if (!loadedLocalSpecies) {
      if (willFetchRemoteOnBoot) {
        state.species = [];
        state.initialLoading = true;
      } else {
        state.species = structuredClone(window.YAEYAMA_INITIAL_SPECIES).map(normalizeSpeciesItem);
        state.initialLoading = false;
      }
    } else {
      state.initialLoading = false;
      if (safeStorageGet(KEYS.statusPresetsVersion, '') !== STATUS_PRESETS_VERSION) {
        safeStorageSet(KEYS.species, JSON.stringify(state.species));
        safeStorageSet(KEYS.statusPresetsVersion, STATUS_PRESETS_VERSION);
      }
    }
  }

  function isDeveloperEmail(email) {
    if (typeof SERVICES?.isDeveloperEmail === 'function') {
      return SERVICES.isDeveloperEmail(email);
    }
    const list = Array.isArray(CONFIG.developerEmails) ? CONFIG.developerEmails : ['yooooohey@gmail.com'];
    const normalized = String(email || '').trim().toLowerCase();
    return Boolean(normalized && list.some((e) => String(e || '').trim().toLowerCase() === normalized));
  }

  function isDeveloperUser(user) {
    return Boolean(user && (user.isDeveloper === true || isDeveloperEmail(user.email)));
  }

  function hasDeveloperCapability() {
    return Boolean(
      isDeveloperUser(state.userAuth.user) ||
      state.deviceVerified ||
      state.uiMode === 'developer' ||
      state.uiMode === 'identifier'
    );
  }

  function getUserBirthInfo(user = state.userAuth.user) {
    if (!user?.birthDate || typeof RUBY?.computeUserAgeAndGrade !== 'function') {
      return { valid: false, age: null, grade: null, isElementary: false, isYoung: false, label: '' };
    }
    return RUBY.computeUserAgeAndGrade(user.birthDate);
  }

  function isElementaryRubyActive() {
    return state.lang === 'ja' && state.uiMode === 'elementary' && state.elementaryRuby !== false;
  }

  function getEffectiveRubyGrade() {
    const g = Number(state.elementaryGrade || 3);
    return g >= 1 && g <= 6 ? g : 3;
  }

  function applyRubyToPage() {
    const active = isElementaryRubyActive();
    const grade = getEffectiveRubyGrade();
    document.body.dataset.rubyActive = active ? 'true' : 'false';
    if (typeof RUBY?.applyRubyToRoot !== 'function') return;
    const roots = [
      document.getElementById('app-shell'),
      document.getElementById('settings-drawer'),
      document.getElementById('zukan-list-modal'),
      document.getElementById('notebook-detail-modal'),
      document.getElementById('detail-modal'),
      document.getElementById('favorites-modal'),
      document.getElementById('user-auth-modal')
    ];
    roots.forEach((root) => {
      if (root) RUBY.applyRubyToRoot(root, grade, active);
    });
  }

  function renderUiModeControls() {
    const isDevLoggedIn = isDeveloperUser(state.userAuth.user);
    const devSection = document.getElementById('dev-ui-mode-section');
    const gradeWrap = document.getElementById('dev-elementary-grade-wrap');
    const gradeSelect = document.getElementById('dev-elementary-grade-select');
    const elemSection = document.getElementById('elementary-ruby-section');
    const elemBadge = document.getElementById('elementary-grade-badge');
    const rubyOnBtn = document.getElementById('ruby-on-btn');
    const rubyOffBtn = document.getElementById('ruby-off-btn');
    const pillBtn = document.getElementById('ui-mode-pill-btn');

    if (devSection) devSection.classList.toggle('hidden', !isDevLoggedIn);
    document.querySelectorAll('[data-ui-mode-choice]').forEach((btn) => {
      const active = btn.dataset.uiModeChoice === state.uiMode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    if (gradeWrap) {
      gradeWrap.classList.toggle('hidden', state.uiMode !== 'elementary');
    }
    if (gradeSelect) {
      gradeSelect.value = String(getEffectiveRubyGrade());
    }

    const birthInfo = getUserBirthInfo();
    const showElemRubySection = state.uiMode === 'elementary' || birthInfo.isYoung;
    if (elemSection) elemSection.classList.toggle('hidden', !showElemRubySection);
    if (elemBadge) {
      const gradeTxt = birthInfo.isYoung
        ? `登録情報: ${birthInfo.label}`
        : `小学生${getEffectiveRubyGrade()}年生向け表示`;
      elemBadge.textContent = `${gradeTxt}（${state.elementaryRuby ? 'ルビあり' : 'ルビなし'}）`;
    }
    if (rubyOnBtn) {
      rubyOnBtn.classList.toggle('active', state.elementaryRuby !== false);
      rubyOnBtn.setAttribute('aria-pressed', String(state.elementaryRuby !== false));
    }
    if (rubyOffBtn) {
      rubyOffBtn.classList.toggle('active', state.elementaryRuby === false);
      rubyOffBtn.setAttribute('aria-pressed', String(state.elementaryRuby === false));
    }

    if (pillBtn) {
      pillBtn.classList.remove('is-elementary', 'is-identifier');
      if (isDevLoggedIn) {
        const meta = {
          developer: { icon: '🛠️', label: '開発者', cls: '' },
          identifier: { icon: '🔬', label: '同定者', cls: 'is-identifier' },
          explorer: { icon: '🧭', label: '探検家', cls: '' },
          elementary: { icon: '🎒', label: '小学生', cls: 'is-elementary' }
        }[state.uiMode];
        if (meta) {
          pillBtn.textContent = `${meta.icon} ${meta.label}`;
          if (meta.cls) pillBtn.classList.add(meta.cls);
          pillBtn.classList.remove('hidden');
        } else {
          pillBtn.classList.add('hidden');
        }
      } else if (state.uiMode === 'elementary') {
        pillBtn.textContent = '🎒 小学生';
        pillBtn.classList.add('is-elementary');
        pillBtn.classList.remove('hidden');
      } else {
        pillBtn.classList.add('hidden');
      }
    }
  }

  function setUiMode(mode, { persist = true, announce = true, rerender = true } = {}) {
    const normalized = mode === 'viewer' ? 'explorer' : mode;
    const valid = ['developer', 'identifier', 'explorer', 'elementary'].includes(normalized) ? normalized : 'explorer';
    state.uiMode = valid;
    state.adminMode = valid === 'developer' || valid === 'identifier';
    if (persist) {
      safeStorageSet(KEYS.uiMode, valid);
      safeStorageSet(KEYS.adminMode, state.adminMode ? 'true' : 'false');
    }
    applyAdminModeUI();
    if (rerender) {
      renderAll();
      if (state.activeSpeciesId && !document.getElementById('detail-modal')?.classList.contains('hidden')) {
        const sp = state.species.find((s) => s.id === state.activeSpeciesId);
        if (sp) renderDetailModal(sp);
      }
    } else {
      applyRubyToPage();
    }
    if (announce) {
      const labels = {
        developer: '🛠️ ログイン区分を「開発者」に切り替えました',
        identifier: '🔬 ログイン区分を「同定者」に切り替えました',
        explorer: '🧭 ログイン区分を「探検家」に切り替えました',
        elementary: `🎒 ログイン区分を「小学生」（小学${getEffectiveRubyGrade()}年生向け）に切り替えました`
      };
      showToast(labels[valid] || 'ログイン区分を切り替えました');
    }
  }

  function applyDeveloperAccountMode(user, { explicitLogin = false } = {}) {
    if (isDeveloperUser(user)) {
      const rawSaved = safeStorageGet(KEYS.uiMode, '');
      const savedUi = rawSaved === 'viewer' ? 'explorer' : rawSaved;
      const targetMode = ['developer', 'identifier', 'explorer', 'elementary'].includes(savedUi) ? savedUi : 'developer';
      state.deviceVerified = true;
      safeStorageSet(KEYS.deviceVerified, 'true');
      safeStorageSet(KEYS.adminByUser, 'true');
      if (explicitLogin || savedUi === '' || savedUi === 'developer' || savedUi === 'identifier') {
        state.uiMode = explicitLogin ? 'developer' : targetMode;
        state.adminMode = state.uiMode === 'developer' || state.uiMode === 'identifier';
        safeStorageSet(KEYS.uiMode, state.uiMode);
        safeStorageSet(KEYS.adminMode, state.adminMode ? 'true' : 'false');
        return state.adminMode;
      }
      state.uiMode = targetMode;
      state.adminMode = false;
      return false;
    }

    if (explicitLogin && safeStorageGet(KEYS.adminByUser, 'false') === 'true') {
      state.adminMode = false;
      safeStorageSet(KEYS.adminMode, 'false');
      safeStorageSet(KEYS.adminByUser, 'false');
    }

    // 一般ユーザー: 生年月日から小学生以下の場合は自動で小学生モードへ
    const birthInfo = getUserBirthInfo(user);
    if (birthInfo.isYoung) {
      state.elementaryGrade = birthInfo.grade || 3;
      state.uiMode = 'elementary';
      state.adminMode = false;
      safeStorageSet(KEYS.elementaryGrade, String(state.elementaryGrade));
      safeStorageSet(KEYS.uiMode, 'elementary');
      safeStorageSet(KEYS.adminMode, 'false');
    } else if (explicitLogin || state.uiMode === 'elementary') {
      state.uiMode = 'explorer';
      state.adminMode = false;
      safeStorageSet(KEYS.uiMode, 'explorer');
      safeStorageSet(KEYS.adminMode, 'false');
    }
    return false;
  }

  function applyAdminModeUI() {
    document.body.dataset.admin = state.adminMode ? 'true' : 'false';
    document.body.dataset.uiMode = state.uiMode || (state.adminMode ? 'developer' : 'explorer');
    const isDevLoggedIn = isDeveloperUser(state.userAuth.user);
    document.querySelectorAll('.dev-login-only').forEach((el) => {
      el.classList.toggle('hidden', !isDevLoggedIn);
    });
    const badge = document.getElementById('admin-mode-badge');
    const guestPanel = document.getElementById('admin-guest-panel');
    const activePanel = document.getElementById('admin-active-panel');
    const devLoginBtn = document.getElementById('open-dev-account-login-btn');
    const hasDb = Boolean(state.settings.supabaseUrl && state.settings.supabaseAnonKey);
    if (badge) {
      const modeTexts = {
        developer: hasDb ? '開発者（編集・同期ON）' : '開発者（編集ON）',
        identifier: '同定者（分類・編集ON）',
        elementary: `小学生（小${getEffectiveRubyGrade()}）`,
        explorer: '探検家'
      };
      badge.textContent = modeTexts[state.uiMode] || '探検家';
      badge.classList.toggle('is-admin', state.adminMode);
    }
    if (devLoginBtn) {
      devLoginBtn.textContent = isDevLoggedIn
        ? '開発者モードを有効にする'
        : '開発者アカウントでログイン';
    }
    if (guestPanel) guestPanel.classList.toggle('hidden', state.adminMode);
    if (activePanel) activePanel.classList.toggle('hidden', !state.adminMode);
    updateAdminConnectionSummary();
    updateDriveShortcutLinks(state.settings.driveFolderId);
    renderUiModeControls();

    if (!state.adminMode && state.bulkEdit.selectMode) {
      state.bulkEdit.selectMode = false;
      state.bulkEdit.selectedIds.clear();
      updateBulkEditBar();
    }

    // 詳細モーダルが開いている場合は表示も即時切り替え
    if (state.activeSpeciesId && !document.getElementById('detail-modal')?.classList.contains('hidden')) {
      const sp = state.species.find((s) => s.id === state.activeSpeciesId);
      if (sp) renderDetailModal(sp);
    }
    applyRubyToPage();
  }

  const SYNC_STATUS_ICONS = {
    ok: 'ok',
    busy: 'busy',
    warn: 'warn',
    idle: 'idle'
  };

  function setSyncStatus(text, tone = 'idle') {
    const validTone = SYNC_STATUS_ICONS[tone] ? tone : 'idle';
    const timeLabel = validTone === 'ok' ? formatNow().slice(11, 16) : state.syncStatus.updatedAt;
    state.syncStatus = { text: text || 'ローカル保存', tone: validTone, updatedAt: timeLabel };

    const logoBtn = document.getElementById('brand-sync-logo');
    if (logoBtn) {
      logoBtn.dataset.syncState = validTone;
      const fullLabel = timeLabel && validTone === 'ok' ? `${text}（${timeLabel}）` : text;
      logoBtn.title = `同期保存状態: ${fullLabel}`;
      logoBtn.setAttribute('aria-label', `同期保存状態: ${fullLabel}`);
    }
  }

  function updateDriveShortcutLinks(folderId) {
    const url = SERVICES.getDriveFolderUrl(folderId || state.settings.driveFolderId);
    const settingsLink = document.getElementById('open-drive-folder-link');
    if (!settingsLink) return;
    if (url && state.adminMode) {
      settingsLink.href = url;
      settingsLink.classList.remove('hidden');
    } else {
      settingsLink.href = '#';
      settingsLink.classList.add('hidden');
    }
  }

  function buildMediaItemFromUrl(rawUrl, preferredType = 'video') {
    const url = (rawUrl || '').trim();
    const drive = SERVICES.parseGoogleDriveUrl(url);
    if (drive) {
      const isVideo = preferredType === 'video';
      return {
        id: 'm-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
        type: isVideo ? 'video' : 'image',
        src: isVideo ? drive.videoSrc : drive.imageSrc,
        providerFileId: drive.fileId,
        storageProvider: 'google_drive',
        caption: `Google Drive ${isVideo ? '動画' : '写真'}（${formatNow()}）`,
        isThumbnail: false
      };
    }
    const isImage = preferredType === 'image' || /\.(jpe?g|png|gif|webp|svg)(\?|$)/i.test(url);
    return {
      id: 'm-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
      type: isImage ? 'image' : 'video',
      src: url,
      providerFileId: '',
      storageProvider: 'url',
      caption: `${isImage ? '追加写真' : '追加動画'}（${formatNow()}）`,
      isThumbnail: false
    };
  }

  let syncRequestSeq = 0;
  let warnedMissingHabitatCol = false;
  async function autoSyncSupabase(syncOp) {
    if (!state.settings.supabaseUrl || !state.settings.supabaseAnonKey) {
      setSyncStatus('ローカル保存', 'idle');
      return;
    }
    const reqId = ++syncRequestSeq;
    setSyncStatus('DB同期中...', 'busy');
    try {
      if (syncOp && syncOp.type === 'upsert' && syncOp.species) {
        await SERVICES.syncSingleSpeciesToSupabase(syncOp.species, state.settings, {
          includeRelations: syncOp.includeRelations !== false
        });
      } else if (syncOp && syncOp.type === 'delete' && syncOp.slug) {
        await SERVICES.deleteSpeciesFromSupabase(syncOp.slug, state.settings);
      } else if (syncOp && syncOp.type === 'batch' && Array.isArray(syncOp.speciesList)) {
        if (syncOp.speciesList.length > 0) {
          await SERVICES.syncPushToSupabase(syncOp.speciesList, state.settings, {
            includeRelations: syncOp.includeRelations !== false
          });
        }
      } else {
        await SERVICES.syncPushToSupabase(state.species, state.settings, {
          includeRelations: syncOp?.includeRelations !== false
        });
      }
      if (reqId === syncRequestSeq) {
        const missingCols =
          typeof SERVICES.getSupabaseMissingColumns === 'function'
            ? SERVICES.getSupabaseMissingColumns(state.settings)
            : [];
        if (missingCols.includes('habitat_places')) {
          setSyncStatus('DB同期済（生息場所列未作成）', 'warn');
          if (!warnedMissingHabitatCol) {
            warnedMissingHabitatCol = true;
            showToast('生息場所をDB同期するには Supabase で schema.sql の habitat_places 列を追加してください（端末には保存済）');
          }
        } else {
          setSyncStatus('DB自動同期済', 'ok');
        }
      }
    } catch {
      if (reqId === syncRequestSeq) {
        setSyncStatus('DB未同期（端末保存済）', 'warn');
      }
    }
  }

  function persistSpecies(syncOp = { type: 'all' }) {
    const nowIso = new Date().toISOString();
    if (syncOp && syncOp.type === 'upsert' && syncOp.species) {
      syncOp.species.updatedAt = nowIso;
    } else if (syncOp && syncOp.type === 'batch' && Array.isArray(syncOp.speciesList)) {
      syncOp.speciesList.forEach((s) => {
        if (s) s.updatedAt = nowIso;
      });
    }
    safeStorageSet(KEYS.species, JSON.stringify(state.species));
    updateDataSummary();
    if (syncOp !== null) {
      autoSyncSupabase(syncOp);
    }
  }

  function persistSettings() {
    safeStorageSet(KEYS.cloudSettings, JSON.stringify(state.settings));
  }

  // =========================================================================
  // Utilities
  // =========================================================================
  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatNow() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
  }

  function getThumbnailMedia(sp) {
    const list = sp.media || [];
    return (
      list.find((m) => m.type === 'image' && m.isThumbnail) ||
      list.find((m) => m.type === 'image') ||
      list[0] ||
      { type: 'image', src: './assets/icons/icon.svg' }
    );
  }

  function providerLabel(provider) {
    if (provider === 'google_drive') return 'Google Drive';
    if (provider === 'supabase') return 'Supabase';
    if (provider === 'url') return '外部URL';
    return '端末ローカル';
  }

  function parseVideoEmbed(url) {
    if (!url) return null;
    try {
      const u = new URL(url);
      if (u.hostname.includes('youtube.com') && u.searchParams.get('v')) {
        return { kind: 'iframe', src: `https://www.youtube-nocookie.com/embed/${u.searchParams.get('v')}` };
      }
      if (u.hostname === 'youtu.be' && u.pathname.length > 1) {
        return { kind: 'iframe', src: `https://www.youtube-nocookie.com/embed/${u.pathname.slice(1)}` };
      }
      if (u.hostname.includes('drive.google.com') && u.pathname.includes('/preview')) {
        return { kind: 'iframe', src: url };
      }
    } catch {}
    return { kind: 'video', src: url };
  }

  // =========================================================================
  // Theme & Version
  // =========================================================================
  function applyTheme(theme) {
    state.theme = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', state.theme);
    const metaTheme = document.getElementById('meta-theme-color');
    if (metaTheme) {
      metaTheme.setAttribute('content', state.theme === 'dark' ? '#0c1619' : '#0e7c7b');
    }
    safeStorageSet(KEYS.theme, state.theme);
    document.querySelectorAll('[data-theme-choice]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.themeChoice === state.theme);
    });
  }

  function normalizeFontSize(size) {
    return size === 'small' || size === 'large' ? size : 'medium';
  }

  function applyFontSize(size) {
    state.fontSize = normalizeFontSize(size);
    document.documentElement.setAttribute('data-font-size', state.fontSize);
    safeStorageSet(KEYS.fontSize, state.fontSize);
    document.querySelectorAll('[data-font-size-choice]').forEach((btn) => {
      const isActive = btn.dataset.fontSizeChoice === state.fontSize;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    });
    scheduleChipStripCollapseSync();
  }

  function t(key, params) {
    return I18N ? I18N.t(state.lang, key, params) : key;
  }

  function getLocalizedName(sp) {
    if (I18N) return I18N.getLocalizedSpeciesName(sp, state.lang);
    return { displayName: sp?.name || sp?.scientificName || '', isScientific: false, source: 'ja' };
  }

  function applyLanguage(lang, { persist = true, announce = false, rerender = false } = {}) {
    state.lang = I18N ? I18N.normalizeLang(lang) : 'ja';
    document.documentElement.setAttribute('lang', state.lang);
    if (persist) {
      safeStorageSet(KEYS.lang, state.lang);
    }

    const langSelect = document.getElementById('setting-language');
    if (langSelect && langSelect.value !== state.lang) {
      langSelect.value = state.lang;
    }

    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      if (key) el.textContent = t(key);
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      const key = el.getAttribute('data-i18n-placeholder');
      if (key) el.setAttribute('placeholder', t(key));
    });

    if (typeof document.title === 'string') {
      document.title = `${t('appTitle')} v${CONFIG.version}`;
    }

    renderSortControl();

    if (rerender) {
      applyGridCols(state.gridCols || loadSavedGridCols(), { persist: false });
      renderAll();
      if (state.activeSpeciesId && !document.getElementById('detail-modal')?.classList.contains('hidden')) {
        const activeSp = state.species.find((s) => s.id === state.activeSpeciesId);
        if (activeSp) renderDetailModal(activeSp);
      }
    }

    if (announce) {
      const meta = I18N ? I18N.getLanguageMeta(state.lang) : { short: state.lang };
      showToast(t('langChangedToast', { lang: meta.short }));
    }
  }

  function renderVersionBadges() {
    const label = `v${CONFIG.version}`;
    document.querySelectorAll('[data-app-version]').forEach((el) => {
      el.textContent = label;
    });
  }

  // =========================================================================
  // First-Launch-Only Fixed PIN Lock (Password: 8800 / Non-changeable)
  // =========================================================================
  function updatePinDots(isError = false) {
    document.querySelectorAll('#pin-dots .pin-dot').forEach((dot, idx) => {
      dot.classList.toggle('filled', idx < state.pinBuffer.length);
      dot.classList.toggle('error', isError);
    });
  }

  function showLockScreen() {
    state.unlocked = false;
    state.pinBuffer = '';
    updatePinDots(false);
    document.getElementById('lock-error').textContent = '';
    document.getElementById('lock-screen').classList.remove('hidden');
  }

  function hideLockScreen() {
    state.unlocked = true;
    state.pinBuffer = '';
    document.getElementById('lock-screen').classList.add('hidden');
  }

  function handlePinInput(key) {
    if (state.unlocked) return;
    const errEl = document.getElementById('lock-error');
    const dotsEl = document.getElementById('pin-dots');

    if (key === 'clear') {
      state.pinBuffer = '';
      errEl.textContent = '';
      updatePinDots(false);
      return;
    }
    if (key === 'back') {
      state.pinBuffer = state.pinBuffer.slice(0, -1);
      errEl.textContent = '';
      updatePinDots(false);
      return;
    }
    if (!/^\d$/.test(key) || state.pinBuffer.length >= 4) return;

    state.pinBuffer += key;
    errEl.textContent = '';
    updatePinDots(false);

    if (state.pinBuffer.length === 4) {
      if (state.pinBuffer === CONFIG.fixedPassword) {
        state.deviceVerified = true;
        state.adminMode = true;
        safeStorageSet(KEYS.deviceVerified, 'true');
        safeStorageSet(KEYS.adminMode, 'true');
        safeStorageSet(KEYS.adminByUser, 'false');
        setTimeout(() => {
          hideLockScreen();
          applyAdminModeUI();
          populateSettingsInputs();
          syncFromSupabaseOnBoot();
          showToast('開発者モードにログインしました');
        }, 120);
      } else {
        updatePinDots(true);
        errEl.textContent = 'パスワードが違います。もう一度入力してください。';
        dotsEl.classList.remove('shake');
        void dotsEl.offsetWidth;
        dotsEl.classList.add('shake');
        setTimeout(() => {
          state.pinBuffer = '';
          updatePinDots(false);
        }, 420);
      }
    }
  }

  function bindLockEvents() {
    document.querySelectorAll('#lock-screen [data-key]').forEach((btn) => {
      btn.addEventListener('click', () => handlePinInput(btn.dataset.key));
    });
    document.getElementById('lock-cancel-btn')?.addEventListener('click', () => {
      hideLockScreen();
    });

    window.addEventListener('keydown', (e) => {
      if (state.unlocked) return;
      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        handlePinInput(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handlePinInput('back');
      } else if (e.key === 'Escape') {
        e.preventDefault();
        hideLockScreen();
      }
    });
  }

  // =========================================================================
  // Filtering & Taxonomy Helpers
  // =========================================================================
  function getSelectedKinds() {
    return Array.isArray(state.filters.kinds) ? state.filters.kinds : [];
  }

  function getPrimarySelectedKind() {
    const kinds = getSelectedKinds();
    return kinds.length > 0 ? kinds[0] : 'marine';
  }

  function hasMarineKindSelected() {
    const kinds = getSelectedKinds();
    return kinds.length === 0 || kinds.includes('marine');
  }

  function getSelectedTerrestrialKinds() {
    const allTerr = (TAXONOMY.terrestrialCategories || []).map((c) => c.id);
    const kinds = getSelectedKinds();
    return kinds.length === 0 ? allTerr : kinds.filter((k) => k !== 'marine');
  }

  function matchesKind(sp, kind) {
    if (!kind || kind === 'all') return true;
    if (kind === 'marine') return sp.realm === 'marine';
    return sp.realm === 'terrestrial' && sp.category === kind;
  }

  function matchesActiveKinds(sp) {
    const kinds = getSelectedKinds();
    if (kinds.length === 0) return true;
    return kinds.some((k) => matchesKind(sp, k));
  }

  function matchesActiveCategories(sp) {
    const cats = Array.isArray(state.filters.categories) ? state.filters.categories : [];
    if (cats.length === 0) return true;
    const kinds = getSelectedKinds();
    const hasExplicitTerr = kinds.some((k) => k !== 'marine');
    if (sp.realm === 'marine') {
      return cats.includes(sp.category);
    }
    // 水生生物＋陸生大区分を重複選択している場合は、水生分類グループ選択中も陸生大区分を残す
    return hasExplicitTerr;
  }

  function matchesActiveHabitatPlaces(sp) {
    const habs = Array.isArray(state.filters.habitatPlaces) ? state.filters.habitatPlaces : [];
    if (habs.length === 0) return true;
    const spHabs = Array.isArray(sp.habitatPlaces) ? sp.habitatPlaces : [];
    return habs.some((h) => spHabs.includes(h));
  }

  function matchesActiveCommonCategories(sp) {
    const commons = Array.isArray(state.filters.commonCategories) ? state.filters.commonCategories : [];
    if (commons.length === 0) return true;
    return commons.includes((sp.commonCategory || '').trim());
  }

  function matchesActiveStatusFlags(sp) {
    const wanted = Array.isArray(state.filters.statusFlags) ? state.filters.statusFlags : [];
    if (wanted.length === 0) return true;
    const spFlags = Array.isArray(sp.statusFlags) ? sp.statusFlags : [];
    return wanted.some((f) => spFlags.includes(f));
  }

  function matchesActiveRarities(sp) {
    const wanted = Array.isArray(state.filters.rarities) ? state.filters.rarities : [];
    if (wanted.length === 0) return true;
    const r = normalizeRarity(sp.rarity);
    return wanted.includes(r);
  }

  function getAllTags(kinds = 'all') {
    const counts = new Map();
    state.species.forEach((item) => {
      if (Array.isArray(kinds)) {
        if (kinds.length > 0 && !kinds.some((k) => matchesKind(item, k))) return;
      } else if (kinds && kinds !== 'all' && !matchesKind(item, kinds)) {
        return;
      }
      (item.tags || []).forEach((t) => counts.set(t, (counts.get(t) || 0) + 1));
    });
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ja'))
      .map(([tag, count]) => ({ tag, count }));
  }

  function activeBioFilterCount() {
    return TAXONOMY.bioRanks.filter((r) => state.filters.bio[r.key] !== 'all').length;
  }

  function isMarineKindActive() {
    return hasMarineKindSelected();
  }

  function renderSortControl() {
    const sel = document.getElementById('sort-select');
    if (!sel) return;
    const cfg = I18N
      ? I18N.getSortOptions(state.lang)
      : {
          aria: '一覧の並び替え',
          options: [
            { value: 'category', label: '分類順' },
            { value: 'updated-desc', label: '更新順' },
            { value: 'name-asc', label: '五十音順（あ→ん）' },
            { value: 'name-desc', label: '五十音逆順（ん→あ）' }
          ]
        };
    sel.setAttribute('aria-label', cfg.aria);
    sel.innerHTML = cfg.options
      .map((opt) => `<option value="${escapeHtml(opt.value)}">${escapeHtml(opt.label)}</option>`)
      .join('');
    sel.value = state.sortBy || 'category';
  }

  function katakanaToHiragana(str) {
    return String(str || '').replace(/[\u30a1-\u30f6]/g, (ch) =>
      String.fromCharCode(ch.charCodeAt(0) - 0x60)
    );
  }

  function getSortKeyForName(sp) {
    if (state.lang === 'ja') {
      const base = (sp.reading || sp.name || sp.scientificName || '').trim();
      return katakanaToHiragana(base);
    }
    const loc = getLocalizedName(sp);
    return (loc.displayName || sp.scientificName || sp.name || '').trim();
  }

  function getSpeciesUpdatedTimestamp(sp) {
    const candidates = [sp?.updatedAt];
    if (Array.isArray(sp?.comments) && sp.comments.length > 0) {
      candidates.push(sp.comments[0]?.createdAt);
    }
    for (const raw of candidates) {
      if (!raw) continue;
      const ms = Date.parse(String(raw).replace(' ', 'T'));
      if (Number.isFinite(ms)) return ms;
    }
    return 0;
  }

  function sortSpeciesList(list) {
    const mode = state.sortBy || 'category';
    if (list.length <= 1) return list;

    const locale = I18N ? I18N.getSortLocale(state.lang) : 'ja-JP';
    let collator;
    try {
      collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true });
    } catch {
      collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true });
    }

    const compareNames = (a, b) => {
      const ka = getSortKeyForName(a);
      const kb = getSortKeyForName(b);
      const primary = collator.compare(ka, kb);
      if (primary !== 0) return primary;
      return collator.compare(a.name || '', b.name || '');
    };

    if (mode === 'updated-desc') {
      return [...list].sort((a, b) => {
        const diff = getSpeciesUpdatedTimestamp(b) - getSpeciesUpdatedTimestamp(a);
        if (diff !== 0) return diff;
        return compareNames(a, b);
      });
    }

    if (mode === 'rarity-desc') {
      return [...list].sort((a, b) => {
        const diff = normalizeRarity(b.rarity) - normalizeRarity(a.rarity);
        if (diff !== 0) return diff;
        return compareNames(a, b);
      });
    }
    if (mode === 'likes-desc') {
      return [...list].sort((a, b) => {
        const diff = getSpeciesLikeCount(b.id) - getSpeciesLikeCount(a.id);
        if (diff !== 0) return diff;
        return compareNames(a, b);
      });
    }
    if (mode === 'name-asc') {
      return [...list].sort(compareNames);
    }
    if (mode === 'name-desc') {
      return [...list].sort((a, b) => compareNames(b, a));
    }

    // mode === 'category' (分類順: 種類 → 生物分類 → 一般的な分類プリセット順 → 言語別名前順)
    const kindOrder = { marine: 0, 昆虫: 1, 植物: 2, 動物: 3, 鳥: 4 };
    const marineCatOrder = new Map((TAXONOMY.marineCategories || []).map((c, i) => [c.id, i]));
    const marineCommonOrder = new Map((TAXONOMY.marineCommonCategories || []).map((p, i) => [p.id, i]));
    const landCommonOrderByKind = new Map();
    Object.entries(TAXONOMY.terrestrialCommonCategories || {}).forEach(([k, arr]) => {
      landCommonOrderByKind.set(k, new Map((arr || []).map((p, i) => [p.id, i])));
    });

    const getKindRank = (sp) => (sp.realm === 'marine' ? 0 : kindOrder[sp.category] ?? 99);
    const getMarineCatRank = (sp) =>
      sp.realm === 'marine' ? (marineCatOrder.has(sp.category) ? marineCatOrder.get(sp.category) : 999) : 0;
    const getCommonRank = (sp) => {
      const cc = (sp.commonCategory || '').trim();
      if (!cc) return 999999;
      if (sp.realm === 'marine') {
        return marineCommonOrder.has(cc) ? marineCommonOrder.get(cc) : 500000;
      }
      const map = landCommonOrderByKind.get(sp.category);
      return map && map.has(cc) ? map.get(cc) : 500000;
    };

    return [...list].sort((a, b) => {
      const kd = getKindRank(a) - getKindRank(b);
      if (kd !== 0) return kd;
      const mcd = getMarineCatRank(a) - getMarineCatRank(b);
      if (mcd !== 0) return mcd;
      const ccd = getCommonRank(a) - getCommonRank(b);
      if (ccd !== 0) return ccd;
      if ((a.commonCategory || '') !== (b.commonCategory || '')) {
        return collator.compare(a.commonCategory || '', b.commonCategory || '');
      }
      return compareNames(a, b);
    });
  }

  function getJapaneseGojuonRow(str) {
    const hira = katakanaToHiragana(String(str || '').trim());
    if (!hira) return 'その他';
    const ch = hira[0];
    if ('あいうえおぁぃぅぇぉ'.includes(ch)) return 'あ行';
    if ('かきくけこがぎぐげご'.includes(ch)) return 'か行';
    if ('さしすせそざじずぜぞ'.includes(ch)) return 'さ行';
    if ('たちつてとだぢづでどっ'.includes(ch)) return 'た行';
    if ('なにぬねの'.includes(ch)) return 'な行';
    if ('はひふへほばびぶべぼぱぴぷぺぽ'.includes(ch)) return 'は行';
    if ('まみむめも'.includes(ch)) return 'ま行';
    if ('やゆよゃゅょ'.includes(ch)) return 'や行';
    if ('らりるれろ'.includes(ch)) return 'ら行';
    if ('わをんゎ'.includes(ch)) return 'わ行';
    if (/[a-zA-Z]/.test(ch)) return ch.toUpperCase();
    return 'その他';
  }

  function getKoreanChoseong(str) {
    const s = String(str || '').trim();
    if (!s) return '#';
    const code = s.charCodeAt(0);
    if (code >= 0xac00 && code <= 0xd7a3) {
      const choseong = ['ㄱ', 'ㄱ', 'ㄴ', 'ㄷ', 'ㄷ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅂ', 'ㅅ', 'ㅅ', 'ㅇ', 'ㅈ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];
      const idx = Math.floor((code - 0xac00) / 588);
      return choseong[idx] || '#';
    }
    const ch = s[0].toUpperCase();
    return /[A-Z]/.test(ch) ? ch : '#';
  }

  function getSpeciesDividerGroup(sp) {
    const mode = state.sortBy || 'category';
    if (mode === 'updated-desc' || mode === 'likes-desc' || mode === 'rarity-desc') return null;

    if (mode === 'category') {
      const cc = (sp.commonCategory || '').trim();
      if (cc) {
        const label = I18N ? I18N.tCommonCategory(state.lang, cc) : cc;
        return { key: `cat:${sp.realm}:${sp.category}:${cc}`, label, isLand: sp.realm !== 'marine' };
      }
      const cat = (sp.category || '').trim();
      const label = cat ? (I18N ? I18N.tCategory(state.lang, cat) : cat) : t('detailUnregistered');
      return { key: `cat:${sp.realm}:${cat}`, label, isLand: sp.realm !== 'marine' };
    }

    // name-asc / name-desc
    const sortKey = getSortKeyForName(sp);
    const isLand = sp.realm !== 'marine';
    if (state.lang === 'ja') {
      const row = getJapaneseGojuonRow(sortKey);
      return { key: `ja:${row}`, label: row, isLand };
    }
    if (state.lang === 'ko') {
      const ch = getKoreanChoseong(sortKey);
      return { key: `ko:${ch}`, label: ch, isLand };
    }
    const trimmed = String(sortKey || '').trim();
    if (!trimmed) return { key: 'alpha:#', label: '#', isLand };

    if (state.lang === 'ru') {
      const ch = trimmed[0].toUpperCase();
      const normalized = ch === 'Ё' ? 'Е' : ch;
      return { key: `ru:${normalized}`, label: normalized, isLand };
    }
    if (['en', 'fr', 'es', 'de', 'it', 'pt', 'tr'].includes(state.lang)) {
      const base = trimmed
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase();
      const ch = base[0] || '#';
      const label = /[A-Z]/.test(ch) ? ch : '#';
      return { key: `latin:${label}`, label, isLand };
    }
    // ar, hi, zh
    const firstChar = Array.from(trimmed)[0] || '#';
    const label = /[a-zA-Z]/.test(firstChar) ? firstChar.toUpperCase() : firstChar;
    return { key: `${state.lang}:${label}`, label, isLand };
  }

  function matchesActiveFavoriteFolder(sp) {
    const favId = state.filters.favoriteFolderId;
    if (!favId) return true;
    if (!state.userAuth.user) return true;
    const folders = state.userAuth.folders || [];
    if (favId === '__all__') {
      return folders.some((f) => Array.isArray(f.speciesIds) && f.speciesIds.includes(sp.id));
    }
    const folder = folders.find((f) => f.id === favId);
    if (!folder) return true;
    return Array.isArray(folder.speciesIds) && folder.speciesIds.includes(sp.id);
  }

  function getFilteredSpecies() {
    const q = state.filters.search.trim().toLowerCase();
    const filtered = state.species.filter((sp) => {
      if (!matchesActiveFavoriteFolder(sp)) return false;
      if (!matchesActiveKinds(sp)) return false;
      if (!matchesActiveHabitatPlaces(sp)) return false;
      if (!matchesActiveCategories(sp)) return false;
      if (!matchesActiveCommonCategories(sp)) return false;
      if (!matchesActiveStatusFlags(sp)) return false;
      if (!matchesActiveRarities(sp)) return false;
      if (state.filters.tag !== 'all' && !(sp.tags || []).includes(state.filters.tag)) return false;

      // 6段階生物学的グループ絞り込み
      for (const r of TAXONOMY.bioRanks) {
        const expected = state.filters.bio[r.key];
        if (expected !== 'all' && (sp.taxonomy?.[r.key] || '') !== expected) {
          return false;
        }
      }

      if (q) {
        const foreignJoined = (sp.foreignNames || [])
          .map((f) => `${f.country} ${f.language} ${f.name}`)
          .join(' ');
        const taxJoined = TAXONOMY.bioRanks.map((r) => sp.taxonomy?.[r.key] || '').join(' ');
        const statusJoined = (sp.statusFlags || [])
          .map((id) => getStatusBadgeById(id)?.label || '')
          .join(' ');
        const rarityMeta = getRarityMeta(sp.rarity);
        const rarityJoined = rarityMeta ? `レア度${rarityMeta.level} ★${rarityMeta.level} ${rarityMeta.label}` : '';
        const haystack = [
          sp.name,
          sp.reading,
          sp.localName,
          sp.category,
          sp.commonCategory || '',
          (sp.habitatPlaces || []).join(' '),
          taxJoined,
          sp.scientificName,
          foreignJoined,
          sp.basicInfo,
          sp.etymology,
          sp.habitat,
          sp.ecology,
          sp.caution,
          statusJoined,
          rarityJoined,
          (sp.tags || []).join(' ')
        ]
          .join(' ')
          .toLowerCase();
        const terms = q.split(/\s+/).filter(Boolean);
        return terms.every((term) => haystack.includes(term.replace(/^#/, '')));
      }
      return true;
    });
    return sortSpeciesList(filtered);
  }

  // 各階級の候補を上位階級の選択に応じて絞り込む（カスケード）
  function getBioRankOptions(rankIndex) {
    const rankKey = TAXONOMY.bioRanks[rankIndex].key;
    const pool = state.species.filter((sp) => {
      if (!matchesActiveKinds(sp)) return false;
      if (!matchesActiveHabitatPlaces(sp)) return false;
      if (!matchesActiveCategories(sp)) return false;
      if (!matchesActiveCommonCategories(sp)) return false;
      for (let i = 0; i < rankIndex; i++) {
        const upperKey = TAXONOMY.bioRanks[i].key;
        const upperVal = state.filters.bio[upperKey];
        if (upperVal !== 'all' && (sp.taxonomy?.[upperKey] || '') !== upperVal) {
          return false;
        }
      }
      return true;
    });
    const set = new Set();
    pool.forEach((sp) => {
      const val = sp.taxonomy?.[rankKey];
      if (val) set.add(val);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'ja'));
  }

  function pruneInvalidSubFilters() {
    if (!hasMarineKindSelected()) {
      state.filters.categories = [];
    }
    if (state.filters.commonCategories.length > 0) {
      const validSet = new Set();
      state.species.forEach((sp) => {
        if (matchesActiveKinds(sp) && matchesActiveCategories(sp) && sp.commonCategory) {
          validSet.add(sp.commonCategory.trim());
        }
      });
      if (hasMarineKindSelected()) {
        const cats = state.filters.categories;
        (TAXONOMY.marineCommonCategories || []).forEach((p) => {
          if (cats.length === 0 || cats.includes(p.group)) validSet.add(p.id);
        });
      }
      getSelectedTerrestrialKinds().forEach((k) => {
        ((TAXONOMY.terrestrialCommonCategories && TAXONOMY.terrestrialCommonCategories[k]) || []).forEach((p) => {
          validSet.add(p.id);
        });
      });
      state.filters.commonCategories = state.filters.commonCategories.filter((id) => validSet.has(id));
    }
    TAXONOMY.bioRanks.forEach((r, idx) => {
      const cur = state.filters.bio[r.key];
      if (cur !== 'all') {
        const validOpts = getBioRankOptions(idx);
        if (!validOpts.includes(cur)) state.filters.bio[r.key] = 'all';
      }
    });
  }

  function updateMainViewVisibility() {
    const view = ['zukan', 'notebook', 'map', 'awards', 'profile'].includes(state.activeMainView)
      ? state.activeMainView
      : 'map';
    const isMap = view === 'map';
    const isZukan = view === 'zukan';
    const isZukanList = view === 'zukan' && state.zukanSubView === 'list';

    document.body.classList.toggle('is-map-view', isMap);

    const zukanSearchEl = document.getElementById('zukan-search-section');
    const zukanListModal = document.getElementById('zukan-list-modal');
    const notebookEl = document.getElementById('notebook-section');
    const mapSection = document.getElementById('discovery-map-section');
    const awardsEl = document.getElementById('awards-section');
    const profileEl = document.getElementById('profile-section');
    const bulkBar = document.getElementById('bulk-edit-bar');
    const mapBody = document.getElementById('discovery-map-body');

    if (zukanSearchEl) zukanSearchEl.classList.toggle('hidden', !isZukan);
    if (zukanListModal) {
      zukanListModal.classList.toggle('hidden', !isZukanList);
      if (isZukanList) {
        document.body.style.overflow = 'hidden';
      } else {
        restoreBodyOverflowIfNoModal();
      }
    }
    if (notebookEl) notebookEl.classList.toggle('hidden', view !== 'notebook');
    if (mapSection) mapSection.classList.toggle('hidden', !isMap);
    if (awardsEl) awardsEl.classList.toggle('hidden', view !== 'awards');
    if (profileEl) profileEl.classList.toggle('hidden', view !== 'profile');

    if (isMap) {
      state.discoveryMap.collapsed = false;
      if (mapBody) mapBody.classList.remove('is-collapsed');
    }
    if (!isZukanList && bulkBar) {
      bulkBar.classList.add('hidden');
    }
  }

  function selectMainView(viewName, options = {}) {
    const validViews = ['zukan', 'notebook', 'map', 'awards', 'profile'];
    const target = validViews.includes(viewName) ? viewName : 'zukan';
    state.activeMainView = target;

    if (target === 'zukan') {
      if (options.subView === 'list' || options.subView === 'search') {
        state.zukanSubView = options.subView;
      } else {
        state.zukanSubView = 'search';
      }
    }
    if (target === 'profile' && options.profileTab) {
      switchMyPageTab(options.profileTab);
    }

    renderKindTabs();
    updateMainViewVisibility();

    if (target === 'map') {
      renderDiscoveryMap();
      setTimeout(() => state.discoveryMap.leafletMap?.invalidateSize(), 80);
    } else if (target === 'zukan') {
      if (state.zukanSubView === 'search') {
        renderFilterChips();
        scheduleChipStripCollapseSync();
      } else {
        renderSpeciesGrid();
        updateBulkEditBar();
      }
    } else if (target === 'notebook') {
      renderNotebookSection();
    } else if (target === 'awards') {
      renderAwardsSection();
    } else if (target === 'profile') {
      renderProfileSection();
    }
  }

  function selectKind(kindId) {
    state.activeMainView = 'zukan';
    state.zukanSubView = 'list';
    state.filters.kinds = kindId && kindId !== 'all' ? [kindId] : [];
    state.filters.habitatPlaces = [];
    state.filters.categories = [];
    state.filters.commonCategories = [];
    state.filters.tag = 'all';
    state.filters.bio = { kingdom: 'all', phylum: 'all', class: 'all', order: 'all', family: 'all', genus: 'all' };
    state.expandedChipGroups.kind = false;
    state.expandedChipGroups.habitat = false;
    state.expandedChipGroups.category = false;
    state.expandedChipGroups.commonCategory = false;
    state.expandedChipGroups.tag = false;
    renderAll();
  }

  function toggleKindFilter(kindId) {
    state.activeMainView = 'zukan';
    if (kindId === 'all') {
      state.filters.kinds = [];
      state.filters.habitatPlaces = [];
      state.filters.categories = [];
      state.filters.commonCategories = [];
      state.filters.tag = 'all';
      state.filters.bio = { kingdom: 'all', phylum: 'all', class: 'all', order: 'all', family: 'all', genus: 'all' };
      renderAll();
      return;
    }
    const cur = getSelectedKinds();
    if (cur.includes(kindId)) {
      state.filters.kinds = cur.filter((k) => k !== kindId);
    } else {
      state.filters.kinds = [...cur, kindId];
    }
    pruneInvalidSubFilters();
    renderAll();
  }

  function toggleHabitatFilter(habId) {
    if (habId === 'all') {
      state.filters.habitatPlaces = [];
      pruneInvalidSubFilters();
      renderAll();
      return;
    }
    const cur = Array.isArray(state.filters.habitatPlaces) ? state.filters.habitatPlaces : [];
    if (cur.includes(habId)) {
      state.filters.habitatPlaces = cur.filter((h) => h !== habId);
    } else {
      state.filters.habitatPlaces = [...cur, habId];
    }
    pruneInvalidSubFilters();
    renderAll();
  }

  function toggleCategoryFilter(catId) {
    if (catId === 'all') {
      state.filters.categories = [];
      pruneInvalidSubFilters();
      state.expandedChipGroups.commonCategory = false;
      renderAll();
      return;
    }
    const cur = Array.isArray(state.filters.categories) ? state.filters.categories : [];
    if (cur.includes(catId)) {
      state.filters.categories = cur.filter((c) => c !== catId);
    } else {
      state.filters.categories = [...cur, catId];
    }
    pruneInvalidSubFilters();
    renderAll();
  }

  function toggleCommonCategoryFilter(commonId) {
    if (commonId === 'all') {
      state.filters.commonCategories = [];
      renderAll();
      return;
    }
    const cur = Array.isArray(state.filters.commonCategories) ? state.filters.commonCategories : [];
    if (cur.includes(commonId)) {
      state.filters.commonCategories = cur.filter((c) => c !== commonId);
    } else {
      state.filters.commonCategories = [...cur, commonId];
    }
    renderAll();
  }

  function renderKindTabs() {
    const desktopContainer = document.getElementById('kind-tabs');
    const mobileNav = document.getElementById('mobile-bottom-nav');
    const activeView = ['zukan', 'notebook', 'map', 'awards', 'profile'].includes(state.activeMainView)
      ? state.activeMainView
      : 'map';

    const mainTabs = [
      {
        id: 'zukan',
        label: '図鑑',
        svg: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/></svg>`
      },
      {
        id: 'notebook',
        label: '探検手帳',
        svg: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`
      },
      {
        id: 'map',
        label: 'マップ',
        svg: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21"/><line x1="9" y1="3" x2="9" y2="18"/><line x1="15" y1="6" x2="15" y2="21"/></svg>`
      },
      {
        id: 'awards',
        label: '表彰',
        svg: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg>`
      },
      {
        id: 'profile',
        label: 'プロフィール',
        svg: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`
      }
    ];

    if (desktopContainer) {
      desktopContainer.innerHTML = mainTabs
        .map((t) => {
          const isActive = activeView === t.id;
          return `<button type="button" class="kind-tab ${isActive ? 'active' : ''}" role="tab" aria-selected="${isActive}" data-main-view="${t.id}">${t.svg}<span>${t.label}</span></button>`;
        })
        .join('');

      desktopContainer.querySelectorAll('[data-main-view]').forEach((tab) => {
        tab.addEventListener('click', () => selectMainView(tab.dataset.mainView));
      });
    }

    if (mobileNav) {
      mobileNav.innerHTML = mainTabs
        .map((t) => {
          const isActive = activeView === t.id;
          return `<button type="button" class="mobile-nav-btn ${isActive ? 'active' : ''}" aria-current="${isActive ? 'page' : 'false'}" data-mobile-view="${t.id}">${t.svg}<span>${t.label}</span></button>`;
        })
        .join('');

      mobileNav.querySelectorAll('[data-mobile-view]').forEach((btn) => {
        btn.addEventListener('click', () => {
          selectMainView(btn.dataset.mobileView);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        });
      });
    }
  }

  function renderBioFilters() {
    const grid = document.getElementById('bio-filter-grid');
    const toggleBtn = document.getElementById('bio-filter-toggle');
    const toggleLabel = document.getElementById('bio-filter-toggle-label');
    const toggleIcon = document.getElementById('bio-filter-toggle-icon');

    toggleIcon.innerHTML = ICONS.get('taxonomy');
    const activeCount = activeBioFilterCount();
    toggleBtn.classList.toggle('has-active', activeCount > 0);
    toggleBtn.setAttribute('aria-expanded', String(state.bioFilterOpen));
    toggleLabel.textContent = activeCount > 0
      ? t('bioFilterSelected', { n: activeCount })
      : t('bioFilterToggle');

    grid.classList.toggle('hidden', !state.bioFilterOpen);

    grid.innerHTML = TAXONOMY.bioRanks
      .map((rank, idx) => {
        const options = getBioRankOptions(idx);
        const current = state.filters.bio[rank.key];
        const rankLabel = I18N ? I18N.tRank(state.lang, rank.key) : rank.label;
        const optHtml = [
          `<option value="all">${escapeHtml(t('all'))}</option>`,
          ...options.map(
            (val) => `<option value="${escapeHtml(val)}" ${current === val ? 'selected' : ''}>${escapeHtml(val)}</option>`
          )
        ].join('');
        return `
          <div class="bio-rank-cell">
            <label class="bio-rank-label" for="bio-select-${rank.key}">${escapeHtml(rankLabel)}</label>
            <select id="bio-select-${rank.key}" class="bio-rank-select ${current !== 'all' ? 'selected' : ''}" data-bio-rank="${rank.key}" data-rank-idx="${idx}">
              ${optHtml}
            </select>
          </div>`;
      })
      .join('');

    grid.querySelectorAll('[data-bio-rank]').forEach((sel) => {
      sel.addEventListener('change', () => {
        const key = sel.dataset.bioRank;
        const idx = Number(sel.dataset.rankIdx);
        state.filters.bio[key] = sel.value;
        // 下位階級が現在の候補に存在しなければ自動リセット
        for (let i = idx + 1; i < TAXONOMY.bioRanks.length; i++) {
          const lowerKey = TAXONOMY.bioRanks[i].key;
          const validOpts = getBioRankOptions(i);
          if (state.filters.bio[lowerKey] !== 'all' && !validOpts.includes(state.filters.bio[lowerKey])) {
            state.filters.bio[lowerKey] = 'all';
          }
        }
        renderAll();
      });
    });
  }

  function renderStatusBadgeFilterChips() {
    const container = document.getElementById('status-badge-chips');
    if (!container) return;
    const selected = Array.isArray(state.filters.statusFlags) ? state.filters.statusFlags : [];
    const pool = state.species.filter(
      (sp) =>
        matchesActiveFavoriteFolder(sp) &&
        matchesActiveKinds(sp) &&
        matchesActiveHabitatPlaces(sp) &&
        matchesActiveCategories(sp) &&
        matchesActiveCommonCategories(sp) &&
        matchesActiveRarities(sp)
    );
    container.innerHTML = getStatusBadgeDefs().map((meta) => {
      const isActive = selected.includes(meta.id);
      const cnt = pool.filter((sp) => Array.isArray(sp.statusFlags) && sp.statusFlags.includes(meta.id)).length;
      const colCls = getBadgeColorClass(meta.color);
      return `<button type="button" class="chip is-status-dynamic ${colCls} ${isActive ? 'active' : ''}" data-status-filter="${escapeHtml(meta.id)}" aria-pressed="${isActive}"><span class="status-chip-icon ${colCls}">${getBadgeSvg(meta.icon)}</span><span>${escapeHtml(meta.label)}</span> <span class="chip-sub">${cnt}</span></button>`;
    }).join('');
    container.querySelectorAll('[data-status-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.statusFilter;
        if (!id) return;
        const cur = Array.isArray(state.filters.statusFlags) ? [...state.filters.statusFlags] : [];
        const idx = cur.indexOf(id);
        if (idx >= 0) cur.splice(idx, 1);
        else cur.push(id);
        state.filters.statusFlags = cur;
        renderAll();
      });
    });
  }

  function renderRarityFilterChips() {
    const container = document.getElementById('rarity-chips');
    if (!container) return;
    const selected = Array.isArray(state.filters.rarities) ? state.filters.rarities : [];
    const pool = state.species.filter(
      (sp) =>
        matchesActiveFavoriteFolder(sp) &&
        matchesActiveKinds(sp) &&
        matchesActiveHabitatPlaces(sp) &&
        matchesActiveCategories(sp) &&
        matchesActiveCommonCategories(sp) &&
        matchesActiveStatusFlags(sp)
    );
    container.innerHTML = [...RARITY_LEVELS]
      .reverse()
      .map((meta) => {
        const isActive = selected.includes(meta.level);
        const cnt = pool.filter((sp) => normalizeRarity(sp.rarity) === meta.level).length;
        return `<button type="button" class="chip is-rarity-chip ${isActive ? 'active' : ''}" data-rarity-filter="${meta.level}" aria-pressed="${isActive}"><span class="rarity-chip-stars">${'★'.repeat(meta.level)}</span><span>${escapeHtml(meta.label)}</span> <span class="chip-sub">${cnt}</span></button>`;
      })
      .join('');
    container.querySelectorAll('[data-rarity-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const lvl = Number.parseInt(btn.dataset.rarityFilter || '0', 10);
        if (!lvl) return;
        const cur = Array.isArray(state.filters.rarities) ? [...state.filters.rarities] : [];
        const idx = cur.indexOf(lvl);
        if (idx >= 0) cur.splice(idx, 1);
        else cur.push(lvl);
        state.filters.rarities = cur;
        renderAll();
      });
    });
  }

  function renderFilterChips() {
    renderKindTabs();
    renderFavoriteFolderChips();
    renderStatusBadgeFilterChips();
    renderRarityFilterChips();

    const kindContainer = document.getElementById('search-kind-chips');
    const habitatGroup = document.getElementById('habitat-place-group');
    const habitatContainer = document.getElementById('habitat-place-chips');
    const commonCatGroup = document.getElementById('marine-common-category-group');
    const commonCatContainer = document.getElementById('common-category-chips');
    const tagContainer = document.getElementById('tag-chips');

    const selectedKinds = getSelectedKinds();
    const selectedHabitats = Array.isArray(state.filters.habitatPlaces) ? state.filters.habitatPlaces : [];
    const selectedCommons = Array.isArray(state.filters.commonCategories) ? state.filters.commonCategories : [];
    const hasMarine = hasMarineKindSelected();
    const selectedTerrKinds = getSelectedTerrestrialKinds();
    const isMarineOnly = selectedKinds.length === 1 && selectedKinds[0] === 'marine';
    const isTerrOnly = !hasMarine;

    // 1. 種類（旧: 大分類 / 重複選択可：すべて / 水生生物 / 昆虫 / 植物 / 動物 / 鳥）
    if (kindContainer) {
      const kindButtons = [
        `<button type="button" class="chip ${selectedKinds.length === 0 ? 'active' : ''}" data-search-kind="all" aria-pressed="${selectedKinds.length === 0}">${escapeHtml(t('all'))} <span class="chip-sub">${state.species.length}</span></button>`,
        ...TAXONOMY.kinds.map((k) => {
          const isActive = selectedKinds.includes(k.id);
          const isLand = k.id !== 'marine';
          const activeCls = isActive ? (isLand ? 'active-land' : 'active') : '';
          const matching = state.species.filter((sp) => matchesKind(sp, k.id));
          const cnt = matching.length;
          const label = I18N ? I18N.tKind(state.lang, k.id) : k.label;
          const thumb = resolveCategoryThumbnail(makeKindThumbKey(k.id), matching);
          const leadHtml = thumb.src
            ? `<span class="chip-thumb"><img src="${escapeHtml(thumb.src)}" alt="" loading="lazy" /></span>`
            : ICONS.get(k.icon);
          return `<button type="button" class="chip ${thumb.src ? 'chip-with-thumb' : ''} ${activeCls}" data-search-kind="${escapeHtml(k.id)}" aria-pressed="${isActive}">${leadHtml}<span>${escapeHtml(label)}</span> <span class="chip-sub">${cnt}</span></button>`;
        })
      ];
      kindContainer.innerHTML = kindButtons.join('');
      kindContainer.querySelectorAll('[data-search-kind]').forEach((btn) => {
        btn.addEventListener('click', () => {
          toggleKindFilter(btn.dataset.searchKind);
        });
      });
    }

    // 2. 生息場所（複数登録・複数選択絞り込み可）
    if (habitatGroup && habitatContainer) {
      const kindPool = state.species.filter((sp) => matchesActiveKinds(sp));
      const habPoolMap = new Map();
      kindPool.forEach((sp) => {
        (Array.isArray(sp.habitatPlaces) ? sp.habitatPlaces : []).forEach((h) => {
          const clean = String(h || '').trim();
          if (!clean) return;
          if (!habPoolMap.has(clean)) habPoolMap.set(clean, []);
          habPoolMap.get(clean).push(sp);
        });
      });

      const presetHabitats = TAXONOMY.habitatPlaces || [];
      const presetOrder = presetHabitats.map((p) => p.id);
      const habSet = new Set([...presetOrder, ...habPoolMap.keys(), ...selectedHabitats]);
      const orderedHabitats = Array.from(habSet).sort((a, b) => {
        const ia = presetOrder.indexOf(a);
        const ib = presetOrder.indexOf(b);
        if (ia !== -1 && ib !== -1) return ia - ib;
        if (ia !== -1) return -1;
        if (ib !== -1) return 1;
        return a.localeCompare(b, 'ja');
      });

      const showHabitatGroup = orderedHabitats.length > 0 || state.adminMode;
      habitatGroup.classList.toggle('hidden', !showHabitatGroup);
      if (showHabitatGroup) {
        const allActiveCls = isTerrOnly ? 'active-land' : 'active';
        const habButtons = [
          `<button type="button" class="chip ${selectedHabitats.length === 0 ? allActiveCls : ''}" data-habitat="all" aria-pressed="${selectedHabitats.length === 0}">${escapeHtml(t('all'))}</button>`,
          ...orderedHabitats.map((habId) => {
            const isActive = selectedHabitats.includes(habId);
            const meta = presetHabitats.find((p) => p.id === habId);
            const matching = habPoolMap.get(habId) || [];
            const cnt = matching.length;
            const thumb = resolveCategoryThumbnail(makeHabitatThumbKey(habId), matching);
            const leadHtml = thumb.src
              ? `<span class="chip-thumb"><img src="${escapeHtml(thumb.src)}" alt="" loading="lazy" /></span>`
              : ICONS.get('habitat');
            return `<button type="button" class="chip ${thumb.src ? 'chip-with-thumb' : ''} ${isActive ? allActiveCls : ''} ${cnt === 0 ? 'is-empty' : ''}" data-habitat="${escapeHtml(habId)}" aria-pressed="${isActive}" title="${escapeHtml(meta?.hint || habId)}">${leadHtml}<span>${escapeHtml(habId)}</span> <span class="chip-sub">${cnt}</span></button>`;
          })
        ];
        habitatContainer.innerHTML = habButtons.join('');
        habitatContainer.querySelectorAll('[data-habitat]').forEach((btn) => {
          btn.addEventListener('click', () => {
            toggleHabitatFilter(btn.dataset.habitat);
          });
        });
      }
    }

    // 3. 形（旧: 小分類 & 陸生の中分類を移行 / 重複選択可）
    if (commonCatGroup && commonCatContainer) {
      const headingEl = document.getElementById('common-category-heading');
      if (headingEl) {
        if (state.lang === 'ja') {
          if (isMarineOnly) {
            headingEl.textContent = '形（水生生物）';
          } else if (isTerrOnly && selectedTerrKinds.length > 0) {
            headingEl.textContent = `形（${selectedTerrKinds.join('・')}）`;
          } else {
            headingEl.textContent = '形';
          }
        } else {
          headingEl.textContent = t('marineCommonHeading');
        }
      }

      const pool = state.species.filter((sp) => {
        if (!matchesActiveKinds(sp)) return false;
        if (!matchesActiveHabitatPlaces(sp)) return false;
        return Boolean(sp.commonCategory);
      });
      const commonPoolMap = new Map();
      pool.forEach((sp) => {
        const key = sp.commonCategory.trim();
        if (!key) return;
        if (!commonPoolMap.has(key)) commonPoolMap.set(key, []);
        commonPoolMap.get(key).push(sp);
      });

      const allPresetMeta = [
        ...(TAXONOMY.marineCommonCategories || []),
        ...Object.values(TAXONOMY.terrestrialCommonCategories || {}).flat()
      ];

      // 陸生「形」ID -> 所属種類の逆引きマップ（サムネイル・色分け用）
      const terrGroupKindMap = new Map();
      Object.entries(TAXONOMY.terrestrialCommonCategories || {}).forEach(([kId, arr]) => {
        (arr || []).forEach((p) => {
          if (!terrGroupKindMap.has(p.id)) terrGroupKindMap.set(p.id, kId);
        });
      });
      pool.forEach((sp) => {
        if (sp.realm === 'terrestrial' && sp.commonCategory && !terrGroupKindMap.has(sp.commonCategory.trim())) {
          terrGroupKindMap.set(sp.commonCategory.trim(), sp.category);
        }
      });

      const allTerrKindIds = (TAXONOMY.kinds || []).filter((k) => k.id !== 'marine').map((k) => k.id);
      const basePresets = [];
      const activeTerrKindsForPresets =
        selectedKinds.length === 0 ? allTerrKindIds : selectedTerrKinds;
      if (selectedKinds.length === 0 || (hasMarine && selectedKinds.includes('marine'))) {
        (TAXONOMY.marineCommonCategories || []).forEach((p) => basePresets.push(p));
      }
      if (activeTerrKindsForPresets.length > 0) {
        activeTerrKindsForPresets.forEach((kId) => {
          ((TAXONOMY.terrestrialCommonCategories && TAXONOMY.terrestrialCommonCategories[kId]) || []).forEach((p) =>
            basePresets.push(p)
          );
        });
      }

      const keySet = new Set([...basePresets.map((p) => p.id), ...commonPoolMap.keys()]);
      selectedCommons.forEach((id) => keySet.add(id));

      const presetOrder = [
        ...(TAXONOMY.marineCommonCategories || []).map((p) => p.id),
        ...activeTerrKindsForPresets.flatMap((kId) =>
          ((TAXONOMY.terrestrialCommonCategories && TAXONOMY.terrestrialCommonCategories[kId]) || []).map((p) => p.id)
        )
      ];

      const orderedKeys = Array.from(keySet).sort((a, b) => {
        const ia = presetOrder.indexOf(a);
        const ib = presetOrder.indexOf(b);
        if (ia !== -1 && ib !== -1) return ia - ib;
        if (ia !== -1) return -1;
        if (ib !== -1) return 1;
        return a.localeCompare(b, 'ja');
      });

      const showCommonGroup = orderedKeys.length > 0 || state.adminMode;
      commonCatGroup.classList.toggle('hidden', !showCommonGroup);
      if (showCommonGroup) {
        const allActiveCls = isTerrOnly ? 'active-land' : 'active';
        const commonButtons = [
          `<button type="button" class="chip ${selectedCommons.length === 0 ? allActiveCls : ''}" data-common-cat="all" aria-pressed="${selectedCommons.length === 0}">${escapeHtml(t('all'))}</button>`,
          ...orderedKeys.map((key) => {
            const isActive = selectedCommons.includes(key);
            const meta = allPresetMeta.find((p) => p.id === key);
            const matching = commonPoolMap.get(key) || [];
            const cnt = matching.length;
            const commonLabel = I18N ? I18N.tCommonCategory(state.lang, key) : key;
            const terrOwnerKind = terrGroupKindMap.get(key) || '';
            const isItemLand = Boolean(terrOwnerKind) && (!hasMarine || !matching.some((sp) => sp.realm === 'marine'));
            const itemActiveCls = isItemLand ? 'active-land' : 'active';
            const thumbKey = isItemLand
              ? makeTerrestrialGroupThumbKey(terrOwnerKind, key)
              : makeMarineCommonThumbKey(key);
            const thumb = resolveCategoryThumbnail(thumbKey, matching);
            const leadHtml = thumb.src
              ? `<span class="chip-thumb"><img src="${escapeHtml(thumb.src)}" alt="" loading="lazy" /></span>`
              : '';
            return `<button type="button" class="chip ${thumb.src ? 'chip-with-thumb' : ''} ${isActive ? itemActiveCls : ''} ${cnt === 0 ? 'is-empty' : ''}" data-common-cat="${escapeHtml(key)}" aria-pressed="${isActive}" title="${escapeHtml(meta?.hint || key)}">${leadHtml}<span>${escapeHtml(commonLabel)}</span> <span class="chip-sub">${cnt}</span></button>`;
          })
        ];
        commonCatContainer.innerHTML = commonButtons.join('');
        commonCatContainer.querySelectorAll('[data-common-cat]').forEach((btn) => {
          btn.addEventListener('click', () => {
            toggleCommonCategoryFilter(btn.dataset.commonCat);
          });
        });
      }
    }

    renderBioFilters();

    // 4. Tags (現在選択中の種類に属する生き物のタグのみ表示)
    const allTags = getAllTags(selectedKinds);
    const tagActiveCls = isTerrOnly ? 'active-land' : 'active';
    const tagButtons = [
      `<button type="button" class="chip ${state.filters.tag === 'all' ? tagActiveCls : ''}" data-tag="all">${escapeHtml(t('all'))}</button>`,
      ...allTags.map(({ tag, count }) => {
        const isActive = state.filters.tag === tag;
        return `<button type="button" class="chip ${isActive ? tagActiveCls : ''}" data-tag="${escapeHtml(tag)}">#${escapeHtml(tag)} <span class="chip-sub">${count}</span></button>`;
      })
    ];
    tagContainer.innerHTML = tagButtons.join('');
    tagContainer.querySelectorAll('[data-tag]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.filters.tag = state.filters.tag === btn.dataset.tag ? 'all' : btn.dataset.tag;
        renderAll();
      });
    });

    scheduleChipStripCollapseSync();
  }

  function syncChipStripCollapse(stripId, btnId, groupKey, maxRows = 3) {
    const strip = document.getElementById(stripId);
    const btn = document.getElementById(btnId);
    if (!strip || !btn) return;

    const groupEl = strip.closest('.filter-group');
    if (groupEl && groupEl.classList.contains('hidden')) {
      btn.classList.add('hidden');
      strip.classList.remove('is-collapsed');
      strip.style.maxHeight = '';
      return;
    }

    // Temporarily uncollapse to measure exact visual rows
    strip.classList.remove('is-collapsed');
    strip.style.maxHeight = '';

    const chips = Array.from(strip.children).filter((el) => el.offsetParent !== null || el.getBoundingClientRect().height > 0);
    if (chips.length === 0) {
      btn.classList.add('hidden');
      return;
    }

    const stripRect = strip.getBoundingClientRect();
    if (stripRect.width <= 0) {
      return;
    }

    // Group chips into visual rows based on their top coordinate (±4px tolerance)
    const rows = [];
    chips.forEach((chip) => {
      const rect = chip.getBoundingClientRect();
      const relTop = rect.top - stripRect.top;
      const relBottom = rect.bottom - stripRect.top;
      let targetRow = rows.find((r) => Math.abs(r.top - relTop) <= 4);
      if (!targetRow) {
        targetRow = { top: relTop, bottom: relBottom };
        rows.push(targetRow);
      } else {
        targetRow.bottom = Math.max(targetRow.bottom, relBottom);
      }
    });
    rows.sort((a, b) => a.top - b.top);

    if (rows.length <= maxRows) {
      btn.classList.add('hidden');
      strip.classList.remove('is-collapsed');
      strip.style.maxHeight = '';
      return;
    }

    const isExpanded = Boolean(state.expandedChipGroups[groupKey]);
    btn.classList.remove('hidden');
    btn.setAttribute('aria-expanded', String(isExpanded));
    if (isExpanded) {
      strip.classList.remove('is-collapsed');
      strip.style.maxHeight = '';
    } else {
      const exactLimitPx = Math.ceil(rows[maxRows - 1].bottom) + 2;
      strip.style.maxHeight = `${exactLimitPx}px`;
      strip.classList.add('is-collapsed');
    }
  }

  function syncAllChipStripCollapses() {
    syncChipStripCollapse('search-kind-chips', 'expand-kind-chips-btn', 'kind', 3);
    syncChipStripCollapse('habitat-place-chips', 'expand-habitat-chips-btn', 'habitat', 3);
    syncChipStripCollapse('common-category-chips', 'expand-common-category-chips-btn', 'commonCategory', 3);
    syncChipStripCollapse('tag-chips', 'expand-tag-chips-btn', 'tag', 3);
  }

  function scheduleChipStripCollapseSync() {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => syncAllChipStripCollapses());
    } else {
      syncAllChipStripCollapses();
    }
  }

  function renderActiveFilterChips() {
    const box = document.getElementById('active-filter-chips');
    if (!box) return;

    const chips = [];
    const selectedKinds = getSelectedKinds();
    const kindList = Array.isArray(TAXONOMY.kinds) && TAXONOMY.kinds.length > 0 ? TAXONOMY.kinds : DEFAULT_KINDS;
    const getKindLabel = (id) => {
      const found = kindList.find((k) => k.id === id);
      return found ? found.label : id;
    };

    if (selectedKinds.length === 0) {
      chips.push({ label: 'すべて', removable: false });
    } else if (selectedKinds.length === 1) {
      chips.push({ label: getKindLabel(selectedKinds[0]), removable: false });
    } else {
      selectedKinds.forEach((k) => {
        chips.push({ label: getKindLabel(k), removable: true, type: 'kind', value: k });
      });
    }

    const q = (state.filters.search || '').trim();
    if (q) {
      chips.push({ label: `🔍 ${q}`, removable: true, type: 'search', value: q });
    }

    if (state.userAuth.user && state.filters.favoriteFolderId) {
      const favLabel =
        state.filters.favoriteFolderId === '__all__'
          ? 'すべてのお気に入り'
          : (state.userAuth.folders || []).find((f) => f.id === state.filters.favoriteFolderId)?.name || 'お気に入り';
      chips.push({ label: `♥ ${favLabel}`, removable: true, type: 'favoriteFolder', value: state.filters.favoriteFolderId, extraCls: 'is-fav-chip' });
    }

    (state.filters.commonCategories || []).forEach((cc) => {
      chips.push({ label: `形: ${cc}`, removable: true, type: 'commonCategory', value: cc });
    });

    (state.filters.habitatPlaces || []).forEach((hab) => {
      chips.push({ label: `生息場所: ${hab}`, removable: true, type: 'habitat', value: hab });
    });

    (state.filters.categories || []).forEach((cat) => {
      chips.push({ label: `分類: ${cat}`, removable: true, type: 'category', value: cat });
    });

    (state.filters.statusFlags || []).forEach((st) => {
      const meta = getStatusBadgeById(st);
      const colCls = meta ? getBadgeColorClass(meta.color) : 'badge-col-red';
      chips.push({ label: meta ? meta.label : st, removable: true, type: 'statusFlag', value: st, extraCls: `is-status-chip ${colCls}` });
    });

    (state.filters.rarities || []).forEach((r) => {
      const meta = getRarityMeta(r);
      const lbl = meta ? `★${r} ${meta.label}` : `レア度${r}`;
      chips.push({ label: lbl, removable: true, type: 'rarity', value: String(r), extraCls: 'is-rarity-chip' });
    });

    (TAXONOMY.bioRanks || []).forEach((r) => {
      const val = state.filters.bio?.[r.key];
      if (val && val !== 'all') {
        const rankLabel = I18N ? I18N.tRank(state.lang, r.key) : r.label;
        chips.push({ label: `${rankLabel}: ${val}`, removable: true, type: 'bio', value: r.key });
      }
    });

    if (state.filters.tag && state.filters.tag !== 'all') {
      chips.push({ label: `#${state.filters.tag}`, removable: true, type: 'tag', value: state.filters.tag });
    }

    box.classList.toggle('hidden', chips.length === 0);
    box.innerHTML = chips
      .map((chip) => {
        const cls = chip.extraCls ? ` ${chip.extraCls}` : '';
        if (chip.removable) {
          return `<button type="button" class="active-filter-chip is-removable${cls}" data-clear-filter="${escapeHtml(chip.type)}" data-clear-val="${escapeHtml(chip.value)}" title="「${escapeHtml(chip.label)}」の絞り込みを解除"><span class="active-filter-chip-label">${escapeHtml(chip.label)}</span><span class="active-filter-chip-x" aria-hidden="true">×</span></button>`;
        }
        return `<span class="active-filter-chip${cls}"><span class="active-filter-chip-label">${escapeHtml(chip.label)}</span></span>`;
      })
      .join('');

    box.querySelectorAll('[data-clear-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const type = btn.dataset.clearFilter;
        const val = btn.dataset.clearVal || '';
        if (type === 'search') {
          state.filters.search = '';
          const inp = document.getElementById('search-input');
          if (inp) inp.value = '';
          document.getElementById('search-clear')?.classList.add('hidden');
        } else if (type === 'favoriteFolder') {
          state.filters.favoriteFolderId = '';
          applyUserAuthUI();
        } else if (type === 'kind') {
          state.filters.kinds = getSelectedKinds().filter((k) => k !== val);
        } else if (type === 'commonCategory') {
          state.filters.commonCategories = (state.filters.commonCategories || []).filter((c) => c !== val);
        } else if (type === 'habitat') {
          state.filters.habitatPlaces = (state.filters.habitatPlaces || []).filter((h) => h !== val);
        } else if (type === 'category') {
          state.filters.categories = (state.filters.categories || []).filter((c) => c !== val);
        } else if (type === 'statusFlag') {
          state.filters.statusFlags = (state.filters.statusFlags || []).filter((s) => s !== val);
        } else if (type === 'rarity') {
          const num = Number.parseInt(val, 10);
          state.filters.rarities = (state.filters.rarities || []).filter((r) => r !== num);
        } else if (type === 'bio' && val) {
          state.filters.bio[val] = 'all';
        } else if (type === 'tag') {
          state.filters.tag = 'all';
        }
        renderAll();
      });
    });
  }

  function renderSpeciesGrid() {
    const grid = document.getElementById('species-grid');
    const countEl = document.getElementById('results-count');
    const resetBtn = document.getElementById('reset-filters-btn');
    const drawerCountEl = document.getElementById('search-drawer-count');
    const drawerResetBtn = document.getElementById('search-drawer-reset-btn');
    const filterDot = document.getElementById('search-filter-dot');
    const list = getFilteredSpecies();
    const kindTotal = state.species.filter((sp) => matchesActiveKinds(sp)).length;

    const hasSearchDrawerFilters =
      state.filters.search.trim() !== '' ||
      Boolean(state.userAuth.user && state.filters.favoriteFolderId) ||
      state.filters.habitatPlaces.length > 0 ||
      state.filters.categories.length > 0 ||
      state.filters.commonCategories.length > 0 ||
      (state.filters.statusFlags || []).length > 0 ||
      (state.filters.rarities || []).length > 0 ||
      state.filters.tag !== 'all' ||
      activeBioFilterCount() > 0;

    const hasActiveFilters = hasSearchDrawerFilters;

    resetBtn?.classList.toggle('hidden', !hasActiveFilters);
    drawerResetBtn?.classList.toggle('hidden', !hasActiveFilters);
    filterDot?.classList.toggle('hidden', !hasSearchDrawerFilters);
    countEl.innerHTML = t('resultsSummary', { total: kindTotal, shown: list.length });
    renderActiveFilterChips();
    if (drawerCountEl) {
      drawerCountEl.innerHTML = t('drawerMatches', { shown: list.length });
    }

    if (list.length === 0) {
      if (state.initialLoading && state.species.length === 0) {
        grid.innerHTML = `
          <div class="empty-state" style="grid-column: 1 / -1;">
            <p style="margin:0;font-weight:700;color:var(--text-primary);">最新データを読み込み中...</p>
          </div>
        `;
        updateBulkEditBar();
        return;
      }
      grid.innerHTML = `
        <div class="empty-state" style="grid-column: 1 / -1;">
          <p style="margin:0 0 10px;font-weight:700;color:var(--text-primary);">${escapeHtml(t('emptyTitle'))}</p>
          <p style="margin:0 0 16px;font-size:0.86rem;">${escapeHtml(t('emptyDesc'))}</p>
          <button type="button" class="btn btn-primary btn-sm" id="empty-reset-btn">${escapeHtml(t('emptyReset'))}</button>
        </div>
      `;
      document.getElementById('empty-reset-btn')?.addEventListener('click', resetFilters);
      updateBulkEditBar();
      return;
    }

    const bulkSelectActive = Boolean(state.adminMode && state.bulkEdit.selectMode);
    const favIdSet = state.userAuth.user ? getAllFavoritedSpeciesIdSet() : null;
    const isLoggedIn = Boolean(state.userAuth.user);

    const renderCardHtml = (sp) => {
      const thumb = getThumbnailMedia(sp);
      const imgSrc = thumb.type === 'image' ? thumb.src : './assets/icons/icon.svg';
      const localized = getLocalizedName(sp);
      const nameCls = localized.isScientific ? 'card-name is-scientific' : 'card-name';
      const isSelected = bulkSelectActive && state.bulkEdit.selectedIds.has(sp.id);
      const selectCls = bulkSelectActive
        ? `is-bulk-selectable ${isSelected ? 'is-bulk-selected' : ''}`
        : '';
      const selectBadge = bulkSelectActive
        ? `<span class="card-select-badge" aria-hidden="true">${isSelected ? '✓' : ''}</span>`
        : '';
      const favBadge =
        favIdSet && favIdSet.has(sp.id)
          ? `<span class="card-fav-badge" aria-label="お気に入り登録済" title="お気に入り登録済"><svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg></span>`
          : '';
      const statusBadgesHtml = renderCardStatusBadgesHtml(sp);
      const rarityBadgeHtml = renderCardRarityBadgeHtml(sp);
      const likeCount = getSpeciesLikeCount(sp.id);
      const isLiked = isLoggedIn && isSpeciesLikedByMe(sp.id);
      const likeBtnHtml =
        !bulkSelectActive && (isLoggedIn || likeCount > 0)
          ? `<button type="button" class="card-like-btn ${isLiked ? 'is-liked' : ''} ${!isLoggedIn ? 'is-guest-count' : ''}" data-like-species="${escapeHtml(sp.id)}" aria-pressed="${isLiked}" aria-label="${escapeHtml(localized.displayName)}にいいね${likeCount > 0 ? `（${likeCount}件）` : ''}" title="${isLoggedIn ? (isLiked ? 'いいねを解除' : 'いいね') : 'ログインしていいねする'}"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/></svg>${likeCount > 0 ? `<span class="card-like-num">${likeCount}</span>` : ''}</button>`
          : '';

      return `
        <article class="species-card species-card-minimal ${selectCls}" tabindex="0" role="${bulkSelectActive ? 'checkbox' : 'button'}" ${bulkSelectActive ? `aria-checked="${isSelected}"` : ''} data-species-id="${escapeHtml(sp.id)}" aria-label="${escapeHtml(localized.displayName)}">
          ${selectBadge}
          ${favBadge}
          <div class="card-media">
            <img src="${escapeHtml(imgSrc)}" alt="${escapeHtml(localized.displayName)}" loading="lazy" />
            ${statusBadgesHtml}
            ${rarityBadgeHtml}
            ${likeBtnHtml}
          </div>
          <div class="card-body">
            <h2 class="${nameCls}">${escapeHtml(localized.displayName)}</h2>
          </div>
        </article>
      `;
    };

    const activeSort = state.sortBy || 'category';
    if (activeSort === 'updated-desc' || activeSort === 'likes-desc' || activeSort === 'rarity-desc') {
      grid.innerHTML = list.map(renderCardHtml).join('');
    } else {
      const sections = [];
      list.forEach((sp) => {
        const grp = getSpeciesDividerGroup(sp);
        const key = grp ? grp.key : 'all';
        const last = sections[sections.length - 1];
        if (last && last.key === key) {
          last.items.push(sp);
        } else {
          sections.push({
            key,
            label: grp ? grp.label : '',
            isLand: grp ? grp.isLand : false,
            items: [sp]
          });
        }
      });

      const sortKeyScope = `${getSelectedKinds().join(',') || 'all'}::${state.sortBy || 'category'}`;
      grid.innerHTML = sections
        .map((sec, secIdx) => {
          const collapseKey = `${sortKeyScope}::${sec.key}`;
          const isCollapsed = Boolean(sec.label && state.collapsedGridSections.has(collapseKey));
          const allSecSelected =
            bulkSelectActive &&
            sec.items.length > 0 &&
            sec.items.every((it) => state.bulkEdit.selectedIds.has(it.id));
          const secSelectBtnHtml = bulkSelectActive
            ? `<button type="button" class="grid-section-select-btn ${allSecSelected ? 'is-all-selected' : ''}" data-section-select-idx="${secIdx}">${allSecSelected ? '解除' : '全選択'}</button>`
            : '';
          const dividerHtml = sec.label
            ? `<div class="grid-section-divider ${sec.isLand ? 'is-land' : ''} ${isCollapsed ? 'is-collapsed' : ''}" role="separator" aria-label="${escapeHtml(sec.label)}">
                <span class="grid-section-label">${escapeHtml(sec.label)}</span>
                <span class="grid-section-line" aria-hidden="true"></span>
                <span class="grid-section-count">${sec.items.length}</span>
                ${secSelectBtnHtml}
                <button type="button" class="grid-section-toggle" data-section-toggle="${escapeHtml(collapseKey)}" aria-expanded="${!isCollapsed}" aria-label="${escapeHtml(sec.label)}を${isCollapsed ? '展開' : '折りたたむ'}" title="${isCollapsed ? '展開する' : '折りたたむ'}">
                  <svg class="grid-section-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
                </button>
              </div>`
            : '';
          return dividerHtml + (isCollapsed ? '' : sec.items.map(renderCardHtml).join(''));
        })
        .join('');

      grid.querySelectorAll('[data-section-toggle]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const key = btn.dataset.sectionToggle;
          if (!key) return;
          if (state.collapsedGridSections.has(key)) {
            state.collapsedGridSections.delete(key);
          } else {
            state.collapsedGridSections.add(key);
          }
          renderSpeciesGrid();
        });
      });

      if (bulkSelectActive) {
        grid.querySelectorAll('[data-section-select-idx]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const idx = Number.parseInt(btn.dataset.sectionSelectIdx, 10);
            const sec = Number.isFinite(idx) ? sections[idx] : null;
            if (!sec) return;
            const allSelected = sec.items.every((it) => state.bulkEdit.selectedIds.has(it.id));
            sec.items.forEach((it) => {
              if (allSelected) state.bulkEdit.selectedIds.delete(it.id);
              else state.bulkEdit.selectedIds.add(it.id);
            });
            renderSpeciesGrid();
          });
        });
      }
    }

    grid.querySelectorAll('[data-like-species]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        const sid = btn.dataset.likeSpecies;
        if (sid) toggleSpeciesLike(sid);
      });
    });

    grid.querySelectorAll('[data-species-id]').forEach((card) => {
      const handleCardAction = (e) => {
        if (e && e.target && e.target.closest && e.target.closest('[data-like-species]')) return;
        if (Date.now() < state.justPinchedUntil) return;
        const id = card.dataset.speciesId;
        if (bulkSelectActive) {
          const nextSelected = !state.bulkEdit.selectedIds.has(id);
          if (nextSelected) state.bulkEdit.selectedIds.add(id);
          else state.bulkEdit.selectedIds.delete(id);
          card.classList.toggle('is-bulk-selected', nextSelected);
          card.setAttribute('aria-checked', String(nextSelected));
          const badge = card.querySelector('.card-select-badge');
          if (badge) badge.textContent = nextSelected ? '✓' : '';
          updateBulkEditBar();
          return;
        }
        openDetailModal(id);
      };
      card.addEventListener('click', handleCardAction);
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          if (e.target && e.target.closest && e.target.closest('[data-like-species]')) return;
          e.preventDefault();
          handleCardAction(e);
        }
      });
    });

    updateBulkEditBar();
  }

  function renderAll() {
    renderFilterChips();
    renderSpeciesGrid();
    updateMainViewVisibility();
    if (state.activeMainView === 'map') {
      renderDiscoveryMap();
    } else if (state.activeMainView === 'awards') {
      renderAwardsSection();
    } else if (state.activeMainView === 'notebook') {
      renderNotebookSection();
    } else if (state.activeMainView === 'profile') {
      renderProfileSection();
    } else {
      renderDiscovererRanking();
    }
    applyRubyToPage();
  }

  function resetFilters() {
    const keepKinds = getSelectedKinds();
    state.filters = {
      search: '',
      kinds: keepKinds.length > 0 ? [...keepKinds] : [],
      favoriteFolderId: '',
      habitatPlaces: [],
      categories: [],
      commonCategories: [],
      statusFlags: [],
      rarities: [],
      tag: 'all',
      bio: { kingdom: 'all', phylum: 'all', class: 'all', order: 'all', family: 'all', genus: 'all' }
    };
    const input = document.getElementById('search-input');
    input.value = '';
    document.getElementById('search-clear').classList.add('hidden');
    applyUserAuthUI();
    renderAll();
  }

  // =========================================================================
  // Detail Modal (Multi-Media + Thumbnail Picker + 6-Stage Taxonomy + TTS Foreign Names)
  // =========================================================================
  function getDetailNavList() {
    const filtered = getFilteredSpecies();
    if (filtered.length > 0 && (!state.activeSpeciesId || filtered.some((s) => s.id === state.activeSpeciesId))) {
      return filtered;
    }
    return state.species;
  }

  function triggerFlickSlideAnimation(el, delta) {
    if (!el || !delta) return;
    el.classList.remove('flick-slide-from-right', 'flick-slide-from-left');
    void el.offsetWidth;
    el.classList.add(delta > 0 ? 'flick-slide-from-right' : 'flick-slide-from-left');
  }

  function updateDetailNavBar() {
    const bar = document.getElementById('detail-nav-bar');
    if (!bar) return;
    const list = getDetailNavList();
    const idx = list.findIndex((s) => s.id === state.activeSpeciesId);
    if (list.length <= 1 || idx < 0) {
      bar.classList.add('hidden');
      return;
    }
    bar.classList.remove('hidden');
    const prevSp = list[(idx - 1 + list.length) % list.length];
    const nextSp = list[(idx + 1) % list.length];
    const prevLabelEl = document.getElementById('detail-prev-label');
    const nextLabelEl = document.getElementById('detail-next-label');
    const counterEl = document.getElementById('detail-nav-counter');
    const prevName = prevSp ? getLocalizedName(prevSp).displayName || prevSp.name : '前へ';
    const nextName = nextSp ? getLocalizedName(nextSp).displayName || nextSp.name : '次へ';
    if (prevLabelEl) prevLabelEl.textContent = prevName;
    if (nextLabelEl) nextLabelEl.textContent = nextName;
    if (counterEl) counterEl.textContent = `${idx + 1} / ${list.length}`;
  }

  function stepDetailSpecies(delta) {
    const modalEl = document.getElementById('detail-modal');
    if (!modalEl || modalEl.classList.contains('hidden')) return;
    const list = getDetailNavList();
    if (list.length <= 1) return;
    const idx = list.findIndex((s) => s.id === state.activeSpeciesId);
    if (idx < 0) return;
    const nextIdx = (idx + delta + list.length) % list.length;
    const nextSp = list[nextIdx];
    if (!nextSp || nextSp.id === state.activeSpeciesId) return;
    SERVICES.stopTts();
    openDetailModal(nextSp.id, { slideDelta: delta });
  }

  function openDetailModal(speciesId, options = {}) {
    const sp = state.species.find((s) => s.id === speciesId);
    if (!sp) return;
    if (state.activeSpeciesId !== sp.id) {
      state.commentDraft = { locationName: '', lat: null, lng: null, mapUrl: '', media: [] };
    }
    state.activeSpeciesId = sp.id;
    // Start on thumbnail media item
    const thumbIdx = (sp.media || []).findIndex((m) => m.type === 'image' && m.isThumbnail);
    state.activeMediaIndex = thumbIdx >= 0 ? thumbIdx : 0;
    renderDetailModal(sp);
    updateDetailLikeButton(sp);
    updateDetailFavButton(sp);
    const modalEl = document.getElementById('detail-modal');
    const bodyEl = document.getElementById('detail-modal-body');
    const panelEl = modalEl?.querySelector('.modal-panel');
    modalEl?.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    const resetTop = () => {
      if (bodyEl) bodyEl.scrollTop = 0;
      if (panelEl) panelEl.scrollTop = 0;
    };
    resetTop();
    requestAnimationFrame(resetTop);
    if (options.slideDelta) {
      triggerFlickSlideAnimation(bodyEl, options.slideDelta);
    }
  }

  function closeDetailModal() {
    SERVICES.stopTts();
    document.getElementById('detail-modal').classList.add('hidden');
    restoreBodyOverflowIfNoModal();
    state.activeSpeciesId = null;
  }

  function renderDetailModal(sp) {
    const body = document.getElementById('detail-modal-body');
    const titleEl = document.getElementById('detail-modal-title');
    titleEl.textContent = sp.name;
    updateDetailNavBar();

    const mediaList = sp.media && sp.media.length > 0
      ? sp.media
      : [{ id: 'fallback', type: 'image', src: './assets/icons/icon.svg', caption: '画像未登録', isThumbnail: true, storageProvider: 'local' }];
    const safeIdx = Math.min(state.activeMediaIndex, mediaList.length - 1);
    const activeMedia = mediaList[safeIdx];

    let stageHtml = '';
    if (activeMedia.type === 'video') {
      const embed = parseVideoEmbed(activeMedia.src);
      if (embed && embed.kind === 'iframe') {
        stageHtml = `<iframe src="${escapeHtml(embed.src)}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen title="${escapeHtml(activeMedia.caption || sp.name)}"></iframe>`;
      } else {
        stageHtml = `<video controls playsinline src="${escapeHtml(activeMedia.src)}"></video>`;
      }
    } else {
      const canZoom = activeMedia.id !== 'fallback';
      stageHtml = canZoom
        ? `<div class="detail-stage-zoomable" data-lightbox-open role="button" tabindex="0" aria-label="写真を拡大表示" title="タップで拡大">
            <img src="${escapeHtml(activeMedia.src)}" alt="${escapeHtml(activeMedia.caption || sp.name)}" />
            <span class="detail-zoom-hint" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="11" cy="11" r="7"/>
                <path d="m21 21-4.35-4.35"/>
                <path d="M11 8v6M8 11h6"/>
              </svg>
            </span>
          </div>`
        : `<img src="${escapeHtml(activeMedia.src)}" alt="${escapeHtml(activeMedia.caption || sp.name)}" />`;
    }

    const thumbsHtml = mediaList
      .map((m, i) => {
        const cls = i === safeIdx ? 'media-thumb active' : 'media-thumb';
        const thumbMark = m.type === 'image' && m.isThumbnail ? '<span class="media-thumb-badge">★</span>' : '';
        if (m.type === 'video') {
          return `<button type="button" class="${cls}" data-media-idx="${i}" title="動画 ${i + 1}"><div class="media-thumb-video">▶ 動画</div></button>`;
        }
        return `<button type="button" class="${cls}" data-media-idx="${i}" title="写真 ${i + 1}">${thumbMark}<img src="${escapeHtml(m.src)}" alt="" /></button>`;
      })
      .join('');

    // 6-stage biological taxonomy chain (clickable to filter)
    const taxSteps = TAXONOMY.bioRanks
      .filter((r) => sp.taxonomy?.[r.key])
      .map((r) => {
        const rankLabel = I18N ? I18N.tRank(state.lang, r.key) : r.label;
        return `
        <button type="button" class="tax-step" data-jump-bio-rank="${r.key}" data-jump-bio-val="${escapeHtml(sp.taxonomy[r.key])}">
          <span class="tax-step-rank">${escapeHtml(rankLabel)}</span>
          <span class="tax-step-val">${escapeHtml(sp.taxonomy[r.key])}</span>
        </button>`;
      })
      .join('<span class="tax-arrow">›</span>');

    // Clickable Foreign Names for TTS audio playback
    const ttsModeLabel =
      state.settings.ttsEngine === 'google-cloud-tts'
        ? 'Google Cloud TTS'
        : state.settings.ttsEngine === 'web-speech'
        ? t('ttsBrowser')
        : t('ttsOff');

    const getForeignFlagKey = (f) => {
      const country = String(f?.country || '');
      const lang = String(f?.language || '');
      const code = String(f?.langCode || (SERVICES.inferLangCode ? SERVICES.inferLangCode(lang, country) : '') || '').toLowerCase();
      if (/イギリス|英国|uk|britain|gb/i.test(country) || code === 'en-gb') return 'gb';
      if (/オーストラリア|豪|au/i.test(country) || code === 'en-au') return 'au';
      if (/ブラジル|brazil|br/i.test(country) || code === 'pt-br') return 'br';
      if (/台湾|taiwan|tw/i.test(country) || code === 'zh-tw') return 'tw';
      if (/英語|english/i.test(lang) || code.startsWith('en')) return 'us';
      if (/フランス|french|fr/i.test(lang + country) || code.startsWith('fr')) return 'fr';
      if (/イタリア|italian|it/i.test(lang + country) || code.startsWith('it')) return 'it';
      if (/ドイツ|german|de/i.test(lang + country) || code.startsWith('de')) return 'de';
      if (/ロシア|russian|ru/i.test(lang + country) || code.startsWith('ru')) return 'ru';
      if (/中国|chinese|zh/i.test(lang + country) || code.startsWith('zh')) return 'cn';
      if (/韓国|朝鮮|korean|ko/i.test(lang + country) || code.startsWith('ko')) return 'kr';
      if (/ポルトガル|portuguese|pt/i.test(lang + country) || code.startsWith('pt')) return 'pt';
      if (/スペイン|spanish|es/i.test(lang + country) || code.startsWith('es')) return 'es';
      if (/タイ|thai|th/i.test(lang + country) || code.startsWith('th')) return 'th';
      if (/インドネシア|indonesia|id/i.test(lang + country) || code.startsWith('id')) return 'id';
      if (/ベトナム|vietnam|vi/i.test(lang + country) || code.startsWith('vi')) return 'vn';
      if (/オランダ|dutch|nl/i.test(lang + country) || code.startsWith('nl')) return 'nl';
      if (/日本|japanese|ja/i.test(lang + country) || code.startsWith('ja')) return 'jp';
      return 'world';
    };

    const foreignHtml = (sp.foreignNames || []).length > 0
      ? `<div class="foreign-flags-row">${sp.foreignNames
          .map((f, idx) => {
            const flagKey = getForeignFlagKey(f);
            const flagSvg = renderForeignFlagSvg(flagKey);
            const label = `${f.language || ''}${f.country ? `（${f.country}）` : ''}`;
            return `
            <button type="button" class="foreign-flag-btn" data-tts-idx="${idx}" data-flag-key="${escapeHtml(flagKey)}" title="${escapeHtml(label)}: ${escapeHtml(f.name)}" aria-label="${escapeHtml(label)} ${escapeHtml(f.name)}">
              <span class="foreign-flag-emoji" aria-hidden="true">${flagSvg}</span>
            </button>`;
          })
          .join('')}</div>`
      : `<p class="detail-text">${escapeHtml(t('detailUnregistered'))}</p>`;

    const isAdmin = state.adminMode;
    const tagsHtml = (sp.tags || [])
      .map(
        (tag) => `
        <span class="tag-chip-interactive">
          <button type="button" class="tag-chip-link" data-jump-tag="${escapeHtml(tag)}">#${escapeHtml(tag)}</button>
          ${isAdmin ? `<button type="button" class="tag-chip-remove" data-remove-tag="${escapeHtml(tag)}" aria-label="${escapeHtml(tag)}">×</button>` : ''}
        </span>`
      )
      .join('');

    const comments = sp.comments || [];
    const commentsHtml = comments.length > 0
      ? comments
          .map((c) => {
            const hasCoords = typeof c.lat === 'number' && typeof c.lng === 'number';
            const mapHref = c.mapUrl || (hasCoords ? `https://www.google.com/maps?q=${c.lat},${c.lng}` : '');
            const locText = c.locationName || (hasCoords ? `${c.lat.toFixed(4)}, ${c.lng.toFixed(4)}` : '');
            const cMedia = Array.isArray(c.media) ? c.media.filter((m) => m && m.src) : [];
            const cMediaHtml = cMedia.length > 0
              ? `<div class="comment-media-grid">${cMedia
                  .map((m, idx) =>
                    m.type === 'video'
                      ? `<div class="comment-media-thumb"><video src="${escapeHtml(m.src)}" controls playsinline preload="metadata"></video></div>`
                      : `<button type="button" class="comment-media-thumb" data-comment-img="${escapeHtml(c.id)}" data-comment-img-idx="${idx}" title="写真を拡大"><img src="${escapeHtml(m.src)}" alt="観察写真" loading="lazy" /></button>`
                  )
                  .join('')}</div>`
              : '';
            return `
            <div class="comment-item">
              <div class="comment-meta">
                <div>
                  <span class="comment-author">${escapeHtml(c.author || '探検家')}</span>
                  ${c.spot ? ` ・ <span>🏝️ ${escapeHtml(c.spot)}</span>` : ''}
                  ・ <span>${escapeHtml(c.createdAt || '')}</span>
                </div>
                ${isAdmin ? `<button type="button" class="btn btn-sm" style="padding:2px 7px;font-size:0.72rem;" data-del-comment="${escapeHtml(c.id)}">${escapeHtml(t('detailDelete'))}</button>` : ''}
              </div>
              ${locText || mapHref ? `<div>${mapHref ? `<a class="comment-location-link" href="${escapeHtml(mapHref)}" target="_blank" rel="noopener noreferrer">📍 ${escapeHtml(locText || 'Googleマップで見る')} ↗</a>` : `<span class="comment-location-link">📍 ${escapeHtml(locText)}</span>`}</div>` : ''}
              <p class="comment-body">${escapeHtml(c.text)}</p>
              ${cMediaHtml}
            </div>`;
          })
          .join('')
      : `<p class="detail-text" style="font-size:0.84rem;color:var(--text-muted);">${escapeHtml(t('detailNoComments'))}</p>`;

    const islandOpts = TAXONOMY.islands
      .map((isl) => `<option value="${escapeHtml(isl)}">${escapeHtml(isl)}</option>`)
      .join('');

    const showMediaBar = mediaList.length > 1;
    const showMemoRow = activeMedia.id !== 'fallback' && Boolean(activeMedia.caption);

    const localized = getLocalizedName(sp);
    const detailNameCls = localized.isScientific ? 'detail-name is-scientific' : 'detail-name';
    const realmLabel = sp.realm === 'marine' ? t('realmMarine') : t('realmTerrestrial');
    const catLabel = I18N ? I18N.tCategory(state.lang, sp.category) : sp.category;
    const commonLabel = sp.commonCategory && I18N ? I18N.tCommonCategory(state.lang, sp.commonCategory) : sp.commonCategory;
    const unregistered = t('detailUnregistered');
    const sciName = (sp.scientificName || '').trim();
    const extLinks = sciName ? SERVICES.getExternalSpeciesSearchUrls(sciName, state.lang) : null;
    const googleSearchQuery = (sp.name || sciName || '').trim();
    const googleSearchUrl = googleSearchQuery
      ? `https://www.google.com/search?q=${encodeURIComponent(googleSearchQuery)}`
      : '';
    const googleBtnHtml = googleSearchUrl
      ? `<a class="detail-ext-link is-google" data-ext-link="google" href="${escapeHtml(googleSearchUrl)}" target="_blank" rel="noopener noreferrer" title="Googleで「${escapeHtml(googleSearchQuery)}」を検索" aria-label="Googleで${escapeHtml(googleSearchQuery)}を検索">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81z"/>
            </svg>
          </a>`
      : '';
    const extLinksHtml = extLinks || googleBtnHtml
      ? `
        <div class="detail-ext-links" data-ext-sci="${escapeHtml(sciName)}">
          ${extLinks ? `
          <a class="detail-ext-link is-inat" data-ext-link="inat" href="${escapeHtml(extLinks.inatUrl)}" target="_blank" rel="noopener noreferrer" title="iNaturalistで「${escapeHtml(sciName)}」を開く" aria-label="iNaturalistで${escapeHtml(sciName)}を開く">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M3 16.8 9.2 12 4.6 5.2l7.7 4.4L18 4.5l-1.8 6.1 4.8 1.6-4.7 1.8c-1.3 3.2-4.6 5.5-8.4 5.5-1.8 0-3.5-.5-4.9-1.4v-1.3z"/>
            </svg>
          </a>
          <a class="detail-ext-link is-wiki" data-ext-link="wiki" href="${escapeHtml(extLinks.wikiUrl)}" target="_blank" rel="noopener noreferrer" title="Wikipediaで「${escapeHtml(sciName)}」を開く" aria-label="Wikipediaで${escapeHtml(sciName)}を開く">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M3 6h3.2M10.4 6h3.2M17.8 6H21"/>
              <path d="M4.6 6l3.9 12.5L12 8.2l3.5 10.3L19.4 6"/>
            </svg>
          </a>` : ''}
          ${googleBtnHtml}
        </div>`
      : '';

    body.innerHTML = `
      <!-- Responsive Hero: 1-col on Mobile/Tablet, 2-col (Media Left / Summary Right) on Desktop -->
      <div class="detail-hero-grid">
        <!-- Multi-Media Stage (Viewing Only; edit via Edit modal) -->
        <div class="detail-media-stage">
          <div class="detail-stage-main">${stageHtml}</div>
          ${showMediaBar ? `
          <div class="detail-media-bar">
            <div class="media-thumbs">${thumbsHtml}</div>
          </div>` : ''}
          ${showMemoRow ? `
          <div class="detail-memo-row">
            <div class="detail-memo-display">
              📝 ${escapeHtml(t('detailMemoPrefix'))}: ${escapeHtml(activeMedia.caption)}
            </div>
          </div>` : ''}
        </div>

        <!-- Summary Column: Badges, Name, Scientific Name, Caution & Quick Specs -->
        <div class="detail-hero-summary">
          <!-- Title & Icon Badges -->
          <div class="detail-head">
            <div class="detail-badges">
              <span class="badge ${sp.realm === 'marine' ? 'badge-marine' : 'badge-land'}">
                ${ICONS.get(sp.realm === 'marine' ? '水生生物' : sp.category)}
                <span>${escapeHtml(sp.realm === 'marine' ? realmLabel : catLabel)}</span>
              </span>
              ${sp.realm === 'marine' && sp.category ? `
                <span class="badge badge-marine">
                  ${ICONS.get(sp.category)}
                  <span>${escapeHtml(catLabel)}</span>
                </span>` : ''}
              ${sp.commonCategory ? `
                <button type="button" class="badge badge-coral" style="border:0;cursor:pointer;" data-jump-common-cat="${escapeHtml(sp.commonCategory)}">
                  <span>${escapeHtml(commonLabel)}</span>
                </button>` : ''}
              ${renderDetailStatusAndRarityBadgesHtml(sp)}
            </div>
            <div class="detail-title-block">
              <div class="detail-name-row">
                <div class="detail-name-main">
                  <h3 class="${detailNameCls}">
                    ${escapeHtml(localized.displayName)}
                  </h3>
                  ${localized.isScientific && sciName ? `
                    <button type="button" class="sci-tts-btn sci-tts-icon-only" data-tts-sci="${escapeHtml(sciName)}" title="${escapeHtml(ttsModeLabel)}" aria-label="${escapeHtml(sciName)}">
                      <span class="sci-tts-icon">${ICONS.get('speaker')}</span>
                    </button>
                    <button type="button" class="sci-copy-btn" data-copy-sci="${escapeHtml(sciName)}" title="学名をコピー" aria-label="学名をコピー">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <rect x="9" y="9" width="13" height="13" rx="2"/>
                        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
                      </svg>
                    </button>` : ''}
                </div>
                ${extLinksHtml}
              </div>
              ${!localized.isScientific
                ? sciName
                  ? `<div class="detail-sci-row">
                      <button type="button" class="sci-tts-btn" data-tts-sci="${escapeHtml(sciName)}" title="${escapeHtml(ttsModeLabel)}">
                        <span>${escapeHtml(sciName)}</span>
                        <span class="sci-tts-icon">${ICONS.get('speaker')}</span>
                      </button>
                      <button type="button" class="sci-copy-btn" data-copy-sci="${escapeHtml(sciName)}" title="学名をコピー" aria-label="学名をコピー">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                          <rect x="9" y="9" width="13" height="13" rx="2"/>
                          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
                        </svg>
                      </button>
                    </div>`
                  : `<div class="detail-sci">${escapeHtml(unregistered)}</div>`
                : ''}
              ${state.lang !== 'ja' && sp.name ? `<div class="detail-sub-meta">${escapeHtml(t('detailJpName'))}: ${escapeHtml(sp.name)}</div>` : ''}
              ${sp.localName ? `<div class="detail-sub-meta">${escapeHtml(t('detailLocalName'))}: ${escapeHtml(sp.localName)}</div>` : ''}
            </div>
          </div>

          ${sp.caution ? `<div class="badge-warn detail-caution-box">⚠️ ${escapeHtml(sp.caution)}</div>` : ''}

          <!-- Quick Specs -->
          <div class="detail-info-grid">
            <div class="info-cell">
              <div class="info-cell-label">${escapeHtml(t('detailSize'))}</div>
              <div class="info-cell-value">${escapeHtml(sp.size || unregistered)}</div>
            </div>
            <div class="info-cell">
              <div class="info-cell-label">${escapeHtml(t('detailCommonCategory'))}</div>
              <div class="info-cell-value">${sp.commonCategory
                ? `<button type="button" class="tax-step" data-jump-common-cat="${escapeHtml(sp.commonCategory)}"><span class="tax-step-val">${escapeHtml(commonLabel)}</span></button>`
                : escapeHtml(unregistered)}</div>
            </div>
            <div class="info-cell ${sp.realm === 'marine' ? '' : 'info-cell-wide'}">
              <div class="info-cell-label">${escapeHtml(t('detailHabitatPlaces'))}</div>
              <div class="info-cell-value">
                ${Array.isArray(sp.habitatPlaces) && sp.habitatPlaces.length > 0
                  ? `<div class="detail-habitat-chips">${sp.habitatPlaces
                      .map(
                        (h) =>
                          `<button type="button" class="tax-step" data-jump-habitat="${escapeHtml(h)}"><span class="tax-step-val">${escapeHtml(h)}</span></button>`
                      )
                      .join('')}</div>`
                  : escapeHtml(unregistered)}
              </div>
            </div>
            ${sp.realm === 'marine' ? `
            <div class="info-cell">
              <div class="info-cell-label">${escapeHtml(t('detailCategory'))}</div>
              <div class="info-cell-value">${escapeHtml(catLabel || unregistered)}</div>
            </div>` : ''}
          </div>
        </div>
      </div>

      <!-- 6-Stage Biological Taxonomy (Interactive) -->
      <section class="detail-section">
        <h4 class="detail-section-title"><span aria-hidden="true">🧬 </span>${escapeHtml(t('detailBioGroup'))}</h4>
        <div class="tax-chain">${taxSteps || `<span style="font-size:0.84rem;color:var(--text-muted);">${escapeHtml(unregistered)}</span>`}</div>
      </section>

      <!-- Basic Info -->
      <section class="detail-section">
        <h4 class="detail-section-title"><span aria-hidden="true">📖 </span>${escapeHtml(t('detailBasicInfo'))}</h4>
        <p class="detail-text">${escapeHtml(sp.basicInfo || unregistered)}</p>
      </section>

      <!-- Foreign Names (Tap to Speak) -->
      <section class="detail-section">
        <h4 class="detail-section-title"><span aria-hidden="true">🌍 </span>${escapeHtml(t('detailForeignNames'))}</h4>
        <div class="foreign-names-grid">${foreignHtml}</div>
      </section>

      <!-- Narrative Details (1-col Mobile/Tablet, 2-col Desktop) -->
      <div class="detail-narrative-grid">
        <!-- Etymology -->
        <section class="detail-section detail-narrative-card">
          <h4 class="detail-section-title"><span aria-hidden="true">💡 </span>${escapeHtml(t('detailEtymology'))}</h4>
          <p class="detail-text">${escapeHtml(sp.etymology || unregistered)}</p>
        </section>

        <!-- Habitat -->
        <section class="detail-section detail-narrative-card">
          <h4 class="detail-section-title"><span aria-hidden="true">🗺️ </span>${escapeHtml(t('detailHabitat'))}</h4>
          <p class="detail-text">${escapeHtml(sp.habitat || unregistered)}</p>
        </section>

        <!-- Ecology -->
        <section class="detail-section detail-narrative-card detail-narrative-wide">
          <h4 class="detail-section-title"><span aria-hidden="true">🌿 </span>${escapeHtml(t('detailEcology'))}</h4>
          <p class="detail-text">${escapeHtml(sp.ecology || unregistered)}</p>
        </section>
      </div>

      <!-- Tags -->
      <section class="detail-section">
        <h4 class="detail-section-title"><span aria-hidden="true">🏷️ </span>${escapeHtml(isAdmin ? t('detailTagsAdmin') : t('detailTags'))}</h4>
        <div class="tag-editor-list">${tagsHtml || `<span style="font-size:0.82rem;color:var(--text-muted);">${escapeHtml(t('detailNoTags'))}</span>`}</div>
        ${isAdmin ? `
        <form id="detail-add-tag-form" class="inline-add-row">
          <input type="text" id="detail-new-tag-input" class="input" placeholder="新しいタグを入力（例: 川平湾, 固有種）" maxlength="24" />
          <button type="submit" class="btn btn-sm">タグ追加</button>
        </form>` : ''}
      </section>

      <!-- Discoveries (発見) -->
      <section class="detail-section">
        <h4 class="detail-section-title"><span aria-hidden="true">📍 </span>${escapeHtml(t('detailComments', { n: comments.length }))}</h4>
        <div class="comment-list">${commentsHtml}</div>
        <form id="detail-comment-form" class="comment-form">
          <div class="comment-author-badge-row">
            <span class="comment-author-pill">
              ${state.userAuth.user
                ? `<span aria-hidden="true">👤</span><span>投稿者: ${escapeHtml(state.userAuth.user.username)}</span>`
                : `<span aria-hidden="true">🧭</span><span>投稿者: 探検家</span>`}
            </span>
          </div>
          <div class="comment-location-row">
            <input type="text" id="comment-location-input" class="input" placeholder="発見地点（例: 川平湾の浅瀬、米原海岸）" maxlength="60" value="${escapeHtml(state.commentDraft.locationName || '')}" />
            <button type="button" id="comment-pick-map-btn" class="btn btn-sm" style="white-space:nowrap;">📍 Googleマップで特定</button>
          </div>
          <div id="comment-location-chip-wrap">${
            typeof state.commentDraft.lat === 'number' && typeof state.commentDraft.lng === 'number'
              ? `<span class="comment-location-chip"><span>📍 ${state.commentDraft.lat.toFixed(4)}, ${state.commentDraft.lng.toFixed(4)}</span><button type="button" id="comment-clear-coords-btn" title="地点座標をクリア" aria-label="地点座標をクリア">✕</button></span>`
              : ''
          }</div>
          <textarea id="comment-text-input" class="textarea" placeholder="見つけた場所・日時・様子などの発見メモを記入..." required></textarea>
          <div id="comment-draft-media-list" class="comment-draft-media-list">${
            (state.commentDraft.media || [])
              .map(
                (m, idx) => `
              <div class="comment-draft-media-item">
                ${m.type === 'video' ? `<video src="${escapeHtml(m.src)}" muted playsinline></video>` : `<img src="${escapeHtml(m.src)}" alt="" />`}
                <button type="button" class="comment-draft-media-remove" data-remove-comment-media="${idx}" aria-label="添付を削除">✕</button>
              </div>`
              )
              .join('')
          }</div>
          <div class="comment-form-actions-bar">
            <label class="btn btn-sm" style="margin:0;cursor:pointer;">
              📷 写真・動画を添付
              <input type="file" id="comment-media-input" accept="image/*,video/*" multiple class="sr-only" />
            </label>
            <button type="submit" id="comment-submit-btn" class="btn btn-primary btn-sm">発見を投稿</button>
          </div>
        </form>
      </section>
    `;

    // Tap photo to open full-screen zoom lightbox
    const zoomTrigger = body.querySelector('[data-lightbox-open]');
    if (zoomTrigger) {
      const triggerLightbox = () => {
        if (Date.now() < state.justSwipedUntil) return;
        const imageItems = mediaList
          .filter((m) => m && m.type !== 'video' && m.id !== 'fallback' && m.src)
          .map((m) => ({
            src: m.src,
            alt: m.caption || localized.displayName || sp.name,
            caption: m.caption || localized.displayName || sp.name
          }));
        if (imageItems.length === 0) return;
        const startIdx = Math.max(0, imageItems.findIndex((item) => item.src === activeMedia.src));
        openImageLightbox(imageItems, startIdx);
      };
      zoomTrigger.addEventListener('click', triggerLightbox);
      zoomTrigger.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          triggerLightbox();
        }
      });
    }

    // Media switcher
    body.querySelectorAll('[data-media-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.activeMediaIndex = Number(btn.dataset.mediaIdx);
        renderDetailModal(sp);
      });
    });

    // Interactive 6-stage taxonomy jump
    body.querySelectorAll('[data-jump-bio-rank]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rankKey = btn.dataset.jumpBioRank;
        const val = btn.dataset.jumpBioVal;
        state.filters.bio = { kingdom: 'all', phylum: 'all', class: 'all', order: 'all', family: 'all', genus: 'all' };
        state.filters.bio[rankKey] = val;
        state.bioFilterOpen = true;
        closeDetailModal();
        renderAll();
        showToast(`生物学的グループ「${val}」で絞り込みました`);
      });
    });

    // Foreign Name Flag tap: open popup + play TTS audio
    body.querySelectorAll('[data-tts-idx]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const item = sp.foreignNames[Number(btn.dataset.ttsIdx)];
        if (!item || !item.name) return;
        const flagKey = btn.dataset.flagKey || 'world';
        openForeignNamePopup(item, flagKey);
        if (state.settings.ttsEngine === 'off') {
          return;
        }
        body.querySelectorAll('.foreign-flag-btn.playing, .foreign-name-btn.playing, .sci-tts-btn.playing').forEach((b) => b.classList.remove('playing'));
        btn.classList.add('playing');
        try {
          const langCode = item.langCode || SERVICES.inferLangCode(item.language, item.country);
          const result = await SERVICES.speak(item.name, langCode, state.settings);
          if (result.fallback && result.fallbackReason) {
            showToast(result.fallbackReason);
          }
        } catch (err) {
          showToast(`音声再生できませんでした: ${err.message}`);
        } finally {
          btn.classList.remove('playing');
        }
      });
    });

    // Scientific Name (Latin) TTS tap playback (it-IT closely matches classical/biological Latin)
    body.querySelectorAll('[data-tts-sci]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const sciText = (btn.dataset.ttsSci || '').trim();
        if (!sciText) return;
        if (state.settings.ttsEngine === 'off') {
          showToast('音声再生がオフになっています（設定から変更できます）');
          return;
        }
        body.querySelectorAll('.foreign-name-btn.playing, .sci-tts-btn.playing').forEach((b) => b.classList.remove('playing'));
        btn.classList.add('playing');
        try {
          const result = await SERVICES.speak(sciText, 'it-IT', state.settings);
          if (result.fallback && result.fallbackReason) {
            showToast(result.fallbackReason);
          }
        } catch (err) {
          showToast(`音声再生できませんでした: ${err.message}`);
        } finally {
          btn.classList.remove('playing');
        }
      });
    });

    // Scientific name text copy
    body.querySelectorAll('[data-copy-sci]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const sciText = (btn.dataset.copySci || '').trim();
        if (!sciText) return;
        let copied = false;
        try {
          if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            await navigator.clipboard.writeText(sciText);
            copied = true;
          }
        } catch {}
        if (!copied) {
          try {
            const ta = document.createElement('textarea');
            ta.value = sciText;
            ta.setAttribute('readonly', '');
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            ta.style.pointerEvents = 'none';
            document.body.appendChild(ta);
            ta.select();
            ta.setSelectionRange(0, sciText.length);
            copied = document.execCommand('copy');
            document.body.removeChild(ta);
          } catch {}
        }
        if (copied) {
          const origHtml = btn.dataset.origHtml || btn.innerHTML;
          btn.dataset.origHtml = origHtml;
          btn.classList.add('is-copied');
          btn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>`;
          clearTimeout(btn._copyTimer);
          btn._copyTimer = setTimeout(() => {
            btn.classList.remove('is-copied');
            if (btn.dataset.origHtml) btn.innerHTML = btn.dataset.origHtml;
          }, 1500);
          showToast(`学名「${sciText}」をコピーしました`);
        } else {
          showToast('学名をコピーできませんでした');
        }
      });
    });

    // Shape (形) jump
    body.querySelectorAll('[data-jump-common-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.filters.kinds = sp.realm === 'marine' ? ['marine'] : (sp.category ? [sp.category] : []);
        state.filters.habitatPlaces = [];
        state.filters.categories = [];
        state.filters.commonCategories = [btn.dataset.jumpCommonCat];
        closeDetailModal();
        renderAll();
        showToast(`形「${btn.dataset.jumpCommonCat}」で絞り込みました`);
      });
    });

    // Status badge (絶滅危惧種・天然記念物・危険種) jump
    body.querySelectorAll('[data-jump-status]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.jumpStatus;
        if (!id) return;
        state.filters.kinds = [];
        state.filters.statusFlags = [id];
        closeDetailModal();
        renderAll();
        const meta = getStatusBadgeById(id);
        showToast(`「${meta ? meta.label : id}」で絞り込みました`);
      });
    });

    // Rarity jump
    body.querySelectorAll('[data-jump-rarity]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const lvl = Number.parseInt(btn.dataset.jumpRarity || '0', 10);
        if (!lvl) return;
        state.filters.kinds = [];
        state.filters.rarities = [lvl];
        closeDetailModal();
        renderAll();
        const meta = getRarityMeta(lvl);
        showToast(`レア度 ★${lvl}${meta ? `（${meta.label}）` : ''} で絞り込みました`);
      });
    });

    // Habitat place (生息場所) jump
    body.querySelectorAll('[data-jump-habitat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.filters.kinds = sp.realm === 'marine' ? ['marine'] : (sp.category ? [sp.category] : []);
        state.filters.habitatPlaces = [btn.dataset.jumpHabitat];
        state.filters.categories = [];
        state.filters.commonCategories = [];
        closeDetailModal();
        renderAll();
        showToast(`生息場所「${btn.dataset.jumpHabitat}」で絞り込みました`);
      });
    });

    // Tag jump / remove / add
    body.querySelectorAll('[data-jump-tag]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.filters.tag = btn.dataset.jumpTag;
        closeDetailModal();
        renderAll();
        showToast(`タグ #${btn.dataset.jumpTag} で絞り込みました`);
      });
    });
    body.querySelectorAll('[data-remove-tag]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.removeTag;
        sp.tags = (sp.tags || []).filter((t) => t !== target);
        persistSpecies({ type: 'upsert', species: sp });
        renderDetailModal(sp);
        renderAll();
        showToast(`タグ #${target} を削除しました`);
      });
    });
    body.querySelector('#detail-add-tag-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = body.querySelector('#detail-new-tag-input');
      const raw = input.value.trim().replace(/^#+/, '');
      if (!raw) return;
      sp.tags = sp.tags || [];
      if (!sp.tags.includes(raw)) {
        sp.tags.push(raw);
        persistSpecies({ type: 'upsert', species: sp });
        renderDetailModal(sp);
        renderAll();
        showToast(`タグ #${raw} を追加しました`);
      } else {
        showToast('そのタグはすでに登録されています');
      }
    });

    // Comment photo lightbox
    body.querySelectorAll('[data-comment-img]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cid = btn.dataset.commentImg;
        const targetComment = (sp.comments || []).find((c) => c.id === cid);
        const imgs = (targetComment?.media || []).filter((m) => m && m.type !== 'video' && m.src);
        if (imgs.length === 0) return;
        const startIdx = Math.max(0, Number(btn.dataset.commentImgIdx || 0));
        openImageLightbox(
          imgs.map((m) => ({ src: m.src, alt: '観察写真', caption: targetComment.locationName || targetComment.spot || '' })),
          Math.min(startIdx, imgs.length - 1)
        );
      });
    });

    // Comments post / media / map picker / delete
    body.querySelector('#comment-location-input')?.addEventListener('input', (e) => {
      state.commentDraft.locationName = e.target.value || '';
    });
    body.querySelector('#comment-pick-map-btn')?.addEventListener('click', () => {
      openMapPickerModal();
    });
    body.querySelector('#comment-clear-coords-btn')?.addEventListener('click', () => {
      state.commentDraft.lat = null;
      state.commentDraft.lng = null;
      state.commentDraft.mapUrl = '';
      const wrap = body.querySelector('#comment-location-chip-wrap');
      if (wrap) wrap.innerHTML = '';
    });
    body.querySelectorAll('[data-remove-comment-media]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.removeCommentMedia);
        if (!Number.isFinite(idx)) return;
        state.commentDraft.media.splice(idx, 1);
        const listEl = body.querySelector('#comment-draft-media-list');
        if (listEl) {
          listEl.innerHTML = state.commentDraft.media
            .map(
              (m, i) => `
              <div class="comment-draft-media-item">
                ${m.type === 'video' ? `<video src="${escapeHtml(m.src)}" muted playsinline></video>` : `<img src="${escapeHtml(m.src)}" alt="" />`}
                <button type="button" class="comment-draft-media-remove" data-remove-comment-media="${i}" aria-label="添付を削除">✕</button>
              </div>`
            )
            .join('');
          listEl.querySelectorAll('[data-remove-comment-media]').forEach((b) => {
            b.addEventListener('click', () => {
              const i2 = Number(b.dataset.removeCommentMedia);
              state.commentDraft.media.splice(i2, 1);
              renderDetailModal(sp);
            });
          });
        }
      });
    });
    body.querySelector('#comment-media-input')?.addEventListener('change', async (e) => {
      const files = Array.from(e.target.files || []);
      if (files.length === 0) return;
      const prevText = body.querySelector('#comment-text-input')?.value || '';
      const prevSpot = body.querySelector('#comment-spot-select')?.value || '';
      for (const file of files.slice(0, 4)) {
        try {
          const uploaded = await SERVICES.uploadMediaFile(file, state.settings, formatNow());
          if (uploaded?.src) {
            state.commentDraft.media.push({
              id: uploaded.id || `cm-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
              type: uploaded.type === 'video' || String(file.type || '').startsWith('video/') ? 'video' : 'image',
              src: uploaded.src
            });
          }
        } catch {
          showToast('一部の添付ファイルを読み込めませんでした');
        }
      }
      renderDetailModal(sp);
      const nextTextEl = body.querySelector('#comment-text-input');
      const nextSpotEl = body.querySelector('#comment-spot-select');
      if (nextTextEl && prevText) nextTextEl.value = prevText;
      if (nextSpotEl && prevSpot) nextSpotEl.value = prevSpot;
    });
    body.querySelector('#detail-comment-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const author = state.userAuth.user?.username ? state.userAuth.user.username : '探検家';
      const locationName = (body.querySelector('#comment-location-input')?.value || state.commentDraft.locationName || '').trim();
      const text = body.querySelector('#comment-text-input')?.value.trim() || '';
      if (!text) return;
      const lat = typeof state.commentDraft.lat === 'number' ? state.commentDraft.lat : null;
      const lng = typeof state.commentDraft.lng === 'number' ? state.commentDraft.lng : null;
      const mapUrl = state.commentDraft.mapUrl || (lat !== null && lng !== null ? `https://www.google.com/maps?q=${lat},${lng}` : '');
      const media = Array.isArray(state.commentDraft.media) ? [...state.commentDraft.media] : [];
      sp.comments = sp.comments || [];
      const newComment = {
        id: 'c-' + Date.now(),
        author,
        authorId: state.userAuth.user?.id || '',
        authorAvatar: state.userAuth.user?.avatarUrl || '',
        spot: '',
        locationName,
        lat,
        lng,
        mapUrl,
        media,
        createdAt: formatNow(),
        text
      };
      sp.comments.unshift(newComment);
      state.commentDraft = { locationName: '', lat: null, lng: null, mapUrl: '', media: [] };
      persistSpecies(null);
      SERVICES.postDiscoveryComment(sp.id, newComment, state.settings).then((res) => {
        if (res?.ok) {
          if (res.comment?.id) {
            newComment.id = res.comment.id;
            safeStorageSet(KEYS.species, JSON.stringify(state.species));
          }
        } else if (res?.unavailable) {
          autoSyncSupabase({ type: 'upsert', species: sp });
        } else {
          showToast(res?.error || '発見のDB保存に失敗しました');
        }
      }).catch(() => {
        if (state.settings.supabaseUrl && state.settings.supabaseAnonKey) {
          autoSyncSupabase({ type: 'upsert', species: sp });
        } else {
          showToast('発見のDB保存に失敗しました');
        }
      });
      renderDetailModal(sp);
      renderSpeciesGrid();
      renderDiscoveryMap();
      renderDiscovererRanking();
      showToast('発見を投稿しました');
    });
    body.querySelectorAll('[data-del-comment]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cid = btn.dataset.delComment;
        const target = (sp.comments || []).find((c) => c.id === cid);
        if (target) recordDeletedComment(target);
        sp.comments = (sp.comments || []).filter((c) => c.id !== cid);
        persistSpecies(null);
        SERVICES.deleteDiscoveryComment(sp.id, cid, state.settings).then((res) => {
          if (res?.unavailable) {
            autoSyncSupabase({ type: 'upsert', species: sp });
          }
        }).catch(() => {
          if (state.settings.supabaseUrl && state.settings.supabaseAnonKey) {
            autoSyncSupabase({ type: 'upsert', species: sp });
          }
        });
        renderDetailModal(sp);
        renderSpeciesGrid();
        renderDiscoveryMap();
        renderDiscovererRanking();
        showToast('発見を削除しました');
      });
    });

    applyRubyToPage();

    // 学名から iNaturalist / Wikipedia の直接ページURLをバックグラウンド解決してリンクを更新
    if (sciName && typeof SERVICES.resolveExternalSpeciesLinks === 'function') {
      const targetSpId = sp.id;
      const targetLang = state.lang;
      SERVICES.resolveExternalSpeciesLinks(sciName, targetLang)
        .then((resolved) => {
          if (!resolved || state.activeSpeciesId !== targetSpId || state.lang !== targetLang) return;
          const wrap = body.querySelector('.detail-ext-links');
          if (!wrap || wrap.dataset.extSci !== sciName) return;
          const inatA = wrap.querySelector('[data-ext-link="inat"]');
          const wikiA = wrap.querySelector('[data-ext-link="wiki"]');
          if (inatA && resolved.inatUrl) {
            inatA.href = resolved.inatUrl;
            if (resolved.inatResolved) {
              inatA.title = `iNaturalistで「${sciName}」のページを開く`;
            }
          }
          if (wikiA && resolved.wikiUrl) {
            wikiA.href = resolved.wikiUrl;
            if (resolved.wikiResolved && resolved.wikiTitle) {
              wikiA.title = `Wikipediaで「${resolved.wikiTitle}」を開く`;
            }
          }
        })
        .catch(() => {});
    }
  }

  // =========================================================================
  // Add / Edit Species Modal (with AI Auto-Fill & Multi-Media Thumbnail Picker)
  // =========================================================================
  function renderEditorHabitatPlaces() {
    const box = document.getElementById('edit-habitat-places-chips');
    if (!box) return;
    const selected = Array.isArray(state.editorHabitatPlaces) ? state.editorHabitatPlaces : [];
    const presetList = TAXONOMY.habitatPlaces || [];
    const allIds = Array.from(new Set([...presetList.map((p) => p.id), ...selected]));

    if (allIds.length === 0) {
      box.innerHTML = '<span style="font-size:0.75rem;color:var(--text-muted);padding:2px 4px;">下の入力欄から追加するか「✎ 生息場所を編集」で候補を登録できます</span>';
      return;
    }

    box.innerHTML = allIds
      .map((habId) => {
        const meta = presetList.find((p) => p.id === habId);
        const active = selected.includes(habId);
        return `<button type="button" class="habitat-toggle-chip ${active ? 'active' : ''}" data-edit-habitat="${escapeHtml(habId)}" aria-pressed="${active}" title="${escapeHtml(meta?.hint || habId)}">${active ? '✓ ' : ''}${escapeHtml(habId)}</button>`;
      })
      .join('');

    box.querySelectorAll('[data-edit-habitat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const habId = btn.dataset.editHabitat;
        if (!habId) return;
        const cur = Array.isArray(state.editorHabitatPlaces) ? state.editorHabitatPlaces : [];
        if (cur.includes(habId)) {
          state.editorHabitatPlaces = cur.filter((h) => h !== habId);
        } else {
          state.editorHabitatPlaces = [...cur, habId];
        }
        renderEditorHabitatPlaces();
      });
    });
  }

  function addCustomEditorHabitatPlace() {
    const input = document.getElementById('edit-habitat-place-custom');
    if (!input) return;
    const items = input.value
      .split(/[,、;；|｜]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (items.length === 0) return;

    const cur = Array.isArray(state.editorHabitatPlaces) ? [...state.editorHabitatPlaces] : [];
    let addedPreset = false;
    items.forEach((hab) => {
      if (!cur.includes(hab)) cur.push(hab);
      if (!(TAXONOMY.habitatPlaces || []).some((p) => p.id === hab)) {
        if (!Array.isArray(TAXONOMY.habitatPlaces)) TAXONOMY.habitatPlaces = [];
        TAXONOMY.habitatPlaces.push({ id: hab, label: hab, hint: '' });
        addedPreset = true;
      }
    });
    state.editorHabitatPlaces = cur;
    input.value = '';
    if (addedPreset) {
      saveCommonCategoryPresets();
      renderFilterChips();
    }
    renderEditorHabitatPlaces();
  }

  function renderEditorCommonCategoryPresets() {
    const majorVal = document.getElementById('edit-realm')?.value || 'marine';
    const wrap = document.getElementById('edit-common-category-wrap');
    if (!wrap) return;
    wrap.classList.remove('hidden');

    const isAquatic = majorVal === 'marine';
    const selectedAquaticCat = document.getElementById('edit-category')?.value || '魚類';
    const labelEl = document.getElementById('edit-common-category-label');
    const inputEl = document.getElementById('edit-common-category');
    const currentVal = inputEl?.value.trim() || '';
    const datalist = document.getElementById('marine-common-category-datalist');
    const presetsBox = document.getElementById('edit-common-category-presets');

    if (labelEl) {
      labelEl.textContent = isAquatic
        ? `形・${selectedAquaticCat}（候補から選択または自由入力）`
        : `形・${majorVal}（候補から選択または自由入力）`;
    }

    if (inputEl) {
      inputEl.placeholder = isAquatic
        ? '例: スズメダイ / ハゼ / ウミウシ など'
        : `例: ${majorVal}の形（候補からタップまたは自由入力）`;
    }

    const allPresets = isAquatic
      ? (TAXONOMY.marineCommonCategories || []).filter((p) => p.group === selectedAquaticCat)
      : ((TAXONOMY.terrestrialCommonCategories && TAXONOMY.terrestrialCommonCategories[majorVal]) || []);

    const existingCustom = Array.from(
      new Set(
        state.species
          .filter((s) =>
            isAquatic
              ? s.realm === 'marine' && s.category === selectedAquaticCat && s.commonCategory
              : s.realm === 'terrestrial' && s.category === majorVal && s.commonCategory
          )
          .map((s) => s.commonCategory.trim())
      )
    ).filter((v) => !allPresets.some((p) => p.id === v));

    if (datalist) {
      datalist.innerHTML = [
        ...allPresets.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.group || p.hint || '')}</option>`),
        ...existingCustom.map((v) => `<option value="${escapeHtml(v)}"></option>`)
      ].join('');
    }

    if (!presetsBox) return;
    const combinedPresets = [
      ...allPresets,
      ...existingCustom.map((v) => ({ id: v, label: v, hint: '登録済みの形' }))
    ];
    const isExactPreset = combinedPresets.some((p) => p.id === currentVal);
    let listToShow;
    if (currentVal && !isExactPreset) {
      const q = currentVal.toLowerCase();
      const filtered = combinedPresets.filter(
        (p) =>
          p.label.toLowerCase().includes(q) ||
          (p.group || '').toLowerCase().includes(q) ||
          (p.hint || '').toLowerCase().includes(q)
      );
      listToShow = filtered.length > 0 ? filtered : combinedPresets;
    } else {
      listToShow = combinedPresets;
    }

    if (listToShow.length === 0) {
      presetsBox.innerHTML = '<span style="font-size:0.75rem;color:var(--text-muted);padding:2px 4px;">上の入力欄から自由に入力するか「✎ 形を編集」で候補を追加できます</span>';
      return;
    }

    presetsBox.innerHTML = listToShow
      .map((p) => {
        const isActive = currentVal === p.id;
        return `<button type="button" class="common-cat-preset-btn ${isActive ? 'active' : ''}" data-common-preset="${escapeHtml(p.id)}" title="${escapeHtml(p.hint || p.group || '')}">${escapeHtml(p.label)}</button>`;
      })
      .join('');

    presetsBox.querySelectorAll('[data-common-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!inputEl) return;
        inputEl.value = btn.dataset.commonPreset;
        renderEditorCommonCategoryPresets();
      });
    });
  }

  function populateEditorCategories(majorVal, selectedMarineCat) {
    const isAquatic = majorVal === 'marine';
    const wrap = document.getElementById('edit-category-wrap');
    const select = document.getElementById('edit-category');

    if (wrap) wrap.classList.toggle('hidden', !isAquatic);
    if (select) {
      select.required = isAquatic;
      if (isAquatic) {
        const cats = TAXONOMY.marineCategories || [];
        select.innerHTML = cats
          .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.label)}（${escapeHtml(c.hint)}）</option>`)
          .join('');
        if (selectedMarineCat && cats.some((c) => c.id === selectedMarineCat)) {
          select.value = selectedMarineCat;
        }
      } else {
        select.innerHTML = '';
        select.value = '';
      }
    }
    renderEditorCommonCategoryPresets();
  }

  function hasRealImage(mediaList) {
    return (mediaList || []).some(
      (m) =>
        m &&
        m.type === 'image' &&
        m.src &&
        !String(m.src).endsWith('/icon.svg') &&
        m.caption !== '画像未設定' &&
        m.caption !== '画像未登録'
    );
  }

  function updateGoogleImagesExternalLink(query) {
    const link = document.getElementById('google-images-external-link');
    if (link) {
      link.href = SERVICES.getGoogleImageSearchPageUrl(query || '八重山諸島 生き物');
    }
  }

  function buildDefaultImageSearchQuery() {
    const sci = document.getElementById('edit-sci-name')?.value.trim() || '';
    const name = document.getElementById('edit-name')?.value.trim() || '';
    if (sci) return sci;
    if (name) return name;
    return '';
  }

  async function openImageSearchPanel(autoRun = true) {
    const panel = document.getElementById('image-search-panel');
    const qInput = document.getElementById('image-search-query');
    const statusEl = document.getElementById('image-search-status');
    const gridEl = document.getElementById('image-search-grid');
    if (!panel || !qInput) return;
    panel.classList.remove('hidden');

    const editSci = document.getElementById('edit-sci-name')?.value.trim() || '';
    const editName = document.getElementById('edit-name')?.value.trim() || '';
    let suggested = editSci || editName;

    // 学名が未入力でも名前がある場合は、先に学名を特定して画像検索の初期値にセットする
    if (!editSci && editName && autoRun && typeof SERVICES.searchScientificNameCandidates === 'function') {
      if (statusEl) statusEl.textContent = `「${editName}」の学名を確認中...`;
      try {
        const cands = await SERVICES.searchScientificNameCandidates(editName);
        const best = cands.find((c) => c.exactMatch) || (cands.length === 1 ? cands[0] : null);
        if (best?.scientificName) {
          suggested = best.scientificName;
          const sciEl = document.getElementById('edit-sci-name');
          if (sciEl && !sciEl.value.trim()) {
            sciEl.value = best.scientificName;
          }
        }
      } catch {}
    }

    if (suggested) {
      qInput.value = suggested;
    } else {
      qInput.value = '';
    }
    updateGoogleImagesExternalLink(qInput.value.trim() || suggested);

    if (autoRun && qInput.value.trim()) {
      runImageSearch();
    } else if (!qInput.value.trim()) {
      if (statusEl) statusEl.textContent = '学名（未確定時は「学名を検索」）を入力して iNaturalist・Wikipedia・GBIF・OBIS・WoRMS・Catalogue of Life・Google / Commons から写真を検索・保存できます。';
      if (gridEl) gridEl.innerHTML = '';
    }
  }

  let imageSearchSeq = 0;

  async function runImageSearch() {
    const qInput = document.getElementById('image-search-query');
    const statusEl = document.getElementById('image-search-status');
    const gridEl = document.getElementById('image-search-grid');
    const runBtn = document.getElementById('image-search-run-btn');
    const editSci = document.getElementById('edit-sci-name')?.value.trim() || '';
    const editName = document.getElementById('edit-name')?.value.trim() || '';
    const query = (qInput?.value || '').trim() || buildDefaultImageSearchQuery();

    if (!query && !editSci && !editName) {
      if (statusEl) statusEl.textContent = '検索キーワード（学名または生き物の名前）を入力してください。';
      qInput?.focus();
      return;
    }
    if (qInput && !qInput.value.trim()) qInput.value = query;
    updateGoogleImagesExternalLink(query);

    const reqId = ++imageSearchSeq;
    if (runBtn) runBtn.disabled = true;
    const sourceMode = state.imageSearchSource || 'all';
    const sourceDescMap = {
      all: 'iNaturalist・Wikipedia・GBIF・Google / Commons',
      inaturalist: 'iNaturalist',
      wikipedia: 'Wikipedia',
      biodb: 'iNaturalist・Wikipedia',
      gbif: 'GBIF',
      obis: 'OBIS',
      worms: 'WoRMS',
      col: 'Catalogue of Life',
      google: 'Google / Commons'
    };
    const sourceDesc = sourceDescMap[sourceMode] || sourceDescMap.all;
    if (statusEl) statusEl.textContent = `「${query}」の CC0 / CC BY 写真を ${sourceDesc} から検索中...`;
    if (gridEl) gridEl.innerHTML = '';

    const result = await SERVICES.searchImages(query, state.settings, {
      scientificName: editSci || (/^[A-Za-z][a-z]+(?:\s+[a-z-]+){1,2}$/.test(query) ? query : ''),
      name: editName || (query !== editSci ? query : ''),
      source: sourceMode
    });
    if (reqId !== imageSearchSeq) return;
    if (runBtn) runBtn.disabled = false;

    const extLinksHtml = Array.isArray(result.externalLinks) && result.externalLinks.length > 0
      ? result.externalLinks
          .map(
            (lnk) =>
              `<a class="image-search-status-link" href="${escapeHtml(lnk.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(lnk.label)}</a>`
          )
          .join('')
      : '';

    if (!result.items || result.items.length === 0) {
      if (statusEl) {
        statusEl.innerHTML = `${escapeHtml(
          `${sourceDesc} で CC0 / CC BY（商用利用可）の写真候補が見つかりませんでした。学名（例: Mobula alfredi）で検索するか、別のソースまたは「Google画像検索を開く ↗」をご確認ください。`
        )}${extLinksHtml}`;
      }
      return;
    }

    if (statusEl) {
      statusEl.innerHTML = `${escapeHtml(
        `CC0 / CC BY のみ表示（${result.provider}）：${result.items.length}件 — CC BY はメモにクレジットが自動表記されます`
      )}${extLinksHtml}`;
    }

    gridEl.innerHTML = result.items
      .map((it, idx) => {
        const srcName = it.source || 'Web';
        const srcCls = srcName.includes('iNaturalist')
          ? 'is-inat'
          : srcName.includes('Wikipedia')
          ? 'is-wiki'
          : srcName.includes('GBIF')
          ? 'is-gbif'
          : srcName.includes('OBIS')
          ? 'is-obis'
          : srcName.includes('WoRMS')
          ? 'is-worms'
          : srcName.includes('Catalogue of Life')
          ? 'is-col'
          : '';
        const licType = it.licenseType === 'CC0' ? 'CC0' : 'CC BY';
        const licLabel = it.licenseLabel || licType;
        const licCls = licType === 'CC0' ? 'is-cc0' : 'is-ccby';
        const creditMemo = SERVICES.formatPhotoCreditMemo(it);
        return `
        <div class="image-search-card">
          <div class="image-search-thumb">
            <img src="${escapeHtml(it.thumbnailUrl || it.imageUrl)}" alt="${escapeHtml(it.title)}" loading="lazy" />
            <span class="image-search-source-badge ${srcCls}">${escapeHtml(srcName)}</span>
            <span class="image-search-license-badge ${licCls}" title="${licType === 'CC0' ? '商用OK・クレジット不要' : '商用OK・メモにクレジット表記を自動記入'}">${escapeHtml(licLabel)}</span>
          </div>
          <div class="image-search-meta">
            <div class="image-search-title" title="${escapeHtml(creditMemo || it.title)}">${escapeHtml(it.title)}</div>
            ${creditMemo ? `<div class="image-search-credit" title="${escapeHtml(creditMemo)}">${escapeHtml(creditMemo)}</div>` : '<div class="image-search-credit is-cc0-note">CC0（クレジット不要）</div>'}
            <button type="button" class="btn btn-primary btn-sm" style="padding:4px 6px;font-size:0.72rem;width:100%;" data-pick-search-img="${idx}">
              この画像を保存・登録
            </button>
          </div>
        </div>`;
      })
      .join('');

    gridEl.querySelectorAll('[data-pick-search-img]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const picked = result.items[Number(btn.dataset.pickSearchImg)];
        if (!picked || !picked.imageUrl) return;
        btn.disabled = true;
        btn.textContent = '保存中...';
        try {
          const spName = document.getElementById('edit-name')?.value.trim() || query;
          const newMedia = await SERVICES.importImageUrlToMedia(picked.imageUrl, spName, state.settings);
          // CC BY の場合はメモ（caption）にクレジット表記を自動記入、CC0 は空欄のまま
          newMedia.caption = SERVICES.formatPhotoCreditMemo(picked);
          // Remove default placeholder icon if present
          state.editorMedia = state.editorMedia.filter(
            (m) => !(m.caption === '画像未設定' || String(m.src).endsWith('/icon.svg'))
          );
          if (!state.editorMedia.some((m) => m.type === 'image' && m.isThumbnail)) {
            newMedia.isThumbnail = true;
          }
          const warn = newMedia.uploadWarning || '';
          delete newMedia.uploadWarning;
          state.editorMedia.push(newMedia);
          renderEditorMediaManager();
          document.getElementById('image-search-panel')?.classList.add('hidden');
          const licNote = picked.licenseType === 'CC BY' ? '（メモにクレジット表記を記入）' : '（CC0）';
          showToast(
            newMedia.storageProvider === 'google_drive'
              ? `${picked.source || '検索'}の画像をGoogleドライブへ保存・登録しました${licNote}`
              : warn || `${picked.source || '検索'}の画像を登録しました${licNote}`
          );
        } catch {
          btn.disabled = false;
          btn.textContent = 'この画像を保存・登録';
          showToast('画像の登録に失敗しました');
        }
      });
    });
  }

  async function handleAutoFetchBioPhoto() {
    const sci = document.getElementById('edit-sci-name')?.value.trim() || '';
    const name = document.getElementById('edit-name')?.value.trim() || '';
    const btn = document.getElementById('auto-fetch-bio-photo-btn');
    if (!sci && !name) {
      showToast('先に「学名」または「名前」を入力してください');
      document.getElementById('edit-sci-name')?.focus();
      return;
    }

    const origText = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '取得・保存中...';
    }
    showToast(`iNaturalist / Wikipedia から「${sci || name}」の写真を取得中...`);

    try {
      const res = await SERVICES.autoFetchSpeciesPhoto({ scientificName: sci, name }, state.settings);
      if (!res.ok || !res.media) {
        showToast(res.message || '写真が見つかりませんでした');
        openImageSearchPanel(true);
        return;
      }

      const newMedia = res.media;
      const warn = res.warning || '';
      delete newMedia.uploadWarning;

      state.editorMedia = state.editorMedia.filter(
        (m) => !(m.caption === '画像未設定' || String(m.src).endsWith('/icon.svg'))
      );
      if (!state.editorMedia.some((m) => m.type === 'image' && m.isThumbnail)) {
        newMedia.isThumbnail = true;
      }
      state.editorMedia.push(newMedia);
      renderEditorMediaManager();
      document.getElementById('image-search-panel')?.classList.add('hidden');

      const srcName = res.picked?.source || 'iNaturalist / Wikipedia';
      showToast(
        newMedia.storageProvider === 'google_drive'
          ? `${srcName} から写真を自動取得しGoogleドライブへ保存しました`
          : warn || `${srcName} から写真を自動取得しました（保存ボタンで確定）`
      );
    } catch (err) {
      showToast(`写真自動取得エラー: ${err?.message || '通信エラー'}`);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = origText;
      }
    }
  }

  function renderEditorMediaManager() {
    const container = document.getElementById('edit-media-manager');
    if (state.editorMedia.length === 0) {
      container.innerHTML = '<div style="grid-column:1/-1;font-size:0.78rem;color:var(--text-muted);padding:4px 0;">写真・動画を複数添付できます。各メディアにメモ書きを付けたり、サムネイル画像を選べます。</div>';
      return;
    }

    container.innerHTML = state.editorMedia
      .map((m, idx) => {
        const isThumb = m.type === 'image' && m.isThumbnail;
        const preview = m.type === 'video'
          ? '<div class="media-thumb-video" style="font-size:0.8rem;">▶ 動画</div>'
          : `<img src="${escapeHtml(m.src)}" alt="" />`;
        const thumbBtn = m.type === 'image'
          ? `<button type="button" class="thumb-pick-btn ${isThumb ? 'active' : ''}" data-ed-thumb="${idx}">${isThumb ? ICONS.get('starFilled') : ICONS.get('star')}<span>${isThumb ? 'サムネ' : '選択'}</span></button>`
          : `<span class="provider-pill">動画</span>`;
        return `
          <div class="media-manager-item ${isThumb ? 'is-thumb' : ''}">
            <div class="media-manager-preview">${preview}</div>
            <div class="media-manager-actions">
              ${thumbBtn}
              <button type="button" class="btn btn-sm" style="padding:2px 6px;font-size:0.7rem;" data-ed-del="${idx}" aria-label="削除">×</button>
            </div>
            <div class="media-memo-wrap">
              <input type="text" class="media-memo-input" data-ed-memo="${idx}" value="${escapeHtml(m.caption || '')}" placeholder="メモ書き（撮影地・特徴など）" aria-label="メディアのメモ" />
            </div>
          </div>`;
      })
      .join('');

    container.querySelectorAll('[data-ed-thumb]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.edThumb);
        state.editorMedia.forEach((m, i) => {
          m.isThumbnail = m.type === 'image' && i === idx;
        });
        renderEditorMediaManager();
      });
    });

    container.querySelectorAll('[data-ed-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.edDel);
        const removed = state.editorMedia.splice(idx, 1)[0];
        if (removed?.isThumbnail) {
          const firstImg = state.editorMedia.find((m) => m.type === 'image');
          if (firstImg) firstImg.isThumbnail = true;
        }
        renderEditorMediaManager();
      });
    });

    container.querySelectorAll('[data-ed-memo]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const idx = Number(inp.dataset.edMemo);
        if (state.editorMedia[idx]) {
          state.editorMedia[idx].caption = inp.value;
        }
      });
    });
  }

  function setEditorRarity(val) {
    const lvl = normalizeRarity(val);
    const hidden = document.getElementById('edit-rarity');
    const lbl = document.getElementById('edit-rarity-label');
    const clearBtn = document.getElementById('edit-rarity-clear-btn');
    if (hidden) hidden.value = String(lvl);
    document.querySelectorAll('#edit-rarity-picker [data-rarity-val]').forEach((btn) => {
      const n = Number.parseInt(btn.dataset.rarityVal || '0', 10);
      const active = lvl > 0 && n <= lvl;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(lvl === n));
    });
    if (lbl) {
      const meta = getRarityMeta(lvl);
      lbl.textContent = meta ? `${meta.stars}（${meta.label}）` : '未設定';
    }
    if (clearBtn) {
      clearBtn.classList.toggle('hidden', lvl <= 0);
    }
  }

  function setEditorStatusFlags(flags = []) {
    const container = document.getElementById('edit-status-flags-checks');
    if (!container) return;
    const set = new Set(Array.isArray(flags) ? flags : []);
    container.innerHTML = getStatusBadgeDefs()
      .map((b) => {
        const colCls = getBadgeColorClass(b.color);
        const checked = set.has(b.id) ? 'checked' : '';
        return `<label class="status-flag-pill ${colCls}"><input type="checkbox" data-edit-status-id="${escapeHtml(b.id)}" value="${escapeHtml(b.id)}" ${checked} /><span class="status-chip-icon ${colCls}">${getBadgeSvg(b.icon)}</span><span>${escapeHtml(b.label)}</span></label>`;
      })
      .join('');
  }

  function readEditorStatusFlags() {
    const container = document.getElementById('edit-status-flags-checks');
    if (!container) return [];
    const checkedIds = new Set(
      Array.from(container.querySelectorAll('[data-edit-status-id]:checked')).map((el) => el.dataset.editStatusId)
    );
    return getStatusBadgeDefs()
      .map((b) => b.id)
      .filter((id) => checkedIds.has(id));
  }

  function openEditorModal(speciesToEdit = null, options = {}) {
    const form = document.getElementById('species-editor-form');
    form.reset();
    const aiBanner = document.getElementById('ai-autofill-status');
    aiBanner.classList.add('hidden');
    aiBanner.textContent = '';

    const candBox = document.getElementById('sci-name-candidates');
    if (candBox) {
      candBox.classList.add('hidden');
      candBox.innerHTML = '';
    }
    state.editorBioState = {
      candidates: [],
      selectedSciName: speciesToEdit?.scientificName || '',
      bioFilledClassification: Boolean(speciesToEdit)
    };

    const title = document.getElementById('editor-modal-title');
    if (speciesToEdit) {
      title.textContent = `「${speciesToEdit.name}」を編集`;
      document.getElementById('edit-id').value = speciesToEdit.id;
      document.getElementById('edit-name').value = speciesToEdit.name || '';
      document.getElementById('edit-reading').value = speciesToEdit.reading || '';
      document.getElementById('edit-local-name').value = speciesToEdit.localName || '';
      document.getElementById('edit-size').value = speciesToEdit.size || '';
      setEditorRarity(speciesToEdit.rarity || 0);
      setEditorStatusFlags(speciesToEdit.statusFlags || []);
      const majorVal = speciesToEdit.realm === 'marine' ? 'marine' : (speciesToEdit.category || '昆虫');
      document.getElementById('edit-realm').value = majorVal;
      populateEditorCategories(majorVal, majorVal === 'marine' ? speciesToEdit.category : '');
      document.getElementById('edit-common-category').value = speciesToEdit.commonCategory || '';
      renderEditorCommonCategoryPresets();
      state.editorHabitatPlaces = Array.isArray(speciesToEdit.habitatPlaces) ? [...speciesToEdit.habitatPlaces] : [];
      renderEditorHabitatPlaces();
      document.getElementById('edit-tax-kingdom').value = speciesToEdit.taxonomy?.kingdom || '';
      document.getElementById('edit-tax-phylum').value = speciesToEdit.taxonomy?.phylum || '';
      document.getElementById('edit-tax-class').value = speciesToEdit.taxonomy?.class || '';
      document.getElementById('edit-tax-order').value = speciesToEdit.taxonomy?.order || '';
      document.getElementById('edit-tax-family').value = speciesToEdit.taxonomy?.family || '';
      document.getElementById('edit-tax-genus').value = speciesToEdit.taxonomy?.genus || '';
      document.getElementById('edit-sci-name').value = speciesToEdit.scientificName || '';
      document.getElementById('edit-foreign-names').value = (speciesToEdit.foreignNames || [])
        .map((f) => `${f.country} | ${f.language} | ${f.name}`)
        .join('\n');
      document.getElementById('edit-basic-info').value = speciesToEdit.basicInfo || '';
      document.getElementById('edit-etymology').value = speciesToEdit.etymology || '';
      document.getElementById('edit-habitat').value = speciesToEdit.habitat || '';
      document.getElementById('edit-ecology').value = speciesToEdit.ecology || '';
      document.getElementById('edit-caution').value = speciesToEdit.caution || '';
      document.getElementById('edit-tags').value = (speciesToEdit.tags || []).join(', ');
      state.editorMedia = structuredClone(speciesToEdit.media || []);
    } else {
      title.textContent = options.title || '新しい生き物を登録';
      document.getElementById('edit-id').value = '';
      setEditorRarity(state.filters.rarities?.[0] || 0);
      setEditorStatusFlags(state.filters.statusFlags || []);
      const activeKind = getPrimarySelectedKind();
      document.getElementById('edit-realm').value = activeKind;
      populateEditorCategories(activeKind, activeKind === 'marine' ? (state.filters.categories[0] || undefined) : '');
      document.getElementById('edit-common-category').value = state.filters.commonCategories[0] || '';
      renderEditorCommonCategoryPresets();
      state.editorHabitatPlaces = Array.isArray(state.filters.habitatPlaces) ? [...state.filters.habitatPlaces] : [];
      renderEditorHabitatPlaces();
      state.editorMedia = [];
    }

    renderEditorMediaManager();
    updateDriveShortcutLinks(state.settings.driveFolderId);
    const editorModalEl = document.getElementById('editor-modal');
    const editorBodyEl = editorModalEl?.querySelector('.modal-body');
    const editorPanelEl = editorModalEl?.querySelector('.modal-panel');
    editorModalEl?.classList.remove('hidden');
    document.body.style.overflow = 'hidden';

    // 画像がない場合は自動で画像検索パネルを開く（学名を初期値として使用）
    const searchPanel = document.getElementById('image-search-panel');
    if (!options.skipAutoImageSearch && !hasRealImage(state.editorMedia)) {
      openImageSearchPanel(Boolean(speciesToEdit && (speciesToEdit.scientificName || speciesToEdit.name)));
    } else {
      searchPanel?.classList.add('hidden');
    }

    // 起動時は必ず上部から表示し、新規登録時は上から入力できるよう名前欄にフォーカス
    const focusAndResetTop = () => {
      if (editorBodyEl) editorBodyEl.scrollTop = 0;
      if (editorPanelEl) editorPanelEl.scrollTop = 0;
      if (!speciesToEdit) {
        const nameEl = document.getElementById('edit-name');
        if (nameEl) {
          try {
            nameEl.focus({ preventScroll: true });
          } catch {
            nameEl.focus();
          }
        }
      }
      if (editorBodyEl) editorBodyEl.scrollTop = 0;
      if (editorPanelEl) editorPanelEl.scrollTop = 0;
    };
    focusAndResetTop();
    requestAnimationFrame(focusAndResetTop);
    if (!speciesToEdit) {
      setTimeout(focusAndResetTop, 60);
    }
  }

  function closeEditorModal() {
    document.getElementById('editor-modal').classList.add('hidden');
    if (document.getElementById('detail-modal').classList.contains('hidden')) {
      document.body.style.overflow = '';
    }
  }

  function parseEditorForeignNamesTextarea() {
    const raw = document.getElementById('edit-foreign-names')?.value || '';
    return raw
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const parts = line.split('|').map((s) => s.trim());
        const country = parts[0] || '';
        const language = parts[1] || '外国語';
        const name = parts[2] || '';
        return {
          country,
          language,
          langCode: SERVICES.inferLangCode(language, country),
          name
        };
      })
      .filter((f) => f.name);
  }

  function mergeEditorForeignNames(incomingList, { onlyAddMissing = true } = {}) {
    const el = document.getElementById('edit-foreign-names');
    if (!el || !Array.isArray(incomingList) || incomingList.length === 0) return 0;
    const current = onlyAddMissing ? parseEditorForeignNamesTextarea() : [];
    const seenLangs = new Set(
      current.map((f) => String(f.langCode || SERVICES.inferLangCode(f.language, f.country)).split('-')[0].toLowerCase())
    );
    let added = 0;
    incomingList.forEach((f) => {
      if (!f || !f.name) return;
      const code = String(f.langCode || SERVICES.inferLangCode(f.language, f.country)).split('-')[0].toLowerCase();
      if (onlyAddMissing && seenLangs.has(code)) return;
      seenLangs.add(code);
      current.push({
        country: f.country || '',
        language: f.language || '外国語',
        langCode: f.langCode || SERVICES.inferLangCode(f.language, f.country),
        name: f.name
      });
      added++;
    });
    if (added > 0 || !onlyAddMissing) {
      el.value = current.map((f) => `${f.country} | ${f.language} | ${f.name}`).join('\n');
    }
    return added;
  }

  function getEditorRemainingBlankLabels() {
    const checks = [
      ['edit-reading', '読み仮名'],
      ['edit-local-name', '方言名・別名'],
      ['edit-size', 'サイズ'],
      ['edit-basic-info', '基本情報'],
      ['edit-etymology', '命名由来'],
      ['edit-habitat', '生息域'],
      ['edit-ecology', '生態'],
      ['edit-tags', 'タグ']
    ];
    return checks
      .filter(([id]) => !String(document.getElementById(id)?.value || '').trim())
      .map(([, label]) => label);
  }

  function renderSciNameCandidates(candidates, selectedSci = '') {
    const box = document.getElementById('sci-name-candidates');
    if (!box) return;
    if (!Array.isArray(candidates) || candidates.length === 0) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }

    box.classList.remove('hidden');
    box.innerHTML = `
      <div class="sci-name-candidates-head">
        <span>学名候補（${candidates.length}件）— 選択すると iNaturalist / Wikipedia の項目を自動入力します</span>
        <button type="button" id="close-sci-candidates-btn" class="btn btn-sm" style="padding:2px 7px;font-size:0.7rem;">閉じる</button>
      </div>
      <div class="sci-name-cand-list">
        ${candidates
          .map((c, idx) => {
            const isSel = selectedSci && c.scientificName.toLowerCase() === selectedSci.toLowerCase();
            const thumbHtml = c.thumbnailUrl
              ? `<img class="sci-name-cand-thumb" src="${escapeHtml(c.thumbnailUrl)}" alt="" loading="lazy" />`
              : `<span class="sci-name-cand-thumb-placeholder" aria-hidden="true">🧬</span>`;
            const subNames = [c.japaneseName, c.englishName].filter(Boolean).join(' / ');
            return `
              <button type="button" class="sci-name-cand-card ${isSel ? 'is-selected' : ''}" data-sci-cand-idx="${idx}">
                ${thumbHtml}
                <span class="sci-name-cand-info">
                  <span class="sci-name-cand-sci">${escapeHtml(c.scientificName)}</span>
                  ${subNames ? `<span class="sci-name-cand-sub">${escapeHtml(subNames)}</span>` : ''}
                  <span class="sci-name-cand-badge">${escapeHtml(c.source)}${isSel ? ' · 選択中' : ''}</span>
                </span>
              </button>
            `;
          })
          .join('')}
      </div>
    `;

    document.getElementById('close-sci-candidates-btn')?.addEventListener('click', () => {
      box.classList.add('hidden');
    });

    box.querySelectorAll('[data-sci-cand-idx]').forEach((card) => {
      card.addEventListener('click', () => {
        const idx = Number.parseInt(card.dataset.sciCandIdx, 10);
        const picked = candidates[idx];
        if (picked) selectScientificNameCandidate(picked);
      });
    });
  }

  function applyBioEnrichPatchToEditorForm(patch) {
    if (!patch || typeof patch !== 'object') return [];
    const filled = [];
    const setIfBlank = (id, val, label) => {
      const el = document.getElementById(id);
      if (!el || !val || !String(val).trim()) return;
      if (!el.value.trim()) {
        el.value = String(val).trim();
        if (label) filled.push(label);
      }
    };

    if (patch.realm) {
      const majorVal = patch.realm === 'marine' ? 'marine' : (patch.category || '動物');
      const realmEl = document.getElementById('edit-realm');
      if (realmEl) {
        realmEl.value = majorVal;
        populateEditorCategories(majorVal, patch.realm === 'marine' ? (patch.category || '') : '');
      }
      if (patch.commonCategory) {
        const commonEl = document.getElementById('edit-common-category');
        if (commonEl) {
          commonEl.value = patch.commonCategory;
          renderEditorCommonCategoryPresets();
        }
      }
      state.editorBioState.bioFilledClassification = true;
      filled.push('種類' + (patch.realm === 'marine' && patch.category ? '・分類' : '') + (patch.commonCategory ? '・形' : ''));
    } else if (patch.category || patch.commonCategory) {
      const curMajor = document.getElementById('edit-realm')?.value || 'marine';
      if (curMajor === 'marine' && patch.category) {
        populateEditorCategories('marine', patch.category);
        filled.push('分類');
      }
      if (patch.commonCategory) {
        const commonEl = document.getElementById('edit-common-category');
        if (commonEl && !commonEl.value.trim()) {
          commonEl.value = patch.commonCategory;
          renderEditorCommonCategoryPresets();
          filled.push('形');
        }
      }
      state.editorBioState.bioFilledClassification = true;
    }

    if (patch.scientificName) {
      const sciEl = document.getElementById('edit-sci-name');
      if (sciEl && !sciEl.value.trim()) {
        sciEl.value = patch.scientificName;
        filled.push('学名');
      }
    }

    setIfBlank('edit-reading', patch.reading, '読み仮名');
    setIfBlank('edit-size', patch.size, 'サイズ');

    if (patch.taxonomy) {
      let taxAdded = 0;
      const map = [
        ['edit-tax-kingdom', 'kingdom'],
        ['edit-tax-phylum', 'phylum'],
        ['edit-tax-class', 'class'],
        ['edit-tax-order', 'order'],
        ['edit-tax-family', 'family'],
        ['edit-tax-genus', 'genus']
      ];
      map.forEach(([id, key]) => {
        const el = document.getElementById(id);
        if (el && !el.value.trim() && patch.taxonomy[key]) {
          el.value = patch.taxonomy[key];
          taxAdded++;
        }
      });
      if (taxAdded > 0) filled.push(`生物学的グループ(+${taxAdded})`);
    }

    if (Array.isArray(patch.foreignNames) && patch.foreignNames.length > 0) {
      const addedFn = mergeEditorForeignNames(patch.foreignNames, { onlyAddMissing: true });
      if (addedFn > 0) filled.push(`外国語名(+${addedFn})`);
    }

    setIfBlank('edit-basic-info', patch.basicInfo, '基本情報');
    setIfBlank('edit-habitat', patch.habitat, '生息域');
    setIfBlank('edit-ecology', patch.ecology, '生態');
    setIfBlank('edit-etymology', patch.etymology, '命名由来');

    return filled;
  }

  async function selectScientificNameCandidate(cand) {
    if (!cand || !cand.scientificName) return;
    const sci = cand.scientificName.trim();
    const banner = document.getElementById('ai-autofill-status');
    const searchBtn = document.getElementById('search-sci-name-btn');
    const aiBtn = document.getElementById('ai-autofill-btn');

    state.editorBioState.selectedSciName = sci;
    const sciEl = document.getElementById('edit-sci-name');
    if (sciEl) sciEl.value = sci;

    // 名前欄が空なら候補の和名を入れる
    const nameEl = document.getElementById('edit-name');
    if (nameEl && !nameEl.value.trim() && cand.japaneseName) {
      nameEl.value = cand.japaneseName;
    }

    // 候補の選択状態を更新
    renderSciNameCandidates(state.editorBioState.candidates, sci);

    // 画像検索欄の初期値を学名に即座に反映
    const qInput = document.getElementById('image-search-query');
    if (qInput) qInput.value = sci;
    updateGoogleImagesExternalLink(sci);

    if (searchBtn) searchBtn.disabled = true;
    if (aiBtn) aiBtn.disabled = true;
    if (banner) {
      banner.className = 'ai-status-banner';
      banner.textContent = `学名「${sci}」を確定しました。iNaturalist / Wikipedia から分かる項目を取得中...`;
      banner.classList.remove('hidden');
    }

    const isNewRecord = !document.getElementById('edit-id')?.value;
    const curMajor = document.getElementById('edit-realm')?.value || 'marine';
    const curSub = document.getElementById('edit-category')?.value || '';
    const curCommon = document.getElementById('edit-common-category')?.value.trim() || '';

    // 新規登録でまだ自動分類されていない場合は分類も iNaturalist / Wikipedia から判定させる
    const allowClassInfer = isNewRecord && !state.editorBioState.bioFilledClassification;
    const snapshot = {
      name: nameEl?.value.trim() || cand.japaneseName || '',
      scientificName: sci,
      realm: allowClassInfer ? '' : (curMajor === 'marine' ? 'marine' : 'terrestrial'),
      category: allowClassInfer ? '' : (curMajor === 'marine' ? curSub : curMajor),
      commonCategory: allowClassInfer ? '' : (curMajor === 'marine' ? curCommon : curSub),
      reading: document.getElementById('edit-reading')?.value.trim() || '',
      size: document.getElementById('edit-size')?.value.trim() || '',
      taxonomy: {
        kingdom: document.getElementById('edit-tax-kingdom')?.value.trim() || '',
        phylum: document.getElementById('edit-tax-phylum')?.value.trim() || '',
        class: document.getElementById('edit-tax-class')?.value.trim() || '',
        order: document.getElementById('edit-tax-order')?.value.trim() || '',
        family: document.getElementById('edit-tax-family')?.value.trim() || '',
        genus: document.getElementById('edit-tax-genus')?.value.trim() || ''
      },
      foreignNames: parseEditorForeignNamesTextarea(),
      basicInfo: document.getElementById('edit-basic-info')?.value.trim() || '',
      habitat: document.getElementById('edit-habitat')?.value.trim() || '',
      ecology: document.getElementById('edit-ecology')?.value.trim() || '',
      etymology: document.getElementById('edit-etymology')?.value.trim() || '',
      media: state.editorMedia
    };

    try {
      const res = await SERVICES.enrichSpeciesFromSources(
        snapshot,
        {
          sources: { inaturalist: true, wikipedia: true, commons: false, google: false },
          fields: {
            majorKind: true,
            categoryGroup: true,
            commonCategory: true,
            photo: false,
            scientificName: false,
            reading: true,
            taxonomy: true,
            foreignNames: true,
            basicInfo: true,
            size: true,
            habitat: true,
            ecology: true,
            etymology: true
          },
          taxonomy: TAXONOMY
        },
        state.settings
      );

      const applied = applyBioEnrichPatchToEditorForm(res.patch);
      const remaining = getEditorRemainingBlankLabels();
      const srcText = (res.sourcesUsed || []).length > 0 ? res.sourcesUsed.join(' / ') : 'iNaturalist / Wikipedia';

      if (banner) {
        banner.className = 'ai-status-banner ok';
        const filledMsg =
          applied.length > 0
            ? `学名「${sci}」で ${srcText} から ${applied.join('・')} を自動入力しました。`
            : `学名「${sci}」を設定しました（${srcText} に追加できる新規項目はありませんでした）。`;
        const remainMsg =
          remaining.length > 0
            ? `空欄（${remaining.slice(0, 4).join('・')}${remaining.length > 4 ? 'など' : ''}）は「AIで空欄を補完」で補完できます。`
            : '';
        banner.textContent = `${filledMsg}${remainMsg}`;
      }
    } catch {
      if (banner) {
        banner.className = 'ai-status-banner warn';
        banner.textContent = `学名「${sci}」を設定しました（iNaturalist / Wikipedia の詳細取得に失敗しました）。「AIで空欄を補完」もお試しください。`;
      }
    } finally {
      if (searchBtn) searchBtn.disabled = false;
      if (aiBtn) aiBtn.disabled = false;
    }

    // 未登録写真があれば、特定した学名を初期値にして画像検索を実行
    if (!hasRealImage(state.editorMedia)) {
      openImageSearchPanel(true);
    }
  }

  async function handleSearchScientificName() {
    const nameInput = document.getElementById('edit-name');
    const sciInput = document.getElementById('edit-sci-name');
    const btn = document.getElementById('search-sci-name-btn');
    const banner = document.getElementById('ai-autofill-status');
    const query = (nameInput?.value || '').trim() || (sciInput?.value || '').trim();

    if (!query) {
      if (banner) {
        banner.className = 'ai-status-banner warn';
        banner.textContent = '先に「名前（和名）」または「学名」を入力してから「学名を検索」を押してください。';
        banner.classList.remove('hidden');
      }
      nameInput?.focus();
      return;
    }

    const origLabel = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '検索中...';
    }
    if (banner) {
      banner.className = 'ai-status-banner';
      banner.textContent = `「${query}」の学名候補を iNaturalist / Wikipedia から検索中...`;
      banner.classList.remove('hidden');
    }

    try {
      const candidates = await SERVICES.searchScientificNameCandidates(query);
      state.editorBioState.candidates = candidates;

      if (candidates.length === 0) {
        renderSciNameCandidates([], '');
        if (banner) {
          banner.className = 'ai-status-banner warn';
          banner.textContent = `「${query}」の学名候補が見つかりませんでした。表記を変えるか「AIで空欄を補完」をお試しください。`;
        }
        return;
      }

      const exact = candidates.find((c) => c.exactMatch);
      renderSciNameCandidates(candidates, exact ? exact.scientificName : '');

      if (candidates.length === 1 || exact) {
        await selectScientificNameCandidate(exact || candidates[0]);
      } else if (banner) {
        banner.className = 'ai-status-banner ok';
        banner.textContent = `学名候補が ${candidates.length} 件見つかりました。該当する種を選択すると iNaturalist / Wikipedia から分かる項目を自動入力します。`;
      }
    } catch {
      if (banner) {
        banner.className = 'ai-status-banner warn';
        banner.textContent = '学名の検索中に通信エラーが発生しました。時間をおいて再度お試しください。';
      }
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = origLabel || '🔬 学名を検索';
      }
    }
  }

  function applyAiDataToEditorForm(d, includeName = false, options = {}) {
    if (!d) return { filledLabels: [] };
    const onlyBlank = options.onlyBlank !== false;
    const filledLabels = [];

    const setField = (id, val, label) => {
      const el = document.getElementById(id);
      if (!el) return;
      const cleanVal = String(val || '').trim();
      if (onlyBlank) {
        if (!el.value.trim() && cleanVal) {
          el.value = cleanVal;
          if (label) filledLabels.push(label);
        }
      } else {
        el.value = cleanVal;
        if (cleanVal && label) filledLabels.push(label);
      }
    };

    if (includeName && d.name) {
      setField('edit-name', d.name, '名前');
    }

    setField('edit-reading', d.reading, '読み仮名');
    setField('edit-local-name', d.localName, '方言名・別名');
    setField('edit-size', d.size, 'サイズ');

    const curCommon = document.getElementById('edit-common-category')?.value.trim() || '';
    const shouldApplyClassification =
      !onlyBlank ||
      (!state.editorBioState.bioFilledClassification && !curCommon);

    if (d.realm && shouldApplyClassification) {
      const majorVal = d.realm === 'marine' ? 'marine' : (d.category || '動物');
      document.getElementById('edit-realm').value = majorVal;
      populateEditorCategories(majorVal, d.realm === 'marine' ? d.category : '');
      const commonEl = document.getElementById('edit-common-category');
      if (commonEl) {
        commonEl.value = d.commonCategory || '';
        renderEditorCommonCategoryPresets();
      }
      filledLabels.push('種類・形');
    } else if (onlyBlank && d.commonCategory && !curCommon) {
      const commonEl = document.getElementById('edit-common-category');
      if (commonEl) {
        commonEl.value = d.commonCategory;
        renderEditorCommonCategoryPresets();
        filledLabels.push('形');
      }
    }

    let taxAdded = 0;
    [
      ['edit-tax-kingdom', d.taxonomy?.kingdom],
      ['edit-tax-phylum', d.taxonomy?.phylum],
      ['edit-tax-class', d.taxonomy?.class],
      ['edit-tax-order', d.taxonomy?.order],
      ['edit-tax-family', d.taxonomy?.family],
      ['edit-tax-genus', d.taxonomy?.genus]
    ].forEach(([id, val]) => {
      const el = document.getElementById(id);
      if (!el) return;
      const cleanVal = String(val || '').trim();
      if (onlyBlank) {
        if (!el.value.trim() && cleanVal) {
          el.value = cleanVal;
          taxAdded++;
        }
      } else {
        el.value = cleanVal;
        if (cleanVal) taxAdded++;
      }
    });
    if (taxAdded > 0) filledLabels.push('生物学的グループ');

    setField('edit-sci-name', d.scientificName, '学名');

    if (Array.isArray(d.foreignNames) && d.foreignNames.length > 0) {
      const addedFn = mergeEditorForeignNames(d.foreignNames, { onlyAddMissing: onlyBlank });
      if (addedFn > 0) filledLabels.push('外国語名');
    } else if (!onlyBlank) {
      const fnEl = document.getElementById('edit-foreign-names');
      if (fnEl) fnEl.value = '';
    }

    setField('edit-basic-info', d.basicInfo, '基本情報');
    setField('edit-etymology', d.etymology, '命名由来');
    setField('edit-habitat', d.habitat, '生息域');
    if (d.habitat && (!state.editorHabitatPlaces || state.editorHabitatPlaces.length === 0)) {
      const inferredHabs = SERVICES.inferHabitatPlacesFromText(
        d.habitat,
        document.getElementById('edit-realm')?.value === 'marine' ? 'marine' : 'terrestrial'
      );
      if (inferredHabs.length > 0) {
        state.editorHabitatPlaces = inferredHabs;
        renderEditorHabitatPlaces();
        filledLabels.push('生息場所');
      }
    }
    setField('edit-ecology', d.ecology, '生態');
    setField('edit-caution', d.caution, '保護状況・注意');
    setField('edit-tags', Array.isArray(d.tags) ? d.tags.join(', ') : '', 'タグ');

    return { filledLabels };
  }

  async function handleAiAutofill() {
    const nameInput = document.getElementById('edit-name');
    const sciInput = document.getElementById('edit-sci-name');
    const btn = document.getElementById('ai-autofill-btn');
    const banner = document.getElementById('ai-autofill-status');
    const name = nameInput.value.trim();
    const sci = sciInput?.value.trim() || '';

    if (!name && !sci) {
      banner.className = 'ai-status-banner warn';
      banner.textContent = '先に「名前（和名）」を入力（または「学名を検索」）してから AIで空欄を補完 を押してください。';
      banner.classList.remove('hidden');
      nameInput.focus();
      return;
    }

    btn.disabled = true;
    banner.className = 'ai-status-banner';
    banner.textContent = `「${name || sci}」${sci && name ? `（${sci}）` : ''}の空欄項目をAIで照会中...`;
    banner.classList.remove('hidden');

    const res = await SERVICES.autofillSpeciesByName(name, state.settings, { scientificName: sci });
    btn.disabled = false;

    let filledLabels = [];
    if (res.data) {
      const applied = applyAiDataToEditorForm(res.data, false, { onlyBlank: true });
      filledLabels = applied.filledLabels || [];
    }

    if (res.found) {
      banner.className = 'ai-status-banner ok';
      banner.textContent =
        filledLabels.length > 0
          ? `空欄だった ${filledLabels.length}項目（${filledLabels.join('・')}）をAIで補完しました（入力済み・iNaturalist/Wikipedia項目は保持）。`
          : '空欄に追加できるAI補完項目はありませんでした（現在の入力内容を保持しています）。';
    } else {
      banner.className = 'ai-status-banner warn';
      banner.textContent = res.message;
    }

    // 学名が新たに埋まった場合は画像検索の初期値も学名に同期
    const latestSci = document.getElementById('edit-sci-name')?.value.trim() || '';
    const qInput = document.getElementById('image-search-query');
    if (latestSci && qInput) {
      qInput.value = latestSci;
      updateGoogleImagesExternalLink(latestSci);
    }

    if (!hasRealImage(state.editorMedia)) {
      openImageSearchPanel(true);
    }
  }

  async function handleCameraAutofill(file) {
    if (!file) return;
    if (!file.type || !file.type.startsWith('image/')) {
      showToast('画像ファイルを選択または撮影してください');
      return;
    }

    const modalEl = document.getElementById('editor-modal');
    if (modalEl?.classList.contains('hidden')) {
      updateDriveShortcutLinks(state.settings.driveFolderId);
      openEditorModal(null, { skipAutoImageSearch: true });
    }

    const nameInput = document.getElementById('edit-name');
    const shouldAiIdentify = !nameInput?.value.trim();
    const btn = document.getElementById('ai-autofill-btn');
    const banner = document.getElementById('ai-autofill-status');

    if (shouldAiIdentify) {
      if (btn) btn.disabled = true;
      banner.className = 'ai-status-banner';
      banner.textContent = '撮影した写真をGoogleドライブへ保存し、生き物をAI判定しています...';
      banner.classList.remove('hidden');
    } else {
      showToast('撮影した写真をGoogleドライブへ保存しています...');
    }

    const tasks = [SERVICES.uploadMediaFile(file, state.settings, formatNow())];
    if (shouldAiIdentify) {
      tasks.push(SERVICES.identifySpeciesFromImage(file, state.settings));
    }
    const [uploadOutcome, aiOutcome] = await Promise.allSettled(tasks);

    if (shouldAiIdentify && btn) btn.disabled = false;

    let uploadNote = '';
    if (uploadOutcome.status === 'fulfilled' && uploadOutcome.value) {
      const item = uploadOutcome.value;
      const warn = item.uploadWarning || '';
      delete item.uploadWarning;
      const hasThumb = state.editorMedia.some((m) => m.type === 'image' && m.isThumbnail);
      item.isThumbnail = !hasThumb;
      state.editorMedia.push(item);
      renderEditorMediaManager();
      document.getElementById('image-search-panel')?.classList.add('hidden');
      uploadNote = item.storageProvider === 'google_drive'
        ? '撮影した写真をGoogleドライブへ保存しました'
        : (warn || '撮影した写真を添付しました');
    } else {
      uploadNote = '写真の読み込みに失敗しました';
    }

    if (shouldAiIdentify) {
      const aiRes = aiOutcome && aiOutcome.status === 'fulfilled'
        ? aiOutcome.value
        : { found: false, message: '写真のAI判定に失敗しました。名前を手動入力して「AIで空欄を補完」もお試しください。', data: null };

      if (aiRes.found && aiRes.data) {
        applyAiDataToEditorForm(aiRes.data, true);
      }

      banner.className = `ai-status-banner ${aiRes.found ? 'ok' : 'warn'}`;
      banner.textContent = aiRes.message;

      if (!aiRes.found) {
        nameInput?.focus();
      }
    }

    if (uploadNote) {
      showToast(uploadNote);
    }
  }

  function handleEditorSubmit(e) {
    e.preventDefault();
    const id = document.getElementById('edit-id').value.trim();
    const majorVal = document.getElementById('edit-realm').value;
    const isAquatic = majorVal === 'marine';
    const realm = isAquatic ? 'marine' : 'terrestrial';
    const selectedCategoryDropdown = document.getElementById('edit-category').value.trim();
    const category = isAquatic ? (selectedCategoryDropdown || '魚類') : majorVal;
    const commonCategory = document.getElementById('edit-common-category')?.value.trim() || '';
    const customHabitatInput = document.getElementById('edit-habitat-place-custom');
    if (customHabitatInput && customHabitatInput.value.trim()) {
      addCustomEditorHabitatPlace();
    }
    const habitatPlaces = Array.from(
      new Set((Array.isArray(state.editorHabitatPlaces) ? state.editorHabitatPlaces : []).map((h) => String(h || '').trim()).filter(Boolean))
    );
    const foreignRaw = document.getElementById('edit-foreign-names').value.trim();
    const foreignNames = foreignRaw
      ? foreignRaw
          .split('\n')
          .map((line) => line.split('|').map((s) => s.trim()))
          .filter((parts) => parts.length >= 2 && parts[0])
          .map((parts) => {
            const country = parts[0];
            const language = parts.length >= 3 ? parts[1] : '外国語';
            const name = parts.length >= 3 ? parts[2] : parts[1];
            return { country, language, langCode: SERVICES.inferLangCode(language, country), name };
          })
      : [];

    const tags = document
      .getElementById('edit-tags')
      .value.split(/[,、\s]+/)
      .map((t) => t.trim().replace(/^#+/, ''))
      .filter(Boolean);

    const existing = id ? state.species.find((s) => s.id === id) : null;
    const media = state.editorMedia.length > 0
      ? structuredClone(state.editorMedia)
      : [{ id: 'm-' + Date.now(), type: 'image', src: './assets/icons/icon.svg', caption: '画像未設定', isThumbnail: true, storageProvider: 'local' }];

    const payload = normalizeSpeciesItem({
      id: existing ? existing.id : 'sp-' + Date.now(),
      name: document.getElementById('edit-name').value.trim(),
      reading: document.getElementById('edit-reading').value.trim(),
      localName: document.getElementById('edit-local-name').value.trim(),
      realm,
      category,
      commonCategory,
      habitatPlaces,
      marineZone: null,
      size: document.getElementById('edit-size').value.trim(),
      taxonomy: {
        kingdom: document.getElementById('edit-tax-kingdom').value.trim(),
        phylum: document.getElementById('edit-tax-phylum').value.trim(),
        class: document.getElementById('edit-tax-class').value.trim(),
        order: document.getElementById('edit-tax-order').value.trim(),
        family: document.getElementById('edit-tax-family').value.trim(),
        genus: document.getElementById('edit-tax-genus').value.trim()
      },
      scientificName: document.getElementById('edit-sci-name').value.trim(),
      foreignNames,
      basicInfo: document.getElementById('edit-basic-info').value.trim(),
      etymology: document.getElementById('edit-etymology').value.trim(),
      habitat: document.getElementById('edit-habitat').value.trim(),
      ecology: document.getElementById('edit-ecology').value.trim(),
      caution: document.getElementById('edit-caution').value.trim(),
      statusFlags: readEditorStatusFlags(),
      statusFlagsEdited: true,
      rarity: normalizeRarity(document.getElementById('edit-rarity')?.value || 0),
      media,
      tags: Array.from(new Set(tags)),
      comments: existing ? existing.comments || [] : []
    });

    if (payload.commonCategory) {
      ensureCommonCategoryPresetExists(payload.realm, payload.category, payload.commonCategory);
    }

    if (existing) {
      const idx = state.species.findIndex((s) => s.id === existing.id);
      state.species[idx] = payload;
      persistSpecies({ type: 'upsert', species: payload });
      closeEditorModal();
      renderAll();
      if (state.activeSpeciesId === payload.id) renderDetailModal(payload);
      showToast(`「${payload.name}」を更新しました`);
    } else {
      state.species.unshift(payload);
      persistSpecies({ type: 'upsert', species: payload });
      closeEditorModal();
      renderAll();
      showToast(`「${payload.name}」を図鑑に登録しました`);
    }
  }

  // =========================================================================
  // Hamburger Menu & Settings Drawer
  // =========================================================================
  function updateAdminConnectionSummary() {
    const el = document.getElementById('admin-connection-summary');
    if (!el) return;
    const hasDb = Boolean(state.settings.supabaseUrl && state.settings.supabaseAnonKey);
    const hasDrive = Boolean(state.settings.driveUploadUrl && state.settings.driveFolderId);
    const devUser = isDeveloperUser(state.userAuth.user) ? state.userAuth.user : null;
    if (hasDb || hasDrive) {
      const parts = [];
      if (hasDb) parts.push('Supabase DB');
      if (hasDrive) parts.push('Google ドライブ');
      el.textContent = devUser
        ? `✅ 開発者ログイン中（${devUser.email}）＋ JSON読込済（${parts.join(' / ')} 連携有効）`
        : `✅ JSON読込済（${parts.join(' / ')} 連携有効）`;
    } else if (devUser) {
      el.textContent = `✅ 開発者ログイン中（${devUser.email}）— 登録・編集が有効です。DB同期やGoogleドライブ保存を使う場合は下のボタンから yaeyama-admin-config.json を読み込んでください。`;
    } else {
      el.textContent = '⚠ 接続設定JSONが未読込です。下のボタンから yaeyama-admin-config.json を読み込んでください。';
    }
  }

  function populateSettingsInputs() {
    document.getElementById('setting-tts-engine').value = state.settings.ttsEngine;
    document.getElementById('setting-tts-rate').value = state.settings.ttsRate;
    document.getElementById('setting-tts-proxy').value = state.settings.ttsProxyUrl || '';

    document.getElementById('setting-media-provider').value = state.settings.mediaProvider;
    document.getElementById('setting-drive-folder').value = state.settings.driveFolderId;
    updateDriveShortcutLinks(state.settings.driveFolderId);
    document.getElementById('setting-drive-upload-url').value = state.settings.driveUploadUrl || '';
    document.getElementById('setting-image-search-url').value = state.settings.imageSearchUrl || '';
    document.getElementById('setting-supabase-url').value = state.settings.supabaseUrl || '';
    document.getElementById('setting-supabase-key').value = state.settings.supabaseAnonKey || '';
    document.getElementById('setting-supabase-bucket').value = state.settings.supabaseBucket || 'yaeyama-media';
    document.getElementById('setting-ai-endpoint').value = state.settings.aiEndpointUrl || '';
    updateAdminConnectionSummary();
    applyAdminModeUI();
  }

  function readSettingsInputs() {
    state.settings.ttsEngine = document.getElementById('setting-tts-engine').value;
    state.settings.ttsRate = document.getElementById('setting-tts-rate').value;
    state.settings.ttsProxyUrl = document.getElementById('setting-tts-proxy').value.trim();
    state.settings.mediaProvider = document.getElementById('setting-media-provider').value;
    state.settings.driveFolderId = document.getElementById('setting-drive-folder').value.trim() || CONFIG.defaultDriveFolderId;
    updateDriveShortcutLinks(state.settings.driveFolderId);
    state.settings.driveUploadUrl = document.getElementById('setting-drive-upload-url').value.trim();
    state.settings.imageSearchUrl = document.getElementById('setting-image-search-url').value.trim();
    state.settings.supabaseUrl = document.getElementById('setting-supabase-url').value.trim();
    state.settings.supabaseAnonKey = document.getElementById('setting-supabase-key').value.trim();
    state.settings.supabaseBucket = document.getElementById('setting-supabase-bucket').value.trim() || 'yaeyama-media';
    state.settings.aiEndpointUrl = document.getElementById('setting-ai-endpoint').value.trim();
    applyDerivedEndpoints();
    persistSettings();
  }

  function isDesktopSplitLayout() {
    return typeof window !== 'undefined' && window.innerWidth >= 1024;
  }

  function syncSearchSidebarLayout() {
    const headerEl = document.querySelector('.app-header');
    if (headerEl) {
      const h = Math.round(headerEl.getBoundingClientRect().height || headerEl.offsetHeight || 63);
      if (h > 0) {
        document.documentElement.style.setProperty('--app-header-height', `${h}px`);
      }
    }
    const drawer = document.getElementById('search-drawer');
    const backdrop = document.getElementById('search-drawer-backdrop');
    if (!drawer) return;
    if (isDesktopSplitLayout()) {
      drawer.classList.remove('open');
      backdrop?.classList.remove('open');
      drawer.setAttribute('aria-hidden', 'false');
      drawer.setAttribute('role', 'complementary');
      drawer.removeAttribute('aria-modal');
      document.getElementById('search-menu-btn')?.setAttribute('aria-expanded', 'false');
    } else {
      const isOpen = drawer.classList.contains('open');
      drawer.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
      drawer.setAttribute('role', 'dialog');
      drawer.setAttribute('aria-modal', 'true');
    }
    scheduleChipStripCollapseSync();
  }

  function openSearchDrawer() {
    closeDrawer();
    selectMainView('zukan', { subView: 'search' });
    setTimeout(() => document.getElementById('search-input')?.focus(), 60);
  }

  function closeSearchDrawer() {
    selectMainView('zukan', { subView: 'list' });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function openDrawer() {
    closeSearchDrawer();
    populateSettingsInputs();
    updateDataSummary();
    document.getElementById('drawer-backdrop').classList.add('open');
    document.getElementById('settings-drawer').classList.add('open');
    document.getElementById('settings-drawer').setAttribute('aria-hidden', 'false');
    document.getElementById('hamburger-btn').setAttribute('aria-expanded', 'true');
  }

  function closeDrawer() {
    document.getElementById('drawer-backdrop').classList.remove('open');
    document.getElementById('settings-drawer').classList.remove('open');
    document.getElementById('settings-drawer').setAttribute('aria-hidden', 'true');
    document.getElementById('hamburger-btn').setAttribute('aria-expanded', 'false');
  }

  // =========================================================================
  // Grid Thumbnail Size & Smartphone Pinch-In / Pinch-Out Zoom
  // =========================================================================
  function getGridColBounds() {
    const w = typeof window !== 'undefined' ? window.innerWidth : 1280;
    if (w <= 640) {
      return { tier: 'mobile', min: 1, max: 4, defaultCols: 2 };
    }
    if (w < 1024) {
      return { tier: 'tablet', min: 2, max: 5, defaultCols: 3 };
    }
    return { tier: 'desktop', min: 2, max: 6, defaultCols: 4 };
  }

  function loadSavedGridCols() {
    const bounds = getGridColBounds();
    const tierKey = `${KEYS.gridCols}_${bounds.tier}`;
    const rawTier = Number(safeStorageGet(tierKey, ''));
    if (Number.isInteger(rawTier) && rawTier >= bounds.min && rawTier <= bounds.max) {
      return rawTier;
    }
    return bounds.defaultCols;
  }

  function applyGridCols(cols, { persist = true, announce = false } = {}) {
    const bounds = getGridColBounds();
    const clamped = Math.max(bounds.min, Math.min(bounds.max, Number(cols) || bounds.defaultCols));
    const changed = state.gridCols !== clamped;
    state.gridCols = clamped;
    state.gridTier = bounds.tier;

    const grid = document.getElementById('species-grid');
    if (grid) {
      grid.style.setProperty('--grid-cols', String(clamped));
      grid.dataset.gridCols = String(clamped);
    }

    const label = document.getElementById('grid-cols-label');
    if (label) label.textContent = t('gridColsLabel', { n: clamped });

    const zoomOutBtn = document.getElementById('grid-zoom-out-btn');
    const zoomInBtn = document.getElementById('grid-zoom-in-btn');
    if (zoomOutBtn) {
      zoomOutBtn.disabled = clamped <= bounds.min;
      zoomOutBtn.title = t('gridZoomOutTitle');
      zoomOutBtn.setAttribute('aria-label', t('gridZoomOutTitle'));
    }
    if (zoomInBtn) {
      zoomInBtn.disabled = clamped >= bounds.max;
      zoomInBtn.title = t('gridZoomInTitle');
      zoomInBtn.setAttribute('aria-label', t('gridZoomInTitle'));
    }

    if (persist) {
      safeStorageSet(`${KEYS.gridCols}_${bounds.tier}`, String(clamped));
    }
    if (announce && changed) {
      showToast(t('gridSizeToast', { n: clamped }));
    }
    return changed;
  }

  function initGridPinchZoom() {
    const grid = document.getElementById('species-grid');
    if (!grid) return;

    let pinching = false;
    let startDist = 0;

    const touchDistance = (touches) => {
      const dx = touches[0].clientX - touches[1].clientX;
      const dy = touches[0].clientY - touches[1].clientY;
      return Math.hypot(dx, dy);
    };

    const clearVisualScale = () => {
      grid.style.transform = '';
    };

    grid.addEventListener(
      'touchstart',
      (e) => {
        if (e.touches && e.touches.length === 2) {
          e.preventDefault();
          pinching = true;
          startDist = touchDistance(e.touches);
        }
      },
      { passive: false }
    );

    grid.addEventListener(
      'touchmove',
      (e) => {
        if (!pinching || !e.touches || e.touches.length !== 2) return;
        e.preventDefault();
        const dist = touchDistance(e.touches);
        if (!startDist || !dist) return;
        const ratio = dist / startDist;

        // Subtle live scale feedback while pinching
        const visualScale = Math.max(0.94, Math.min(1.06, 1 + (ratio - 1) * 0.25));
        grid.style.transform = `scale(${visualScale.toFixed(3)})`;

        const curCols = state.gridCols || loadSavedGridCols();
        if (ratio >= 1.15) {
          // Pinch out (spread fingers) -> larger thumbnails (fewer columns)
          const changed = applyGridCols(curCols - 1, { persist: true, announce: true });
          startDist = dist;
          if (changed) clearVisualScale();
        } else if (ratio <= 0.85) {
          // Pinch in (squeeze fingers) -> smaller thumbnails (more columns)
          const changed = applyGridCols(curCols + 1, { persist: true, announce: true });
          startDist = dist;
          if (changed) clearVisualScale();
        }
      },
      { passive: false }
    );

    const endPinch = (e) => {
      if (!pinching) return;
      if (!e.touches || e.touches.length < 2) {
        pinching = false;
        startDist = 0;
        clearVisualScale();
        state.justPinchedUntil = Date.now() + 280;
      }
    };

    grid.addEventListener('touchend', endPinch, { passive: true });
    grid.addEventListener('touchcancel', endPinch, { passive: true });

    // Prevent iOS Safari native page pinch over the species grid
    ['gesturestart', 'gesturechange', 'gestureend'].forEach((evName) => {
      grid.addEventListener(
        evName,
        (e) => {
          e.preventDefault();
        },
        { passive: false }
      );
    });

    // Adjust bounds cleanly if orientation or window width crosses breakpoint
    window.addEventListener('resize', () => {
      const bounds = getGridColBounds();
      const targetCols = state.gridTier && state.gridTier !== bounds.tier
        ? loadSavedGridCols()
        : (state.gridCols || loadSavedGridCols());
      applyGridCols(targetCols, { persist: false });
      syncSearchSidebarLayout();
    });
  }

  function updateDataSummary() {
    const el = document.getElementById('data-summary');
    if (!el) return;
    const marine = state.species.filter((s) => s.realm === 'marine').length;
    const land = state.species.filter((s) => s.realm === 'terrestrial').length;
    const comments = state.species.reduce((sum, s) => sum + (s.comments || []).length, 0);
    el.textContent = `登録数: ${state.species.length}種（海洋 ${marine} / 陸生 ${land}）・コメント ${comments}件`;
  }

  function downloadJsonFile(obj, filename) {
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  function bindSettingsEvents() {
    document.getElementById('ui-mode-pill-btn')?.addEventListener('click', () => {
      openDrawer();
    });

    document.querySelectorAll('[data-ui-mode-choice]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!hasDeveloperCapability()) return;
        const nextMode = btn.dataset.uiModeChoice;
        if (nextMode) setUiMode(nextMode);
      });
    });

    document.getElementById('dev-elementary-grade-select')?.addEventListener('change', (e) => {
      const g = Number.parseInt(e.target.value, 10);
      if (!Number.isFinite(g) || g < 1 || g > 6) return;
      state.elementaryGrade = g;
      safeStorageSet(KEYS.elementaryGrade, String(g));
      applyAdminModeUI();
      renderAll();
      showToast(`小学生モードの対象学年を「小学${g}年生」に切り替えました`);
    });

    document.querySelectorAll('[data-ruby-choice]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const enable = btn.dataset.rubyChoice !== 'off';
        state.elementaryRuby = enable;
        safeStorageSet(KEYS.elementaryRuby, enable ? 'true' : 'false');
        renderUiModeControls();
        renderAll();
        if (state.activeSpeciesId && !document.getElementById('detail-modal')?.classList.contains('hidden')) {
          const sp = state.species.find((s) => s.id === state.activeSpeciesId);
          if (sp) renderDetailModal(sp);
        }
        showToast(enable ? 'ふりがな（ルビ）をONにしました' : 'ふりがな（ルビ）をOFFにしました');
      });
    });

    document.getElementById('setting-language')?.addEventListener('change', (e) => {
      applyLanguage(e.target.value, { persist: true, announce: true, rerender: true });
    });

    document.getElementById('brand-sync-logo')?.addEventListener('click', async () => {
      const s = state.syncStatus;
      if (state.adminMode && state.settings.supabaseUrl && state.settings.supabaseAnonKey) {
        if (s.tone === 'busy') {
          showToast('現在同期中です...');
          return;
        }
        setSyncStatus('DB同期中...', 'busy');
        try {
          const [count] = await Promise.all([
            SERVICES.syncPushToSupabase(state.species, state.settings),
            pushAppSettingsToCloudNow({ categories: true, thumbnails: true })
          ]);
          setSyncStatus('DB自動同期済', 'ok');
          showToast(`Supabase DB へ ${count} 種と分類・サムネイル設定を同期保存しました`);
        } catch (err) {
          setSyncStatus('DB未同期（端末保存済）', 'warn');
          showToast(`同期失敗: ${err?.message || '接続エラー'}`);
        }
      } else {
        const suffix = s.updatedAt && s.tone === 'ok' ? `（${s.updatedAt}）` : '';
        showToast(`同期保存状態: ${s.text}${suffix}`);
      }
    });

    document.getElementById('bulk-fetch-bio-photos-btn')?.addEventListener('click', async () => {
      const btn = document.getElementById('bulk-fetch-bio-photos-btn');
      const statusEl = document.getElementById('bulk-fetch-photos-status');
      const targets = state.species.filter((sp) => !hasRealImage(sp.media) && (sp.scientificName || sp.name));

      if (targets.length === 0) {
        if (statusEl) {
          statusEl.textContent = '写真未登録の生き物はありません（全種に画像が設定済みです）。';
          statusEl.className = 'form-feedback ok';
          statusEl.classList.remove('hidden');
        }
        showToast('写真未登録の生き物はありません');
        return;
      }

      const origText = btn ? btn.textContent : '';
      if (btn) {
        btn.disabled = true;
        btn.textContent = `取得中 (0/${targets.length})...`;
      }
      if (statusEl) {
        statusEl.textContent = `iNaturalist / Wikipedia から ${targets.length} 種の写真を自動取得しています...`;
        statusEl.className = 'form-feedback';
        statusEl.classList.remove('hidden');
      }

      let fetched = 0;
      let failed = 0;
      const fetchedSpecies = [];
      for (let i = 0; i < targets.length; i++) {
        const sp = targets[i];
        const label = sp.scientificName || sp.name;
        if (btn) btn.textContent = `取得中 (${i + 1}/${targets.length})...`;
        if (statusEl) {
          statusEl.textContent = `${i + 1}/${targets.length}: 「${sp.name}（${label}）」を検索中...`;
        }
        try {
          const res = await SERVICES.autoFetchSpeciesPhoto(sp, state.settings);
          if (res.ok && res.media) {
            const mediaItem = res.media;
            delete mediaItem.uploadWarning;
            mediaItem.isThumbnail = true;
            sp.media = [
              mediaItem,
              ...(sp.media || []).filter(
                (m) => !(m.caption === '画像未設定' || m.caption === '画像未登録' || String(m.src).endsWith('/icon.svg'))
              )
            ];
            fetched++;
            fetchedSpecies.push(sp);
          } else {
            failed++;
          }
        } catch {
          failed++;
        }
        // Polite delay between public API requests
        if (i < targets.length - 1) {
          await new Promise((r) => setTimeout(r, 250));
        }
      }

      if (fetched > 0) {
        persistSpecies({ type: 'batch', speciesList: fetchedSpecies, includeRelations: true });
        renderAll();
      }

      if (btn) {
        btn.disabled = false;
        btn.textContent = origText;
      }
      if (statusEl) {
        statusEl.textContent = `完了: ${fetched}種の写真を自動取得・保存しました${failed ? `（取得不可 ${failed}種）` : ''}`;
        statusEl.className = `form-feedback ${fetched > 0 ? 'ok' : 'warn'}`;
      }
      showToast(`${fetched}種の写真を自動取得・保存しました`);
    });

    document.getElementById('search-menu-btn')?.addEventListener('click', openSearchDrawer);
    document.getElementById('zukan-back-to-search-btn')?.addEventListener('click', openSearchDrawer);
    document.getElementById('close-zukan-list-modal-btn')?.addEventListener('click', openSearchDrawer);
    document.getElementById('zukan-list-modal')?.addEventListener('click', (e) => {
      if (e.target.id === 'zukan-list-modal') openSearchDrawer();
    });
    document.getElementById('search-drawer-apply-btn')?.addEventListener('click', closeSearchDrawer);
    document.getElementById('search-drawer-reset-btn')?.addEventListener('click', resetFilters);
    document.getElementById('search-input')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        closeSearchDrawer();
      }
    });

    document.querySelectorAll('[data-chip-expand]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.chipExpand;
        if (!key) return;
        state.expandedChipGroups[key] = !state.expandedChipGroups[key];
        syncAllChipStripCollapses();
      });
    });

    let chipCollapseResizeTimer = null;
    window.addEventListener('resize', () => {
      clearTimeout(chipCollapseResizeTimer);
      chipCollapseResizeTimer = setTimeout(() => {
        scheduleChipStripCollapseSync();
      }, 120);
    });

    document.getElementById('grid-zoom-out-btn')?.addEventListener('click', () => {
      applyGridCols((state.gridCols || loadSavedGridCols()) - 1, { persist: true, announce: true });
    });
    document.getElementById('grid-zoom-in-btn')?.addEventListener('click', () => {
      applyGridCols((state.gridCols || loadSavedGridCols()) + 1, { persist: true, announce: true });
    });

    document.getElementById('hamburger-btn').addEventListener('click', openDrawer);
    document.getElementById('close-drawer-btn').addEventListener('click', closeDrawer);
    document.getElementById('drawer-backdrop').addEventListener('click', closeDrawer);

    // Admin Mode: Import private admin config JSON (never committed to GitHub)
    const handleAdminConfigImport = (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(reader.result);
          const allowedKeys = [
            'supabaseUrl', 'supabaseAnonKey', 'supabaseBucket',
            'ttsProxyUrl', 'aiEndpointUrl', 'driveUploadUrl', 'imageSearchUrl',
            'mediaProvider', 'driveFolderId', 'ttsEngine', 'ttsRate'
          ];
          let applied = 0;
          allowedKeys.forEach((k) => {
            if (typeof parsed[k] === 'string') {
              state.settings[k] = parsed[k].trim();
              applied++;
            }
          });
          if (applied === 0) throw new Error('invalid');
          applyDerivedEndpoints();
          persistSettings();
          state.deviceVerified = true;
          state.adminMode = true;
          safeStorageSet(KEYS.deviceVerified, 'true');
          safeStorageSet(KEYS.adminMode, 'true');
          safeStorageSet(KEYS.adminByUser, 'false');
          populateSettingsInputs();
          syncFromSupabaseOnBoot();
          showToast('開発者設定JSONを読み込みました');
        } catch {
          showToast('開発者設定JSONの形式が正しくありません');
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    };
    document.getElementById('import-admin-config-input')?.addEventListener('change', handleAdminConfigImport);
    document.getElementById('reimport-admin-config-input')?.addEventListener('change', handleAdminConfigImport);

    document.getElementById('open-dev-account-login-btn')?.addEventListener('click', () => {
      if (isDeveloperUser(state.userAuth.user)) {
        applyDeveloperAccountMode(state.userAuth.user, { explicitLogin: true });
        applyAdminModeUI();
        populateSettingsInputs();
        if (state.settings.supabaseUrl && state.settings.supabaseAnonKey) {
          syncFromSupabaseOnBoot();
        }
        renderAll();
        showToast('開発者モードに切り替えました');
        return;
      }
      closeDrawer();
      openUserAuthModal('login');
    });

    document.getElementById('admin-quick-sync-btn')?.addEventListener('click', async () => {
      if (!state.settings.supabaseUrl || !state.settings.supabaseAnonKey) {
        showToast('先に yaeyama-admin-config.json を読み込んでください');
        return;
      }
      setSyncStatus('DB同期中...', 'busy');
      try {
        const [count] = await Promise.all([
          SERVICES.syncPushToSupabase(state.species, state.settings),
          pushAppSettingsToCloudNow({ categories: true, thumbnails: true })
        ]);
        setSyncStatus('DB自動同期済', 'ok');
        showToast(`Supabase DB へ ${count} 種と分類・サムネイル設定を同期しました`);
      } catch (err) {
        setSyncStatus('DB未同期', 'warn');
        showToast(`同期失敗: ${err?.message || '接続エラー'}`);
      }
    });

    // Developer Mode: Open PIN modal
    document.getElementById('open-admin-pin-btn')?.addEventListener('click', () => {
      closeDrawer();
      showLockScreen();
    });

    // Developer Mode: Export private config JSON for another personal device
    document.getElementById('export-admin-config-btn')?.addEventListener('click', () => {
      readSettingsInputs();
      downloadJsonFile(
        {
          type: 'yaeyama-zukan-admin-config',
          version: CONFIG.version,
          ...state.settings
        },
        'yaeyama-admin-config.json'
      );
      showToast('開発者設定JSONを書き出しました（GitHubには上げず大切に保管してください）');
    });

    // Developer Mode: Export sanitized public catalog.json (zero URLs/keys/folder IDs)
    document.getElementById('export-public-catalog-btn')?.addEventListener('click', () => {
      downloadJsonFile(
        {
          app: CONFIG.appName,
          version: CONFIG.version,
          publicCatalog: true,
          exportedAt: new Date().toISOString(),
          commonCategories: exportCommonCategoriesSnapshot(),
          categoryThumbnails: state.categoryThumbnails || {},
          species: state.species
        },
        'catalog.json'
      );
      showToast('公開用 catalog.json を書き出しました（data/catalog.json へ配置して公開できます）');
    });

    // Developer Mode: Switch back to Explorer Mode
    document.getElementById('admin-logout-btn')?.addEventListener('click', () => {
      setUiMode('explorer', { announce: false });
      showToast('🧭 探検者モードに切り替えました');
    });

    // Developer Mode: Clear saved connection settings from this browser (2-step armed)
    const clearSettingsBtn = document.getElementById('admin-clear-settings-btn');
    let clearSettingsTimer = null;
    clearSettingsBtn?.addEventListener('click', () => {
      if (clearSettingsBtn.dataset.armed !== 'true') {
        clearSettingsBtn.dataset.armed = 'true';
        clearSettingsBtn.textContent = '本当に消去？';
        clearTimeout(clearSettingsTimer);
        clearSettingsTimer = setTimeout(() => {
          clearSettingsBtn.dataset.armed = 'false';
          clearSettingsBtn.textContent = '端末の接続設定を消去';
        }, 3500);
        return;
      }
      clearTimeout(clearSettingsTimer);
      clearSettingsBtn.dataset.armed = 'false';
      clearSettingsBtn.textContent = '端末の接続設定を消去';
      try {
        localStorage.removeItem(KEYS.cloudSettings);
        localStorage.removeItem(KEYS.adminMode);
        localStorage.removeItem(KEYS.adminByUser);
        localStorage.removeItem(KEYS.deviceVerified);
      } catch {}
      state.adminMode = false;
      state.deviceVerified = false;
      state.settings = {
        ttsEngine: CONFIG.defaultTtsEngine,
        ttsRate: '1.0',
        ttsProxyUrl: '',
        mediaProvider: CONFIG.defaultMediaProvider,
        driveFolderId: '',
        driveUploadUrl: '',
        imageSearchUrl: '',
        supabaseUrl: '',
        supabaseAnonKey: '',
        supabaseBucket: 'yaeyama-media',
        aiEndpointUrl: ''
      };
      populateSettingsInputs();
      showToast('この端末の接続設定を消去しました');
    });

    document.getElementById('setting-drive-folder').addEventListener('input', (e) => {
      updateDriveShortcutLinks(e.target.value.trim() || CONFIG.defaultDriveFolderId);
    });

    document.querySelectorAll('[data-theme-choice]').forEach((btn) => {
      btn.addEventListener('click', () => {
        applyTheme(btn.dataset.themeChoice);
        showToast(state.theme === 'dark' ? 'ダークモードに切り替えました' : 'ライトモードに切り替えました');
      });
    });

    const FONT_SIZE_LABELS = { small: '小', medium: '中', large: '大' };
    document.querySelectorAll('[data-font-size-choice]').forEach((btn) => {
      btn.addEventListener('click', () => {
        applyFontSize(btn.dataset.fontSizeChoice);
        showToast(`文字の大きさを「${FONT_SIZE_LABELS[state.fontSize]}」に変更しました`);
      });
    });

    // Immediate save on TTS dropdown changes
    ['setting-tts-engine', 'setting-tts-rate', 'setting-media-provider'].forEach((id) => {
      document.getElementById(id).addEventListener('change', () => {
        readSettingsInputs();
        showToast('設定を反映しました');
      });
    });

    document.getElementById('save-cloud-settings-btn').addEventListener('click', () => {
      readSettingsInputs();
      populateSettingsInputs();
      showToast('クラウド・Edge Functions設定を保存しました');
    });

    document.getElementById('test-tts-btn').addEventListener('click', async () => {
      readSettingsInputs();
      if (state.settings.ttsEngine === 'off') {
        showToast('音声再生がオフになっています');
        return;
      }
      try {
        const r = await SERVICES.speak('Reef Manta Ray', 'en-US', state.settings);
        showToast(r.fallback ? r.fallbackReason : `音声再生テスト成功（${r.engineUsed}）`);
      } catch (err) {
        showToast(`再生テスト失敗: ${err.message}`);
      }
    });

    document.getElementById('test-drive-upload-btn').addEventListener('click', async () => {
      readSettingsInputs();
      const fb = document.getElementById('drive-upload-feedback');
      fb.textContent = 'Googleドライブ接続を確認中...';
      fb.className = 'form-feedback';
      const r = await SERVICES.testDriveUploadConnection(state.settings);
      fb.textContent = r.message;
      fb.className = `form-feedback ${r.ok ? 'ok' : 'err'}`;
      if (r.ok) showToast('Googleドライブへ正常に接続できました');
    });

    document.getElementById('test-supabase-btn').addEventListener('click', async () => {
      readSettingsInputs();
      const fb = document.getElementById('supabase-feedback');
      fb.textContent = '接続を確認中...';
      fb.className = 'form-feedback';
      const r = await SERVICES.testSupabaseConnection(state.settings);
      fb.textContent = r.message;
      fb.className = `form-feedback ${r.ok ? 'ok' : 'err'}`;
    });

    document.getElementById('sync-supabase-btn').addEventListener('click', async () => {
      readSettingsInputs();
      const fb = document.getElementById('supabase-feedback');
      fb.textContent = 'Supabase DBへ同期中...';
      fb.className = 'form-feedback';
      try {
        const [count] = await Promise.all([
          SERVICES.syncPushToSupabase(state.species, state.settings),
          pushAppSettingsToCloudNow({ categories: true, thumbnails: true })
        ]);
        fb.textContent = `${count}種のデータと分類・サムネイル設定をSupabaseへ同期しました。`;
        fb.className = 'form-feedback ok';
        showToast(`Supabaseへ${count}種と分類・サムネイル設定を同期しました`);
      } catch (err) {
        fb.textContent = err.message;
        fb.className = 'form-feedback err';
      }
    });

    // Export CSV & Download CSV Template
    function downloadCsvFile(csvText, filename) {
      const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    }

    document.getElementById('export-csv-btn')?.addEventListener('click', () => {
      const csv = SERVICES.speciesListToCsv(state.species);
      downloadCsvFile(csv, `yaeyama-zukan-v${CONFIG.version}.csv`);
      showToast(`${state.species.length}種をCSVエクスポートしました`);
    });

    const handleDownloadTemplate = () => {
      const csv = SERVICES.buildCsvTemplate();
      downloadCsvFile(csv, 'yaeyama-zukan-template.csv');
      showToast('CSVテンプレートをダウンロードしました');
    };
    document.getElementById('download-csv-template-btn')?.addEventListener('click', handleDownloadTemplate);
    document.getElementById('modal-download-csv-template-btn')?.addEventListener('click', handleDownloadTemplate);

    // =======================================================================
    // CSV / Google Sheets Import Modal
    // =======================================================================
    const sheetModal = document.getElementById('sheet-import-modal');
    const sheetFeedback = document.getElementById('sheet-import-feedback');
    const sheetPreviewBox = document.getElementById('sheet-preview-box');
    const sheetExecuteBtn = document.getElementById('execute-sheet-import-btn');

    function setSheetFeedback(message, level = '') {
      if (!sheetFeedback) return;
      sheetFeedback.textContent = message || '';
      sheetFeedback.className = `form-feedback${level ? ' ' + level : ''}`;
    }

    function switchSheetImportTab(tab) {
      state.sheetImport.tab = tab;
      document.querySelectorAll('.sheet-import-tab').forEach((btn) => {
        const active = btn.dataset.sheetTab === tab;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-selected', String(active));
      });
      ['file', 'url', 'paste'].forEach((t) => {
        document.getElementById(`sheet-panel-${t}`)?.classList.toggle('hidden', t !== tab);
      });
    }

    function resetSheetImportPreview() {
      state.sheetImport.parsed = null;
      state.sheetImport.sourceLabel = '';
      sheetPreviewBox?.classList.add('hidden');
      if (sheetExecuteBtn) {
        sheetExecuteBtn.disabled = true;
        sheetExecuteBtn.textContent = 'インポート実行';
      }
    }

    function openSheetImportModal() {
      if (!state.adminMode) {
        showToast('開発者モードでログインしてください');
        return;
      }
      closeDrawer();
      resetSheetImportPreview();
      setSheetFeedback('');
      switchSheetImportTab(state.sheetImport.tab || 'file');
      sheetModal?.classList.remove('hidden');
      document.body.style.overflow = 'hidden';
    }

    function closeSheetImportModal() {
      sheetModal?.classList.add('hidden');
      document.body.style.overflow = '';
    }

    function normalizeSciNameKey(sci) {
      return String(sci || '').trim().replace(/\s+/g, ' ').toLowerCase();
    }

    function findExistingSpeciesMatch(entry, list) {
      const incoming = entry.item;
      if (entry._hasExplicitId && incoming.id) {
        const byId = list.find((s) => s.id === incoming.id);
        if (byId) return { species: byId, matchBy: 'id' };
      }
      const normSci = normalizeSciNameKey(incoming.scientificName);
      if (normSci) {
        const bySci = list.find((s) => normalizeSciNameKey(s.scientificName) === normSci);
        if (bySci) return { species: bySci, matchBy: 'scientificName' };
      }
      const normName = String(incoming.name || '').trim().toLowerCase();
      if (normName) {
        const byName = list.find((s) => (s.name || '').trim().toLowerCase() === normName);
        if (byName) return { species: byName, matchBy: 'name' };
      }
      return null;
    }

    function mergeSpeciesRecord(existing, incoming, entry = null) {
      const pick = (nextVal, prevVal) => (nextVal && String(nextVal).trim() !== '' ? nextVal : prevVal || '');
      const mergedTags =
        incoming.tags && incoming.tags.length > 0
          ? Array.from(new Set([...(existing.tags || []), ...incoming.tags]))
          : existing.tags || [];
      const mergedForeign =
        incoming.foreignNames && incoming.foreignNames.length > 0
          ? incoming.foreignNames
          : existing.foreignNames || [];
      const mergedMedia =
        incoming.media && incoming.media.length > 0
          ? [
              ...(existing.media || []),
              ...incoming.media.filter((m) => !(existing.media || []).some((e) => e.src === m.src))
            ]
          : existing.media || [];
      const useIncomingRealm = !entry || entry._hasExplicitRealm !== false;
      const useIncomingCategory = !entry || entry._hasExplicitCategory !== false;
      const mergedRealm = useIncomingRealm ? incoming.realm || existing.realm || 'marine' : existing.realm || incoming.realm || 'marine';
      const mergedCategory = useIncomingCategory ? pick(incoming.category, existing.category) : existing.category || incoming.category || '';
      const mergedCommon = pick(incoming.commonCategory, existing.commonCategory);
      const mergedHabitatPlaces =
        Array.isArray(incoming.habitatPlaces) && incoming.habitatPlaces.length > 0
          ? Array.from(new Set([...(existing.habitatPlaces || []), ...incoming.habitatPlaces]))
          : existing.habitatPlaces || [];

      return normalizeSpeciesItem({
        ...existing,
        name: pick(incoming.name, existing.name),
        reading: pick(incoming.reading, existing.reading),
        localName: pick(incoming.localName, existing.localName),
        realm: mergedRealm,
        category: mergedCategory,
        commonCategory: mergedCommon,
        habitatPlaces: mergedHabitatPlaces,
        size: pick(incoming.size, existing.size),
        scientificName: pick(incoming.scientificName, existing.scientificName),
        taxonomy: {
          kingdom: pick(incoming.taxonomy?.kingdom, existing.taxonomy?.kingdom),
          phylum: pick(incoming.taxonomy?.phylum, existing.taxonomy?.phylum),
          class: pick(incoming.taxonomy?.class, existing.taxonomy?.class),
          order: pick(incoming.taxonomy?.order, existing.taxonomy?.order),
          family: pick(incoming.taxonomy?.family, existing.taxonomy?.family),
          genus: pick(incoming.taxonomy?.genus, existing.taxonomy?.genus)
        },
        foreignNames: mergedForeign,
        basicInfo: pick(incoming.basicInfo, existing.basicInfo),
        etymology: pick(incoming.etymology, existing.etymology),
        habitat: pick(incoming.habitat, existing.habitat),
        ecology: pick(incoming.ecology, existing.ecology),
        caution: pick(incoming.caution, existing.caution),
        tags: mergedTags,
        media: mergedMedia,
        comments: existing.comments || []
      });
    }

    function computeSheetImportPlan() {
      const parsed = state.sheetImport.parsed;
      if (!parsed) return null;
      const mode = state.sheetImport.mode || 'merge';
      const existingList = mode === 'replace' ? [] : state.species;
      const seenIds = new Set();
      const seenSciNames = new Set();
      const seenNames = new Set();
      let newCount = 0;
      let updateCount = 0;
      let skipCount = 0;

      const plannedRows = parsed.items.map((entry) => {
        const matched = mode === 'replace' ? null : findExistingSpeciesMatch(entry, existingList);
        const normId = entry._hasExplicitId && entry.item.id ? entry.item.id : '';
        const normSci = normalizeSciNameKey(entry.item.scientificName);
        const normName = String(entry.item.name || '').trim().toLowerCase();

        const dupById = Boolean(normId && seenIds.has(normId));
        const dupBySci = Boolean(normSci && seenSciNames.has(normSci));
        const dupByName = Boolean(normName && seenNames.has(normName));
        const dupInFile = dupById || dupBySci || dupByName;

        if (normId) seenIds.add(normId);
        if (normSci) seenSciNames.add(normSci);
        if (normName) seenNames.add(normName);

        const matchBy = matched ? matched.matchBy : dupById ? 'id' : dupBySci ? 'scientificName' : dupByName ? 'name' : '';

        let action = 'new';
        if (mode === 'add' && (matched || dupInFile)) {
          action = 'skip';
          skipCount++;
        } else if (matched) {
          action = 'update';
          updateCount++;
        } else if (dupInFile && mode === 'merge') {
          action = 'update';
          updateCount++;
        } else {
          action = 'new';
          newCount++;
        }
        return { entry, action, match: matched ? matched.species : null, matchBy };
      });

      return { mode, newCount, updateCount, skipCount, plannedRows };
    }

    function renderSheetImportPreview() {
      const parsed = state.sheetImport.parsed;
      if (!parsed || !sheetPreviewBox) {
        resetSheetImportPreview();
        return;
      }
      const plan = computeSheetImportPlan();
      sheetPreviewBox.classList.remove('hidden');

      const summaryBar = document.getElementById('sheet-summary-bar');
      if (summaryBar) {
        const parts = [`<strong>${parsed.items.length}件</strong> 検出`];
        if (plan.mode === 'replace') {
          parts.push(`<span class="sheet-status-pill is-new">全置換 ${plan.newCount}件</span>`);
        } else {
          if (plan.newCount) parts.push(`<span class="sheet-status-pill is-new">新規 ${plan.newCount}件</span>`);
          if (plan.updateCount) parts.push(`<span class="sheet-status-pill is-update">更新 ${plan.updateCount}件</span>`);
          if (plan.skipCount) parts.push(`<span class="sheet-status-pill is-skip">スキップ ${plan.skipCount}件</span>`);
        }
        if (state.sheetImport.sourceLabel) {
          parts.push(`<span style="color:var(--text-muted);font-size:0.74rem;">（${escapeHtml(state.sheetImport.sourceLabel)}）</span>`);
        }
        summaryBar.innerHTML = parts.join(' ');
      }

      const colChips = document.getElementById('sheet-col-chips');
      if (colChips) {
        const recognizedHtml = parsed.recognizedColumns
          .map((c) => `<span class="sheet-col-chip">${escapeHtml(c.header)}</span>`)
          .join('');
        const ignoredHtml = parsed.unrecognizedColumns
          .map((h) => `<span class="sheet-col-chip is-ignored" title="未対応の列（取り込み対象外）">対象外: ${escapeHtml(h)}</span>`)
          .join('');
        colChips.innerHTML = recognizedHtml + ignoredHtml;
      }

      const warnEl = document.getElementById('sheet-warnings');
      if (warnEl) {
        if (parsed.warnings.length > 0) {
          warnEl.textContent = parsed.warnings.slice(0, 3).join(' / ') + (parsed.warnings.length > 3 ? ` 他${parsed.warnings.length - 3}件` : '');
          warnEl.classList.remove('hidden');
        } else {
          warnEl.textContent = '';
          warnEl.classList.add('hidden');
        }
      }

      const tbody = document.getElementById('sheet-preview-tbody');
      if (tbody) {
        const maxRows = 30;
        const rowsHtml = plan.plannedRows
          .slice(0, maxRows)
          .map(({ entry, action, match, matchBy }) => {
            const sp = entry.item;
            const statusLabel = action === 'new' ? '新規' : action === 'update' ? '更新' : 'スキップ';
            const statusClass = action === 'new' ? 'is-new' : action === 'update' ? 'is-update' : 'is-skip';
            const matchReasonMap = { scientificName: '学名一致', id: 'ID一致', name: '名前一致' };
            const matchTitle =
              action !== 'new' && matchBy
                ? `${matchReasonMap[matchBy] || '一致'}${match?.name ? `: ${match.name}` : ''}`
                : '';
            return `
              <tr>
                <td><span class="sheet-status-pill ${statusClass}"${matchTitle ? ` title="${escapeHtml(matchTitle)}"` : ''}>${statusLabel}</span></td>
                <td><strong>${escapeHtml(sp.name)}</strong></td>
                <td>${sp.realm === 'marine' ? '水生生物' : escapeHtml(sp.category || '陸生')}</td>
                <td>${escapeHtml(Array.isArray(sp.habitatPlaces) && sp.habitatPlaces.length > 0 ? sp.habitatPlaces.join('・') : '—')}</td>
                <td>${escapeHtml(sp.commonCategory || '—')}</td>
                <td>${sp.realm === 'marine' ? escapeHtml(sp.category || '—') : '—'}</td>
                <td>${escapeHtml(sp.scientificName || '—')}</td>
              </tr>
            `;
          })
          .join('');
        const moreRow =
          plan.plannedRows.length > maxRows
            ? `<tr><td colspan="7" style="text-align:center;color:var(--text-muted);">…他 ${plan.plannedRows.length - maxRows} 件</td></tr>`
            : '';
        tbody.innerHTML = rowsHtml + moreRow;
      }

      const applyCount = plan.newCount + plan.updateCount;
      if (sheetExecuteBtn) {
        sheetExecuteBtn.disabled = applyCount === 0;
        sheetExecuteBtn.textContent =
          applyCount > 0
            ? plan.mode === 'replace'
              ? `${applyCount}件で全置換して取込`
              : `${applyCount}件を取り込む`
            : '取り込み対象がありません';
      }
    }

    function handleParsedSheetText(text, sourceLabel) {
      try {
        const parsed = SERVICES.parseSpeciesFromDelimited(text, TAXONOMY);
        state.sheetImport.parsed = parsed;
        state.sheetImport.sourceLabel = sourceLabel;
        setSheetFeedback(`${parsed.items.length}件のデータを読み込みました。内容を確認して「取り込む」を押してください。`, 'ok');
        renderSheetImportPreview();
      } catch (err) {
        resetSheetImportPreview();
        setSheetFeedback(err.message || 'データの解析に失敗しました。', 'err');
      }
    }

    document.getElementById('open-sheet-import-btn')?.addEventListener('click', openSheetImportModal);
    document.getElementById('close-sheet-import-btn')?.addEventListener('click', closeSheetImportModal);
    document.getElementById('cancel-sheet-import-btn')?.addEventListener('click', closeSheetImportModal);
    sheetModal?.addEventListener('click', (e) => {
      if (e.target === sheetModal) closeSheetImportModal();
    });

    document.querySelectorAll('.sheet-import-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchSheetImportTab(btn.dataset.sheetTab));
    });

    document.getElementById('sheet-csv-file-input')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      setSheetFeedback(`「${file.name}」を読み込み中...`);
      try {
        const text = await SERVICES.decodeSpreadsheetFile(file);
        handleParsedSheetText(text, file.name);
      } catch (err) {
        resetSheetImportPreview();
        setSheetFeedback(`ファイルの読み込みに失敗しました: ${err.message}`, 'err');
      } finally {
        e.target.value = '';
      }
    });

    document.getElementById('sheet-url-load-btn')?.addEventListener('click', async () => {
      const urlInput = document.getElementById('sheet-url-input');
      const loadBtn = document.getElementById('sheet-url-load-btn');
      const rawUrl = urlInput?.value.trim() || '';
      if (!rawUrl) {
        setSheetFeedback('GoogleスプレッドシートまたはCSVのURLを入力してください。', 'err');
        return;
      }
      setSheetFeedback('スプレッドシートを取得中...');
      if (loadBtn) loadBtn.disabled = true;
      try {
        const text = await SERVICES.fetchGoogleSheetCsv(rawUrl);
        handleParsedSheetText(text, 'Googleスプレッドシート');
      } catch (err) {
        resetSheetImportPreview();
        setSheetFeedback(err.message, 'err');
      } finally {
        if (loadBtn) loadBtn.disabled = false;
      }
    });

    document.getElementById('sheet-paste-load-btn')?.addEventListener('click', () => {
      const pasteEl = document.getElementById('sheet-paste-input');
      const text = pasteEl?.value || '';
      if (!text.trim()) {
        setSheetFeedback('スプレッドシートやExcelからコピーした表を貼り付けてください。', 'err');
        return;
      }
      handleParsedSheetText(text, 'コピー＆貼り付け');
    });

    document.querySelectorAll('#sheet-mode-group .sheet-mode-option').forEach((label) => {
      label.addEventListener('click', () => {
        const mode = label.dataset.sheetMode;
        state.sheetImport.mode = mode;
        document.querySelectorAll('#sheet-mode-group .sheet-mode-option').forEach((el) => {
          el.classList.toggle('active', el.dataset.sheetMode === mode);
          const radio = el.querySelector('input[type="radio"]');
          if (radio) radio.checked = el.dataset.sheetMode === mode;
        });
        renderSheetImportPreview();
      });
    });

    sheetExecuteBtn?.addEventListener('click', () => {
      const parsed = state.sheetImport.parsed;
      const plan = computeSheetImportPlan();
      if (!parsed || !plan) return;

      if (plan.mode === 'replace') {
        const ok = window.confirm(
          `現在の図鑑データ（${state.species.length}件）をすべて置き換えて、${parsed.items.length}件を取り込みます。よろしいですか？`
        );
        if (!ok) return;
      }

      let nextList = plan.mode === 'replace' ? [] : state.species.slice();
      let added = 0;
      let updated = 0;
      let skipped = 0;
      const touchedSpecies = [];

      parsed.items.forEach((entry) => {
        const matched = plan.mode === 'replace' ? null : findExistingSpeciesMatch(entry, nextList);
        const existing = matched ? matched.species : null;
        if (existing) {
          if (plan.mode === 'add') {
            skipped++;
            return;
          }
          const idx = nextList.findIndex((s) => s.id === existing.id);
          if (idx >= 0) {
            const merged = mergeSpeciesRecord(existing, entry.item, entry);
            nextList[idx] = merged;
            touchedSpecies.push(merged);
            updated++;
          }
        } else {
          const norm = normalizeSpeciesItem(entry.item);
          nextList.push(norm);
          touchedSpecies.push(norm);
          added++;
        }
      });

      state.species = nextList;
      persistSpecies(
        plan.mode === 'replace'
          ? { type: 'all', includeRelations: true }
          : { type: 'batch', speciesList: touchedSpecies, includeRelations: true }
      );
      renderAll();
      closeSheetImportModal();

      const summary = [];
      if (added) summary.push(`新規 ${added}件`);
      if (updated) summary.push(`更新 ${updated}件`);
      if (skipped) summary.push(`スキップ ${skipped}件`);
      showToast(`取り込み完了（${summary.join('・')}）`);
    });

    // Export JSON
    document.getElementById('export-json-btn').addEventListener('click', () => {
      const payload = {
        app: CONFIG.appName,
        version: CONFIG.version,
        exportedAt: new Date().toISOString(),
        species: state.species,
        commonCategories: exportCommonCategoriesSnapshot(),
        categoryThumbnails: state.categoryThumbnails || {}
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `yaeyama-zukan-v${CONFIG.version}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('図鑑データと分類設定をエクスポートしました');
    });

    // Import JSON
    document.getElementById('import-json-input').addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(reader.result);
          const list = Array.isArray(parsed) ? parsed : parsed.species;
          if (!Array.isArray(list) || list.length === 0) throw new Error('invalid');
          if (parsed && !Array.isArray(parsed) && parsed.commonCategories) {
            applyCustomCommonCategories(parsed.commonCategories);
            saveCommonCategoryPresets();
          }
          if (parsed && !Array.isArray(parsed) && parsed.categoryThumbnails && typeof parsed.categoryThumbnails === 'object') {
            state.categoryThumbnails = parsed.categoryThumbnails;
            saveCategoryThumbnails();
          }
          state.species = list.map(normalizeSpeciesItem);
          persistSpecies();
          renderAll();
          showToast(`${list.length}種のデータをインポートしました`);
        } catch {
          showToast('JSONファイルの形式が正しくありません');
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    });

    // Reset data (2-step armed confirmation)
    const resetDataBtn = document.getElementById('reset-data-btn');
    let resetArmedTimer = null;
    resetDataBtn.addEventListener('click', () => {
      if (resetDataBtn.dataset.armed !== 'true') {
        resetDataBtn.dataset.armed = 'true';
        resetDataBtn.textContent = 'もう一度押すと初期データに戻ります';
        clearTimeout(resetArmedTimer);
        resetArmedTimer = setTimeout(() => {
          resetDataBtn.dataset.armed = 'false';
          resetDataBtn.textContent = '初期データに戻す';
        }, 3500);
        return;
      }
      clearTimeout(resetArmedTimer);
      resetDataBtn.dataset.armed = 'false';
      resetDataBtn.textContent = '初期データに戻す';
      state.species = structuredClone(window.YAEYAMA_INITIAL_SPECIES).map(normalizeSpeciesItem);
      persistSpecies();
      resetFilters();
      showToast('初期データに戻しました');
    });
  }

  // =========================================================================
  // Kind, Habitat & Shape Manager Modal (種類・生息場所・形の追加・変更・並べ替え・削除)
  // =========================================================================
  function getCcmKinds() {
    const kinds = Array.isArray(TAXONOMY.kinds) && TAXONOMY.kinds.length > 0 ? TAXONOMY.kinds : DEFAULT_KINDS;
    return [
      { id: 'kind', label: '種類', desc: '生き物の大区分「種類」を追加・変更・並べ替えできます。', isLand: false, isKind: true },
      { id: 'habitat', label: '生息場所', desc: '全生き物共通の「生息場所」を追加・変更・並べ替えできます（複数登録可）。', isLand: false, isHabitat: true },
      ...kinds.map((k) => ({
        id: k.id,
        label: `形（${k.label}）`,
        desc: k.id === 'marine'
          ? '水生生物の「形」を分類ごとに追加・変更・並べ替えできます。追加・変更後に候補の生物を選んで反映できます。'
          : `${k.label}の「形」を追加・変更・並べ替えできます。追加・変更後に候補の生物を選んで反映できます。`,
        isLand: k.id !== 'marine'
      }))
    ];
  }

  function getMarineGroupsList() {
    return TAXONOMY.marineCategories || [
      { id: '海綿動物', label: '海綿動物' },
      { id: '刺胞動物', label: '刺胞動物' },
      { id: '扁形動物', label: '扁形動物' },
      { id: '環形動物', label: '環形動物' },
      { id: '節足動物', label: '節足動物' },
      { id: '軟体動物', label: '軟体動物' },
      { id: '触手動物', label: '触手動物' },
      { id: '棘皮動物', label: '棘皮動物' },
      { id: '原索動物', label: '原索動物' },
      { id: '魚類', label: '魚類' },
      { id: '爬虫類', label: '爬虫類' },
      { id: '哺乳類', label: '哺乳類' },
      { id: '海藻・海草', label: '海藻・海草' },
      { id: 'その他', label: 'その他' }
    ];
  }

  function getCommonCatTargetList(kind = state.commonCatManager.activeKind, marineGroup = state.commonCatManager.activeMarineGroup) {
    if (kind === 'kind') {
      if (!Array.isArray(TAXONOMY.kinds)) TAXONOMY.kinds = structuredClone(DEFAULT_KINDS);
      return TAXONOMY.kinds;
    }
    if (kind === 'habitat') {
      if (!Array.isArray(TAXONOMY.habitatPlaces)) TAXONOMY.habitatPlaces = [];
      return TAXONOMY.habitatPlaces;
    }
    if (kind === 'marine') {
      return (TAXONOMY.marineCommonCategories || []).filter((item) => item.group === marineGroup);
    }
    if (!TAXONOMY.terrestrialCommonCategories) TAXONOMY.terrestrialCommonCategories = {};
    if (!Array.isArray(TAXONOMY.terrestrialCommonCategories[kind])) {
      TAXONOMY.terrestrialCommonCategories[kind] = [];
    }
    return TAXONOMY.terrestrialCommonCategories[kind];
  }

  function setCommonCatTargetList(nextList, kind = state.commonCatManager.activeKind, marineGroup = state.commonCatManager.activeMarineGroup) {
    if (kind === 'kind') {
      TAXONOMY.kinds = nextList;
      syncKindSelectOptions();
      return;
    }
    if (kind === 'habitat') {
      TAXONOMY.habitatPlaces = nextList;
      return;
    }
    if (kind === 'marine') {
      const groupsOrder = getMarineGroupsList().map((g) => g.id);
      const byGroup = new Map(groupsOrder.map((g) => [g, []]));
      (TAXONOMY.marineCommonCategories || []).forEach((item) => {
        const g = byGroup.has(item.group) ? item.group : '魚類';
        byGroup.get(g).push(item);
      });
      byGroup.set(marineGroup, nextList);
      TAXONOMY.marineCommonCategories = groupsOrder.flatMap((g) => byGroup.get(g) || []);
    } else {
      if (!TAXONOMY.terrestrialCommonCategories) TAXONOMY.terrestrialCommonCategories = {};
      TAXONOMY.terrestrialCommonCategories[kind] = nextList;
    }
  }

  function countSpeciesUsingCommonCategory(kind, catId) {
    if (kind === 'kind') {
      return state.species.filter((sp) => matchesKind(sp, catId)).length;
    }
    if (kind === 'habitat') {
      return state.species.filter((sp) => Array.isArray(sp.habitatPlaces) && sp.habitatPlaces.includes(catId)).length;
    }
    return state.species.filter((sp) => {
      if ((sp.commonCategory || '') !== catId) return false;
      if (kind === 'marine') return sp.realm === 'marine';
      return sp.realm === 'terrestrial' && sp.category === kind;
    }).length;
  }

  function syncAfterCommonCategoryChange() {
    state.commonCatManager.armedDeleteId = null;
    syncKindSelectOptions();
    saveCommonCategoryPresets();
    renderAll();
    const editorModal = document.getElementById('editor-modal');
    if (editorModal && !editorModal.classList.contains('hidden')) {
      renderEditorHabitatPlaces();
      renderEditorCommonCategoryPresets();
    }
    const detailModal = document.getElementById('detail-modal');
    if (detailModal && !detailModal.classList.contains('hidden') && state.activeSpeciesId) {
      const activeSp = state.species.find((s) => s.id === state.activeSpeciesId);
      if (activeSp) renderDetailModal(activeSp);
    }
    renderCommonCatManager();
  }

  function moveCommonCategoryItem(fromIdx, toIdx) {
    const list = [...getCommonCatTargetList()];
    if (fromIdx < 0 || fromIdx >= list.length || toIdx < 0 || toIdx >= list.length || fromIdx === toIdx) return;
    const [moved] = list.splice(fromIdx, 1);
    list.splice(toIdx, 0, moved);
    setCommonCatTargetList(list);
    syncAfterCommonCategoryChange();
  }

  function buildAssignTargetForCcmItem(kind, item, marineGroup, previousValue = '') {
    if (kind === 'kind') {
      return {
        targetType: 'kind',
        targetValue: item.id,
        targetLabel: item.label || item.id,
        hint: item.hint || '',
        previousValue
      };
    }
    if (kind === 'habitat') {
      return {
        targetType: 'habitat',
        targetValue: item.id,
        targetLabel: item.label || item.id,
        hint: item.hint || '',
        previousValue
      };
    }
    return {
      targetType: 'shape',
      targetValue: item.id,
      targetLabel: item.label || item.id,
      kindId: kind,
      marineGroup: kind === 'marine' ? (item.group || marineGroup || '魚類') : '',
      hint: item.hint || '',
      previousValue
    };
  }

  function addCommonCategoryItem(rawName, rawHint) {
    const name = String(rawName || '').trim();
    const hint = String(rawHint || '').trim();
    if (!name) {
      showToast('項目名を入力してください');
      return false;
    }
    const kind = state.commonCatManager.activeKind;
    const marineGroup = state.commonCatManager.activeMarineGroup;
    let createdItem = null;

    if (kind === 'kind') {
      const list = [...getCommonCatTargetList('kind')];
      if (list.some((p) => p.id === name || p.label === name)) {
        showToast(`種類「${name}」はすでに登録されています`);
        return false;
      }
      createdItem = { id: name, label: name, icon: '動物', hint };
      list.push(createdItem);
      setCommonCatTargetList(list, 'kind');
    } else if (kind === 'habitat') {
      const list = [...getCommonCatTargetList('habitat')];
      if (list.some((p) => p.id === name)) {
        showToast(`生息場所「${name}」はすでに登録されています`);
        return false;
      }
      createdItem = { id: name, label: name, hint };
      list.push(createdItem);
      setCommonCatTargetList(list, 'habitat');
    } else if (kind === 'marine') {
      const dup = (TAXONOMY.marineCommonCategories || []).find((p) => p.id === name);
      if (dup) {
        showToast(`「${name}」はすでに「${dup.group}」に登録されています`);
        return false;
      }
      const list = [...getCommonCatTargetList('marine', marineGroup)];
      createdItem = {
        id: name,
        label: name,
        group: marineGroup,
        parentCategory: getMarineParentCategoryForGroup(marineGroup),
        hint
      };
      list.push(createdItem);
      setCommonCatTargetList(list, 'marine', marineGroup);
    } else {
      const list = [...getCommonCatTargetList(kind)];
      if (list.some((p) => p.id === name)) {
        showToast(`「${name}」はすでに「${kind}」に登録されています`);
        return false;
      }
      createdItem = { id: name, label: name, hint };
      list.push(createdItem);
      setCommonCatTargetList(list, kind);
    }

    state.commonCatManager.search = '';
    const searchInput = document.getElementById('ccm-search-input');
    if (searchInput) searchInput.value = '';
    document.getElementById('ccm-search-clear')?.classList.add('hidden');

    syncAfterCommonCategoryChange();
    const listBox = document.getElementById('ccm-list');
    if (listBox) listBox.scrollTop = listBox.scrollHeight;
    const typeLabel = kind === 'kind' ? '種類' : kind === 'habitat' ? '生息場所' : '形';
    showToast(`${typeLabel}「${name}」を追加しました — 候補の生き物を選択できます`);

    if (createdItem) {
      openAssignSpeciesModal(buildAssignTargetForCcmItem(kind, createdItem, marineGroup, ''));
    }
    return true;
  }

  function saveCommonCategoryEdit(oldId, newNameRaw, newHintRaw, newOrderRaw, newMarineGroup) {
    const newName = String(newNameRaw || '').trim();
    const newHint = String(newHintRaw || '').trim();
    if (!newName) {
      showToast('項目名を入力してください');
      return;
    }
    const kind = state.commonCatManager.activeKind;
    const curMarineGroup = state.commonCatManager.activeMarineGroup;
    const list = [...getCommonCatTargetList(kind, curMarineGroup)];
    const curIdx = list.findIndex((item) => item.id === oldId);
    if (curIdx === -1) return;

    const oldItem = list[curIdx];
    const isMarineKindItem = kind === 'kind' && oldId === 'marine';
    const nextId = isMarineKindItem ? 'marine' : newName;

    // 重複チェック
    if (nextId !== oldId || (isMarineKindItem && newName !== oldItem.label)) {
      if (kind === 'kind') {
        if (list.some((p, i) => i !== curIdx && (p.id === nextId || p.label === newName))) {
          showToast(`種類「${newName}」はすでに登録されています`);
          return;
        }
      } else if (kind === 'marine') {
        const dup = (TAXONOMY.marineCommonCategories || []).find((p) => p.id === newName && p.id !== oldId);
        if (dup) {
          showToast(`「${newName}」はすでに「${dup.group}」に登録されています`);
          return;
        }
      } else if (list.some((p) => p.id === newName && p.id !== oldId)) {
        showToast(`「${newName}」はすでに登録されています`);
        return;
      }
    }

    const updatedItem = { ...oldItem, id: nextId, label: newName, hint: newHint };

    // 水生生物で分類（魚類・軟体動物等）が変更された場合
    if (kind === 'marine' && newMarineGroup && newMarineGroup !== curMarineGroup) {
      updatedItem.group = newMarineGroup;
      updatedItem.parentCategory = getMarineParentCategoryForGroup(newMarineGroup);
      list.splice(curIdx, 1);
      setCommonCatTargetList(list, 'marine', curMarineGroup);
      const destList = [...getCommonCatTargetList('marine', newMarineGroup)];
      destList.push(updatedItem);
      setCommonCatTargetList(destList, 'marine', newMarineGroup);
      state.commonCatManager.activeMarineGroup = newMarineGroup;
    } else {
      list[curIdx] = updatedItem;
      const parsedPos = Number.parseInt(String(newOrderRaw || ''), 10);
      if (Number.isFinite(parsedPos)) {
        const clampedIdx = Math.max(0, Math.min(list.length - 1, parsedPos - 1));
        if (clampedIdx !== curIdx) {
          const [moved] = list.splice(curIdx, 1);
          list.splice(clampedIdx, 0, moved);
        }
      }
      setCommonCatTargetList(list, kind, curMarineGroup);
    }

    // 名前変更時：フィルタ・サムネイルキー・子カテゴリのキーだけ整合性を保つ（生物本体は自動で書き換えず、候補選択モーダルで選ぶ）
    if (nextId !== oldId) {
      if (kind === 'kind') {
        if (TAXONOMY.terrestrialCommonCategories && TAXONOMY.terrestrialCommonCategories[oldId]) {
          TAXONOMY.terrestrialCommonCategories[nextId] = TAXONOMY.terrestrialCommonCategories[oldId];
          delete TAXONOMY.terrestrialCommonCategories[oldId];
        }
        if (state.filters.kinds.includes(oldId)) {
          state.filters.kinds = Array.from(new Set(state.filters.kinds.map((k) => (k === oldId ? nextId : k))));
        }
        const oldThumbKey = makeKindThumbKey(oldId);
        const newThumbKey = makeKindThumbKey(nextId);
        if (state.categoryThumbnails && state.categoryThumbnails[oldThumbKey]) {
          state.categoryThumbnails[newThumbKey] = state.categoryThumbnails[oldThumbKey];
          delete state.categoryThumbnails[oldThumbKey];
          saveCategoryThumbnails();
        }
      } else if (kind === 'habitat') {
        if (state.filters.habitatPlaces.includes(oldId)) {
          state.filters.habitatPlaces = Array.from(
            new Set(state.filters.habitatPlaces.map((h) => (h === oldId ? nextId : h)))
          );
        }
        if (Array.isArray(state.editorHabitatPlaces) && state.editorHabitatPlaces.includes(oldId)) {
          state.editorHabitatPlaces = Array.from(
            new Set(state.editorHabitatPlaces.map((h) => (h === oldId ? nextId : h)))
          );
        }
        const oldThumbKey = makeHabitatThumbKey(oldId);
        const newThumbKey = makeHabitatThumbKey(nextId);
        if (state.categoryThumbnails && state.categoryThumbnails[oldThumbKey]) {
          state.categoryThumbnails[newThumbKey] = state.categoryThumbnails[oldThumbKey];
          delete state.categoryThumbnails[oldThumbKey];
          saveCategoryThumbnails();
        }
      } else {
        if (state.filters.commonCategories.includes(oldId)) {
          state.filters.commonCategories = Array.from(
            new Set(state.filters.commonCategories.map((id) => (id === oldId ? nextId : id)))
          );
        }
        const oldThumbKey =
          kind === 'marine'
            ? makeMarineCommonThumbKey(oldId)
            : makeTerrestrialGroupThumbKey(kind, oldId);
        const newThumbKey =
          kind === 'marine'
            ? makeMarineCommonThumbKey(nextId)
            : makeTerrestrialGroupThumbKey(kind, nextId);
        if (state.categoryThumbnails && state.categoryThumbnails[oldThumbKey]) {
          state.categoryThumbnails[newThumbKey] = state.categoryThumbnails[oldThumbKey];
          delete state.categoryThumbnails[oldThumbKey];
          saveCategoryThumbnails();
        }
      }
    }

    state.commonCatManager.editingId = null;
    syncAfterCommonCategoryChange();

    const effectiveMarineGroup = kind === 'marine' ? (newMarineGroup || curMarineGroup) : '';
    showToast(`「${newName}」を保存しました — 変更する生き物を選択できます`);
    openAssignSpeciesModal(
      buildAssignTargetForCcmItem(kind, updatedItem, effectiveMarineGroup, nextId !== oldId ? oldId : '')
    );
  }

  let ccmDeleteArmTimer = null;
  function deleteCommonCategoryItem(targetId) {
    const kind = state.commonCatManager.activeKind;
    const marineGroup = state.commonCatManager.activeMarineGroup;
    if (kind === 'kind' && targetId === 'marine') {
      showToast('「水生生物」は基本区分の為削除できません（名称変更や生物の割当は可能です）');
      return;
    }
    const usedCount = countSpeciesUsingCommonCategory(kind, targetId);
    const kindWord = kind === 'kind' ? '種類' : kind === 'habitat' ? '生息場所' : '形';

    if (state.commonCatManager.armedDeleteId !== targetId) {
      state.commonCatManager.armedDeleteId = targetId;
      clearTimeout(ccmDeleteArmTimer);
      ccmDeleteArmTimer = setTimeout(() => {
        if (state.commonCatManager.armedDeleteId === targetId) {
          state.commonCatManager.armedDeleteId = null;
          renderCommonCatManager();
        }
      }, 3500);
      renderCommonCatManager();
      showToast(
        usedCount > 0
          ? `もう一度「削除?」を押すと「${targetId}」を候補から削除します（設定済みの ${usedCount}種は維持）`
          : `もう一度「削除?」を押すと「${targetId}」を削除します`
      );
      return;
    }

    clearTimeout(ccmDeleteArmTimer);
    state.commonCatManager.armedDeleteId = null;

    const list = getCommonCatTargetList(kind, marineGroup).filter((item) => item.id !== targetId);
    setCommonCatTargetList(list, kind, marineGroup);
    if (state.commonCatManager.editingId === targetId) {
      state.commonCatManager.editingId = null;
    }
    syncAfterCommonCategoryChange();
    showToast(`${kindWord}「${targetId}」を削除しました`);
  }

  function resetCurrentCommonCategoryGroup() {
    const kind = state.commonCatManager.activeKind;
    const marineGroup = state.commonCatManager.activeMarineGroup;
    if (kind === 'kind') {
      setCommonCatTargetList(structuredClone(DEFAULT_KINDS), 'kind');
      state.commonCatManager.editingId = null;
      syncAfterCommonCategoryChange();
      showToast('種類を初期状態に戻しました');
    } else if (kind === 'habitat') {
      setCommonCatTargetList(structuredClone(DEFAULT_HABITAT_PLACES), 'habitat');
      state.commonCatManager.editingId = null;
      syncAfterCommonCategoryChange();
      showToast('生息場所を初期状態に戻しました');
    } else if (kind === 'marine') {
      const defaultsForGroup = structuredClone(
        (DEFAULT_COMMON_CATEGORIES.marine || []).filter((p) => p.group === marineGroup)
      );
      setCommonCatTargetList(defaultsForGroup, 'marine', marineGroup);
      state.commonCatManager.editingId = null;
      syncAfterCommonCategoryChange();
      showToast(`水生生物「${marineGroup}」の形を初期状態に戻しました`);
    } else {
      const defaultsForKind = structuredClone((DEFAULT_COMMON_CATEGORIES.terrestrial || {})[kind] || []);
      setCommonCatTargetList(defaultsForKind, kind);
      state.commonCatManager.editingId = null;
      syncAfterCommonCategoryChange();
      showToast(`「${kind}」の形を初期状態に戻しました`);
    }
  }

  function openCommonCatManagerModal(initialKind, initialMarineGroup) {
    if (!state.adminMode) {
      showToast('種類・生息場所・形の編集は開発者モードで行えます（設定から切替）');
      return;
    }
    const ccmKinds = getCcmKinds();
    const validKinds = ccmKinds.map((k) => k.id);
    if (initialKind && validKinds.includes(initialKind)) {
      state.commonCatManager.activeKind = initialKind;
    } else if (validKinds.includes(getPrimarySelectedKind())) {
      state.commonCatManager.activeKind = getPrimarySelectedKind();
    } else {
      state.commonCatManager.activeKind = 'kind';
    }
    if (initialMarineGroup) {
      state.commonCatManager.activeMarineGroup = initialMarineGroup;
    }
    state.commonCatManager.search = '';
    state.commonCatManager.editingId = null;
    state.commonCatManager.armedDeleteId = null;
    state.commonCatManager.dragFromIdx = null;

    const searchInput = document.getElementById('ccm-search-input');
    if (searchInput) searchInput.value = '';
    document.getElementById('ccm-search-clear')?.classList.add('hidden');

    const resetBtn = document.getElementById('ccm-reset-group-btn');
    if (resetBtn) {
      resetBtn.dataset.armed = 'false';
      resetBtn.textContent = 'この項目を初期状態に戻す';
    }

    renderCommonCatManager();
    document.getElementById('common-cat-manager-modal')?.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  function closeCommonCatManagerModal() {
    document.getElementById('common-cat-manager-modal')?.classList.add('hidden');
    state.commonCatManager.editingId = null;
    state.commonCatManager.armedDeleteId = null;
    const editorOpen = !document.getElementById('editor-modal')?.classList.contains('hidden');
    const detailOpen = !document.getElementById('detail-modal')?.classList.contains('hidden');
    const sheetOpen = !document.getElementById('sheet-import-modal')?.classList.contains('hidden');
    const assignOpen = !document.getElementById('assign-species-modal')?.classList.contains('hidden');
    if (!editorOpen && !detailOpen && !sheetOpen && !assignOpen) {
      document.body.style.overflow = '';
    }
  }

  function renderCommonCatManager() {
    const ccmKinds = getCcmKinds();
    if (!ccmKinds.some((k) => k.id === state.commonCatManager.activeKind)) {
      state.commonCatManager.activeKind = 'kind';
    }
    const kind = state.commonCatManager.activeKind;
    const marineGroup = state.commonCatManager.activeMarineGroup;
    const isKindTab = kind === 'kind';
    const isHabitat = kind === 'habitat';
    const isMarine = kind === 'marine';
    const q = state.commonCatManager.search.trim().toLowerCase();
    const isFiltering = q.length > 0;

    // 1. Tabs (種類 + 生息場所 + 形（種類別）)
    const kindTabsEl = document.getElementById('ccm-kind-tabs');
    if (kindTabsEl) {
      kindTabsEl.innerHTML = ccmKinds
        .map((k) => {
          const cnt =
            k.id === 'kind'
              ? (TAXONOMY.kinds || []).length
              : k.id === 'habitat'
              ? (TAXONOMY.habitatPlaces || []).length
              : k.id === 'marine'
              ? (TAXONOMY.marineCommonCategories || []).length
              : (TAXONOMY.terrestrialCommonCategories?.[k.id] || []).length;
          const active = kind === k.id;
          return `<button type="button" class="ccm-kind-tab ${active ? 'active' : ''} ${k.isLand ? 'is-land' : ''}" data-ccm-kind="${escapeHtml(k.id)}" role="tab" aria-selected="${active}">${escapeHtml(k.label)} <span class="chip-sub">${cnt}</span></button>`;
        })
        .join('');
      kindTabsEl.querySelectorAll('[data-ccm-kind]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.commonCatManager.activeKind = btn.dataset.ccmKind;
          state.commonCatManager.editingId = null;
          state.commonCatManager.armedDeleteId = null;
          renderCommonCatManager();
        });
      });
    }

    // 2. Marine classification sub-tabs
    const marineTabsEl = document.getElementById('ccm-marine-group-tabs');
    if (marineTabsEl) {
      marineTabsEl.classList.toggle('hidden', !isMarine);
      if (isMarine) {
        const groups = getMarineGroupsList();
        marineTabsEl.innerHTML = groups
          .map((g) => {
            const cnt = (TAXONOMY.marineCommonCategories || []).filter((p) => p.group === g.id).length;
            const active = marineGroup === g.id;
            return `<button type="button" class="common-cat-group-tab ${active ? 'active' : ''}" data-ccm-mgroup="${escapeHtml(g.id)}" role="tab" aria-selected="${active}">${escapeHtml(g.label)} <span class="chip-sub">${cnt}</span></button>`;
          })
          .join('');
        marineTabsEl.querySelectorAll('[data-ccm-mgroup]').forEach((btn) => {
          btn.addEventListener('click', () => {
            state.commonCatManager.activeMarineGroup = btn.dataset.ccmMgroup;
            state.commonCatManager.editingId = null;
            state.commonCatManager.armedDeleteId = null;
            renderCommonCatManager();
          });
        });
      }
    }

    // 3. Description & placeholder
    const descEl = document.getElementById('ccm-section-desc');
    const kindMeta = ccmKinds.find((k) => k.id === kind) || ccmKinds[0];
    const fullList = getCommonCatTargetList(kind, marineGroup);
    if (descEl) {
      const targetLabel = isKindTab
        ? '種類'
        : isHabitat
        ? '生息場所'
        : isMarine
        ? `形（水生生物・${marineGroup}）`
        : `形（${kind}）`;
      descEl.textContent = `${targetLabel}（全 ${fullList.length} 項目） — ${kindMeta.desc}`;
    }

    const addNameInput = document.getElementById('ccm-add-name');
    if (addNameInput) {
      const sampleByKind = {
        kind: '例: 両生類 / 爬虫類 / 菌類 など',
        habitat: '例: 洞窟 / 汽水域 / 滝つぼ / 防波堤 など',
        marine: '例: サメ・エイ / ウツボ / エソ / ウミウシ など',
        動物: '例: イノシシ・シカ / クモ など',
        昆虫: '例: ホタル / カマキリ など',
        植物: '例: 南国の果樹 / ビーチの草花 など',
        鳥: '例: フクロウ / 夜の鳥 など'
      };
      addNameInput.placeholder = sampleByKind[kind] || '新しい項目名を入力';
    }

    // 4. Reorder hint
    const noteEl = document.getElementById('ccm-reorder-note');
    if (noteEl) {
      noteEl.textContent = isFiltering
        ? '※絞り込みをクリアするとドラッグ・↑↓で並べ替えできます'
        : 'ドラッグ（⋮⋮）または ↑↓ で並べ替え';
    }

    // 5. Render list
    const listEl = document.getElementById('ccm-list');
    if (!listEl) return;

    const visibleEntries = fullList
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => {
        if (!isFiltering) return true;
        return (
          (item.label || item.id).toLowerCase().includes(q) ||
          (item.hint || '').toLowerCase().includes(q)
        );
      });

    if (visibleEntries.length === 0) {
      listEl.innerHTML = `<div class="ccm-empty">${isFiltering ? '一致する項目が見つかりません' : '項目がまだ登録されていません。上のフォームから追加できます。'}</div>`;
      return;
    }

    const marineGroups = getMarineGroupsList();
    listEl.innerHTML = visibleEntries
      .map(({ item, index }) => {
        const usedCount = countSpeciesUsingCommonCategory(kind, item.id);
        const isEditing = state.commonCatManager.editingId === item.id;

        if (isEditing) {
          const groupSelectHtml = isMarine
            ? `<label class="ccm-edit-inline-field">
                <span>分類</span>
                <select class="select" data-ccm-edit-group style="width:auto;padding:4px 8px;font-size:0.78rem;">
                  ${marineGroups
                    .map(
                      (g) =>
                        `<option value="${escapeHtml(g.id)}" ${item.group === g.id ? 'selected' : ''}>${escapeHtml(g.label)}</option>`
                    )
                    .join('')}
                </select>
              </label>`
            : '';
          return `
            <div class="ccm-item is-editing" data-ccm-index="${index}" data-ccm-id="${escapeHtml(item.id)}">
              <div class="ccm-edit-grid">
                <input type="text" class="input" data-ccm-edit-name value="${escapeHtml(item.label)}" placeholder="項目名" />
                <input type="text" class="input" data-ccm-edit-hint value="${escapeHtml(item.hint || '')}" placeholder="代表例・メモ（任意）" />
              </div>
              <div class="ccm-edit-row-2">
                <label class="ccm-edit-inline-field">
                  <span>並び順</span>
                  <input type="number" class="input ccm-order-input" data-ccm-edit-order min="1" max="${fullList.length}" value="${index + 1}" />
                  <span>/ ${fullList.length}</span>
                </label>
                ${groupSelectHtml}
                <div class="ccm-edit-btns">
                  <button type="button" class="btn btn-sm" data-ccm-cancel-edit>キャンセル</button>
                  <button type="button" class="btn btn-primary btn-sm" data-ccm-save-edit="${escapeHtml(item.id)}">保存して生物を選択</button>
                </div>
              </div>
            </div>
          `;
        }

        const canReorder = !isFiltering;
        const isDeleteArmed = state.commonCatManager.armedDeleteId === item.id;
        const canDelete = !(isKindTab && item.id === 'marine');
        return `
          <div class="ccm-item" draggable="${canReorder ? 'true' : 'false'}" data-ccm-index="${index}" data-ccm-id="${escapeHtml(item.id)}">
            <span class="ccm-drag-handle ${canReorder ? '' : 'is-disabled'}" title="ドラッグして並べ替え" aria-hidden="true">⋮⋮</span>
            <span class="ccm-order-badge">${index + 1}</span>
            <div class="ccm-item-main">
              <div class="ccm-item-title-row">
                <span class="ccm-item-name">${escapeHtml(item.label)}</span>
                <span class="ccm-item-count ${usedCount === 0 ? 'is-zero' : ''}">${usedCount}種</span>
              </div>
              ${item.hint ? `<div class="ccm-item-hint" title="${escapeHtml(item.hint)}">${escapeHtml(item.hint)}</div>` : ''}
            </div>
            <div class="ccm-item-actions">
              <button type="button" class="ccm-mini-btn is-assign" data-ccm-assign="${escapeHtml(item.id)}" title="候補の生き物を選んでこの分類へ変更">生物を選ぶ</button>
              <button type="button" class="ccm-mini-btn" data-ccm-move-up="${index}" title="1つ上へ" aria-label="1つ上へ" ${!canReorder || index === 0 ? 'disabled' : ''}>↑</button>
              <button type="button" class="ccm-mini-btn" data-ccm-move-down="${index}" title="1つ下へ" aria-label="1つ下へ" ${!canReorder || index === fullList.length - 1 ? 'disabled' : ''}>↓</button>
              <button type="button" class="ccm-mini-btn" data-ccm-start-edit="${escapeHtml(item.id)}" title="名前・順番を変更">編集</button>
              ${canDelete ? `<button type="button" class="ccm-mini-btn is-danger ${isDeleteArmed ? 'is-armed' : ''}" data-ccm-delete="${escapeHtml(item.id)}" title="${isDeleteArmed ? 'もう一度押すと削除します' : '削除'}" aria-label="削除">${isDeleteArmed ? '削除?' : '✕'}</button>` : ''}
            </div>
          </div>
        `;
      })
      .join('');

    // Bind row button events
    listEl.querySelectorAll('[data-ccm-assign]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetId = btn.dataset.ccmAssign;
        const item = fullList.find((it) => it.id === targetId);
        if (!item) return;
        openAssignSpeciesModal(buildAssignTargetForCcmItem(kind, item, marineGroup, ''));
      });
    });

    listEl.querySelectorAll('[data-ccm-move-up]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number.parseInt(btn.dataset.ccmMoveUp, 10);
        moveCommonCategoryItem(idx, idx - 1);
      });
    });

    listEl.querySelectorAll('[data-ccm-move-down]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number.parseInt(btn.dataset.ccmMoveDown, 10);
        moveCommonCategoryItem(idx, idx + 1);
      });
    });

    listEl.querySelectorAll('[data-ccm-start-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.commonCatManager.editingId = btn.dataset.ccmStartEdit;
        state.commonCatManager.armedDeleteId = null;
        renderCommonCatManager();
        const nameInput = listEl.querySelector('[data-ccm-edit-name]');
        if (nameInput) {
          nameInput.focus();
          nameInput.select();
        }
      });
    });

    listEl.querySelectorAll('[data-ccm-cancel-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.commonCatManager.editingId = null;
        renderCommonCatManager();
      });
    });

    listEl.querySelectorAll('[data-ccm-save-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const oldId = btn.dataset.ccmSaveEdit;
        const row = btn.closest('.ccm-item');
        const newName = row?.querySelector('[data-ccm-edit-name]')?.value || '';
        const newHint = row?.querySelector('[data-ccm-edit-hint]')?.value || '';
        const newOrder = row?.querySelector('[data-ccm-edit-order]')?.value || '';
        const newGroup = row?.querySelector('[data-ccm-edit-group]')?.value || '';
        saveCommonCategoryEdit(oldId, newName, newHint, newOrder, newGroup);
      });
    });

    listEl.querySelectorAll('[data-ccm-edit-name], [data-ccm-edit-hint], [data-ccm-edit-order]').forEach((inp) => {
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          inp.closest('.ccm-item')?.querySelector('[data-ccm-save-edit]')?.click();
        } else if (e.key === 'Escape') {
          e.stopPropagation();
          state.commonCatManager.editingId = null;
          renderCommonCatManager();
        }
      });
    });

    listEl.querySelectorAll('[data-ccm-delete]').forEach((btn) => {
      btn.addEventListener('click', () => {
        deleteCommonCategoryItem(btn.dataset.ccmDelete);
      });
    });

    // HTML5 Drag & Drop reordering
    if (!isFiltering) {
      listEl.querySelectorAll('.ccm-item[draggable="true"]').forEach((row) => {
        row.addEventListener('dragstart', (e) => {
          state.commonCatManager.dragFromIdx = Number.parseInt(row.dataset.ccmIndex, 10);
          row.classList.add('is-dragging');
          if (e.dataTransfer) {
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', String(state.commonCatManager.dragFromIdx));
          }
        });
        row.addEventListener('dragover', (e) => {
          e.preventDefault();
          if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
          row.classList.add('is-drag-over');
        });
        row.addEventListener('dragleave', () => {
          row.classList.remove('is-drag-over');
        });
        row.addEventListener('drop', (e) => {
          e.preventDefault();
          row.classList.remove('is-drag-over');
          const fromIdx = state.commonCatManager.dragFromIdx;
          const toIdx = Number.parseInt(row.dataset.ccmIndex, 10);
          state.commonCatManager.dragFromIdx = null;
          if (Number.isInteger(fromIdx) && Number.isInteger(toIdx) && fromIdx !== toIdx) {
            moveCommonCategoryItem(fromIdx, toIdx);
          }
        });
        row.addEventListener('dragend', () => {
          row.classList.remove('is-dragging');
          listEl.querySelectorAll('.is-drag-over').forEach((el) => el.classList.remove('is-drag-over'));
          state.commonCatManager.dragFromIdx = null;
        });
      });
    }
  }

  function bindCommonCatManagerEvents() {
    // Open from Settings Drawer
    document.getElementById('open-common-cat-manager-btn')?.addEventListener('click', () => {
      closeDrawer();
      openCommonCatManagerModal('kind');
    });

    // Open Kind manager from Search Drawer
    document.getElementById('open-kind-manager-from-search-btn')?.addEventListener('click', () => {
      openCommonCatManagerModal('kind');
    });

    // Open Habitat manager from Search Drawer or Editor
    document.getElementById('open-habitat-manager-from-search-btn')?.addEventListener('click', () => {
      openCommonCatManagerModal('habitat');
    });
    document.getElementById('open-habitat-manager-from-editor-btn')?.addEventListener('click', () => {
      openCommonCatManagerModal('habitat');
    });

    // Open Shape (形) manager from Search Drawer
    document.getElementById('open-common-cat-manager-from-search-btn')?.addEventListener('click', () => {
      const kind = getPrimarySelectedKind();
      openCommonCatManagerModal(kind);
    });

    // Open Shape (形) manager from Species Editor Modal
    const openManagerFromEditor = () => {
      const majorVal = document.getElementById('edit-realm')?.value || 'marine';
      if (majorVal === 'marine') {
        const selectedAquaticCat = document.getElementById('edit-category')?.value || '魚類';
        openCommonCatManagerModal('marine', selectedAquaticCat);
      } else {
        openCommonCatManagerModal(majorVal);
      }
    };
    document.getElementById('open-common-cat-manager-from-editor-btn')?.addEventListener('click', openManagerFromEditor);

    // Close modal
    document.getElementById('close-common-cat-manager-btn')?.addEventListener('click', closeCommonCatManagerModal);
    document.getElementById('ccm-done-btn')?.addEventListener('click', closeCommonCatManagerModal);
    const modalEl = document.getElementById('common-cat-manager-modal');
    modalEl?.addEventListener('click', (e) => {
      if (e.target === modalEl) closeCommonCatManagerModal();
    });

    // Add form
    document.getElementById('ccm-add-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const nameInput = document.getElementById('ccm-add-name');
      const hintInput = document.getElementById('ccm-add-hint');
      if (addCommonCategoryItem(nameInput?.value, hintInput?.value)) {
        if (nameInput) nameInput.value = '';
        if (hintInput) hintInput.value = '';
      }
    });

    // Search within modal
    const searchInput = document.getElementById('ccm-search-input');
    const searchClear = document.getElementById('ccm-search-clear');
    searchInput?.addEventListener('input', (e) => {
      state.commonCatManager.search = e.target.value;
      searchClear?.classList.toggle('hidden', !e.target.value);
      renderCommonCatManager();
    });
    searchClear?.addEventListener('click', () => {
      state.commonCatManager.search = '';
      if (searchInput) searchInput.value = '';
      searchClear.classList.add('hidden');
      renderCommonCatManager();
    });

    // Reset current group (2-step armed confirmation)
    const resetGroupBtn = document.getElementById('ccm-reset-group-btn');
    let resetGroupTimer = null;
    resetGroupBtn?.addEventListener('click', () => {
      if (resetGroupBtn.dataset.armed !== 'true') {
        resetGroupBtn.dataset.armed = 'true';
        resetGroupBtn.textContent = 'もう一度押すとこの区分を初期化します';
        clearTimeout(resetGroupTimer);
        resetGroupTimer = setTimeout(() => {
          resetGroupBtn.dataset.armed = 'false';
          resetGroupBtn.textContent = 'この区分を初期状態に戻す';
        }, 3500);
        return;
      }
      clearTimeout(resetGroupTimer);
      resetGroupBtn.dataset.armed = 'false';
      resetGroupBtn.textContent = 'この区分を初期状態に戻す';
      resetCurrentCommonCategoryGroup();
    });
  }

  // =========================================================================
  // Candidate Species Assignment Modal (種類・生息場所・形の編集/追加後の候補選択)
  // =========================================================================
  function extractTaxonomyKeywords(rawText) {
    const stopWords = new Set(['など', 'その他', 'その他の', '仲間', '類', 'の仲間', '陸', '川', '海', '水辺', '小型', '中型', '大型']);
    const parts = String(rawText || '')
      .split(/[・、,，/／（）()\s　]+/)
      .map((s) => s.replace(/など$/g, '').trim())
      .filter(Boolean);
    const out = [];
    const seen = new Set();
    parts.forEach((p) => {
      if (stopWords.has(p)) return;
      // 1文字でも意味の強い漢字（鳥・貝・魚・蟹・蛾・蜂・蟻・蚊・蛇・亀・鹿・猿・猫・犬・熊・虫）は許容
      if (p.length < 2 && !/^[鳥貝魚蟹蛾蜂蟻蚊蛇亀鹿猿猫犬熊虫木草花苔藻]$/.test(p)) return;
      const lower = p.toLowerCase();
      if (!seen.has(lower)) {
        seen.add(lower);
        out.push(p);
      }
    });
    return out;
  }

  function findCandidateSpeciesForTarget(target) {
    if (!target) return [];
    const { targetType, targetValue, targetLabel, kindId, marineGroup, hint, previousValue } = target;
    const keywords = extractTaxonomyKeywords(`${targetLabel || ''} ${hint || ''}`);
    const results = [];

    state.species.forEach((sp) => {
      let score = 0;
      const reasons = [];

      // 1. すでに同じ分類が設定済みか
      let isAlreadyAssigned = false;
      if (targetType === 'kind') {
        isAlreadyAssigned = matchesKind(sp, targetValue);
      } else if (targetType === 'habitat') {
        isAlreadyAssigned = Array.isArray(sp.habitatPlaces) && sp.habitatPlaces.includes(targetValue);
      } else if (targetType === 'shape') {
        const sameKind = kindId === 'marine' ? sp.realm === 'marine' : sp.realm === 'terrestrial' && sp.category === kindId;
        isAlreadyAssigned = sameKind && String(sp.commonCategory || '').trim() === targetValue;
      }

      // 2. 変更前の名称（編集時）が付いていた生き物
      let isPrevMatch = false;
      if (previousValue && previousValue !== targetValue) {
        if (targetType === 'kind') {
          isPrevMatch = matchesKind(sp, previousValue);
        } else if (targetType === 'habitat') {
          isPrevMatch = Array.isArray(sp.habitatPlaces) && sp.habitatPlaces.includes(previousValue);
        } else if (targetType === 'shape') {
          const sameKind = kindId === 'marine' ? sp.realm === 'marine' : sp.realm === 'terrestrial' && sp.category === kindId;
          isPrevMatch = sameKind && String(sp.commonCategory || '').trim() === previousValue;
        }
        if (isPrevMatch) {
          score += 25;
          reasons.push(`変更前「${previousValue}」`);
        }
      }

      // 3. 専門分類ルール / 生息域テキスト推定による一致チェック
      let ruleMatched = false;
      if (targetType === 'shape' && typeof SERVICES.inferClassificationsFromSources === 'function') {
        const inferred = SERVICES.inferClassificationsFromSources(
          sp,
          null,
          { basicInfo: sp.basicInfo || '', habitat: sp.habitat || '', ecology: sp.ecology || '' },
          TAXONOMY
        );
        if (kindId === 'marine' && inferred.marineCommonCategory === targetValue) {
          ruleMatched = true;
        } else if (kindId !== 'marine' && inferred.terrestrialGroup === targetValue) {
          ruleMatched = true;
        }
      } else if (targetType === 'habitat' && typeof SERVICES.inferHabitatPlacesFromText === 'function') {
        const habText = [sp.habitat, sp.ecology, sp.basicInfo].filter(Boolean).join(' ');
        const inferredHabs = SERVICES.inferHabitatPlacesFromText(habText, sp.realm);
        if (inferredHabs.includes(targetValue)) {
          ruleMatched = true;
        }
      } else if (targetType === 'kind' && typeof SERVICES.inferClassificationsFromSources === 'function') {
        const inferred = SERVICES.inferClassificationsFromSources(
          sp,
          null,
          { basicInfo: sp.basicInfo || '', habitat: sp.habitat || '', ecology: sp.ecology || '' },
          TAXONOMY
        );
        if (targetValue === 'marine' && inferred.realm === 'marine') {
          ruleMatched = true;
        } else if (targetValue !== 'marine' && inferred.majorKind === targetValue) {
          ruleMatched = true;
        }
      }
      if (ruleMatched) {
        score += 40;
        reasons.push('分類ルール一致');
      }

      // 4. キーワード一致（名前・学名・分類・解説・生息域・タグ）
      const primaryHay = [
        sp.name,
        sp.reading,
        sp.localName,
        sp.scientificName,
        sp.commonCategory,
        sp.category,
        sp.taxonomy?.class,
        sp.taxonomy?.order,
        sp.taxonomy?.family,
        sp.taxonomy?.genus
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      const secondaryHay = [
        sp.habitat,
        sp.basicInfo,
        sp.ecology,
        ...(Array.isArray(sp.tags) ? sp.tags : []),
        ...(Array.isArray(sp.habitatPlaces) ? sp.habitatPlaces : [])
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

      const matchedPrimary = keywords.filter((kw) => primaryHay.includes(kw.toLowerCase()));
      const matchedSecondary = keywords.filter(
        (kw) => !matchedPrimary.includes(kw) && secondaryHay.includes(kw.toLowerCase())
      );

      if (matchedPrimary.length > 0) {
        score += 30 + matchedPrimary.length * 5;
        reasons.push(`名称一致(${matchedPrimary.slice(0, 2).join('・')})`);
      } else if (matchedSecondary.length > 0) {
        score += targetType === 'habitat' ? 28 + matchedSecondary.length * 4 : 15 + matchedSecondary.length * 3;
        reasons.push(`解説一致(${matchedSecondary.slice(0, 2).join('・')})`);
      }

      // 5. 「形」の場合、同じ種類かつ同じ水生分類に属している場合に少し加点（ただしそれだけでは候補扱いしない）
      const sameKindBonus =
        targetType === 'shape' &&
        (kindId === 'marine'
          ? sp.realm === 'marine' && (!marineGroup || sp.category === marineGroup)
          : sp.realm === 'terrestrial' && sp.category === kindId);

      const isCandidate = score > 0;
      const isStrongMatch = ruleMatched || matchedPrimary.length > 0 || (targetType === 'habitat' && matchedSecondary.length > 0);

      results.push({
        sp,
        score: score + (sameKindBonus ? 2 : 0),
        isAlreadyAssigned,
        isPrevMatch,
        isCandidate,
        isStrongMatch,
        sameKindBonus,
        reasons
      });
    });

    // Sort: 強い候補・未設定 → 変更前一致 → その他候補 → 設定済 → 同種類 → 五十音順
    results.sort((a, b) => {
      if (a.isCandidate !== b.isCandidate) return a.isCandidate ? -1 : 1;
      if (a.isAlreadyAssigned !== b.isAlreadyAssigned) return a.isAlreadyAssigned ? 1 : -1;
      if (b.score !== a.score) return b.score - a.score;
      if (a.sameKindBonus !== b.sameKindBonus) return a.sameKindBonus ? -1 : 1;
      return (a.sp.name || '').localeCompare(b.sp.name || '', 'ja');
    });

    return results;
  }

  function openAssignSpeciesModal(target) {
    if (!target || !state.adminMode) return;
    const candidates = findCandidateSpeciesForTarget(target);
    const matchingCandidates = candidates.filter((c) => c.isCandidate && !c.isAlreadyAssigned);
    const strongMatches = matchingCandidates.filter((c) => c.isStrongMatch);
    const prevMatches = matchingCandidates.filter((c) => c.isPrevMatch);

    // 初期選択: 強い候補（ルール/名称一致）があればそれを選択。
    // 名称の言い換え等（変更前一致があり、強い候補が0件）の場合は変更前一致を選択。
    const preSelected = new Set();
    if (strongMatches.length > 0) {
      strongMatches.forEach((c) => preSelected.add(c.sp.id));
    } else if (prevMatches.length > 0) {
      prevMatches.forEach((c) => preSelected.add(c.sp.id));
    } else {
      matchingCandidates.forEach((c) => preSelected.add(c.sp.id));
    }

    state.assignSpecies = {
      target,
      tab: candidates.some((c) => c.isCandidate) ? 'candidates' : 'all',
      search: '',
      replaceHabitat: false,
      selectedIds: preSelected,
      candidates
    };

    const searchEl = document.getElementById('assign-species-search');
    if (searchEl) searchEl.value = '';
    const replaceCb = document.getElementById('assign-species-replace-habitat');
    if (replaceCb) replaceCb.checked = false;
    const replaceWrap = document.getElementById('assign-species-habitat-mode-wrap');
    if (replaceWrap) replaceWrap.classList.toggle('hidden', target.targetType !== 'habitat');

    renderAssignSpeciesModal();
    document.getElementById('assign-species-modal')?.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  function closeAssignSpeciesModal() {
    document.getElementById('assign-species-modal')?.classList.add('hidden');
    state.assignSpecies.target = null;
    const anyOtherOpen =
      !document.getElementById('detail-modal')?.classList.contains('hidden') ||
      !document.getElementById('editor-modal')?.classList.contains('hidden') ||
      !document.getElementById('common-cat-manager-modal')?.classList.contains('hidden') ||
      !document.getElementById('sheet-import-modal')?.classList.contains('hidden') ||
      !document.getElementById('bulk-enrich-modal')?.classList.contains('hidden') ||
      !document.getElementById('bulk-edit-modal')?.classList.contains('hidden') ||
      !document.getElementById('cat-thumb-modal')?.classList.contains('hidden');
    if (!anyOtherOpen) {
      document.body.style.overflow = '';
    }
  }

  function getVisibleAssignSpeciesEntries() {
    const { candidates, tab, search } = state.assignSpecies;
    const q = (search || '').trim().toLowerCase();
    return candidates.filter((entry) => {
      if (tab === 'candidates' && !entry.isCandidate && !entry.isAlreadyAssigned) return false;
      if (q) {
        const sp = entry.sp;
        const hay = [
          sp.name,
          sp.reading,
          sp.localName,
          sp.scientificName,
          sp.category,
          sp.commonCategory,
          ...(Array.isArray(sp.habitatPlaces) ? sp.habitatPlaces : []),
          ...(Array.isArray(sp.tags) ? sp.tags : [])
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function updateAssignSpeciesActionBar() {
    const target = state.assignSpecies.target;
    const count = state.assignSpecies.selectedIds.size;
    const countEl = document.getElementById('assign-species-sel-count');
    const applyBtn = document.getElementById('assign-species-apply-btn');
    if (countEl) countEl.textContent = `${count}種選択中`;
    if (applyBtn && target) {
      applyBtn.disabled = count === 0;
      const actionVerb =
        target.targetType === 'habitat'
          ? state.assignSpecies.replaceHabitat
            ? 'に置換'
            : 'を追加'
          : 'に変更';
      applyBtn.textContent =
        count > 0
          ? `選択した ${count} 種を「${target.targetLabel}」${actionVerb}`
          : `選択した種を「${target.targetLabel}」${actionVerb}`;
    }
  }

  function renderAssignSpeciesModal() {
    const target = state.assignSpecies.target;
    if (!target) return;

    const typeWord = target.targetType === 'kind' ? '種類' : target.targetType === 'habitat' ? '生息場所' : '形';
    const titleEl = document.getElementById('assign-species-title');
    if (titleEl) {
      titleEl.textContent = `${typeWord}「${target.targetLabel}」へ変更する生き物を選択`;
    }

    const bannerEl = document.getElementById('assign-species-banner');
    if (bannerEl) {
      const candidateCount = state.assignSpecies.candidates.filter((c) => c.isCandidate && !c.isAlreadyAssigned).length;
      const prevNote = target.previousValue
        ? `（変更前「${escapeHtml(target.previousValue)}」が付いていた生き物も候補に表示しています）`
        : '';
      const modeHint =
        target.targetType === 'habitat'
          ? 'チェックした生き物にこの生息場所を追加します（「既存を置換」にチェックすると置き換えます）。'
          : `チェックした生き物の${typeWord}を「${escapeHtml(target.targetLabel)}」へ変更します。`;
      bannerEl.innerHTML =
        `<strong>${escapeHtml(typeWord)}：${escapeHtml(target.targetLabel)}</strong>（おすすめ候補 ${candidateCount}種）${prevNote}<br />${modeHint}`;
    }

    const candTabCount = state.assignSpecies.candidates.filter((c) => c.isCandidate || c.isAlreadyAssigned).length;
    const candTabBtn = document.getElementById('assign-tab-candidates');
    const allTabBtn = document.getElementById('assign-tab-all');
    if (candTabBtn) {
      const active = state.assignSpecies.tab === 'candidates';
      candTabBtn.classList.toggle('active', active);
      candTabBtn.setAttribute('aria-selected', String(active));
      candTabBtn.innerHTML = `おすすめ候補 <span class="chip-sub">${candTabCount}</span>`;
    }
    if (allTabBtn) {
      const active = state.assignSpecies.tab === 'all';
      allTabBtn.classList.toggle('active', active);
      allTabBtn.setAttribute('aria-selected', String(active));
      allTabBtn.innerHTML = `すべての生き物 <span class="chip-sub">${state.assignSpecies.candidates.length}</span>`;
    }

    const listEl = document.getElementById('assign-species-list');
    if (!listEl) return;

    const visible = getVisibleAssignSpeciesEntries();
    if (visible.length === 0) {
      listEl.innerHTML =
        state.assignSpecies.tab === 'candidates' && !state.assignSpecies.search
          ? '<div class="ccm-empty">自動抽出されたおすすめ候補はありません。「すべての生き物」タブから選択できます。</div>'
          : '<div class="ccm-empty">条件に一致する生き物がありません</div>';
      updateAssignSpeciesActionBar();
      return;
    }

    listEl.innerHTML = visible
      .map((entry) => {
        const sp = entry.sp;
        const checked = state.assignSpecies.selectedIds.has(sp.id);
        const thumbSrc = getThumbnailMedia(sp).src || './assets/icons/icon.svg';
        const kindLabel =
          sp.realm === 'marine'
            ? (TAXONOMY.kinds || []).find((k) => k.id === 'marine')?.label || '水生生物'
            : sp.category || '陸生';
        const curShape = sp.commonCategory || '形未設定';
        const curHabs = Array.isArray(sp.habitatPlaces) && sp.habitatPlaces.length > 0 ? sp.habitatPlaces.join('・') : '生息場所未設定';
        const badges = [];
        if (entry.isAlreadyAssigned) {
          badges.push('<span class="assign-species-badge is-current">設定済</span>');
        }
        if (entry.isPrevMatch) {
          badges.push(`<span class="assign-species-badge is-prev">旧: ${escapeHtml(target.previousValue)}</span>`);
        }
        entry.reasons
          .filter((r) => !r.startsWith('変更前'))
          .slice(0, 2)
          .forEach((r) => {
            badges.push(`<span class="assign-species-badge is-match">${escapeHtml(r)}</span>`);
          });
        badges.push(`<span class="assign-species-badge">${escapeHtml(kindLabel)}</span>`);
        if (target.targetType !== 'habitat') {
          badges.push(`<span class="assign-species-badge">現: ${escapeHtml(curShape)}</span>`);
        } else {
          badges.push(`<span class="assign-species-badge">${escapeHtml(curHabs)}</span>`);
        }

        return `
          <label class="bulk-enrich-row ${checked ? 'is-selected' : ''}" data-as-row="${escapeHtml(sp.id)}">
            <input type="checkbox" data-as-check="${escapeHtml(sp.id)}" ${checked ? 'checked' : ''} />
            <img class="assign-species-row-thumb" src="${escapeHtml(thumbSrc)}" alt="" loading="lazy" />
            <div class="bulk-enrich-row-main">
              <div class="bulk-enrich-row-head">
                <span class="bulk-enrich-row-name">${escapeHtml(sp.name || sp.id)}</span>
                ${sp.scientificName ? `<span class="bulk-enrich-row-sci">${escapeHtml(sp.scientificName)}</span>` : ''}
              </div>
              <div class="assign-species-meta">${badges.join('')}</div>
            </div>
          </label>
        `;
      })
      .join('');

    listEl.querySelectorAll('[data-as-check]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const id = cb.dataset.asCheck;
        if (cb.checked) state.assignSpecies.selectedIds.add(id);
        else state.assignSpecies.selectedIds.delete(id);
        cb.closest('.bulk-enrich-row')?.classList.toggle('is-selected', cb.checked);
        updateAssignSpeciesActionBar();
      });
    });

    updateAssignSpeciesActionBar();
  }

  function applyAssignSpeciesSelection() {
    const target = state.assignSpecies.target;
    if (!target || !state.adminMode) return;
    const selectedIds = state.assignSpecies.selectedIds;
    if (selectedIds.size === 0) {
      showToast('変更する生き物を1種以上選択してください');
      return;
    }

    const updatedSpecies = [];
    const validMarineCats = new Set((TAXONOMY.marineCategories || []).map((c) => c.id));

    state.species.forEach((sp) => {
      if (!selectedIds.has(sp.id)) return;
      if (target.targetType === 'kind') {
        if (target.targetValue === 'marine') {
          sp.realm = 'marine';
          if (!validMarineCats.has(sp.category)) sp.category = '魚類';
        } else {
          sp.realm = 'terrestrial';
          sp.category = target.targetValue;
        }
      } else if (target.targetType === 'habitat') {
        if (state.assignSpecies.replaceHabitat) {
          sp.habitatPlaces = [target.targetValue];
        } else {
          const cur = Array.isArray(sp.habitatPlaces) ? sp.habitatPlaces.filter((h) => h !== target.previousValue) : [];
          if (!cur.includes(target.targetValue)) cur.push(target.targetValue);
          sp.habitatPlaces = cur;
        }
      } else if (target.targetType === 'shape') {
        sp.commonCategory = target.targetValue;
        if (target.kindId === 'marine') {
          sp.realm = 'marine';
          if (target.marineGroup && validMarineCats.has(target.marineGroup)) {
            sp.category = target.marineGroup;
          } else if (!validMarineCats.has(sp.category)) {
            sp.category = '魚類';
          }
        } else if (target.kindId) {
          sp.realm = 'terrestrial';
          sp.category = target.kindId;
        }
      }
      updatedSpecies.push(sp);
    });

    if (updatedSpecies.length > 0) {
      persistSpecies({ type: 'batch', speciesList: updatedSpecies, includeRelations: false });
    }
    const label = target.targetLabel;
    const typeWord = target.targetType === 'kind' ? '種類' : target.targetType === 'habitat' ? '生息場所' : '形';
    closeAssignSpeciesModal();
    renderAll();
    if (!document.getElementById('common-cat-manager-modal')?.classList.contains('hidden')) {
      renderCommonCatManager();
    }
    const detailModal = document.getElementById('detail-modal');
    if (detailModal && !detailModal.classList.contains('hidden') && state.activeSpeciesId) {
      const activeSp = state.species.find((s) => s.id === state.activeSpeciesId);
      if (activeSp) renderDetailModal(activeSp);
    }
    showToast(`${updatedSpecies.length}種の${typeWord}を「${label}」へ更新しました`);
  }

  function bindAssignSpeciesEvents() {
    document.getElementById('close-assign-species-btn')?.addEventListener('click', closeAssignSpeciesModal);
    document.getElementById('assign-species-cancel-btn')?.addEventListener('click', closeAssignSpeciesModal);
    const modalEl = document.getElementById('assign-species-modal');
    modalEl?.addEventListener('click', (e) => {
      if (e.target === modalEl) closeAssignSpeciesModal();
    });

    document.querySelectorAll('#assign-species-tabs [data-as-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.assignSpecies.tab = btn.dataset.asTab || 'candidates';
        renderAssignSpeciesModal();
      });
    });

    document.getElementById('assign-species-search')?.addEventListener('input', (e) => {
      state.assignSpecies.search = e.target.value;
      renderAssignSpeciesModal();
    });

    document.getElementById('assign-species-replace-habitat')?.addEventListener('change', (e) => {
      state.assignSpecies.replaceHabitat = Boolean(e.target.checked);
      updateAssignSpeciesActionBar();
    });

    document.getElementById('assign-select-candidates-btn')?.addEventListener('click', () => {
      state.assignSpecies.candidates.forEach((c) => {
        if (c.isCandidate && !c.isAlreadyAssigned) {
          state.assignSpecies.selectedIds.add(c.sp.id);
        }
      });
      renderAssignSpeciesModal();
    });

    document.getElementById('assign-select-visible-btn')?.addEventListener('click', () => {
      getVisibleAssignSpeciesEntries().forEach((c) => {
        state.assignSpecies.selectedIds.add(c.sp.id);
      });
      renderAssignSpeciesModal();
    });

    document.getElementById('assign-clear-sel-btn')?.addEventListener('click', () => {
      state.assignSpecies.selectedIds.clear();
      renderAssignSpeciesModal();
    });

    document.getElementById('assign-species-apply-btn')?.addEventListener('click', applyAssignSpeciesSelection);
  }

  // =========================================================================
  // Bulk Enrich Modal (複数選択して学名から空欄を一括検索・登録)
  // =========================================================================
  function getMissingFieldsForSpecies(sp) {
    const missing = [];
    const terrestrialMajors = (TAXONOMY.terrestrialCategories || []).map((c) => c.id);
    const curRealm = String(sp.realm || '').trim();
    const curCat = String(sp.category || '').trim();
    const curCommon = String(sp.commonCategory || '').trim();
    const hasValidMajor =
      curRealm === 'marine' || (curRealm === 'terrestrial' && terrestrialMajors.includes(curCat));

    if (!hasValidMajor) missing.push('種類');
    if (curRealm === 'marine') {
      if (!curCat) missing.push('分類');
      if (!curCommon) missing.push('形');
    } else if (curRealm === 'terrestrial') {
      if (!curCommon) missing.push('形');
    } else {
      if (!curCat) missing.push('分類');
      if (!curCommon) missing.push('形');
    }

    if (!hasRealImage(sp.media)) missing.push('写真');
    if (!String(sp.scientificName || '').trim()) missing.push('学名');
    if (!String(sp.reading || '').trim()) missing.push('読み仮名');
    const missingTax = TAXONOMY.bioRanks.filter((r) => !String(sp.taxonomy?.[r.key] || '').trim());
    if (missingTax.length > 0) missing.push(`生物学的グループ(${missingTax.length}空)`);
    const targetLangCodes = (SERVICES.TARGET_FOREIGN_LANGS || []).map((m) => m.code);
    const existingLangCodes = new Set(
      (Array.isArray(sp.foreignNames) ? sp.foreignNames : []).map((f) =>
        String(f.langCode || SERVICES.inferLangCode(f.language, f.country)).split('-')[0].toLowerCase()
      )
    );
    const matchedTargetCount = targetLangCodes.filter((c) => existingLangCodes.has(c)).length;
    if (targetLangCodes.length > 0 && matchedTargetCount < targetLangCodes.length) {
      missing.push(matchedTargetCount > 0 ? `外国語名(${matchedTargetCount}/${targetLangCodes.length}言語)` : '外国語名');
    }
    if (!String(sp.basicInfo || '').trim()) missing.push('基本情報');
    if (!String(sp.size || '').trim()) missing.push('サイズ');
    if (!String(sp.habitat || '').trim()) missing.push('生息域');
    if (!String(sp.ecology || '').trim()) missing.push('生態');
    if (!String(sp.etymology || '').trim()) missing.push('命名由来');
    return missing;
  }

  function getFilteredBulkEnrichSpecies() {
    const q = state.bulkEnrich.search.trim().toLowerCase();
    const kind = state.bulkEnrich.kindFilter;
    return state.species.filter((sp) => {
      if (kind !== 'all' && !matchesKind(sp, kind)) return false;
      if (state.bulkEnrich.onlyIncomplete && getMissingFieldsForSpecies(sp).length === 0) return false;
      if (q) {
        const hay = `${sp.name || ''} ${sp.reading || ''} ${sp.scientificName || ''} ${sp.commonCategory || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function readBulkEnrichOptions() {
    const fields = {};
    document.querySelectorAll('#bulk-enrich-fields [data-be-field]').forEach((cb) => {
      fields[cb.dataset.beField] = Boolean(cb.checked);
    });
    const sources = {};
    document.querySelectorAll('#bulk-enrich-sources [data-be-source]').forEach((cb) => {
      sources[cb.dataset.beSource] = Boolean(cb.checked);
    });
    return { fields, sources };
  }

  function openBulkEnrichModal() {
    if (!state.adminMode) {
      showToast('空欄の一括記入は開発者モードで行えます');
      return;
    }
    closeDrawer();
    state.bulkEnrich.kindFilter = 'all';
    state.bulkEnrich.search = '';
    state.bulkEnrich.onlyIncomplete = false;
    state.bulkEnrich.running = false;
    state.bulkEnrich.cancelRequested = false;

    // 初期状態で「空欄あり」の生き物を自動選択
    state.bulkEnrich.selectedIds = new Set(
      state.species.filter((sp) => getMissingFieldsForSpecies(sp).length > 0).map((sp) => sp.id)
    );

    const searchEl = document.getElementById('bulk-enrich-search');
    if (searchEl) searchEl.value = '';
    const onlyIncEl = document.getElementById('bulk-enrich-only-incomplete');
    if (onlyIncEl) onlyIncEl.checked = false;

    const progWrap = document.getElementById('bulk-enrich-progress-wrap');
    if (progWrap) progWrap.classList.add('hidden');
    const logEl = document.getElementById('bulk-enrich-log');
    if (logEl) logEl.innerHTML = '';

    renderBulkEnrichModal();
    document.getElementById('bulk-enrich-modal')?.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  function closeBulkEnrichModal() {
    if (state.bulkEnrich.running) {
      state.bulkEnrich.cancelRequested = true;
      showToast('現在の種が完了次第、一括処理を停止します...');
      return;
    }
    document.getElementById('bulk-enrich-modal')?.classList.add('hidden');
    const anyModalOpen =
      !document.getElementById('detail-modal')?.classList.contains('hidden') ||
      !document.getElementById('editor-modal')?.classList.contains('hidden') ||
      !document.getElementById('common-cat-manager-modal')?.classList.contains('hidden') ||
      !document.getElementById('sheet-import-modal')?.classList.contains('hidden');
    if (!anyModalOpen) {
      document.body.style.overflow = '';
    }
  }

  function updateBulkEnrichActionBar() {
    const count = state.bulkEnrich.selectedIds.size;
    const countEl = document.getElementById('bulk-enrich-sel-count');
    const runBtn = document.getElementById('bulk-enrich-run-btn');
    const cancelBtn = document.getElementById('bulk-enrich-cancel-btn');
    if (countEl) countEl.textContent = `${count}種選択中`;
    if (runBtn) {
      runBtn.disabled = state.bulkEnrich.running || count === 0;
      if (!state.bulkEnrich.running) {
        runBtn.textContent =
          count > 0 ? `選択した ${count} 種の空欄を一括検索・登録` : '選択した種の空欄を一括検索・登録';
      }
    }
    if (cancelBtn) {
      cancelBtn.textContent = state.bulkEnrich.running ? '停止' : '閉じる';
    }
  }

  function renderBulkEnrichModal() {
    const tabsEl = document.getElementById('bulk-enrich-kind-tabs');
    if (tabsEl) {
      const tabDefs = [{ id: 'all', label: 'すべて', isLand: false }, ...TAXONOMY.kinds.map((k) => ({ id: k.id, label: k.label, isLand: k.id !== 'marine' }))];
      tabsEl.innerHTML = tabDefs
        .map((tdef) => {
          const cnt =
            tdef.id === 'all'
              ? state.species.length
              : state.species.filter((sp) => matchesKind(sp, tdef.id)).length;
          const active = state.bulkEnrich.kindFilter === tdef.id;
          return `<button type="button" class="ccm-kind-tab ${active ? 'active' : ''} ${tdef.isLand ? 'is-land' : ''}" data-be-kind="${escapeHtml(tdef.id)}" role="tab" aria-selected="${active}" ${state.bulkEnrich.running ? 'disabled' : ''}>${escapeHtml(tdef.label)} <span class="chip-sub">${cnt}</span></button>`;
        })
        .join('');
      tabsEl.querySelectorAll('[data-be-kind]').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (state.bulkEnrich.running) return;
          state.bulkEnrich.kindFilter = btn.dataset.beKind;
          renderBulkEnrichModal();
        });
      });
    }

    const listEl = document.getElementById('bulk-enrich-list');
    if (!listEl) return;
    const filtered = getFilteredBulkEnrichSpecies();

    if (filtered.length === 0) {
      listEl.innerHTML = '<div class="ccm-empty">条件に一致する生き物がありません</div>';
      updateBulkEnrichActionBar();
      return;
    }

    listEl.innerHTML = filtered
      .map((sp) => {
        const checked = state.bulkEnrich.selectedIds.has(sp.id);
        const missing = getMissingFieldsForSpecies(sp);
        const sciText = (sp.scientificName || '').trim();
        const pillsHtml =
          missing.length > 0
            ? missing.map((m) => `<span class="bulk-enrich-pill-missing">${escapeHtml(m)}</span>`).join('')
            : '<span class="bulk-enrich-pill-ok">主要項目入力済</span>';
        return `
          <label class="bulk-enrich-row ${checked ? 'is-selected' : ''}" data-be-row="${escapeHtml(sp.id)}">
            <input type="checkbox" data-be-check="${escapeHtml(sp.id)}" ${checked ? 'checked' : ''} ${state.bulkEnrich.running ? 'disabled' : ''} />
            <div class="bulk-enrich-row-main">
              <div class="bulk-enrich-row-head">
                <span class="bulk-enrich-row-name">${escapeHtml(sp.name)}</span>
                <span class="bulk-enrich-row-sci">${escapeHtml(sciText || '（学名未入力：名前で検索）')}</span>
              </div>
              <div class="bulk-enrich-missing-pills">${pillsHtml}</div>
            </div>
          </label>
        `;
      })
      .join('');

    listEl.querySelectorAll('[data-be-check]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const id = cb.dataset.beCheck;
        if (cb.checked) {
          state.bulkEnrich.selectedIds.add(id);
        } else {
          state.bulkEnrich.selectedIds.delete(id);
        }
        cb.closest('.bulk-enrich-row')?.classList.toggle('is-selected', cb.checked);
        updateBulkEnrichActionBar();
      });
    });

    updateBulkEnrichActionBar();
  }

  async function runBulkEnrich() {
    if (state.bulkEnrich.running) return;
    const targetIds = Array.from(state.bulkEnrich.selectedIds);
    const targets = state.species.filter((sp) => targetIds.includes(sp.id));
    if (targets.length === 0) {
      showToast('対象の生き物を1種以上選択してください');
      return;
    }

    const opts = readBulkEnrichOptions();
    if (!Object.values(opts.sources).some(Boolean)) {
      showToast('検索ソースを1つ以上選択してください');
      return;
    }
    if (!Object.values(opts.fields).some(Boolean)) {
      showToast('補完する項目を1つ以上選択してください');
      return;
    }

    state.bulkEnrich.running = true;
    state.bulkEnrich.cancelRequested = false;
    renderBulkEnrichModal();

    const progWrap = document.getElementById('bulk-enrich-progress-wrap');
    const progFill = document.getElementById('bulk-enrich-progress-fill');
    const progText = document.getElementById('bulk-enrich-progress-text');
    const logEl = document.getElementById('bulk-enrich-log');
    const runBtn = document.getElementById('bulk-enrich-run-btn');

    progWrap?.classList.remove('hidden');
    if (progFill) progFill.style.width = '0%';
    if (logEl) logEl.innerHTML = '';

    const appendLog = (line) => {
      if (!logEl) return;
      const div = document.createElement('div');
      div.textContent = line;
      logEl.appendChild(div);
      logEl.scrollTop = logEl.scrollHeight;
    };

    let updatedCount = 0;
    let skippedCount = 0;
    let processedCount = 0;
    const processedIds = [];
    const updatedSpecies = [];
    let hasMediaUpdate = false;

    for (let i = 0; i < targets.length; i++) {
      if (state.bulkEnrich.cancelRequested) {
        appendLog('⏹ ユーザー操作により中断しました');
        break;
      }
      const sp = targets[i];
      const queryLabel = sp.scientificName || sp.name;
      if (runBtn) runBtn.textContent = `検索中 (${i + 1}/${targets.length})...`;
      if (progText) {
        progText.textContent = `${i + 1}/${targets.length}: 「${sp.name}（${queryLabel}）」を検索中...`;
      }

      try {
        const res = await SERVICES.enrichSpeciesFromSources(sp, { ...opts, taxonomy: TAXONOMY }, state.settings);
        if (res.ok && !res.skipped && res.filledFields.length > 0) {
          Object.assign(sp, res.patch);
          updatedCount += 1;
          updatedSpecies.push(sp);
          if (res.patch && Array.isArray(res.patch.media)) {
            hasMediaUpdate = true;
          }
          appendLog(
            `✅ ${sp.name}: ${res.filledFields.join('・')} を補完 [${res.sourcesUsed.join(', ')}]`
          );
        } else {
          skippedCount += 1;
          appendLog(`⏭ ${sp.name}: ${res.reason || '補完対象なし'}`);
        }
      } catch (err) {
        skippedCount += 1;
        appendLog(`⚠️ ${sp.name}: 取得エラー (${err?.message || '通信失敗'})`);
      }

      processedIds.push(sp.id);
      processedCount += 1;
      if (progFill) {
        progFill.style.width = `${Math.round((processedCount / targets.length) * 100)}%`;
      }
      if (i < targets.length - 1 && !state.bulkEnrich.cancelRequested) {
        await new Promise((r) => setTimeout(r, 320));
      }
    }

    const wasCancelled = state.bulkEnrich.cancelRequested;

    if (updatedCount > 0) {
      persistSpecies({ type: 'batch', speciesList: updatedSpecies, includeRelations: hasMediaUpdate });
      renderAll();
    }

    // 完了更新後は選択を解除し、実行ボタンを「選択した種の空欄を一括検索・登録」（無効）に戻す
    if (!wasCancelled) {
      state.bulkEnrich.selectedIds.clear();
    } else {
      processedIds.forEach((id) => state.bulkEnrich.selectedIds.delete(id));
    }

    state.bulkEnrich.running = false;
    state.bulkEnrich.cancelRequested = false;

    if (progText) {
      progText.textContent = wasCancelled
        ? `中断: ${updatedCount}種を更新（スキップ/変更なし ${skippedCount}種）`
        : `完了: ${updatedCount}種を更新（スキップ/変更なし ${skippedCount}種）`;
    }
    renderBulkEnrichModal();
    showToast(
      updatedCount > 0
        ? `${updatedCount}種の空欄を一括補完・保存しました`
        : '補完できる新しい空欄項目はありませんでした'
    );
  }

  function bindBulkEnrichEvents() {
    document.getElementById('open-bulk-enrich-btn')?.addEventListener('click', openBulkEnrichModal);
    document.getElementById('close-bulk-enrich-btn')?.addEventListener('click', closeBulkEnrichModal);
    document.getElementById('bulk-enrich-cancel-btn')?.addEventListener('click', closeBulkEnrichModal);
    const modalEl = document.getElementById('bulk-enrich-modal');
    modalEl?.addEventListener('click', (e) => {
      if (e.target === modalEl) closeBulkEnrichModal();
    });

    document.getElementById('bulk-enrich-search')?.addEventListener('input', (e) => {
      if (state.bulkEnrich.running) return;
      state.bulkEnrich.search = e.target.value;
      renderBulkEnrichModal();
    });

    document.getElementById('bulk-enrich-only-incomplete')?.addEventListener('change', (e) => {
      if (state.bulkEnrich.running) return;
      state.bulkEnrich.onlyIncomplete = Boolean(e.target.checked);
      renderBulkEnrichModal();
    });

    document.getElementById('bulk-enrich-select-incomplete-btn')?.addEventListener('click', () => {
      if (state.bulkEnrich.running) return;
      getFilteredBulkEnrichSpecies().forEach((sp) => {
        if (getMissingFieldsForSpecies(sp).length > 0) {
          state.bulkEnrich.selectedIds.add(sp.id);
        }
      });
      renderBulkEnrichModal();
    });

    document.getElementById('bulk-enrich-select-all-btn')?.addEventListener('click', () => {
      if (state.bulkEnrich.running) return;
      getFilteredBulkEnrichSpecies().forEach((sp) => {
        state.bulkEnrich.selectedIds.add(sp.id);
      });
      renderBulkEnrichModal();
    });

    document.getElementById('bulk-enrich-clear-sel-btn')?.addEventListener('click', () => {
      if (state.bulkEnrich.running) return;
      state.bulkEnrich.selectedIds.clear();
      renderBulkEnrichModal();
    });

    document.getElementById('bulk-enrich-run-btn')?.addEventListener('click', runBulkEnrich);
  }

  // =========================================================================
  // Category Thumbnail Picker Modal (種類・生息場所・形のサムネイル選択)
  // =========================================================================
  function getCategoryThumbItemsForCurrentView() {
    const { section, groupKind } = state.catThumbPicker;

    if (section === 'kind') {
      return (TAXONOMY.kinds || []).map((k) => {
        const matchFn = (sp) => matchesKind(sp, k.id);
        return {
          key: makeKindThumbKey(k.id),
          label: k.label,
          subLabel: '種類',
          isLand: k.id !== 'marine',
          fallbackIcon: ICONS.get(k.icon),
          matchFn
        };
      });
    }

    if (section === 'habitat') {
      const presets = TAXONOMY.habitatPlaces || [];
      const existingCustom = Array.from(
        new Set(
          state.species.flatMap((sp) =>
            Array.isArray(sp.habitatPlaces) ? sp.habitatPlaces.map((h) => String(h || '').trim()).filter(Boolean) : []
          )
        )
      ).filter((id) => !presets.some((p) => p.id === id));

      return [
        ...presets.map((p) => ({ id: p.id, label: p.label })),
        ...existingCustom.map((id) => ({ id, label: id }))
      ].map((item) => ({
        key: makeHabitatThumbKey(item.id),
        label: item.label,
        subLabel: '生息場所',
        isLand: false,
        fallbackIcon: ICONS.get('habitat'),
        matchFn: (sp) => Array.isArray(sp.habitatPlaces) && sp.habitatPlaces.includes(item.id)
      }));
    }

    // section === 'shape' (形：全5種類のサブタブ切替)
    if (groupKind === 'marine') {
      const allMarinePresets = TAXONOMY.marineCommonCategories || [];
      const existingMarineCommon = Array.from(
        new Set(
          state.species
            .filter((sp) => sp.realm === 'marine' && sp.commonCategory)
            .map((sp) => sp.commonCategory.trim())
        )
      ).filter((id) => !allMarinePresets.some((p) => p.id === id));

      const combined = [
        ...allMarinePresets.map((p) => ({ id: p.id, label: p.label, group: p.group || '' })),
        ...existingMarineCommon.map((id) => ({ id, label: id, group: '' }))
      ];

      return combined.map((item) => ({
        key: makeMarineCommonThumbKey(item.id),
        label: item.label,
        subLabel: item.group ? `形（水生生物・${item.group}）` : '形（水生生物）',
        isLand: false,
        fallbackIcon: ICONS.get(item.group || '水生生物'),
        matchFn: (sp) => sp.realm === 'marine' && (sp.commonCategory || '').trim() === item.id
      }));
    }

    const presets = (TAXONOMY.terrestrialCommonCategories && TAXONOMY.terrestrialCommonCategories[groupKind]) || [];
    const existingCustom = Array.from(
      new Set(
        state.species
          .filter((sp) => sp.realm === 'terrestrial' && sp.category === groupKind && sp.commonCategory)
          .map((sp) => sp.commonCategory.trim())
      )
    ).filter((id) => !presets.some((p) => p.id === id));

    return [
      ...presets.map((p) => ({ id: p.id, label: p.label })),
      ...existingCustom.map((id) => ({ id, label: id }))
    ].map((item) => ({
      key: makeTerrestrialGroupThumbKey(groupKind, item.id),
      label: item.label,
      subLabel: `形（${groupKind}）`,
      isLand: true,
      fallbackIcon: ICONS.get(groupKind),
      matchFn: (sp) =>
        sp.realm === 'terrestrial' && sp.category === groupKind && (sp.commonCategory || '').trim() === item.id
    }));
  }

  function openCategoryThumbModal(opts = {}) {
    if (!state.adminMode) {
      showToast('サムネイル画像の選択は開発者モードで行えます');
      return;
    }
    const activeKind = getPrimarySelectedKind();
    state.catThumbPicker.section = opts.section || 'kind';
    state.catThumbPicker.groupKind = opts.groupKind || activeKind || 'marine';
    state.catThumbPicker.marineGroup =
      opts.marineGroup !== undefined ? opts.marineGroup : state.filters.categories[0] || 'all';
    state.catThumbPicker.catSearch = '';
    state.catThumbPicker.target = null;
    state.catThumbPicker.scope = 'category';
    state.catThumbPicker.speciesSearch = '';

    const catSearchEl = document.getElementById('cat-thumb-cat-search');
    if (catSearchEl) catSearchEl.value = '';
    const spSearchEl = document.getElementById('cat-thumb-species-search');
    if (spSearchEl) spSearchEl.value = '';

    renderCategoryThumbModal();
    document.getElementById('cat-thumb-modal')?.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  function closeCategoryThumbModal() {
    document.getElementById('cat-thumb-modal')?.classList.add('hidden');
    const anyOpen =
      document.getElementById('search-drawer')?.classList.contains('open') ||
      document.getElementById('settings-drawer')?.classList.contains('open') ||
      !document.getElementById('detail-modal')?.classList.contains('hidden') ||
      !document.getElementById('editor-modal')?.classList.contains('hidden') ||
      !document.getElementById('common-cat-manager-modal')?.classList.contains('hidden') ||
      !document.getElementById('bulk-enrich-modal')?.classList.contains('hidden');
    if (!anyOpen) {
      document.body.style.overflow = '';
    }
  }

  function openCategoryThumbPickerForTarget(target) {
    if (!target) return;
    state.catThumbPicker.target = target;
    state.catThumbPicker.speciesSearch = '';
    const matchingPhotosCount = state.species
      .filter(target.matchFn)
      .reduce((acc, sp) => acc + getSpeciesRealPhotos(sp).length, 0);
    // 該当分類に写真があれば「この分類の生き物」、なければ自動で「すべての生き物」を表示
    state.catThumbPicker.scope = matchingPhotosCount > 0 ? 'category' : 'all';
    const spSearchEl = document.getElementById('cat-thumb-species-search');
    if (spSearchEl) spSearchEl.value = '';
    renderCategoryThumbModal();
  }

  function applyCategoryThumbnail(thumbKey, label, speciesId, src, speciesName) {
    if (!thumbKey || !src) return;
    state.categoryThumbnails[thumbKey] = {
      speciesId: speciesId || '',
      src,
      speciesName: speciesName || ''
    };
    saveCategoryThumbnails();
    renderFilterChips();
    state.catThumbPicker.target = null;
    renderCategoryThumbModal();
    showToast(`「${label}」のサムネイルを「${speciesName || '選択画像'}」に設定しました`);
  }

  function resetCategoryThumbnail(thumbKey, label) {
    if (!thumbKey) return;
    delete state.categoryThumbnails[thumbKey];
    saveCategoryThumbnails();
    renderFilterChips();
    renderCategoryThumbModal();
    showToast(`「${label}」のサムネイルを自動表示に戻しました`);
  }

  function renderCategoryThumbModal() {
    const listView = document.getElementById('cat-thumb-list-view');
    const pickerView = document.getElementById('cat-thumb-picker-view');
    if (!listView || !pickerView) return;

    const target = state.catThumbPicker.target;
    listView.classList.toggle('hidden', Boolean(target));
    pickerView.classList.toggle('hidden', !target);

    if (!target) {
      const { section, groupKind, marineGroup, catSearch } = state.catThumbPicker;

      document.querySelectorAll('#cat-thumb-section-tabs [data-ct-section]').forEach((btn) => {
        const active = btn.dataset.ctSection === section;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-selected', String(active));
      });

      const subtabsEl = document.getElementById('cat-thumb-subtabs');
      if (subtabsEl) {
        if (section === 'shape') {
          subtabsEl.classList.remove('hidden');
          subtabsEl.innerHTML = (TAXONOMY.kinds || [])
            .map((k) => {
              const active = groupKind === k.id;
              return `<button type="button" class="ccm-subtab ${active ? 'active' : ''}" data-ct-group-kind="${escapeHtml(k.id)}">${escapeHtml(k.label)}</button>`;
            })
            .join('');
          subtabsEl.querySelectorAll('[data-ct-group-kind]').forEach((btn) => {
            btn.addEventListener('click', () => {
              state.catThumbPicker.groupKind = btn.dataset.ctGroupKind;
              renderCategoryThumbModal();
            });
          });
        } else {
          subtabsEl.classList.add('hidden');
          subtabsEl.innerHTML = '';
        }
      }

      const searchWrap = document.getElementById('cat-thumb-cat-search-wrap');
      if (searchWrap) {
        searchWrap.classList.toggle('hidden', section === 'kind');
      }

      const items = getCategoryThumbItemsForCurrentView();
      const q = (catSearch || '').trim().toLowerCase();
      const filteredItems = q
        ? items.filter((it) => `${it.label} ${it.subLabel}`.toLowerCase().includes(q))
        : items;

      const listEl = document.getElementById('cat-thumb-cat-list');
      if (!listEl) return;

      if (filteredItems.length === 0) {
        listEl.innerHTML = '<div class="ccm-empty">一致する項目がありません</div>';
        return;
      }

      listEl.innerHTML = filteredItems
        .map((it, idx) => {
          const matching = state.species.filter(it.matchFn);
          const thumb = resolveCategoryThumbnail(it.key, matching);
          const previewHtml = thumb.src
            ? `<img src="${escapeHtml(thumb.src)}" alt="${escapeHtml(it.label)}" loading="lazy" />`
            : it.fallbackIcon || '🖼';
          const badgeHtml = thumb.isCustom
            ? '<span class="cat-thumb-badge is-custom">選択済み</span>'
            : thumb.src
            ? '<span class="cat-thumb-badge">自動</span>'
            : '<span class="cat-thumb-badge">未設定</span>';
          const subDesc = thumb.speciesName
            ? `表示中: ${thumb.speciesName}（登録 ${matching.length}種）`
            : `登録 ${matching.length}種`;
          return `
            <div class="cat-thumb-row ${it.isLand ? 'is-land' : ''}" data-ct-item-idx="${idx}">
              <div class="cat-thumb-preview">${previewHtml}</div>
              <div class="cat-thumb-row-info">
                <div class="cat-thumb-row-title">
                  <span class="cat-thumb-row-name">${escapeHtml(it.label)}</span>
                  ${badgeHtml}
                </div>
                <div class="cat-thumb-row-sub">${escapeHtml(subDesc)}</div>
              </div>
              <div class="cat-thumb-row-actions">
                ${thumb.isCustom ? `<button type="button" class="btn btn-sm" data-ct-reset-idx="${idx}">自動に戻す</button>` : ''}
                <button type="button" class="btn btn-primary btn-sm" data-ct-pick-idx="${idx}">一覧から選択</button>
              </div>
            </div>
          `;
        })
        .join('');

      listEl.querySelectorAll('[data-ct-item-idx]').forEach((row) => {
        row.addEventListener('click', (e) => {
          if (e.target.closest('[data-ct-reset-idx]')) return;
          const idx = Number.parseInt(row.dataset.ctItemIdx, 10);
          if (Number.isFinite(idx) && filteredItems[idx]) {
            openCategoryThumbPickerForTarget(filteredItems[idx]);
          }
        });
      });

      listEl.querySelectorAll('[data-ct-reset-idx]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const idx = Number.parseInt(btn.dataset.ctResetIdx, 10);
          if (Number.isFinite(idx) && filteredItems[idx]) {
            resetCategoryThumbnail(filteredItems[idx].key, filteredItems[idx].label);
          }
        });
      });
      return;
    }

    // --- Picker View: Species photo grid ---
    const matchingSpecies = state.species.filter(target.matchFn);
    const currentThumb = resolveCategoryThumbnail(target.key, matchingSpecies);

    const resetItemBtn = document.getElementById('cat-thumb-reset-item-btn');
    if (resetItemBtn) {
      resetItemBtn.classList.toggle('hidden', !currentThumb.isCustom);
    }

    const bannerEl = document.getElementById('cat-thumb-target-banner');
    if (bannerEl) {
      const previewHtml = currentThumb.src
        ? `<img src="${escapeHtml(currentThumb.src)}" alt="${escapeHtml(target.label)}" />`
        : target.fallbackIcon || '🖼';
      const statusText = currentThumb.isCustom
        ? `選択中: ${currentThumb.speciesName || 'カスタム画像'}`
        : currentThumb.src
        ? `自動表示中: ${currentThumb.speciesName || '代表写真'}`
        : 'サムネイル未設定（下の一覧から写真を選んでください）';
      bannerEl.innerHTML = `
        <div class="cat-thumb-preview">${previewHtml}</div>
        <div class="cat-thumb-row-info">
          <div class="cat-thumb-row-title">
            <span class="cat-thumb-row-name">${escapeHtml(target.label)}</span>
            <span class="cat-thumb-badge ${currentThumb.isCustom ? 'is-custom' : ''}">${escapeHtml(target.subLabel)}</span>
          </div>
          <div class="cat-thumb-row-sub">${escapeHtml(statusText)}</div>
        </div>
      `;
    }

    const buildPhotoEntries = (speciesPool) => {
      const out = [];
      speciesPool.forEach((sp) => {
        const photos = getSpeciesRealPhotos(sp);
        photos.forEach((ph, phIdx) => {
          out.push({
            speciesId: sp.id,
            speciesName: sp.name || sp.scientificName || '無名',
            scientificName: sp.scientificName || '',
            reading: sp.reading || '',
            src: ph.src,
            photoLabel: photos.length > 1 ? `${sp.name} (${phIdx + 1})` : sp.name
          });
        });
      });
      return out;
    };

    const catPhotos = buildPhotoEntries(matchingSpecies);
    const allPhotos = buildPhotoEntries(state.species);

    const scopeCatBtn = document.getElementById('cat-thumb-scope-cat-btn');
    const scopeAllBtn = document.getElementById('cat-thumb-scope-all-btn');
    if (scopeCatBtn) {
      scopeCatBtn.textContent = `この項目の生き物 (${catPhotos.length})`;
      scopeCatBtn.classList.toggle('active', state.catThumbPicker.scope === 'category');
    }
    if (scopeAllBtn) {
      scopeAllBtn.textContent = `すべての生き物 (${allPhotos.length})`;
      scopeAllBtn.classList.toggle('active', state.catThumbPicker.scope === 'all');
    }

    const q = (state.catThumbPicker.speciesSearch || '').trim().toLowerCase();
    const baseEntries = state.catThumbPicker.scope === 'category' ? catPhotos : allPhotos;
    const filteredEntries = q
      ? baseEntries.filter((e) => `${e.speciesName} ${e.reading} ${e.scientificName}`.toLowerCase().includes(q))
      : baseEntries;

    const gridEl = document.getElementById('cat-thumb-photo-grid');
    if (!gridEl) return;

    if (filteredEntries.length === 0) {
      gridEl.innerHTML =
        state.catThumbPicker.scope === 'category' && allPhotos.length > 0 && !q
          ? '<div class="ccm-empty" style="grid-column:1/-1;">この項目に登録済みの写真がありません。「すべての生き物」タブから選択できます。</div>'
          : '<div class="ccm-empty" style="grid-column:1/-1;">条件に一致する生き物写真がありません</div>';
      return;
    }

    gridEl.innerHTML = filteredEntries
      .map((entry, idx) => {
        const isSelected = Boolean(currentThumb.src && currentThumb.src === entry.src);
        return `
          <button type="button" class="cat-thumb-photo-card ${isSelected ? 'is-selected' : ''}" data-ct-photo-idx="${idx}" title="${escapeHtml(entry.photoLabel)}">
            <img class="cat-thumb-photo-img" src="${escapeHtml(entry.src)}" alt="${escapeHtml(entry.speciesName)}" loading="lazy" />
            <span class="cat-thumb-photo-name">${escapeHtml(entry.photoLabel)}</span>
          </button>
        `;
      })
      .join('');

    gridEl.querySelectorAll('[data-ct-photo-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number.parseInt(btn.dataset.ctPhotoIdx, 10);
        const picked = filteredEntries[idx];
        if (!picked) return;
        applyCategoryThumbnail(target.key, target.label, picked.speciesId, picked.src, picked.speciesName);
      });
    });
  }

  function bindCategoryThumbEvents() {
    document.getElementById('open-kind-thumb-picker-btn')?.addEventListener('click', () => {
      openCategoryThumbModal({ section: 'kind' });
    });

    document.getElementById('open-habitat-thumb-picker-btn')?.addEventListener('click', () => {
      openCategoryThumbModal({ section: 'habitat' });
    });

    document.getElementById('open-common-thumb-picker-btn')?.addEventListener('click', () => {
      openCategoryThumbModal({ section: 'shape', groupKind: getPrimarySelectedKind() || 'marine' });
    });

    document.getElementById('close-cat-thumb-btn')?.addEventListener('click', closeCategoryThumbModal);
    document.getElementById('cat-thumb-done-btn')?.addEventListener('click', closeCategoryThumbModal);
    const modalEl = document.getElementById('cat-thumb-modal');
    modalEl?.addEventListener('click', (e) => {
      if (e.target === modalEl) closeCategoryThumbModal();
    });

    document.querySelectorAll('#cat-thumb-section-tabs [data-ct-section]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.catThumbPicker.section = btn.dataset.ctSection;
        state.catThumbPicker.target = null;
        renderCategoryThumbModal();
      });
    });

    document.getElementById('cat-thumb-cat-search')?.addEventListener('input', (e) => {
      state.catThumbPicker.catSearch = e.target.value;
      renderCategoryThumbModal();
    });

    document.getElementById('cat-thumb-back-btn')?.addEventListener('click', () => {
      state.catThumbPicker.target = null;
      renderCategoryThumbModal();
    });

    document.getElementById('cat-thumb-reset-item-btn')?.addEventListener('click', () => {
      const t = state.catThumbPicker.target;
      if (t) resetCategoryThumbnail(t.key, t.label);
    });

    document.getElementById('cat-thumb-species-search')?.addEventListener('input', (e) => {
      state.catThumbPicker.speciesSearch = e.target.value;
      renderCategoryThumbModal();
    });

    document.querySelectorAll('[data-ct-scope]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.catThumbPicker.scope = btn.dataset.ctScope;
        renderCategoryThumbModal();
      });
    });
  }

  // =========================================================================
  // List Multi-Select & Bulk Edit Modal (分類変更・タグ付けの一括編集)
  // =========================================================================
  function parseBulkEditTags(raw) {
    const out = [];
    const seen = new Set();
    String(raw || '')
      .split(/[,、\s]+/)
      .map((s) => s.replace(/^[#＃]+/, '').trim())
      .filter(Boolean)
      .forEach((tag) => {
        if (!seen.has(tag)) {
          seen.add(tag);
          out.push(tag);
        }
      });
    return out;
  }

  function updateBulkEditBar() {
    const active = Boolean(state.adminMode && state.bulkEdit.selectMode);
    const validIds = new Set(state.species.map((s) => s.id));
    for (const id of Array.from(state.bulkEdit.selectedIds)) {
      if (!validIds.has(id)) state.bulkEdit.selectedIds.delete(id);
    }

    const count = state.bulkEdit.selectedIds.size;
    const barEl = document.getElementById('bulk-edit-bar');
    const modeBtn = document.getElementById('bulk-select-mode-btn');
    const countEl = document.getElementById('bulk-edit-selected-count');
    const openBtn = document.getElementById('open-bulk-edit-modal-btn');
    const clearBtn = document.getElementById('bulk-clear-selection-btn');

    if (barEl) barEl.classList.toggle('hidden', !active);
    if (modeBtn) {
      modeBtn.classList.toggle('is-active', active);
      modeBtn.setAttribute('aria-pressed', String(active));
      modeBtn.textContent = active ? '☑ 選択中' : '☑ 複数選択';
    }
    if (countEl) countEl.textContent = `${count}種選択中`;
    if (openBtn) {
      openBtn.disabled = count === 0;
      openBtn.textContent = count > 0 ? `${count}種を一括編集` : '一括編集';
    }
    if (clearBtn) clearBtn.disabled = count === 0;
  }

  function toggleBulkSelectMode(force) {
    if (!state.adminMode) {
      state.bulkEdit.selectMode = false;
      state.bulkEdit.selectedIds.clear();
      updateBulkEditBar();
      return;
    }
    const next = typeof force === 'boolean' ? force : !state.bulkEdit.selectMode;
    state.bulkEdit.selectMode = next;
    if (!next) {
      state.bulkEdit.selectedIds.clear();
    }
    renderSpeciesGrid();
  }

  function getBulkEditEffectiveMajor() {
    const selected = document.getElementById('bulk-edit-major')?.value || '';
    if (selected) return selected;
    return state.bulkEdit.contextMajor || 'marine';
  }

  function renderBulkEditCommonPresets() {
    const majorVal = getBulkEditEffectiveMajor();
    const presetsBox = document.getElementById('bulk-edit-common-presets');
    const inputEl = document.getElementById('bulk-edit-common-category');
    const clearCheck = document.getElementById('bulk-edit-clear-common');
    if (!presetsBox) return;

    const isAquatic = majorVal === 'marine';
    const selectedAquaticCat = isAquatic ? document.getElementById('bulk-edit-category')?.value || '' : '';
    const currentVal = inputEl?.value.trim() || '';

    let basePresets = [];
    let existingCustom = [];
    if (isAquatic) {
      const allMarinePresets = TAXONOMY.marineCommonCategories || [];
      basePresets = selectedAquaticCat
        ? allMarinePresets.filter((p) => p.group === selectedAquaticCat)
        : allMarinePresets;
      existingCustom = Array.from(
        new Set(
          state.species
            .filter(
              (s) =>
                s.realm === 'marine' &&
                s.commonCategory &&
                (!selectedAquaticCat || s.category === selectedAquaticCat)
            )
            .map((s) => s.commonCategory.trim())
        )
      ).filter((v) => !basePresets.some((p) => p.id === v));
    } else {
      basePresets = (TAXONOMY.terrestrialCommonCategories && TAXONOMY.terrestrialCommonCategories[majorVal]) || [];
      existingCustom = Array.from(
        new Set(
          state.species
            .filter((s) => s.realm === 'terrestrial' && s.category === majorVal && s.commonCategory)
            .map((s) => s.commonCategory.trim())
        )
      ).filter((v) => !basePresets.some((p) => p.id === v));
    }

    const combined = [
      ...basePresets,
      ...existingCustom.map((v) => ({ id: v, label: v, hint: '登録済みの形' }))
    ];

    const isExact = combined.some((p) => p.id === currentVal);
    let listToShow = combined;
    if (currentVal && !isExact) {
      const q = currentVal.toLowerCase();
      const filtered = combined.filter(
        (p) =>
          p.label.toLowerCase().includes(q) ||
          (p.group || '').toLowerCase().includes(q) ||
          (p.hint || '').toLowerCase().includes(q)
      );
      if (filtered.length > 0) listToShow = filtered;
    }

    if (listToShow.length === 0) {
      presetsBox.innerHTML = '';
      return;
    }

    presetsBox.innerHTML = listToShow
      .map((p) => {
        const isActive = !clearCheck?.checked && currentVal === p.id;
        return `<button type="button" class="common-cat-preset-btn ${isActive ? 'active' : ''}" data-bulk-common-preset="${escapeHtml(p.id)}" title="${escapeHtml(p.hint || p.group || '')}">${escapeHtml(p.label)}</button>`;
      })
      .join('');

    presetsBox.querySelectorAll('[data-bulk-common-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (clearCheck) clearCheck.checked = false;
        if (inputEl) {
          inputEl.disabled = false;
          inputEl.value = btn.dataset.bulkCommonPreset || '';
        }
        renderBulkEditCommonPresets();
      });
    });
  }

  function populateBulkEditCategories(majorVal, selectedVal = '') {
    const effectiveMajor = majorVal || state.bulkEdit.contextMajor || 'marine';
    const targets = getSelectedBulkEditTargets();
    const hasMarineTarget = targets.some((s) => s.realm === 'marine');
    const showAquaticCat = majorVal ? majorVal === 'marine' : effectiveMajor === 'marine' || hasMarineTarget;
    const catWrap = document.getElementById('bulk-edit-category-wrap');
    const select = document.getElementById('bulk-edit-category');
    const commonWrap = document.getElementById('bulk-edit-common-wrap');

    if (catWrap) catWrap.classList.toggle('hidden', !showAquaticCat);
    if (commonWrap) commonWrap.classList.remove('hidden');

    if (select && showAquaticCat) {
      const cats = TAXONOMY.marineCategories || [];
      select.innerHTML = [
        '<option value="">— 変更しない —</option>',
        ...cats.map(
          (c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.label)}（${escapeHtml(c.hint)}）</option>`
        )
      ].join('');
      select.value = selectedVal && cats.some((c) => c.id === selectedVal) ? selectedVal : '';
    }

    renderBulkEditCommonPresets();
  }

  function renderBulkEditHabitatHelpers(targets) {
    const addBox = document.getElementById('bulk-edit-add-habitat-chips');
    const removeWrap = document.getElementById('bulk-edit-remove-habitats-wrap');
    const removeBox = document.getElementById('bulk-edit-remove-habitat-chips');

    if (addBox) {
      const presets = TAXONOMY.habitatPlaces || [];
      const customHabitats = Array.from(
        new Set(
          state.species.flatMap((sp) =>
            Array.isArray(sp.habitatPlaces) ? sp.habitatPlaces.map((h) => String(h || '').trim()).filter(Boolean) : []
          )
        )
      ).filter((id) => !presets.some((p) => p.id === id));
      const allHabitats = [
        ...presets.map((p) => p.id),
        ...customHabitats
      ];
      if (allHabitats.length === 0) {
        addBox.innerHTML = '';
      } else {
        addBox.innerHTML = allHabitats
          .map((hab) => {
            const active = state.bulkEdit.addHabitats.has(hab);
            return `<button type="button" class="bulk-edit-tag-chip ${active ? 'is-add-active' : ''}" data-bulk-add-habitat="${escapeHtml(hab)}" aria-pressed="${active}">+ ${escapeHtml(hab)}</button>`;
          })
          .join('');
        addBox.querySelectorAll('[data-bulk-add-habitat]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const hab = btn.dataset.bulkAddHabitat;
            if (!hab) return;
            if (state.bulkEdit.addHabitats.has(hab)) state.bulkEdit.addHabitats.delete(hab);
            else state.bulkEdit.addHabitats.add(hab);
            const active = state.bulkEdit.addHabitats.has(hab);
            btn.classList.toggle('is-add-active', active);
            btn.setAttribute('aria-pressed', String(active));
          });
        });
      }
    }

    if (removeWrap && removeBox) {
      const habCounts = new Map();
      targets.forEach((sp) => {
        (Array.isArray(sp.habitatPlaces) ? sp.habitatPlaces : []).forEach((h) => {
          const clean = String(h || '').trim();
          if (clean) habCounts.set(clean, (habCounts.get(clean) || 0) + 1);
        });
      });
      const sorted = Array.from(habCounts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ja'));
      removeWrap.classList.toggle('hidden', sorted.length === 0);
      if (sorted.length === 0) {
        removeBox.innerHTML = '';
      } else {
        removeBox.innerHTML = sorted
          .map(([hab, cnt]) => {
            const active = state.bulkEdit.removeHabitats.has(hab);
            return `<button type="button" class="bulk-edit-tag-chip ${active ? 'is-remove-active' : ''}" data-bulk-remove-habitat="${escapeHtml(hab)}" aria-pressed="${active}">× ${escapeHtml(hab)} (${cnt})</button>`;
          })
          .join('');
        removeBox.querySelectorAll('[data-bulk-remove-habitat]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const hab = btn.dataset.bulkRemoveHabitat;
            if (!hab) return;
            if (state.bulkEdit.removeHabitats.has(hab)) state.bulkEdit.removeHabitats.delete(hab);
            else state.bulkEdit.removeHabitats.add(hab);
            const active = state.bulkEdit.removeHabitats.has(hab);
            btn.classList.toggle('is-remove-active', active);
            btn.setAttribute('aria-pressed', String(active));
          });
        });
      }
    }
  }

  function parseBulkEditHabitats(raw) {
    return Array.from(
      new Set(
        String(raw || '')
          .split(/[,、\n]+/)
          .map((v) => v.trim())
          .filter(Boolean)
      )
    );
  }

  function getSelectedBulkEditTargets() {
    return state.species.filter((s) => state.bulkEdit.selectedIds.has(s.id));
  }

  function resolveBulkEditMarineGroup(targets = getSelectedBulkEditTargets()) {
    const subCatVal = document.getElementById('bulk-edit-category')?.value || '';
    const validGroups = (TAXONOMY.marineCategories || []).map((c) => c.id);
    if (subCatVal && validGroups.includes(subCatVal)) return subCatVal;
    const firstMarine = targets.find((s) => s.realm === 'marine' && validGroups.includes(s.category));
    return firstMarine?.category || '魚類';
  }

  function addKindFromBulkEdit(options = {}) {
    const inputEl = document.getElementById('bulk-edit-new-kind');
    const majorSelect = document.getElementById('bulk-edit-major');
    const clean = (inputEl?.value || '').trim();
    if (!clean) {
      if (!options.silent) inputEl?.focus();
      return null;
    }

    if (!Array.isArray(TAXONOMY.kinds)) TAXONOMY.kinds = structuredClone(DEFAULT_KINDS);
    const existing = TAXONOMY.kinds.find((k) => k.id === clean || k.label === clean);
    let targetId = existing ? existing.id : clean;

    if (!existing) {
      TAXONOMY.kinds.push({ id: clean, label: clean, hint: '' });
      if (!TAXONOMY.terrestrialCommonCategories) TAXONOMY.terrestrialCommonCategories = {};
      if (!Array.isArray(TAXONOMY.terrestrialCommonCategories[clean])) {
        TAXONOMY.terrestrialCommonCategories[clean] = [];
      }
      syncKindSelectOptions();
      saveCommonCategoryPresets();
      renderFilterChips();
    }

    if (majorSelect) {
      majorSelect.value = targetId;
      populateBulkEditCategories(targetId, '');
    }
    if (inputEl) inputEl.value = '';
    if (!options.silent) {
      showToast(existing ? `既存の種類「${existing.label}」を選択しました` : `種類「${clean}」を新規追加して選択しました`);
    }
    return targetId;
  }

  function addCommonCategoryFromBulkEdit(options = {}) {
    const inputEl = document.getElementById('bulk-edit-common-category');
    const clearCheck = document.getElementById('bulk-edit-clear-common');
    const majorVal = getBulkEditEffectiveMajor();
    const clean = (inputEl?.value || '').trim();
    if (!clean) {
      if (!options.silent) inputEl?.focus();
      return false;
    }

    if (clearCheck) clearCheck.checked = false;
    if (inputEl) {
      inputEl.disabled = false;
      inputEl.value = clean;
    }

    const marineGroup = majorVal === 'marine' ? resolveBulkEditMarineGroup() : majorVal;
    const created = ensureCommonCategoryPresetExists(
      majorVal === 'marine' ? 'marine' : 'terrestrial',
      marineGroup,
      clean
    );
    if (created) {
      renderFilterChips();
    }
    renderBulkEditCommonPresets();
    if (!options.silent) {
      showToast(created ? `形「${clean}」を新規追加して選択しました` : `既存の形「${clean}」を選択しました`);
    }
    return true;
  }

  function addHabitatFromBulkEdit(options = {}) {
    const inputEl = document.getElementById('bulk-edit-new-habitat');
    const names = parseBulkEditHabitats(inputEl?.value || '');
    if (names.length === 0) {
      if (!options.silent) inputEl?.focus();
      return [];
    }

    if (!Array.isArray(TAXONOMY.habitatPlaces)) TAXONOMY.habitatPlaces = [];
    let presetAdded = false;
    const newlyAdded = [];
    names.forEach((name) => {
      if (!TAXONOMY.habitatPlaces.some((p) => p.id === name || p.label === name)) {
        TAXONOMY.habitatPlaces.push({ id: name, label: name, hint: '' });
        presetAdded = true;
        newlyAdded.push(name);
      }
      state.bulkEdit.addHabitats.add(name);
    });

    if (presetAdded) {
      saveCommonCategoryPresets();
      renderFilterChips();
    }
    if (inputEl) inputEl.value = '';
    renderBulkEditHabitatHelpers(getSelectedBulkEditTargets());
    if (!options.silent) {
      showToast(
        newlyAdded.length > 0
          ? `生息場所「${names.join('・')}」を新規追加して選択しました`
          : `生息場所「${names.join('・')}」を選択しました`
      );
    }
    return names;
  }

  function addTagsFromBulkEdit(options = {}) {
    const inputEl = document.getElementById('bulk-edit-add-tags');
    const tags = parseBulkEditTags(inputEl?.value || '');
    if (tags.length === 0) {
      if (!options.silent) inputEl?.focus();
      return [];
    }
    tags.forEach((tag) => state.bulkEdit.addTags.add(tag));
    if (inputEl) inputEl.value = '';
    renderBulkEditTagHelpers(getSelectedBulkEditTargets());
    if (!options.silent) {
      showToast(`タグ「${tags.map((t) => `#${t}`).join(' ')}」を追加候補に入れました`);
    }
    return tags;
  }

  function syncBulkEditAddTagChipStates() {
    const inputEl = document.getElementById('bulk-edit-add-tags');
    const box = document.getElementById('bulk-edit-add-tag-suggestions');
    if (!box) return;
    const currentSet = new Set([
      ...Array.from(state.bulkEdit.addTags),
      ...parseBulkEditTags(inputEl?.value || '')
    ]);
    box.querySelectorAll('[data-bulk-add-tag]').forEach((btn) => {
      const active = currentSet.has(btn.dataset.bulkAddTag);
      btn.classList.toggle('is-add-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }

  function renderBulkEditTagHelpers(targets) {
    const addBox = document.getElementById('bulk-edit-add-tag-suggestions');
    const removeWrap = document.getElementById('bulk-edit-remove-tags-wrap');
    const removeBox = document.getElementById('bulk-edit-remove-tag-chips');

    if (addBox) {
      const existingTags = getAllTags('all')
        .map((item) => (typeof item === 'string' ? item : item?.tag))
        .filter(Boolean);
      const customPendingTags = Array.from(state.bulkEdit.addTags).filter((t) => !existingTags.includes(t));
      const allTags = [...customPendingTags, ...existingTags];
      if (allTags.length === 0) {
        addBox.innerHTML = '';
      } else {
        addBox.innerHTML = allTags
          .map((tag) => {
            const isNew = customPendingTags.includes(tag);
            const active = state.bulkEdit.addTags.has(tag);
            return `<button type="button" class="bulk-edit-tag-chip ${active ? 'is-add-active' : ''}" data-bulk-add-tag="${escapeHtml(tag)}" aria-pressed="${active}">+ #${escapeHtml(tag)}${isNew ? '（新規）' : ''}</button>`;
          })
          .join('');
        addBox.querySelectorAll('[data-bulk-add-tag]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const tag = btn.dataset.bulkAddTag;
            if (!tag) return;
            if (state.bulkEdit.addTags.has(tag)) state.bulkEdit.addTags.delete(tag);
            else state.bulkEdit.addTags.add(tag);
            renderBulkEditTagHelpers(getSelectedBulkEditTargets());
          });
        });
        syncBulkEditAddTagChipStates();
      }
    }

    if (removeWrap && removeBox) {
      const tagCounts = new Map();
      targets.forEach((sp) => {
        (sp.tags || []).forEach((tag) => {
          const clean = String(tag || '').trim();
          if (clean) tagCounts.set(clean, (tagCounts.get(clean) || 0) + 1);
        });
      });
      const sorted = Array.from(tagCounts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ja'));
      removeWrap.classList.toggle('hidden', sorted.length === 0);
      if (sorted.length === 0) {
        removeBox.innerHTML = '';
      } else {
        removeBox.innerHTML = sorted
          .map(([tag, cnt]) => {
            const active = state.bulkEdit.removeTags.has(tag);
            return `<button type="button" class="bulk-edit-tag-chip ${active ? 'is-remove-active' : ''}" data-bulk-remove-tag="${escapeHtml(tag)}" aria-pressed="${active}">× #${escapeHtml(tag)} (${cnt})</button>`;
          })
          .join('');
        removeBox.querySelectorAll('[data-bulk-remove-tag]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const tag = btn.dataset.bulkRemoveTag;
            if (!tag) return;
            if (state.bulkEdit.removeTags.has(tag)) state.bulkEdit.removeTags.delete(tag);
            else state.bulkEdit.removeTags.add(tag);
            const active = state.bulkEdit.removeTags.has(tag);
            btn.classList.toggle('is-remove-active', active);
            btn.setAttribute('aria-pressed', String(active));
          });
        });
      }
    }
  }

  function openBulkEditModal() {
    if (!state.adminMode) return;
    const targets = state.species.filter((s) => state.bulkEdit.selectedIds.has(s.id));
    if (targets.length === 0) {
      showToast('一括編集する生き物を選択してください');
      return;
    }

    const summaryEl = document.getElementById('bulk-edit-target-summary');
    if (summaryEl) {
      const preview = targets.slice(0, 8);
      const rest = targets.length - preview.length;
      summaryEl.innerHTML =
        `<span style="font-size:0.8rem;font-weight:700;color:var(--accent-marine-text);width:100%;">選択中：${targets.length}種</span>` +
        preview.map((s) => `<span class="bulk-edit-target-pill">${escapeHtml(s.name || s.scientificName || s.id)}</span>`).join('') +
        (rest > 0 ? `<span class="bulk-edit-target-pill">他 ${rest}種</span>` : '');
    }

    const newKindInput = document.getElementById('bulk-edit-new-kind');
    if (newKindInput) newKindInput.value = '';

    const uniqueKinds = Array.from(
      new Set(targets.map((s) => (s.realm === 'marine' ? 'marine' : s.category || '動物')))
    );
    const validKindIds = (TAXONOMY.kinds || []).map((k) => k.id);
    const firstKind = uniqueKinds[0] && validKindIds.includes(uniqueKinds[0]) ? uniqueKinds[0] : 'marine';
    state.bulkEdit.contextMajor = firstKind;

    const majorSelect = document.getElementById('bulk-edit-major');
    if (majorSelect) {
      const kindLabel =
        uniqueKinds.length === 1
          ? (TAXONOMY.kinds || []).find((k) => k.id === uniqueKinds[0])?.label || uniqueKinds[0]
          : '';
      majorSelect.dataset.keepLabel =
        uniqueKinds.length === 1
          ? `— 変更しない（現在: ${kindLabel}）—`
          : '— 変更しない（現在の種類を維持）—';
      syncKindSelectOptions();
      majorSelect.value = '';
      populateBulkEditCategories('', '');
    }

    const commonInput = document.getElementById('bulk-edit-common-category');
    const clearCommonCheck = document.getElementById('bulk-edit-clear-common');
    if (clearCommonCheck) clearCommonCheck.checked = false;
    if (commonInput) {
      commonInput.value = '';
      commonInput.disabled = false;
    }
    renderBulkEditCommonPresets();

    const newHabitatInput = document.getElementById('bulk-edit-new-habitat');
    if (newHabitatInput) newHabitatInput.value = '';
    state.bulkEdit.addHabitats.clear();
    state.bulkEdit.removeHabitats.clear();
    renderBulkEditHabitatHelpers(targets);

    const addTagsInput = document.getElementById('bulk-edit-add-tags');
    if (addTagsInput) addTagsInput.value = '';
    state.bulkEdit.addTags.clear();
    state.bulkEdit.removeTags.clear();
    renderBulkEditTagHelpers(targets);

    const bulkRaritySel = document.getElementById('bulk-edit-rarity');
    if (bulkRaritySel) bulkRaritySel.value = '';
    renderBulkEditStatusChecks(false);

    const submitBtn = document.getElementById('apply-bulk-edit-btn');
    if (submitBtn) submitBtn.textContent = `${targets.length}種に一括反映`;

    const modalEl = document.getElementById('bulk-edit-modal');
    const formEl = document.getElementById('bulk-edit-form');
    modalEl?.classList.remove('hidden');
    if (formEl) formEl.scrollTop = 0;
    document.body.style.overflow = 'hidden';
  }

  function renderBulkEditStatusChecks(preserveSelection = false) {
    const addBox = document.getElementById('bulk-edit-add-status-checks');
    const remBox = document.getElementById('bulk-edit-rem-status-checks');
    const prevAdd = preserveSelection && addBox
      ? new Set(Array.from(addBox.querySelectorAll('[data-bulk-add-status]:checked')).map((el) => el.dataset.bulkAddStatus))
      : new Set();
    const prevRem = preserveSelection && remBox
      ? new Set(Array.from(remBox.querySelectorAll('[data-bulk-rem-status]:checked')).map((el) => el.dataset.bulkRemStatus))
      : new Set();
    const defs = getStatusBadgeDefs();
    if (addBox) {
      addBox.innerHTML = defs
        .map((b) => {
          const colCls = getBadgeColorClass(b.color);
          const checked = prevAdd.has(b.id) ? 'checked' : '';
          return `<label class="status-flag-pill ${colCls}"><input type="checkbox" data-bulk-add-status="${escapeHtml(b.id)}" value="${escapeHtml(b.id)}" ${checked} /><span class="status-chip-icon ${colCls}">${getBadgeSvg(b.icon)}</span><span>${escapeHtml(b.label)}</span></label>`;
        })
        .join('');
    }
    if (remBox) {
      remBox.innerHTML = defs
        .map((b) => {
          const colCls = getBadgeColorClass(b.color);
          const checked = prevRem.has(b.id) ? 'checked' : '';
          return `<label class="status-flag-pill ${colCls}"><input type="checkbox" data-bulk-rem-status="${escapeHtml(b.id)}" value="${escapeHtml(b.id)}" ${checked} /><span class="status-chip-icon ${colCls}">${getBadgeSvg(b.icon)}</span><span>${escapeHtml(b.label)}</span></label>`;
        })
        .join('');
    }
  }

  function closeBulkEditModal() {
    document.getElementById('bulk-edit-modal')?.classList.add('hidden');
    restoreBodyOverflowIfNoModal();
  }

  function applyBulkEdit(e) {
    e.preventDefault();
    if (!state.adminMode) return;
    const targets = state.species.filter((s) => state.bulkEdit.selectedIds.has(s.id));
    if (targets.length === 0) {
      closeBulkEditModal();
      return;
    }

    // 入力欄に未確定の新規項目が残っていれば自動登録・反映に含める
    if ((document.getElementById('bulk-edit-new-kind')?.value || '').trim()) {
      addKindFromBulkEdit({ silent: true });
    }
    if ((document.getElementById('bulk-edit-new-habitat')?.value || '').trim()) {
      addHabitatFromBulkEdit({ silent: true });
    }

    const majorVal = document.getElementById('bulk-edit-major')?.value || '';
    const subCatVal = document.getElementById('bulk-edit-category')?.value || '';
    const clearCommon = Boolean(document.getElementById('bulk-edit-clear-common')?.checked);
    const commonInputVal = (document.getElementById('bulk-edit-common-category')?.value || '').trim();
    const hasClassChange = Boolean(majorVal || subCatVal || clearCommon || commonInputVal);
    const addHabitats = Array.from(state.bulkEdit.addHabitats);
    const removeHabSet = new Set(state.bulkEdit.removeHabitats);
    const addTags = Array.from(
      new Set([
        ...Array.from(state.bulkEdit.addTags),
        ...parseBulkEditTags(document.getElementById('bulk-edit-add-tags')?.value || '')
      ])
    );
    const removeSet = new Set(state.bulkEdit.removeTags);
    const bulkRarityRaw = document.getElementById('bulk-edit-rarity')?.value ?? '';
    const hasRarityChange = bulkRarityRaw !== '';
    const bulkRarityVal = hasRarityChange ? normalizeRarity(bulkRarityRaw) : 0;
    const addStatusFlags = Array.from(document.querySelectorAll('#bulk-edit-add-status-checks [data-bulk-add-status]:checked'))
      .map((el) => el.dataset.bulkAddStatus)
      .filter(Boolean);
    const remStatusSet = new Set(
      Array.from(document.querySelectorAll('#bulk-edit-rem-status-checks [data-bulk-rem-status]:checked'))
        .map((el) => el.dataset.bulkRemStatus)
        .filter(Boolean)
    );

    if (
      !hasClassChange &&
      addHabitats.length === 0 &&
      removeHabSet.size === 0 &&
      addTags.length === 0 &&
      removeSet.size === 0 &&
      !hasRarityChange &&
      addStatusFlags.length === 0 &&
      remStatusSet.size === 0
    ) {
      showToast('変更する項目を1つ以上指定してください');
      return;
    }

    const marinePresetGroupById = new Map(
      (TAXONOMY.marineCommonCategories || []).map((p) => [p.id, p.group])
    );

    targets.forEach((sp) => {
      if (hasClassChange) {
        if (majorVal === 'marine') {
          const wasTerrestrial = sp.realm !== 'marine';
          sp.realm = 'marine';
          if (subCatVal) {
            const catChanged = sp.category !== subCatVal;
            sp.category = subCatVal;
            if (clearCommon) {
              sp.commonCategory = '';
            } else if (commonInputVal) {
              sp.commonCategory = commonInputVal;
            } else if (wasTerrestrial) {
              sp.commonCategory = '';
            } else if (catChanged && sp.commonCategory) {
              const presetGrp = marinePresetGroupById.get(sp.commonCategory);
              if (presetGrp && presetGrp !== subCatVal) {
                sp.commonCategory = '';
              }
            }
          } else {
            if (wasTerrestrial) {
              sp.category = '魚類';
              sp.commonCategory = '';
            }
            if (clearCommon) {
              sp.commonCategory = '';
            } else if (commonInputVal) {
              sp.commonCategory = commonInputVal;
            }
          }
        } else if (majorVal) {
          const prevMajor = sp.realm === 'marine' ? 'marine' : sp.category;
          const majorChanged = prevMajor !== majorVal;
          sp.realm = 'terrestrial';
          sp.category = majorVal;
          if (clearCommon) {
            sp.commonCategory = '';
          } else if (commonInputVal) {
            sp.commonCategory = commonInputVal;
          } else if (majorChanged) {
            sp.commonCategory = '';
          }
        } else {
          // 種類は変更せず、分類または形のみ変更
          let catChanged = false;
          if (subCatVal && sp.realm === 'marine') {
            catChanged = sp.category !== subCatVal;
            sp.category = subCatVal;
          }
          if (clearCommon) {
            sp.commonCategory = '';
          } else if (commonInputVal) {
            sp.commonCategory = commonInputVal;
          } else if (catChanged && sp.commonCategory) {
            const presetGrp = marinePresetGroupById.get(sp.commonCategory);
            if (presetGrp && presetGrp !== subCatVal) {
              sp.commonCategory = '';
            }
          }
        }
      }

      if (removeHabSet.size > 0 || addHabitats.length > 0) {
        const nextHabs = (Array.isArray(sp.habitatPlaces) ? sp.habitatPlaces : []).filter((h) => !removeHabSet.has(h));
        addHabitats.forEach((h) => {
          if (!nextHabs.includes(h)) nextHabs.push(h);
        });
        sp.habitatPlaces = nextHabs;
      }

      if (removeSet.size > 0 || addTags.length > 0) {
        const nextTags = (Array.isArray(sp.tags) ? sp.tags : []).filter((t) => !removeSet.has(t));
        addTags.forEach((t) => {
          if (!nextTags.includes(t)) nextTags.push(t);
        });
        sp.tags = nextTags;
      }

      if (hasRarityChange) {
        sp.rarity = bulkRarityVal;
      }

      if (remStatusSet.size > 0 || addStatusFlags.length > 0) {
        const curFlags = Array.isArray(sp.statusFlags) ? sp.statusFlags : [];
        const nextSet = new Set(curFlags.filter((f) => !remStatusSet.has(f)));
        addStatusFlags.forEach((f) => nextSet.add(f));
        sp.statusFlags = getStatusBadgeDefs()
          .map((b) => b.id)
          .filter((id) => nextSet.has(id));
        sp.statusFlagsEdited = true;
      }
    });

    if (!clearCommon && commonInputVal) {
      if (majorVal) {
        ensureCommonCategoryPresetExists(
          majorVal === 'marine' ? 'marine' : 'terrestrial',
          majorVal === 'marine' ? resolveBulkEditMarineGroup(targets) : majorVal,
          commonInputVal
        );
      } else {
        const seenKinds = new Set();
        targets.forEach((sp) => {
          const key = sp.realm === 'marine' ? `marine::${sp.category || '魚類'}` : `terrestrial::${sp.category || '動物'}`;
          if (seenKinds.has(key)) return;
          seenKinds.add(key);
          ensureCommonCategoryPresetExists(
            sp.realm === 'marine' ? 'marine' : 'terrestrial',
            sp.realm === 'marine' ? (sp.category || '魚類') : (sp.category || '動物'),
            commonInputVal
          );
        });
      }
    }

    persistSpecies({ type: 'batch', speciesList: targets, includeRelations: false });
    closeBulkEditModal();
    state.bulkEdit.selectedIds.clear();
    state.bulkEdit.selectMode = false;
    renderAll();

    const summaryParts = [];
    if (majorVal) summaryParts.push('種類変更');
    if (subCatVal) summaryParts.push('分類変更');
    if (clearCommon || commonInputVal) summaryParts.push('形変更');
    if (addHabitats.length > 0) summaryParts.push(`生息場所+${addHabitats.length}`);
    if (removeHabSet.size > 0) summaryParts.push(`生息場所-${removeHabSet.size}`);
    if (addTags.length > 0) summaryParts.push(`タグ+${addTags.length}`);
    if (removeSet.size > 0) summaryParts.push(`タグ-${removeSet.size}`);
    showToast(`${targets.length}種を一括更新しました（${summaryParts.join('・')}）`);
  }

  function bindBulkEditEvents() {
    document.getElementById('bulk-select-mode-btn')?.addEventListener('click', () => {
      toggleBulkSelectMode();
    });
    document.getElementById('exit-bulk-select-btn')?.addEventListener('click', () => {
      toggleBulkSelectMode(false);
    });
    document.getElementById('bulk-select-all-visible-btn')?.addEventListener('click', () => {
      if (!state.adminMode || !state.bulkEdit.selectMode) return;
      getFilteredSpecies().forEach((sp) => state.bulkEdit.selectedIds.add(sp.id));
      renderSpeciesGrid();
    });
    document.getElementById('bulk-clear-selection-btn')?.addEventListener('click', () => {
      state.bulkEdit.selectedIds.clear();
      renderSpeciesGrid();
    });
    document.getElementById('open-bulk-edit-modal-btn')?.addEventListener('click', openBulkEditModal);
    document.getElementById('close-bulk-edit-btn')?.addEventListener('click', closeBulkEditModal);
    document.getElementById('cancel-bulk-edit-btn')?.addEventListener('click', closeBulkEditModal);

    const modalEl = document.getElementById('bulk-edit-modal');
    modalEl?.addEventListener('click', (e) => {
      if (e.target === modalEl) closeBulkEditModal();
    });

    document.getElementById('bulk-edit-major')?.addEventListener('change', (e) => {
      populateBulkEditCategories(e.target.value, '');
    });

    document.getElementById('bulk-edit-add-kind-btn')?.addEventListener('click', () => {
      addKindFromBulkEdit();
    });
    document.getElementById('bulk-edit-new-kind')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addKindFromBulkEdit();
      }
    });

    document.getElementById('bulk-edit-category')?.addEventListener('change', () => {
      renderBulkEditCommonPresets();
    });

    document.getElementById('bulk-edit-clear-common')?.addEventListener('change', (e) => {
      const inputEl = document.getElementById('bulk-edit-common-category');
      if (inputEl) {
        inputEl.disabled = e.target.checked;
        if (e.target.checked) inputEl.value = '';
      }
      renderBulkEditCommonPresets();
    });

    document.getElementById('bulk-edit-common-category')?.addEventListener('input', () => {
      renderBulkEditCommonPresets();
    });
    document.getElementById('bulk-edit-add-common-btn')?.addEventListener('click', () => {
      addCommonCategoryFromBulkEdit();
    });
    document.getElementById('bulk-edit-common-category')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addCommonCategoryFromBulkEdit();
      }
    });

    document.getElementById('bulk-edit-add-habitat-btn')?.addEventListener('click', () => {
      addHabitatFromBulkEdit();
    });
    document.getElementById('bulk-edit-new-habitat')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addHabitatFromBulkEdit();
      }
    });

    document.getElementById('bulk-edit-add-tag-btn')?.addEventListener('click', () => {
      addTagsFromBulkEdit();
    });
    document.getElementById('bulk-edit-add-tags')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addTagsFromBulkEdit();
      }
    });
    document.getElementById('bulk-edit-add-tags')?.addEventListener('input', () => {
      syncBulkEditAddTagChipStates();
    });

    document.getElementById('bulk-edit-form')?.addEventListener('submit', applyBulkEdit);
  }

  // =========================================================================
  // PWA Setup
  // =========================================================================
  function initPWA() {
    const statusEl = document.getElementById('pwa-status');
    const hadController = Boolean('serviceWorker' in navigator && navigator.serviceWorker.controller);
    let swReloading = false;

    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!hadController || swReloading) return;
        swReloading = true;
        window.location.reload();
      });

      navigator.serviceWorker
        .register('./sw.js', { updateViaCache: 'none' })
        .then((reg) => {
          if (statusEl) statusEl.textContent = 'オフラインキャッシュ対応（PWA稼働中）';
          reg.update().catch(() => {});
          document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') {
              reg.update().catch(() => {});
            }
          });
        })
        .catch(() => {
          if (statusEl) statusEl.textContent = 'プレビューモードで動作中';
        });
    } else if (statusEl) {
      statusEl.textContent = 'HTTPS環境またはPWA対応ブラウザでホーム画面に追加できます';
    }

    document.getElementById('pwa-force-update-btn')?.addEventListener('click', async () => {
      showToast('最新バージョンを確認しています...');
      try {
        if ('caches' in window) {
          const keys = await caches.keys();
          await Promise.all(keys.filter((k) => k.startsWith('yaeyama-zukan-')).map((k) => caches.delete(k)));
        }
        if ('serviceWorker' in navigator) {
          const regs = await navigator.serviceWorker.getRegistrations();
          await Promise.all(regs.map((r) => r.unregister()));
        }
      } catch {}
      const url = new URL(window.location.href);
      url.searchParams.set('_v', String(Date.now()));
      window.location.replace(url.toString());
    });

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.deferredInstallPrompt = e;
      document.getElementById('pwa-install-btn')?.classList.remove('hidden');
    });

    document.getElementById('pwa-install-btn')?.addEventListener('click', async () => {
      if (!state.deferredInstallPrompt) return;
      state.deferredInstallPrompt.prompt();
      const { outcome } = await state.deferredInstallPrompt.userChoice;
      state.deferredInstallPrompt = null;
      document.getElementById('pwa-install-btn')?.classList.add('hidden');
      if (outcome === 'accepted') showToast('ホーム画面に追加されました');
    });
  }

  // =========================================================================
  // Main Events & Boot
  // =========================================================================
  function bindMainEvents() {
    document.getElementById('ai-autofill-icon').innerHTML = ICONS.get('sparkle');

    const searchInput = document.getElementById('search-input');
    const searchClear = document.getElementById('search-clear');
    searchInput.addEventListener('input', () => {
      state.filters.search = searchInput.value;
      searchClear.classList.toggle('hidden', searchInput.value === '');
      renderSpeciesGrid();
    });
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        searchInput.blur();
        closeSearchDrawer();
      }
    });
    searchClear.addEventListener('click', () => {
      searchInput.value = '';
      state.filters.search = '';
      searchClear.classList.add('hidden');
      renderSpeciesGrid();
      searchInput.focus();
    });

    document.getElementById('bio-filter-toggle').addEventListener('click', () => {
      state.bioFilterOpen = !state.bioFilterOpen;
      renderBioFilters();
    });

    document.getElementById('reset-filters-btn').addEventListener('click', resetFilters);

    document.getElementById('sort-select')?.addEventListener('change', (e) => {
      const next = e.target.value;
      if (['category', 'updated-desc', 'rarity-desc', 'likes-desc', 'name-asc', 'name-desc'].includes(next)) {
        state.sortBy = next;
        safeStorageSet(KEYS.sortBy, state.sortBy);
        renderSpeciesGrid();
      }
    });

    // Editor 5-stage rarity star picker
    document.querySelectorAll('#edit-rarity-picker [data-rarity-val]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const clicked = Number.parseInt(btn.dataset.rarityVal || '0', 10);
        const current = normalizeRarity(document.getElementById('edit-rarity')?.value || 0);
        setEditorRarity(current === clicked ? 0 : clicked);
      });
    });
    document.getElementById('edit-rarity-clear-btn')?.addEventListener('click', () => {
      setEditorRarity(0);
    });

    // Detail modal
    document.getElementById('close-detail-btn').addEventListener('click', closeDetailModal);
    document.getElementById('detail-modal').addEventListener('click', (e) => {
      if (e.target.id === 'detail-modal') closeDetailModal();
    });
    document.getElementById('detail-edit-btn').addEventListener('click', () => {
      const sp = state.species.find((s) => s.id === state.activeSpeciesId);
      if (sp) openEditorModal(sp);
    });
    const detailDeleteBtn = document.getElementById('detail-delete-btn');
    let deleteArmedTimer = null;
    detailDeleteBtn.addEventListener('click', () => {
      const sp = state.species.find((s) => s.id === state.activeSpeciesId);
      if (!sp) return;
      if (detailDeleteBtn.dataset.armed !== 'true') {
        detailDeleteBtn.dataset.armed = 'true';
        detailDeleteBtn.textContent = '本当に削除？';
        clearTimeout(deleteArmedTimer);
        deleteArmedTimer = setTimeout(() => {
          detailDeleteBtn.dataset.armed = 'false';
          detailDeleteBtn.textContent = '削除';
        }, 3500);
        return;
      }
      clearTimeout(deleteArmedTimer);
      detailDeleteBtn.dataset.armed = 'false';
      detailDeleteBtn.textContent = '削除';
      state.species = state.species.filter((s) => s.id !== sp.id);
      persistSpecies({ type: 'delete', slug: sp.id });
      closeDetailModal();
      renderAll();
      showToast(`「${sp.name}」を削除しました`);
    });

    // Editor modal
    document.getElementById('open-add-btn').addEventListener('click', () => {
      updateDriveShortcutLinks(state.settings.driveFolderId);
      openEditorModal(null);
    });
    document.getElementById('edit-camera-capture')?.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (file) handleCameraAutofill(file);
      e.target.value = '';
    });
    document.getElementById('close-editor-btn').addEventListener('click', closeEditorModal);
    document.getElementById('cancel-editor-btn').addEventListener('click', closeEditorModal);
    document.getElementById('editor-modal').addEventListener('click', (e) => {
      if (e.target.id === 'editor-modal') closeEditorModal();
    });
    document.getElementById('edit-realm').addEventListener('change', (e) => {
      populateEditorCategories(e.target.value);
    });
    document.getElementById('edit-category').addEventListener('change', () => {
      renderEditorCommonCategoryPresets(true);
    });
    document.getElementById('edit-common-category')?.addEventListener('input', () => {
      renderEditorCommonCategoryPresets();
    });
    document.getElementById('edit-add-habitat-place-btn')?.addEventListener('click', () => {
      addCustomEditorHabitatPlace();
    });
    document.getElementById('edit-habitat-place-custom')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addCustomEditorHabitatPlace();
      }
    });
    document.getElementById('search-sci-name-btn')?.addEventListener('click', handleSearchScientificName);
    document.getElementById('ai-autofill-btn').addEventListener('click', handleAiAutofill);

    // Bio DB (iNaturalist / Wikipedia) & Google Image Search panel controls inside editor
    document.getElementById('auto-fetch-bio-photo-btn')?.addEventListener('click', handleAutoFetchBioPhoto);
    document.querySelectorAll('.image-source-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        state.imageSearchSource = tab.dataset.imageSource || 'all';
        document.querySelectorAll('.image-source-tab').forEach((el) => {
          const active = el.dataset.imageSource === state.imageSearchSource;
          el.classList.toggle('active', active);
          el.setAttribute('aria-selected', String(active));
        });
        if (!document.getElementById('image-search-panel')?.classList.contains('hidden')) {
          runImageSearch();
        }
      });
    });

    document.getElementById('toggle-image-search-btn').addEventListener('click', () => {
      const panel = document.getElementById('image-search-panel');
      if (panel.classList.contains('hidden')) {
        openImageSearchPanel(true);
      } else {
        panel.classList.add('hidden');
      }
    });
    document.getElementById('close-image-search-btn').addEventListener('click', () => {
      document.getElementById('image-search-panel').classList.add('hidden');
    });
    document.getElementById('image-search-run-btn').addEventListener('click', runImageSearch);
    document.getElementById('image-search-query').addEventListener('input', (e) => {
      updateGoogleImagesExternalLink(e.target.value.trim());
    });
    document.getElementById('image-search-query').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        runImageSearch();
      }
    });
    const syncEditorImageQueryFromName = () => {
      const qInput = document.getElementById('image-search-query');
      const sci = document.getElementById('edit-sci-name')?.value.trim() || '';
      if (qInput && !sci && !document.getElementById('image-search-panel').classList.contains('hidden')) {
        const q = buildDefaultImageSearchQuery();
        qInput.value = q;
        updateGoogleImagesExternalLink(q);
      }
    };
    const syncEditorImageQueryFromSci = () => {
      const qInput = document.getElementById('image-search-query');
      const q = buildDefaultImageSearchQuery();
      if (qInput) {
        qInput.value = q;
      }
      updateGoogleImagesExternalLink(q);
    };
    document.getElementById('edit-name').addEventListener('input', syncEditorImageQueryFromName);
    document.getElementById('edit-sci-name')?.addEventListener('input', syncEditorImageQueryFromSci);

    // Multi-file upload inside editor (Google Drive Edge Function -> fallback local)
    document.getElementById('edit-media-files').addEventListener('change', async (e) => {
      const files = Array.from(e.target.files || []);
      if (files.length === 0) return;
      showToast(`${files.length}件をGoogleドライブへ処理中...`);
      let driveCount = 0;
      let lastWarn = '';
      for (const file of files) {
        try {
          const item = await SERVICES.uploadMediaFile(file, state.settings, formatNow());
          if (item.uploadWarning) {
            lastWarn = item.uploadWarning;
            delete item.uploadWarning;
          }
          if (item.storageProvider === 'google_drive') driveCount++;
          if (item.type === 'image' && !state.editorMedia.some((m) => m.type === 'image' && m.isThumbnail)) {
            item.isThumbnail = true;
          }
          state.editorMedia.push(item);
        } catch {}
      }
      renderEditorMediaManager();
      if (files.length > 0) {
        showToast(lastWarn || (driveCount === files.length ? `${driveCount}件をGoogleドライブへ保存しました` : `${files.length}件を追加しました`));
      }
      e.target.value = '';
    });

    // Add Google Drive / Photo / Video URL inside editor
    document.getElementById('edit-add-video-url-btn').addEventListener('click', () => {
      const inp = document.getElementById('edit-video-url-add');
      const typeSel = document.getElementById('edit-media-url-type');
      const url = inp.value.trim();
      if (!url) return;
      const item = buildMediaItemFromUrl(url, typeSel ? typeSel.value : 'image');
      if (item.type === 'image' && !state.editorMedia.some((m) => m.type === 'image' && m.isThumbnail)) {
        item.isThumbnail = true;
      }
      state.editorMedia.push(item);
      inp.value = '';
      renderEditorMediaManager();
    });

    document.getElementById('species-editor-form').addEventListener('submit', handleEditorSubmit);

    document.getElementById('detail-prev-btn')?.addEventListener('click', () => {
      stepDetailSpecies(-1);
    });
    document.getElementById('detail-next-btn')?.addEventListener('click', () => {
      stepDetailSpecies(1);
    });

    // 詳細画面：右フリックで前の生き物に戻る、左フリックで次の生き物に進む
    const detailPanelEl = document.querySelector('#detail-modal .detail-modal-panel');
    if (detailPanelEl) {
      attachHorizontalFlickGesture(detailPanelEl, {
        canStart: (e) => {
          const detailModal = document.getElementById('detail-modal');
          const lightboxEl = document.getElementById('image-lightbox');
          if (!detailModal || detailModal.classList.contains('hidden')) return false;
          if (lightboxEl && !lightboxEl.classList.contains('hidden')) return false;
          if (getDetailNavList().length <= 1) return false;
          const target = e.target;
          if (target instanceof Element) {
            if (target.closest('input, textarea, select, video, iframe, audio')) return false;
            let el = target;
            while (el && el !== detailPanelEl) {
              if (el.id !== 'detail-modal-body') {
                const style = window.getComputedStyle(el);
                if (
                  (style.overflowX === 'auto' || style.overflowX === 'scroll') &&
                  el.scrollWidth > el.clientWidth + 4
                ) {
                  return false;
                }
              }
              el = el.parentElement;
            }
          }
          return true;
        },
        getDragTarget: () => document.getElementById('detail-modal-body'),
        onFlickRight: () => stepDetailSpecies(-1),
        onFlickLeft: () => stepDetailSpecies(1)
      });

      // 詳細画面：下フリックで詳細画面を閉じる（ヘッダーまたは最上部スクロール位置から）
      attachDownwardFlickCloseGesture(detailPanelEl, {
        canStart: (e) => {
          const detailModal = document.getElementById('detail-modal');
          const lightboxEl = document.getElementById('image-lightbox');
          const editorEl = document.getElementById('editor-modal');
          if (!detailModal || detailModal.classList.contains('hidden')) return false;
          if (lightboxEl && !lightboxEl.classList.contains('hidden')) return false;
          if (editorEl && !editorEl.classList.contains('hidden')) return false;
          const target = e.target;
          if (target instanceof Element) {
            if (target.closest('input, textarea, select, video, iframe, audio')) return false;
            if (target.closest('.modal-header, .detail-nav-bar')) return true;
          }
          const bodyEl = document.getElementById('detail-modal-body');
          return !bodyEl || bodyEl.scrollTop <= 2;
        },
        isAtTop: (startedInHeader) => {
          if (startedInHeader) return true;
          const bodyEl = document.getElementById('detail-modal-body');
          return !bodyEl || bodyEl.scrollTop <= 2;
        },
        getBackdrop: () => document.getElementById('detail-modal'),
        onFlickDown: () => closeDetailModal()
      });
    }

    // Escape & detail / lightbox arrow keys
    window.addEventListener('keydown', (e) => {
      if (!state.unlocked) return;
      const lightboxEl = document.getElementById('image-lightbox');
      const lightboxOpen = lightboxEl && !lightboxEl.classList.contains('hidden');
      if (lightboxOpen) {
        if (e.key === 'Escape') {
          closeImageLightbox();
          return;
        }
        if (e.key === 'ArrowLeft') {
          stepImageLightbox(-1);
          return;
        }
        if (e.key === 'ArrowRight') {
          stepImageLightbox(1);
          return;
        }
        return;
      }

      const mapPickerEl = document.getElementById('map-picker-modal');
      const badgeAssignEl = document.getElementById('badge-assign-modal');
      const badgeMgrEl = document.getElementById('badge-manager-modal');
      const favAssignEl = document.getElementById('fav-assign-modal');
      const favoritesEl = document.getElementById('favorites-modal');
      const userAuthEl = document.getElementById('user-auth-modal');
      const assignSpeciesEl = document.getElementById('assign-species-modal');
      const bulkEditEl = document.getElementById('bulk-edit-modal');
      const catThumbEl = document.getElementById('cat-thumb-modal');
      const bulkEnrichEl = document.getElementById('bulk-enrich-modal');
      const ccmEl = document.getElementById('common-cat-manager-modal');
      const sheetImportEl = document.getElementById('sheet-import-modal');
      const editorEl = document.getElementById('editor-modal');
      const detailEl = document.getElementById('detail-modal');

      const detailIsTopmost =
        detailEl &&
        !detailEl.classList.contains('hidden') &&
        (!mapPickerEl || mapPickerEl.classList.contains('hidden')) &&
        (!badgeAssignEl || badgeAssignEl.classList.contains('hidden')) &&
        (!badgeMgrEl || badgeMgrEl.classList.contains('hidden')) &&
        (!favAssignEl || favAssignEl.classList.contains('hidden')) &&
        (!favoritesEl || favoritesEl.classList.contains('hidden')) &&
        (!userAuthEl || userAuthEl.classList.contains('hidden')) &&
        (!editorEl || editorEl.classList.contains('hidden')) &&
        (!assignSpeciesEl || assignSpeciesEl.classList.contains('hidden')) &&
        (!bulkEditEl || bulkEditEl.classList.contains('hidden')) &&
        (!catThumbEl || catThumbEl.classList.contains('hidden')) &&
        (!bulkEnrichEl || bulkEnrichEl.classList.contains('hidden')) &&
        (!ccmEl || ccmEl.classList.contains('hidden')) &&
        (!sheetImportEl || sheetImportEl.classList.contains('hidden'));

      if (detailIsTopmost && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        const activeTag = document.activeElement?.tagName;
        if (activeTag !== 'INPUT' && activeTag !== 'TEXTAREA' && activeTag !== 'SELECT') {
          e.preventDefault();
          stepDetailSpecies(e.key === 'ArrowLeft' ? -1 : 1);
          return;
        }
      }

      if (e.key !== 'Escape') return;
      if (mapPickerEl && !mapPickerEl.classList.contains('hidden')) {
        closeMapPickerModal();
      } else if (badgeAssignEl && !badgeAssignEl.classList.contains('hidden')) {
        closeBadgeAssignModal();
      } else if (badgeMgrEl && !badgeMgrEl.classList.contains('hidden')) {
        closeBadgeManagerModal();
      } else if (favAssignEl && !favAssignEl.classList.contains('hidden')) {
        closeFavAssignModal();
      } else if (favoritesEl && !favoritesEl.classList.contains('hidden')) {
        closeFavoritesModal();
      } else if (userAuthEl && !userAuthEl.classList.contains('hidden')) {
        closeUserAuthModal();
      } else if (assignSpeciesEl && !assignSpeciesEl.classList.contains('hidden')) {
        closeAssignSpeciesModal();
      } else if (bulkEditEl && !bulkEditEl.classList.contains('hidden')) {
        closeBulkEditModal();
      } else if (catThumbEl && !catThumbEl.classList.contains('hidden')) {
        if (state.catThumbPicker.target) {
          state.catThumbPicker.target = null;
          renderCategoryThumbModal();
        } else {
          closeCategoryThumbModal();
        }
      } else if (bulkEnrichEl && !bulkEnrichEl.classList.contains('hidden')) {
        closeBulkEnrichModal();
      } else if (ccmEl && !ccmEl.classList.contains('hidden')) {
        closeCommonCatManagerModal();
      } else if (sheetImportEl && !sheetImportEl.classList.contains('hidden')) {
        sheetImportEl.classList.add('hidden');
        document.body.style.overflow = '';
      } else if (editorEl && !editorEl.classList.contains('hidden')) {
        closeEditorModal();
      } else if (detailEl && !detailEl.classList.contains('hidden')) {
        closeDetailModal();
      } else if (document.getElementById('search-drawer')?.classList.contains('open')) {
        closeSearchDrawer();
      } else if (document.getElementById('settings-drawer').classList.contains('open')) {
        closeDrawer();
      } else if (state.bulkEdit.selectMode) {
        toggleBulkSelectMode(false);
      }
    });
  }

  // =========================================================================
  // Reusable Horizontal Flick Gesture Helper (右フリック=戻る / 左フリック=進む)
  // =========================================================================
  function attachHorizontalFlickGesture(containerEl, options = {}) {
    if (!containerEl) return;
    let tracking = false;
    let startX = 0;
    let startY = 0;
    let startTime = 0;
    let lockMode = null; // 'horizontal' | 'vertical' | null
    let lastDx = 0;

    const resetDragVisual = (animateBack = false) => {
      const targetEl = typeof options.getDragTarget === 'function' ? options.getDragTarget() : null;
      if (!targetEl) return;
      if (animateBack) {
        targetEl.style.transition = 'transform 0.16s ease';
        targetEl.style.transform = '';
        setTimeout(() => {
          if (targetEl.style.transition === 'transform 0.16s ease') {
            targetEl.style.transition = '';
          }
        }, 180);
      } else {
        targetEl.style.transition = '';
        targetEl.style.transform = '';
      }
    };

    containerEl.addEventListener(
      'touchstart',
      (e) => {
        if (!e.touches || e.touches.length !== 1) {
          tracking = false;
          resetDragVisual(false);
          return;
        }
        if (typeof options.canStart === 'function' && !options.canStart(e)) {
          tracking = false;
          return;
        }
        const t = e.touches[0];
        tracking = true;
        startX = t.clientX;
        startY = t.clientY;
        startTime = Date.now();
        lockMode = null;
        lastDx = 0;
      },
      { passive: true }
    );

    containerEl.addEventListener(
      'touchmove',
      (e) => {
        if (!tracking) return;
        if (!e.touches || e.touches.length !== 1) {
          tracking = false;
          resetDragVisual(true);
          return;
        }
        const t = e.touches[0];
        const dx = t.clientX - startX;
        const dy = t.clientY - startY;
        const absX = Math.abs(dx);
        const absY = Math.abs(dy);

        if (!lockMode && (absX > 12 || absY > 12)) {
          lockMode = absX > absY * 1.25 ? 'horizontal' : 'vertical';
        }
        if (lockMode === 'vertical') {
          tracking = false;
          resetDragVisual(false);
          return;
        }
        if (lockMode === 'horizontal') {
          lastDx = dx;
          const targetEl = typeof options.getDragTarget === 'function' ? options.getDragTarget() : null;
          if (targetEl) {
            const clamped = Math.max(-48, Math.min(48, dx * 0.35));
            targetEl.style.transition = 'none';
            targetEl.style.transform = `translateX(${clamped.toFixed(1)}px)`;
          }
        }
      },
      { passive: true }
    );

    const finishTouch = (e, cancelled = false) => {
      if (!tracking) return;
      tracking = false;
      const touch = !cancelled && e.changedTouches && e.changedTouches[0];
      const dx = touch ? touch.clientX - startX : lastDx;
      const dy = touch ? touch.clientY - startY : 0;
      const dt = Math.max(1, Date.now() - startTime);
      const absX = Math.abs(dx);
      const absY = Math.abs(dy);

      const isValidFlick =
        !cancelled &&
        lockMode !== 'vertical' &&
        (absX >= 48 || (absX >= 30 && dt <= 260)) &&
        absX > absY * 1.35;

      if (isValidFlick) {
        resetDragVisual(false);
        state.justSwipedUntil = Date.now() + 320;
        if (dx > 0) {
          options.onFlickRight?.();
        } else {
          options.onFlickLeft?.();
        }
      } else {
        resetDragVisual(true);
      }
      lockMode = null;
      lastDx = 0;
    };

    containerEl.addEventListener('touchend', (e) => finishTouch(e, false), { passive: true });
    containerEl.addEventListener('touchcancel', (e) => finishTouch(e, true), { passive: true });
  }

  // =========================================================================
  // Downward Flick Close Gesture Helper (詳細画面：下フリックで閉じる)
  // =========================================================================
  function attachDownwardFlickCloseGesture(panelEl, options = {}) {
    if (!panelEl) return;
    let tracking = false;
    let startedInHeader = false;
    let startX = 0;
    let startY = 0;
    let startTime = 0;
    let lockMode = null; // 'down' | 'other' | null
    let lastDy = 0;

    const resetVisual = (animateBack = false) => {
      const backdropEl = typeof options.getBackdrop === 'function' ? options.getBackdrop() : null;
      if (animateBack) {
        panelEl.style.transition = 'transform 0.18s ease';
        panelEl.style.transform = '';
        if (backdropEl) {
          backdropEl.style.transition = 'opacity 0.18s ease';
          backdropEl.style.opacity = '';
        }
        setTimeout(() => {
          if (panelEl.style.transition === 'transform 0.18s ease') {
            panelEl.style.transition = '';
          }
          if (backdropEl && backdropEl.style.transition === 'opacity 0.18s ease') {
            backdropEl.style.transition = '';
          }
        }, 200);
      } else {
        panelEl.style.transition = '';
        panelEl.style.transform = '';
        if (backdropEl) {
          backdropEl.style.transition = '';
          backdropEl.style.opacity = '';
        }
      }
    };

    panelEl.addEventListener(
      'touchstart',
      (e) => {
        if (!e.touches || e.touches.length !== 1) {
          tracking = false;
          resetVisual(false);
          return;
        }
        if (typeof options.canStart === 'function' && !options.canStart(e)) {
          tracking = false;
          return;
        }
        const t = e.touches[0];
        tracking = true;
        startedInHeader = e.target instanceof Element && Boolean(e.target.closest('.modal-header, .detail-nav-bar'));
        startX = t.clientX;
        startY = t.clientY;
        startTime = Date.now();
        lockMode = null;
        lastDy = 0;
      },
      { passive: true }
    );

    panelEl.addEventListener(
      'touchmove',
      (e) => {
        if (!tracking) return;
        if (!e.touches || e.touches.length !== 1) {
          tracking = false;
          resetVisual(true);
          return;
        }
        const t = e.touches[0];
        const dx = t.clientX - startX;
        const dy = t.clientY - startY;
        const absX = Math.abs(dx);
        const absY = Math.abs(dy);

        if (!lockMode && (absX > 10 || absY > 10)) {
          const atTop = typeof options.isAtTop === 'function' ? options.isAtTop(startedInHeader) : true;
          if (dy > 0 && atTop && absY > absX * 1.2) {
            lockMode = 'down';
          } else {
            lockMode = 'other';
          }
        }

        if (lockMode === 'other') {
          tracking = false;
          resetVisual(false);
          return;
        }

        if (lockMode === 'down') {
          if (dy <= 0) {
            lastDy = 0;
            panelEl.style.transform = '';
            return;
          }
          if (e.cancelable) e.preventDefault();
          lastDy = dy;
          const visualY = Math.min(180, dy * 0.65);
          panelEl.style.transition = 'none';
          panelEl.style.transform = `translateY(${visualY.toFixed(1)}px)`;
          const backdropEl = typeof options.getBackdrop === 'function' ? options.getBackdrop() : null;
          if (backdropEl) {
            backdropEl.style.transition = 'none';
            backdropEl.style.opacity = String(Math.max(0.55, 1 - dy / 420));
          }
        }
      },
      { passive: false }
    );

    const finishTouch = (e, cancelled = false) => {
      if (!tracking) return;
      tracking = false;
      const touch = !cancelled && e.changedTouches && e.changedTouches[0];
      const dx = touch ? touch.clientX - startX : 0;
      const dy = touch ? touch.clientY - startY : lastDy;
      const dt = Math.max(1, Date.now() - startTime);
      const absX = Math.abs(dx);
      const atTop = typeof options.isAtTop === 'function' ? options.isAtTop(startedInHeader) : true;

      const isValidDownFlick =
        !cancelled &&
        lockMode === 'down' &&
        atTop &&
        dy > 0 &&
        (dy >= 72 || (dy >= 42 && dt <= 280)) &&
        dy > absX * 1.35;

      if (isValidDownFlick) {
        resetVisual(false);
        state.justSwipedUntil = Date.now() + 320;
        options.onFlickDown?.();
      } else {
        resetVisual(true);
      }
      lockMode = null;
      startedInHeader = false;
      lastDy = 0;
    };

    panelEl.addEventListener('touchend', (e) => finishTouch(e, false), { passive: true });
    panelEl.addEventListener('touchcancel', (e) => finishTouch(e, true), { passive: true });
  }

  // =========================================================================
  // Full-Screen Image Lightbox (詳細画面の写真タップ拡大)
  // =========================================================================
  function openImageLightbox(items, startIndex = 0) {
    if (!Array.isArray(items) || items.length === 0) return;
    state.lightbox.items = items;
    state.lightbox.index = Math.max(0, Math.min(items.length - 1, startIndex));
    state.lightbox.zoomed = false;
    renderImageLightbox();
    document.getElementById('image-lightbox')?.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  function closeImageLightbox() {
    document.getElementById('image-lightbox')?.classList.add('hidden');
    state.lightbox.zoomed = false;
    const anyModalOpen =
      !document.getElementById('detail-modal')?.classList.contains('hidden') ||
      !document.getElementById('editor-modal')?.classList.contains('hidden') ||
      !document.getElementById('bulk-edit-modal')?.classList.contains('hidden') ||
      !document.getElementById('common-cat-manager-modal')?.classList.contains('hidden') ||
      !document.getElementById('sheet-import-modal')?.classList.contains('hidden');
    if (!anyModalOpen) {
      document.body.style.overflow = '';
    }
  }

  function stepImageLightbox(delta) {
    const len = state.lightbox.items.length;
    if (len <= 1) return;
    state.lightbox.index = (state.lightbox.index + delta + len) % len;
    state.lightbox.zoomed = false;
    renderImageLightbox();
    triggerFlickSlideAnimation(document.getElementById('lightbox-img'), delta);
  }

  function toggleImageLightboxZoom() {
    state.lightbox.zoomed = !state.lightbox.zoomed;
    renderImageLightbox();
  }

  function renderImageLightbox() {
    const items = state.lightbox.items;
    const idx = state.lightbox.index;
    const item = items[idx];
    if (!item) return;

    const stageEl = document.getElementById('lightbox-stage');
    const imgEl = document.getElementById('lightbox-img');
    const captionEl = document.getElementById('lightbox-caption');
    const counterEl = document.getElementById('lightbox-counter');
    const zoomBtn = document.getElementById('lightbox-zoom-btn');
    const prevBtn = document.getElementById('lightbox-prev-btn');
    const nextBtn = document.getElementById('lightbox-next-btn');

    if (imgEl) {
      imgEl.src = item.src;
      imgEl.alt = item.alt || '';
    }
    if (stageEl) {
      stageEl.classList.toggle('is-zoomed', state.lightbox.zoomed);
      if (!state.lightbox.zoomed) {
        stageEl.scrollTop = 0;
        stageEl.scrollLeft = 0;
      }
    }
    if (zoomBtn) {
      zoomBtn.textContent = state.lightbox.zoomed ? '🔍 1x' : '🔍 2x';
    }
    if (counterEl) {
      counterEl.textContent = items.length > 1 ? `${idx + 1} / ${items.length}` : '';
    }
    if (captionEl) {
      captionEl.textContent = item.caption || '';
    }
    prevBtn?.classList.toggle('hidden', items.length <= 1);
    nextBtn?.classList.toggle('hidden', items.length <= 1);
  }

  function bindImageLightboxEvents() {
    document.getElementById('lightbox-close-btn')?.addEventListener('click', closeImageLightbox);
    document.getElementById('lightbox-zoom-btn')?.addEventListener('click', toggleImageLightboxZoom);
    document.getElementById('lightbox-prev-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      stepImageLightbox(-1);
    });
    document.getElementById('lightbox-next-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      stepImageLightbox(1);
    });
    document.getElementById('lightbox-img')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (Date.now() < state.justSwipedUntil) return;
      toggleImageLightboxZoom();
    });
    const stageEl = document.getElementById('lightbox-stage');
    stageEl?.addEventListener('click', (e) => {
      if (Date.now() < state.justSwipedUntil) return;
      if (e.target === stageEl) closeImageLightbox();
    });
    const boxEl = document.getElementById('image-lightbox');
    boxEl?.addEventListener('click', (e) => {
      if (Date.now() < state.justSwipedUntil) return;
      if (e.target === boxEl) closeImageLightbox();
    });

    // 拡大写真：右フリックで前の写真に戻る、左フリックで次の写真に進む（2x拡大時はパン操作を優先）
    if (boxEl) {
      attachHorizontalFlickGesture(boxEl, {
        canStart: () => !boxEl.classList.contains('hidden') && !state.lightbox.zoomed && state.lightbox.items.length > 1,
        getDragTarget: () => document.getElementById('lightbox-img'),
        onFlickRight: () => stepImageLightbox(-1),
        onFlickLeft: () => stepImageLightbox(1)
      });
    }
  }

  async function loadPublicCatalogIfAvailable() {
    if (window.location.protocol === 'file:') {
      state.initialLoading = false;
      return;
    }

    let applied = false;
    const applyCatalogPayload = (list, meta = {}, statusText = '公開図鑑（探検モード）', statusTone = 'idle') => {
      if (!Array.isArray(list) || list.length === 0) return false;
      state.initialLoading = false;
      if (meta.commonCategories && typeof meta.commonCategories === 'object') {
        applyCustomCommonCategories(meta.commonCategories);
        syncKindSelectOptions();
        saveCommonCategoryPresets({ skipCloud: true });
      }
      if (meta.categoryThumbnails && typeof meta.categoryThumbnails === 'object' && Object.keys(meta.categoryThumbnails).length > 0) {
        state.categoryThumbnails = { ...meta.categoryThumbnails };
        saveCategoryThumbnails({ skipCloud: true });
      }
      const localCommentsBySlug = new Map(
        state.species
          .filter((s) => Array.isArray(s.comments) && s.comments.length > 0)
          .map((s) => [s.id, s.comments])
      );
      state.species = list.map((item) => {
        const localComments = localCommentsBySlug.get(item.id) || [];
        return normalizeSpeciesItem({
          ...item,
          comments: mergeRemoteCommentsWithLocal(item.comments, localComments)
        });
      });
      safeStorageSet(KEYS.species, JSON.stringify(state.species));
      renderAll();
      updateDataSummary();
      setSyncStatus(statusText, statusTone);
      applied = true;
      return true;
    };

    try {
      // 1. 読み取り専用公開API（public-catalog Edge Function）から最新データをリアルタイム取得
      const publicApiUrl = (state.settings.publicCatalogUrl || window.YAEYAMA_ENV_CONFIG?.publicCatalogUrl || '').trim();
      if (publicApiUrl && typeof SERVICES.fetchPublicCatalogFromEndpoint === 'function') {
        setSyncStatus('最新データ取得中...', 'busy');
        const live = await SERVICES.fetchPublicCatalogFromEndpoint(publicApiUrl);
        if (live && applyCatalogPayload(live.species, live, '公開図鑑（最新DB同期済）', 'ok')) {
          return;
        }
      }

      // 2. 公開設定に読み取り専用 Supabase 接続情報がある場合のみ直接取得
      const envCfg = window.YAEYAMA_ENV_CONFIG || {};
      if (envCfg.supabaseUrl && envCfg.supabaseAnonKey) {
        try {
          const directSettings = {
            supabaseUrl: envCfg.supabaseUrl,
            supabaseAnonKey: envCfg.supabaseAnonKey
          };
          const [remote, remoteMeta] = await Promise.all([
            SERVICES.pullAllFromSupabase(directSettings),
            typeof SERVICES.pullAppSettingsFromSupabase === 'function'
              ? SERVICES.pullAppSettingsFromSupabase(directSettings)
              : Promise.resolve(null)
          ]);
          if (Array.isArray(remote) && applyCatalogPayload(remote, remoteMeta || {}, '公開図鑑（最新DB同期済）', 'ok')) {
            return;
          }
        } catch {
          // 下の静的 catalog.json へフォールバック
        }
      }

      // 3. フォールバック：GitHub Pages 上の公開カタログ data/catalog.json を読み込む
      try {
        const res = await fetch('./data/catalog.json', { cache: 'no-cache' });
        if (!res.ok) {
          setSyncStatus('公開図鑑（探検モード）', 'idle');
          return;
        }
        const parsed = await res.json();
        const list = Array.isArray(parsed) ? parsed : parsed?.species;
        if (!applyCatalogPayload(list, parsed && typeof parsed === 'object' ? parsed : {}, '公開図鑑（探検モード）', 'idle')) {
          setSyncStatus('公開図鑑（探検モード）', 'idle');
        }
      } catch {
        // オフライン時は端末キャッシュをそのまま表示（サンプルデータは自動混入しない）
        setSyncStatus('公開図鑑（オフライン）', 'idle');
      }
    } finally {
      if (state.initialLoading) {
        state.initialLoading = false;
        if (!applied) renderAll();
      }
    }
  }

  async function syncFromSupabaseOnBoot() {
    if (!state.adminMode || !state.settings.supabaseUrl || !state.settings.supabaseAnonKey) {
      if (state.initialLoading) {
        state.initialLoading = false;
        renderAll();
      }
      setSyncStatus('ローカル保存', 'idle');
      return;
    }
    setSyncStatus('DB確認中...', 'busy');
    let rendered = false;
    try {
      const [remote, remoteSettings] = await Promise.all([
        SERVICES.pullAllFromSupabase(state.settings),
        typeof SERVICES.pullAppSettingsFromSupabase === 'function'
          ? SERVICES.pullAppSettingsFromSupabase(state.settings)
          : Promise.resolve(null)
      ]);
      if (remote === null) {
        setSyncStatus('DB未接続（端末保存）', 'warn');
        return;
      }

      // 種類・生息場所・形プリセット & カテゴリサムネイルの同期
      let settingsApplied = false;
      if (remoteSettings && !remoteSettings.missingTable) {
        const seedNeeded = { categories: false, thumbnails: false };
        if (remoteSettings.commonCategories) {
          applyCustomCommonCategories(remoteSettings.commonCategories);
          syncKindSelectOptions();
          saveCommonCategoryPresets({ skipCloud: true });
          settingsApplied = true;
        } else {
          seedNeeded.categories = true;
        }
        const remoteThumbCount =
          remoteSettings.categoryThumbnails && typeof remoteSettings.categoryThumbnails === 'object'
            ? Object.keys(remoteSettings.categoryThumbnails).length
            : 0;
        if (remoteThumbCount > 0) {
          state.categoryThumbnails = { ...remoteSettings.categoryThumbnails };
          saveCategoryThumbnails({ skipCloud: true });
          settingsApplied = true;
        } else if (Object.keys(state.categoryThumbnails || {}).length > 0) {
          seedNeeded.thumbnails = true;
        }
        if (seedNeeded.categories || seedNeeded.thumbnails) {
          pushAppSettingsToCloudNow({
            categories: seedNeeded.categories,
            thumbnails: seedNeeded.thumbnails,
            silent: true
          }).catch(() => {});
        }
      }

      if (remote.length > 0) {
        state.initialLoading = false;
        const localCommonBySlug = new Map(
          state.species.map((s) => [s.id, typeof s.commonCategory === 'string' ? s.commonCategory : ''])
        );
        const localHabitatsBySlug = new Map(
          state.species
            .filter((s) => Array.isArray(s.habitatPlaces))
            .map((s) => [s.id, s.habitatPlaces])
        );
        const localCommentsBySlug = new Map(
          state.species
            .filter((s) => Array.isArray(s.comments) && s.comments.length > 0)
            .map((s) => [s.id, s.comments])
        );
        state.species = remote.map((r) => {
          const localComments = localCommentsBySlug.get(r.id) || [];
          const mergedComments = mergeRemoteCommentsWithLocal(r.comments, localComments);
          return normalizeSpeciesItem({
            ...r,
            comments: mergedComments,
            commonCategory:
              r.commonCategory ||
              (localCommonBySlug.has(r.id) ? localCommonBySlug.get(r.id) : getDefaultCommonCategory(r)),
            habitatPlaces:
              r.habitatPlaces !== undefined
                ? r.habitatPlaces
                : localHabitatsBySlug.has(r.id)
                ? localHabitatsBySlug.get(r.id)
                : undefined
          });
        });
        safeStorageSet(KEYS.species, JSON.stringify(state.species));
        renderAll();
        updateDataSummary();
        rendered = true;
        setSyncStatus('DB自動同期済', 'ok');
      } else {
        // DBが空のときはサンプルデータを自動投入せず、現在のローカル状態のみ維持
        state.initialLoading = false;
        if (settingsApplied) {
          renderAll();
          rendered = true;
        }
        setSyncStatus('DB接続済（登録0件）', 'ok');
      }
    } catch {
      setSyncStatus('DB未同期（端末保存）', 'warn');
    } finally {
      if (state.initialLoading) {
        state.initialLoading = false;
        if (!rendered) renderAll();
      }
    }
  }

  // =========================================================================
  // User Account Auth (名前＋パスワード／登録時メール必須・自動ログイン) & Favorite Folders
  // =========================================================================
  function getAllFavoritedSpeciesIdSet() {
    const set = new Set();
    (state.userAuth.folders || []).forEach((f) => {
      (f.speciesIds || []).forEach((id) => set.add(id));
    });
    return set;
  }

  function getFoldersContainingSpecies(speciesId) {
    if (!speciesId || !state.userAuth.user) return [];
    return (state.userAuth.folders || []).filter(
      (f) => Array.isArray(f.speciesIds) && f.speciesIds.includes(speciesId)
    );
  }

  function saveUserSessionToDevice() {
    if (!state.userAuth.user || !state.userAuth.token) {
      try {
        localStorage.removeItem(KEYS.userSession);
      } catch {}
      return;
    }
    safeStorageSet(
      KEYS.userSession,
      JSON.stringify({
        user: state.userAuth.user,
        token: state.userAuth.token,
        mode: state.userAuth.mode || 'local',
        folders: state.userAuth.folders || [],
        myLikedIds: Array.from(state.likes.myLikedIds || [])
      })
    );
  }

  function getSpeciesLikeCount(speciesId) {
    const n = Number(state.likes.counts?.[speciesId] || 0);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  function isSpeciesLikedByMe(speciesId) {
    return Boolean(state.userAuth.user && state.likes.myLikedIds.has(speciesId));
  }

  function applyLikesSummary({ likeCounts, myLikedIds } = {}) {
    if (likeCounts && typeof likeCounts === 'object') {
      const clean = {};
      Object.entries(likeCounts).forEach(([k, v]) => {
        const num = Number(v || 0);
        if (k && Number.isFinite(num) && num > 0) clean[k] = num;
      });
      state.likes.counts = clean;
    }
    if (Array.isArray(myLikedIds)) {
      state.likes.myLikedIds = new Set(myLikedIds.map((s) => String(s || '').trim()).filter(Boolean));
    }
  }

  function loadCachedLikesOnBoot() {
    if (typeof SERVICES.getCachedLikeCounts === 'function') {
      const cached = SERVICES.getCachedLikeCounts();
      if (cached && typeof cached === 'object') {
        applyLikesSummary({ likeCounts: cached });
      }
    }
  }

  async function refreshLikesSummaryOnBoot() {
    if (typeof SERVICES.userFetchLikesSummary !== 'function') return;
    try {
      const res = await SERVICES.userFetchLikesSummary(state.userAuth.token || '', state.settings);
      if (res?.ok) {
        applyLikesSummary({
          likeCounts: res.likeCounts,
          myLikedIds: state.userAuth.user ? res.myLikedIds : []
        });
        if (state.userAuth.user) saveUserSessionToDevice();
        if (state.activeSpeciesId) {
          const sp = state.species.find((s) => s.id === state.activeSpeciesId);
          if (sp) updateDetailLikeButton(sp);
        }
        renderSpeciesGrid();
      }
    } catch {}
  }

  function updateDetailLikeButton(sp) {
    const btn = document.getElementById('detail-like-btn');
    const lbl = document.getElementById('detail-like-btn-label');
    const cntEl = document.getElementById('detail-like-count');
    if (!btn || !sp) return;
    const liked = isSpeciesLikedByMe(sp.id);
    const count = getSpeciesLikeCount(sp.id);
    btn.classList.toggle('is-liked', liked);
    btn.setAttribute('aria-pressed', String(liked));
    if (lbl) {
      lbl.textContent = liked ? 'いいね済' : 'いいね';
    }
    if (cntEl) {
      cntEl.textContent = String(count);
      cntEl.classList.toggle('hidden', count <= 0);
    }
    btn.title = state.userAuth.user
      ? liked
        ? `いいね済（${count}件・タップで解除）`
        : count > 0
          ? `いいねする（現在${count}件）`
          : 'いいねする'
      : 'ログインしていいねする';
  }

  function syncCardLikeButtons(speciesId) {
    const isLoggedIn = Boolean(state.userAuth.user);
    const liked = isSpeciesLikedByMe(speciesId);
    const count = getSpeciesLikeCount(speciesId);
    const escapedId = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(speciesId)
      : speciesId.replace(/"/g, '\\"');
    document.querySelectorAll(`[data-like-species="${escapedId}"]`).forEach((btn) => {
      btn.classList.toggle('is-liked', liked);
      btn.classList.toggle('is-guest-count', !isLoggedIn);
      btn.setAttribute('aria-pressed', String(liked));
      btn.title = isLoggedIn ? (liked ? 'いいねを解除' : 'いいね') : 'ログインしていいねする';
      let numEl = btn.querySelector('.card-like-num');
      if (count > 0) {
        if (!numEl) {
          numEl = document.createElement('span');
          numEl.className = 'card-like-num';
          btn.appendChild(numEl);
        }
        numEl.textContent = String(count);
      } else if (numEl) {
        numEl.remove();
      }
    });
  }

  async function toggleSpeciesLike(speciesId) {
    const sid = String(speciesId || '').trim();
    if (!sid) return;
    if (!state.userAuth.user) {
      state.userAuth.pendingLikeSpeciesId = sid;
      openUserAuthModal('register', 'いいねを押すには、ログインまたは新規登録（メール必須）をしてください。');
      return;
    }
    if (state.likes.busyIds.has(sid)) return;
    state.likes.busyIds.add(sid);

    const prevLiked = state.likes.myLikedIds.has(sid);
    const prevCount = getSpeciesLikeCount(sid);
    const nextLiked = !prevLiked;
    const nextCount = Math.max(0, prevCount + (nextLiked ? 1 : -1));

    // 楽観的更新で即座に反応
    if (nextLiked) state.likes.myLikedIds.add(sid);
    else state.likes.myLikedIds.delete(sid);
    if (nextCount > 0) state.likes.counts[sid] = nextCount;
    else delete state.likes.counts[sid];

    const activeSp = state.activeSpeciesId === sid ? state.species.find((s) => s.id === sid) : null;
    if (activeSp) updateDetailLikeButton(activeSp);
    syncCardLikeButtons(sid);
    saveUserSessionToDevice();

    try {
      const res = await SERVICES.userToggleSpeciesLike(
        state.userAuth.user.id,
        state.userAuth.token,
        sid,
        state.settings
      );
      if (res?.ok) {
        applyLikesSummary({ likeCounts: res.likeCounts, myLikedIds: res.myLikedIds });
        saveUserSessionToDevice();
        if (activeSp) updateDetailLikeButton(activeSp);
        if (state.sortBy === 'likes-desc') {
          renderSpeciesGrid();
        } else {
          syncCardLikeButtons(sid);
        }
      } else {
        // エラー時はロールバック
        if (prevLiked) state.likes.myLikedIds.add(sid);
        else state.likes.myLikedIds.delete(sid);
        if (prevCount > 0) state.likes.counts[sid] = prevCount;
        else delete state.likes.counts[sid];
        if (activeSp) updateDetailLikeButton(activeSp);
        syncCardLikeButtons(sid);
        saveUserSessionToDevice();
        showToast(res?.error || 'いいねの更新に失敗しました');
      }
    } finally {
      state.likes.busyIds.delete(sid);
    }
  }

  function loadSavedUserSession() {
    const raw = safeStorageGet(KEYS.userSession, null);
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.user && parsed.user.id && parsed.token) {
        const user = {
          ...parsed.user,
          isDeveloper: isDeveloperUser(parsed.user)
        };
        state.userAuth.user = user;
        state.userAuth.token = parsed.token;
        state.userAuth.mode = parsed.mode || 'local';
        state.userAuth.folders = Array.isArray(parsed.folders) ? parsed.folders : [];
        if (Array.isArray(parsed.myLikedIds)) {
          state.likes.myLikedIds = new Set(parsed.myLikedIds.map((s) => String(s || '').trim()).filter(Boolean));
        }
        applyDeveloperAccountMode(user, { explicitLogin: false });
      }
    } catch {}
  }

  function clearUserSessionFromDevice() {
    state.userAuth.user = null;
    state.userAuth.token = '';
    state.userAuth.mode = 'local';
    state.userAuth.folders = [];
    state.likes.myLikedIds = new Set();
    state.filters.favoriteFolderId = '';
    try {
      localStorage.removeItem(KEYS.userSession);
    } catch {}
  }

  async function restoreUserSessionOnBoot() {
    if (!state.userAuth.token || typeof SERVICES.userCheckSession !== 'function') return;
    try {
      const wasDev = isDeveloperUser(state.userAuth.user);
      const res = await SERVICES.userCheckSession(state.userAuth.token, state.settings);
      if (res?.ok && res.user) {
        const prevAdmin = state.adminMode;
        state.userAuth.user = {
          ...res.user,
          isDeveloper: isDeveloperUser(res.user)
        };
        state.userAuth.mode = res.mode || state.userAuth.mode;
        if (Array.isArray(res.folders)) {
          state.userAuth.folders = res.folders;
        }
        if (res.likeCounts || Array.isArray(res.myLikedIds)) {
          applyLikesSummary({ likeCounts: res.likeCounts, myLikedIds: res.myLikedIds });
        }
        applyDeveloperAccountMode(state.userAuth.user, { explicitLogin: false });
        saveUserSessionToDevice();
        applyAdminModeUI();
        applyUserAuthUI();
        if (!prevAdmin && state.adminMode && state.settings.supabaseUrl && state.settings.supabaseAnonKey) {
          syncFromSupabaseOnBoot();
        }
        loadNotebookForCurrentUser();
        renderAll();
      } else if (res?.invalid) {
        clearUserSessionFromDevice();
        if (wasDev && safeStorageGet(KEYS.adminByUser, 'false') === 'true') {
          state.adminMode = false;
          safeStorageSet(KEYS.adminMode, 'false');
          safeStorageSet(KEYS.adminByUser, 'false');
        }
        applyAdminModeUI();
        applyUserAuthUI();
        renderAll();
      }
    } catch {}
  }

  async function persistFavoriteFolders() {
    if (!state.userAuth.user) return;
    saveUserSessionToDevice();
    if (typeof SERVICES.userSyncFavoriteFolders === 'function') {
      const res = await SERVICES.userSyncFavoriteFolders(
        state.userAuth.user.id,
        state.userAuth.token,
        state.userAuth.folders,
        state.settings
      );
      if (res?.folders) {
        state.userAuth.folders = res.folders;
        saveUserSessionToDevice();
      }
    }
  }

  function applyUserAuthUI() {
    const loggedIn = Boolean(state.userAuth.user);
    const accBtn = document.getElementById('account-btn');
    const accName = document.getElementById('header-account-name');
    const accAvatar = document.getElementById('header-account-avatar');
    const accDefaultIcon = document.getElementById('header-account-default-icon');
    const favBtn = document.getElementById('favorites-btn');
    const favDot = document.getElementById('header-fav-dot');
    const favFilterGroup = document.getElementById('favorite-folder-filter-group');

    if (accBtn) {
      accBtn.classList.toggle('is-logged-in', loggedIn);
      accBtn.title = loggedIn
        ? `${state.userAuth.user.username}（マイページ・お気に入り）`
        : 'ログイン / 新規登録';
    }
    if (accAvatar && accDefaultIcon) {
      const avUrl = loggedIn ? state.userAuth.user.avatarUrl || '' : '';
      if (avUrl) {
        accAvatar.src = avUrl;
        accAvatar.classList.remove('hidden');
        accDefaultIcon.classList.add('hidden');
      } else {
        accAvatar.src = '';
        accAvatar.classList.add('hidden');
        accDefaultIcon.classList.remove('hidden');
      }
    }
    if (accName) {
      if (loggedIn) {
        accName.textContent = state.userAuth.user.username;
        accName.classList.remove('hidden');
      } else {
        accName.textContent = '';
        accName.classList.add('hidden');
      }
    }
    if (favBtn) {
      favBtn.classList.toggle('hidden', !loggedIn);
      favBtn.classList.toggle('is-active', Boolean(loggedIn && state.filters.favoriteFolderId));
    }
    if (favDot) {
      favDot.classList.toggle('hidden', !Boolean(loggedIn && state.filters.favoriteFolderId));
    }
    if (favFilterGroup) {
      favFilterGroup.classList.toggle('hidden', !loggedIn);
    }

    const drawerMypageSummary = document.getElementById('drawer-mypage-summary');
    const drawerMypageBtn = document.getElementById('drawer-mypage-btn');
    if (drawerMypageSummary) {
      drawerMypageSummary.textContent = loggedIn
        ? `ログイン中: ${state.userAuth.user.username}`
        : 'ログインするとマイページ・お気に入り・いいね管理が使えます。';
    }
    if (drawerMypageBtn) {
      drawerMypageBtn.textContent = loggedIn ? '👤 マイページを開く' : '🔑 ログイン / 新規登録';
    }

    if (state.activeSpeciesId) {
      const activeSp = state.species.find((s) => s.id === state.activeSpeciesId);
      if (activeSp) {
        updateDetailLikeButton(activeSp);
        updateDetailFavButton(activeSp);
      }
    }
  }

  function updateDetailFavButton(sp) {
    const btn = document.getElementById('detail-fav-btn');
    const lbl = document.getElementById('detail-fav-btn-label');
    if (!btn || !sp) return;
    const matched = getFoldersContainingSpecies(sp.id);
    const isFav = matched.length > 0;
    btn.classList.toggle('is-favorited', isFav);
    if (lbl) {
      lbl.textContent = isFav ? (matched.length > 1 ? `お気に入り(${matched.length})` : 'お気に入り済') : 'お気に入り';
    }
    btn.title = state.userAuth.user
      ? isFav
        ? `お気に入りフォルダ（${matched.map((f) => f.name).join('・')}）`
        : 'お気に入りフォルダへ追加'
      : 'ログインしてお気に入りフォルダへ保存';
  }

  function renderFavoriteFolderChips() {
    const group = document.getElementById('favorite-folder-filter-group');
    const container = document.getElementById('favorite-folder-chips');
    if (!group || !container) return;
    if (!state.userAuth.user) {
      group.classList.add('hidden');
      container.innerHTML = '';
      return;
    }
    group.classList.remove('hidden');

    const folders = state.userAuth.folders || [];
    const totalFavCount = getAllFavoritedSpeciesIdSet().size;
    const activeId = state.filters.favoriteFolderId || '';

    const chipsHtml = [
      `<button type="button" class="chip ${activeId === '__all__' ? 'active' : ''}" data-fav-filter="__all__" aria-pressed="${activeId === '__all__'}"><span>♥ すべてのお気に入り</span> <span class="chip-sub">${totalFavCount}</span></button>`,
      ...folders.map((f) => {
        const isActive = activeId === f.id;
        const cnt = (f.speciesIds || []).length;
        return `<button type="button" class="chip ${isActive ? 'active' : ''}" data-fav-filter="${escapeHtml(f.id)}" aria-pressed="${isActive}"><span>📁 ${escapeHtml(f.name)}</span> <span class="chip-sub">${cnt}</span></button>`;
      })
    ].join('');

    container.innerHTML = chipsHtml;
    container.querySelectorAll('[data-fav-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.favFilter || '';
        state.filters.favoriteFolderId = state.filters.favoriteFolderId === id ? '' : id;
        if (state.filters.favoriteFolderId) {
          state.filters.kinds = [];
        }
        applyUserAuthUI();
        renderAll();
      });
    });
  }

  function restoreBodyOverflowIfNoModal() {
    const ids = [
      'zukan-list-modal',
      'notebook-detail-modal',
      'detail-modal',
      'editor-modal',
      'common-cat-manager-modal',
      'bulk-enrich-modal',
      'cat-thumb-modal',
      'bulk-edit-modal',
      'assign-species-modal',
      'sheet-import-modal',
      'user-auth-modal',
      'favorites-modal',
      'fav-assign-modal',
      'badge-manager-modal',
      'badge-assign-modal',
      'map-picker-modal',
      'image-lightbox'
    ];
    const anyOpen = ids.some((id) => {
      const el = document.getElementById(id);
      return el && !el.classList.contains('hidden');
    });
    if (!anyOpen) {
      document.body.style.overflow = '';
    }
  }

  function showUserAuthError(msg) {
    const el = document.getElementById('user-auth-error');
    if (!el) return;
    if (msg) {
      el.textContent = msg;
      el.classList.remove('hidden');
    } else {
      el.textContent = '';
      el.classList.add('hidden');
    }
  }

  function switchUserAuthTab(tab = 'login') {
    const isReg = tab === 'register';
    document.getElementById('auth-tab-login')?.classList.toggle('active', !isReg);
    document.getElementById('auth-tab-login')?.setAttribute('aria-selected', String(!isReg));
    document.getElementById('auth-tab-register')?.classList.toggle('active', isReg);
    document.getElementById('auth-tab-register')?.setAttribute('aria-selected', String(isReg));
    document.getElementById('user-login-form')?.classList.toggle('hidden', isReg);
    document.getElementById('user-register-form')?.classList.toggle('hidden', !isReg);
    showUserAuthError('');
  }

  const ACHIEVEMENT_DEFS = [
    { id: 'first_post', icon: '🌱', title: '初発見レポート', desc: 'はじめて観察メモを投稿' },
    { id: 'media_poster', icon: '📷', title: 'メディア投稿者', desc: '写真・動画を添付して投稿' },
    { id: 'daily_champion', icon: '👑', title: 'デイリーチャンピオン', desc: 'その日の投稿数ランキング1位' },
    { id: 'streak_3', icon: '🔥', title: '3日連続ハンター', desc: '3日連続で観察メモを投稿' },
    { id: 'map_pioneer', icon: '📍', title: 'マップ開拓者', desc: '発見地点座標つきで3回以上投稿' },
    { id: 'species_5', icon: '🧭', title: '八重山マスター', desc: '5種以上の生き物に観察メモを投稿' },
    { id: 'likes_5', icon: '👍', title: 'ナイスサポーター', desc: '5種以上にいいね！' },
    { id: 'fav_5', icon: '♥', title: 'コレクター', desc: 'お気に入りフォルダに5種以上登録' }
  ];

  function hasThreeConsecutiveDays(dateSet) {
    if (!dateSet || dateSet.size < 3) return false;
    const days = Array.from(dateSet)
      .map((d) => {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
        if (!m) return NaN;
        return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86400000);
      })
      .filter((n) => Number.isFinite(n))
      .sort((a, b) => a - b);
    for (let i = 0; i <= days.length - 3; i++) {
      if (days[i + 1] === days[i] + 1 && days[i + 2] === days[i + 1] + 1) {
        return true;
      }
    }
    return false;
  }

  function computeDiscovererStatsAndAchievements() {
    const byAuthor = new Map();
    const dailyAuthorCounts = new Map(); // dateStr -> Map<key, count>
    const nameToIdKey = new Map();

    state.species.forEach((sp) => {
      (sp.comments || []).forEach((c) => {
        const authorName = String(c.author || '探検家').trim() || '探検家';
        if (c.authorId && authorName !== '探検家' && !nameToIdKey.has(authorName)) {
          nameToIdKey.set(authorName, `id:${c.authorId}`);
        }
      });
    });

    state.species.forEach((sp) => {
      (sp.comments || []).forEach((c) => {
        const authorName = String(c.author || '探検家').trim() || '探検家';
        const key = c.authorId
          ? `id:${c.authorId}`
          : authorName !== '探検家' && nameToIdKey.has(authorName)
          ? nameToIdKey.get(authorName)
          : `name:${authorName}`;
        if (!byAuthor.has(key)) {
          byAuthor.set(key, {
            key,
            authorId: c.authorId || '',
            name: authorName,
            avatarUrl: c.authorAvatar || '',
            posts: 0,
            mediaPosts: 0,
            mapPinPosts: 0,
            speciesIds: new Set(),
            dates: new Set(),
            earnedIds: new Set()
          });
        }
        const entry = byAuthor.get(key);
        if (c.authorAvatar && !entry.avatarUrl) entry.avatarUrl = c.authorAvatar;
        entry.posts += 1;
        entry.speciesIds.add(sp.id);
        const hasMedia = Array.isArray(c.media) && c.media.some((m) => m && m.src);
        if (hasMedia) entry.mediaPosts += 1;
        if (typeof c.lat === 'number' && typeof c.lng === 'number') entry.mapPinPosts += 1;

        const dateStr = String(c.createdAt || '').slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
          entry.dates.add(dateStr);
          if (!dailyAuthorCounts.has(dateStr)) dailyAuthorCounts.set(dateStr, new Map());
          const dMap = dailyAuthorCounts.get(dateStr);
          dMap.set(key, (dMap.get(key) || 0) + 1);
        }
      });
    });

    // その日一番投稿数が多かった人を判定
    dailyAuthorCounts.forEach((dMap) => {
      let maxCnt = 0;
      dMap.forEach((cnt) => {
        if (cnt > maxCnt) maxCnt = cnt;
      });
      if (maxCnt > 0) {
        dMap.forEach((cnt, key) => {
          if (cnt === maxCnt && byAuthor.has(key)) {
            byAuthor.get(key).earnedIds.add('daily_champion');
          }
        });
      }
    });

    byAuthor.forEach((entry) => {
      if (entry.posts >= 1) entry.earnedIds.add('first_post');
      if (entry.mediaPosts >= 1) entry.earnedIds.add('media_poster');
      if (hasThreeConsecutiveDays(entry.dates)) entry.earnedIds.add('streak_3');
      if (entry.mapPinPosts >= 3) entry.earnedIds.add('map_pioneer');
      if (entry.speciesIds.size >= 5) entry.earnedIds.add('species_5');
    });

    const ranking = Array.from(byAuthor.values()).sort((a, b) => {
      if (b.posts !== a.posts) return b.posts - a.posts;
      if (b.mediaPosts !== a.mediaPosts) return b.mediaPosts - a.mediaPosts;
      return b.speciesIds.size - a.speciesIds.size;
    });

    return { byAuthor, ranking };
  }

  function getUserEarnedAchievements(user) {
    if (!user) return { stats: { posts: 0, mediaPosts: 0, likes: 0, favs: 0 }, earnedIds: new Set() };
    const { byAuthor } = computeDiscovererStatsAndAchievements();
    const matchedEntries = Array.from(byAuthor.values()).filter(
      (e) => (e.authorId && e.authorId === user.id) || e.name === user.username
    );
    let posts = 0;
    let mediaPosts = 0;
    const speciesSet = new Set();
    const earnedIds = new Set();
    matchedEntries.forEach((e) => {
      posts += e.posts;
      mediaPosts += e.mediaPosts;
      e.speciesIds.forEach((id) => speciesSet.add(id));
      e.earnedIds.forEach((aid) => earnedIds.add(aid));
    });
    const likes = state.likes.myLikedIds.size;
    const favs = getAllFavoritedSpeciesIdSet().size;
    if (likes >= 5) earnedIds.add('likes_5');
    if (favs >= 5) earnedIds.add('fav_5');
    return {
      stats: { posts, mediaPosts, likes, favs, speciesCount: speciesSet.size },
      earnedIds
    };
  }

  function collectAllDiscoveryPins() {
    const pins = [];
    state.species.forEach((sp) => {
      (sp.comments || []).forEach((c) => {
        let lat = c.lat !== null && c.lat !== '' && c.lat !== undefined ? Number(c.lat) : NaN;
        let lng = c.lng !== null && c.lng !== '' && c.lng !== undefined ? Number(c.lng) : NaN;
        if ((!Number.isFinite(lat) || !Number.isFinite(lng)) && c.mapUrl) {
          const parsed = parseGoogleMapsOrCoords(c.mapUrl);
          if (parsed) {
            lat = parsed.lat;
            lng = parsed.lng;
          }
        }
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          pins.push({
            speciesId: sp.id,
            speciesName: sp.name || sp.id,
            thumb: getThumbnailMedia(sp)?.src || './assets/icons/icon.svg',
            author: c.author || '探検家',
            locationName: c.locationName || c.spot || '発見地点',
            lat,
            lng,
            createdAt: c.createdAt || ''
          });
        }
      });
    });
    return pins;
  }

  function createDiscoveryPinDivIcon(title = '') {
    if (!window.L || typeof window.L.divIcon !== 'function') return undefined;
    const safeTitle = escapeHtml(title || '発見地点');
    return window.L.divIcon({
      className: 'discovery-leaflet-pin',
      html: `<svg class="discovery-leaflet-pin-svg" width="26" height="32" viewBox="0 0 26 32" role="img" aria-label="${safeTitle}"><path d="M13 0C5.8 0 0 5.8 0 13c0 9.8 13 19 13 19s13-9.2 13-19C26 5.8 19.2 0 13 0z" fill="#e11d48" stroke="#ffffff" stroke-width="2"/><circle cx="13" cy="12" r="4.5" fill="#ffffff"/></svg>`,
      iconSize: [26, 32],
      iconAnchor: [13, 32],
      popupAnchor: [0, -28]
    });
  }

  function createLeafletTileLayer(layerType = 'standard') {
    if (!window.L) return null;
    if (layerType === 'satellite') {
      return window.L.tileLayer('https://mt{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}&hl=ja', {
        subdomains: ['0', '1', '2', '3'],
        attribution: '&copy; Google Maps',
        maxZoom: 20
      });
    }
    return window.L.tileLayer('https://mt{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}&hl=ja', {
      subdomains: ['0', '1', '2', '3'],
      attribution: '&copy; Google Maps',
      maxZoom: 20
    });
  }

  function applyLeafletLayer(mapObj, stateHolder, layerType) {
    if (!mapObj || !window.L) return;
    if (stateHolder.tileLayer) {
      mapObj.removeLayer(stateHolder.tileLayer);
    }
    const nextLayer = createLeafletTileLayer(layerType);
    if (nextLayer) {
      nextLayer.addTo(mapObj);
      stateHolder.tileLayer = nextLayer;
    }
  }

  function renderDiscoverySvgMap(canvasEl, pins) {
    const { minLat, maxLat, minLng, maxLng } = YAEYAMA_MAP_BOUNDS;
    const toX = (lng) => ((lng - minLng) / (maxLng - minLng)) * 600;
    const toY = (lat) => ((maxLat - lat) / (maxLat - minLat)) * 690;
    const isSat = state.discoveryMap.layer === 'satellite';
    const oceanTop = isSat ? '#0c4a6e' : '#bae6fd';
    const oceanBot = isSat ? '#082f49' : '#7dd3fc';
    const landFill = isSat ? '#166534' : '#34d399';
    const landStroke = isSat ? '#14532d' : '#047857';
    const labelColor = isSat ? '#f8fafc' : '#0f172a';
    const pinLabelColor = isSat ? '#fecdd3' : '#881337';
    const islands = [
      { name: '与那国島', lat: 24.468, lng: 123.004, r: 16 },
      { name: '西表島', lat: 24.335, lng: 123.818, r: 34 },
      { name: '波照間島', lat: 24.060, lng: 123.778, r: 14 },
      { name: '小浜島', lat: 24.342, lng: 123.979, r: 12 },
      { name: '黒島', lat: 24.237, lng: 124.012, r: 12 },
      { name: '竹富島', lat: 24.328, lng: 124.088, r: 10 },
      { name: '石垣島（中心）', lat: 24.406, lng: 124.175, r: 32 }
    ];

    const pinsHtml = pins
      .map((p) => {
        const px = Math.max(12, Math.min(588, toX(p.lng)));
        const py = Math.max(14, Math.min(676, toY(p.lat)));
        return `<g class="discovery-svg-pin" data-discovery-pin-sp="${escapeHtml(p.speciesId)}" style="cursor:pointer;"><title>${escapeHtml(p.speciesName)}（${escapeHtml(p.locationName)} / ${escapeHtml(p.author)}）</title><circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="8" fill="#e11d48" stroke="#fff" stroke-width="2.2"/><text x="${px.toFixed(1)}" y="${(py - 12).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="700" fill="${pinLabelColor}">${escapeHtml(p.speciesName.slice(0, 8))}</text></g>`;
      })
      .join('');

    canvasEl.innerHTML = `
      <svg class="yaeyama-svg-map" viewBox="0 0 600 690" preserveAspectRatio="xMidYMid slice" role="img" aria-label="石垣島中心・八重山発見地点マップ">
        <defs>
          <linearGradient id="ymMainOcean" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${oceanTop}"/>
            <stop offset="100%" stop-color="${oceanBot}"/>
          </linearGradient>
        </defs>
        <rect width="600" height="690" fill="url(#ymMainOcean)"/>
        ${islands
          .map(
            (isl) =>
              `<g><circle cx="${toX(isl.lng).toFixed(1)}" cy="${toY(isl.lat).toFixed(1)}" r="${isl.r}" fill="${landFill}" stroke="${landStroke}" stroke-width="2" opacity="0.9"/><text x="${toX(isl.lng).toFixed(1)}" y="${(toY(isl.lat) + isl.r + 16).toFixed(1)}" text-anchor="middle" font-size="12" font-weight="700" fill="${labelColor}">${isl.name}</text></g>`
          )
          .join('')}
        ${pinsHtml}
      </svg>`;

    canvasEl.querySelectorAll('[data-discovery-pin-sp]').forEach((el) => {
      el.addEventListener('click', () => {
        const spId = el.getAttribute('data-discovery-pin-sp');
        if (spId) openDetailModal(spId);
      });
    });
  }

  function renderGoogleMapsEmbedFallback(canvasEl, pins = [], { lat = 24.34, lng = 124.155, zoom = 11, layer = 'standard', showPinBar = true } = {}) {
    const tParam = layer === 'satellite' ? 'k' : 'm';
    const focusLat = pins.length > 0 ? pins[0].lat : lat;
    const focusLng = pins.length > 0 ? pins[0].lng : lng;
    const embedUrl = `https://maps.google.com/maps?q=${Number(focusLat).toFixed(6)},${Number(focusLng).toFixed(6)}&z=${zoom}&t=${tParam}&hl=ja&output=embed`;
    const pinBarHtml =
      showPinBar && pins.length > 0
        ? `<div class="gmaps-embed-pin-bar">${pins
            .map(
              (p) =>
                `<div class="gmaps-embed-pin-chip" data-gmaps-focus-lat="${p.lat}" data-gmaps-focus-lng="${p.lng}"><span>📍 ${escapeHtml(p.speciesName)}（${escapeHtml(p.locationName)}）</span><button type="button" class="gmaps-embed-pin-chip-detail" data-gmaps-open-sp="${escapeHtml(p.speciesId)}">詳細</button></div>`
            )
            .join('')}</div>`
        : '';
    canvasEl.innerHTML = `<iframe class="gmaps-embed-frame" title="Googleマップ" src="${embedUrl}" loading="lazy" referrerpolicy="no-referrer-when-downgrade"></iframe>${pinBarHtml}`;

    canvasEl.querySelectorAll('[data-gmaps-focus-lat]').forEach((chip) => {
      chip.addEventListener('click', (e) => {
        if (e.target && e.target.closest && e.target.closest('[data-gmaps-open-sp]')) return;
        const fLat = Number(chip.getAttribute('data-gmaps-focus-lat'));
        const fLng = Number(chip.getAttribute('data-gmaps-focus-lng'));
        const frame = canvasEl.querySelector('.gmaps-embed-frame');
        if (frame && Number.isFinite(fLat) && Number.isFinite(fLng)) {
          frame.src = `https://maps.google.com/maps?q=${fLat.toFixed(6)},${fLng.toFixed(6)}&z=14&t=${tParam}&hl=ja&output=embed`;
        }
      });
    });
    canvasEl.querySelectorAll('[data-gmaps-open-sp]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const spId = btn.getAttribute('data-gmaps-open-sp');
        if (spId) openDetailModal(spId);
      });
    });
  }

  function renderDiscoveryMap() {
    const section = document.getElementById('discovery-map-section');
    const canvasEl = document.getElementById('discovery-map-canvas');
    const emptyHint = document.getElementById('discovery-map-empty-hint');
    if (!section || !canvasEl) return;
    if (section.classList.contains('hidden') || state.discoveryMap.collapsed) return;

    const pins = collectAllDiscoveryPins();
    if (emptyHint) emptyHint.classList.toggle('hidden', pins.length > 0);

    const drawLeaflet = () => {
      const latestPins = collectAllDiscoveryPins();
      if (emptyHint) emptyHint.classList.toggle('hidden', latestPins.length > 0);
      if (!state.discoveryMap.leafletMap) {
        canvasEl.innerHTML = '';
        // 石垣島中心 (24.340, 124.155)
        const map = window.L.map(canvasEl).setView([24.34, 124.155], 11);
        applyLeafletLayer(map, state.discoveryMap, state.discoveryMap.layer);
        state.discoveryMap.leafletMap = map;
        state.discoveryMap.markersLayer = window.L.layerGroup().addTo(map);
      }
      const layer = state.discoveryMap.markersLayer;
      if (layer) {
        layer.clearLayers();
        latestPins.forEach((p) => {
          const pinIcon = createDiscoveryPinDivIcon(p.speciesName);
          const marker = window.L.marker([p.lat, p.lng], pinIcon ? { icon: pinIcon } : undefined);
          marker.bindPopup(
            `<div style="min-width:140px;"><strong>${escapeHtml(p.speciesName)}</strong><br/><small>📍 ${escapeHtml(p.locationName)}<br/>👤 ${escapeHtml(p.author)}</small><br/><button type="button" onclick="window.__openSpeciesFromMap && window.__openSpeciesFromMap('${escapeHtml(p.speciesId)}')" style="margin-top:4px;padding:3px 8px;border-radius:6px;border:1px solid #0e7c7b;background:#0e7c7b;color:#fff;cursor:pointer;font-size:11px;">詳細を見る</button></div>`
          );
          layer.addLayer(marker);
        });
        if (latestPins.length > 0 && state.discoveryMap.leafletMap) {
          const bounds = window.L.latLngBounds(latestPins.map((p) => [p.lat, p.lng]));
          state.discoveryMap.leafletMap.fitBounds(bounds, { padding: [40, 40], maxZoom: 12 });
        }
      }
      setTimeout(() => state.discoveryMap.leafletMap?.invalidateSize(), 60);
    };

    if (window.L && typeof window.L.map === 'function') {
      drawLeaflet();
      return;
    }

    if (!state.discoveryMap.leafletMap) {
      canvasEl.innerHTML =
        '<div style="display:flex;align-items:center;justify-content:center;height:100%;color:#334155;font-size:0.86rem;font-weight:700;padding:16px;text-align:center;">🗺️ Googleマップを読み込み中...</div>';
    }

    ensureLeafletLoaded().then((ok) => {
      if (state.discoveryMap.collapsed || section.classList.contains('hidden')) return;
      if (!ok) {
        if (!state.discoveryMap.leafletMap) {
          const latestPins = collectAllDiscoveryPins();
          if (emptyHint) emptyHint.classList.toggle('hidden', latestPins.length > 0);
          renderGoogleMapsEmbedFallback(canvasEl, latestPins, { layer: state.discoveryMap.layer });
        }
        return;
      }
      drawLeaflet();
    });
  }

  window.__openSpeciesFromMap = (speciesId) => {
    if (speciesId) openDetailModal(speciesId);
  };

  function renderDiscovererRanking() {
    const listEl = document.getElementById('discoverer-ranking-list');
    const subEl = document.getElementById('discoverer-ranking-sub');
    if (!listEl) return;

    const { ranking } = computeDiscovererStatsAndAchievements();
    const top10 = ranking.slice(0, 10);
    if (subEl) {
      subEl.textContent = ranking.length > 0 ? `全${ranking.length}名の観察記録より` : '観察メモを投稿するとランキングに表示されます';
    }
    if (top10.length === 0) {
      listEl.innerHTML = '<p class="auth-note" style="margin:4px 0;">まだ観察メモの投稿がありません。生き物の詳細画面から発見地点や写真を投稿してみましょう！</p>';
      return;
    }

    const medals = ['🥇', '🥈', '🥉'];
    listEl.innerHTML = top10
      .map((entry, idx) => {
        const rankLabel = idx < 3 ? medals[idx] : `${idx + 1}位`;
        const isCurrentUser =
          state.userAuth.user &&
          ((entry.authorId && entry.authorId === state.userAuth.user.id) || entry.name === state.userAuth.user.username);
        const avatarSrc = isCurrentUser && state.userAuth.user?.avatarUrl ? state.userAuth.user.avatarUrl : entry.avatarUrl;
        const avatarHtml = avatarSrc
          ? `<img class="ranking-avatar" src="${escapeHtml(avatarSrc)}" alt="" />`
          : `<span class="ranking-avatar" aria-hidden="true">${entry.name === '探検家' ? '🧭' : '👤'}</span>`;
        const achIcons = ACHIEVEMENT_DEFS.filter((a) => entry.earnedIds.has(a.id))
          .map((a) => `<span title="${escapeHtml(a.title)}">${a.icon}</span>`)
          .join('');
        return `
        <div class="ranking-row ${idx < 3 ? 'is-top3' : ''}">
          <div class="ranking-left">
            <span class="ranking-rank">${rankLabel}</span>
            ${avatarHtml}
            <div class="ranking-name-wrap">
              <span class="ranking-name">${escapeHtml(entry.name)}${isCurrentUser ? '（あなた）' : ''}</span>
              ${achIcons ? `<span class="ranking-ach-icons">${achIcons}</span>` : ''}
            </div>
          </div>
          <div class="ranking-stats">
            <div>${entry.posts}件投稿</div>
            <div style="font-size:0.68rem;color:var(--text-muted);">${entry.speciesIds.size}種 / 📷${entry.mediaPosts}</div>
          </div>
        </div>`;
      })
      .join('');
  }

  function openUserAuthModal(tab = 'login', notice = '') {
    switchUserAuthTab(tab);
    if (notice) showUserAuthError(notice);
    const modal = document.getElementById('user-auth-modal');
    modal?.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    setTimeout(() => {
      const firstInput = document.getElementById(tab === 'register' ? 'auth-reg-username' : 'auth-login-username');
      firstInput?.focus();
    }, 50);
  }

  function closeUserAuthModal() {
    document.getElementById('user-auth-modal')?.classList.add('hidden');
    state.userAuth.pendingFavSpeciesId = null;
    state.userAuth.pendingLikeSpeciesId = null;
    restoreBodyOverflowIfNoModal();
  }

  function switchMyPageTab(tab = 'profile') {
    const valid = ['profile', 'favorites', 'likes', 'comments'].includes(tab) ? tab : 'profile';
    state.myPage.activeTab = valid;
    document.querySelectorAll('[data-mypage-tab]').forEach((btn) => {
      const active = btn.dataset.mypageTab === valid;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    ['profile', 'favorites', 'likes', 'comments'].forEach((t) => {
      document.getElementById(`mypage-panel-${t}`)?.classList.toggle('hidden', t !== valid);
    });
  }

  function openFavoritesModal(initialTab = 'profile') {
    if (!state.userAuth.user) {
      openUserAuthModal('login');
      return;
    }
    state.myPage.draftAvatar = state.userAuth.user.avatarUrl || '';
    selectMainView('profile', { profileTab: initialTab });
  }

  function closeFavoritesModal() {
    // プロフィールタブへ統合されたためモーダル閉じは不要
  }

  function renderProfileSection() {
    const guestEl = document.getElementById('profile-guest-card');
    const memberEl = document.getElementById('profile-member-wrap');
    const user = state.userAuth.user;
    if (!user) {
      guestEl?.classList.remove('hidden');
      memberEl?.classList.add('hidden');
      return;
    }
    guestEl?.classList.add('hidden');
    memberEl?.classList.remove('hidden');
    if (state.myPage.draftAvatar === undefined) {
      state.myPage.draftAvatar = user.avatarUrl || '';
    }
    switchMyPageTab(state.myPage.activeTab || 'profile');
    renderFavoritesModal();
  }

  function renderAwardsSection() {
    renderDiscovererRanking();
    const achListEl = document.getElementById('awards-achievements-list');
    const achSubEl = document.getElementById('awards-achievements-sub');
    if (!achListEl) return;

    const user = state.userAuth.user;
    const { byAuthor } = computeDiscovererStatsAndAchievements();
    let earned = new Set();
    if (user) {
      const entry =
        byAuthor.get(`id:${user.id}`) ||
        byAuthor.get(`name:${user.username}`) ||
        Array.from(byAuthor.values()).find((e) => e.name === user.username);
      if (entry?.earnedIds) earned = entry.earnedIds;
    }

    let totalPosts = 0;
    state.species.forEach((sp) => {
      totalPosts += (sp.comments || []).length;
    });

    if (achSubEl) {
      achSubEl.textContent = user
        ? `${user.username} の獲得: ${earned.size} / ${ACHIEVEMENT_DEFS.length}`
        : `全${totalPosts}件の発見記録`;
    }

    achListEl.innerHTML = ACHIEVEMENT_DEFS.map((a) => {
      const ok = earned.has(a.id);
      return `
        <div class="ach-card ${ok ? 'is-earned' : 'is-locked'}">
          <span class="ach-icon" aria-hidden="true">${a.icon}</span>
          <div class="ach-meta">
            <span class="ach-title">${escapeHtml(a.title)} ${ok ? '✓' : ''}</span>
            <span class="ach-desc">${escapeHtml(a.desc)}</span>
          </div>
        </div>`;
    }).join('');
  }

  function compressImageToDataUrl(file, maxEdge = 960, quality = 0.78) {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const scale = Math.min(1, maxEdge / Math.max(img.width || 1, img.height || 1));
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx?.drawImage(img, 0, 0, w, h);
          try {
            resolve(canvas.toDataURL('image/jpeg', quality));
          } catch {
            resolve(typeof reader.result === 'string' ? reader.result : '');
          }
        };
        img.onerror = () => resolve('');
        img.src = typeof reader.result === 'string' ? reader.result : '';
      };
      reader.onerror = () => resolve('');
      reader.readAsDataURL(file);
    });
  }

  async function loadNotebookForCurrentUser() {
    const user = state.userAuth.user;
    if (!user) {
      state.notebook.entries = [];
      if (state.activeMainView === 'notebook') renderNotebookSection();
      return;
    }
    if (typeof SERVICES.userFetchDiaries === 'function') {
      const res = await SERVICES.userFetchDiaries(user.id, state.userAuth.token, state.settings);
      if (res?.ok && Array.isArray(res.diaries)) {
        state.notebook.entries = res.diaries;
      }
    }
    if (state.activeMainView === 'notebook') {
      renderNotebookSection();
    }
  }

  function renderNotebookPhotoPreview() {
    const previewEl = document.getElementById('notebook-photo-preview');
    if (!previewEl) return;
    const photos = Array.isArray(state.notebook.draftPhotos) ? state.notebook.draftPhotos : [];
    previewEl.innerHTML = photos
      .map(
        (src, idx) => `
      <div class="notebook-photo-thumb-wrap">
        <img src="${escapeHtml(src)}" alt="添付写真${idx + 1}" />
        <button type="button" class="notebook-photo-remove" data-nb-rm-photo="${idx}" aria-label="写真を削除">×</button>
      </div>`
      )
      .join('');
    previewEl.querySelectorAll('[data-nb-rm-photo]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.nbRmPhoto);
        state.notebook.draftPhotos = state.notebook.draftPhotos.filter((_, i) => i !== idx);
        renderNotebookPhotoPreview();
      });
    });
  }

  function syncNotebookSpeciesOptions() {
    const sel = document.getElementById('notebook-species-select');
    if (!sel) return;
    const cur = sel.value;
    const sorted = state.species.slice().sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ja'));
    sel.innerHTML =
      '<option value="">指定なし</option>' +
      sorted.map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}</option>`).join('');
    if (cur) sel.value = cur;
  }

  function renderNotebookSection() {
    const guestEl = document.getElementById('notebook-guest-card');
    const memberEl = document.getElementById('notebook-member-wrap');
    const user = state.userAuth.user;
    if (!user) {
      guestEl?.classList.remove('hidden');
      memberEl?.classList.add('hidden');
      return;
    }
    guestEl?.classList.add('hidden');
    memberEl?.classList.remove('hidden');

    const subEl = document.getElementById('notebook-user-sub');
    if (subEl) {
      subEl.textContent = `${user.username} の調査日記（${state.notebook.entries.length}件）`;
    }

    syncNotebookSpeciesOptions();

    const formEl = document.getElementById('notebook-form');
    if (formEl) {
      formEl.classList.toggle('hidden', !state.notebook.formOpen);
    }

    const listEl = document.getElementById('notebook-list');
    if (!listEl) return;
    const q = (state.notebook.searchQuery || '').trim().toLowerCase();
    const filtered = (state.notebook.entries || []).filter((entry) => {
      if (!q) return true;
      const hay = `${entry.title || ''} ${entry.location || ''} ${entry.weather || ''} ${entry.speciesName || ''} ${entry.body || ''}`.toLowerCase();
      return hay.includes(q);
    });

    if (filtered.length === 0) {
      listEl.innerHTML = `<div class="empty-state" style="padding:28px 16px;">${
        q ? '検索条件に一致する調査日記がありません。' : 'まだ調査日記がありません。「+ 日記を書く」から最初の調査を記録しましょう！'
      }</div>`;
      return;
    }

    listEl.innerHTML = filtered
      .map((entry) => {
        const photosHtml = Array.isArray(entry.photos) && entry.photos.length > 0
          ? `<div class="notebook-entry-photos">${entry.photos.map((p) => `<img src="${escapeHtml(p)}" alt="調査写真" loading="lazy" />`).join('')}</div>`
          : '';
        const speciesBtnHtml = entry.speciesId && entry.speciesName
          ? `<button type="button" class="inline-manage-btn" data-nb-open-sp="${escapeHtml(entry.speciesId)}">🔍 ${escapeHtml(entry.speciesName)}</button>`
          : entry.speciesName
          ? `<span>🐾 ${escapeHtml(entry.speciesName)}</span>`
          : '';
        return `
        <article class="notebook-entry-card" data-nb-card="${escapeHtml(entry.id)}" role="button" tabindex="0" aria-label="${escapeHtml(entry.title || '無題の調査記録')}の詳細を表示">
          <div class="notebook-entry-head">
            <div>
              <div class="notebook-entry-meta">
                <span>📅 ${escapeHtml(entry.date || '')}</span>
                ${entry.weather ? `<span>🌤 ${escapeHtml(entry.weather)}</span>` : ''}
                ${entry.location ? `<span>📍 ${escapeHtml(entry.location)}</span>` : ''}
                ${speciesBtnHtml}
              </div>
              <h3 class="notebook-entry-title">${escapeHtml(entry.title || '無題の調査記録')}</h3>
            </div>
            <div class="notebook-entry-actions">
              <button type="button" class="btn btn-sm" data-nb-edit="${escapeHtml(entry.id)}">編集</button>
              <button type="button" class="btn btn-danger btn-sm" data-nb-del="${escapeHtml(entry.id)}">削除</button>
            </div>
          </div>
          <p class="notebook-entry-body notebook-entry-body-preview">${escapeHtml(entry.body || '')}</p>
          ${photosHtml}
        </article>`;
      })
      .join('');

    listEl.querySelectorAll('[data-nb-card]').forEach((card) => {
      card.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        openNotebookDetailModal(card.dataset.nbCard);
      });
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          if (e.target.closest('button')) return;
          e.preventDefault();
          openNotebookDetailModal(card.dataset.nbCard);
        }
      });
    });
    listEl.querySelectorAll('[data-nb-open-sp]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        openDetailModal(btn.dataset.nbOpenSp);
      });
    });
    listEl.querySelectorAll('[data-nb-edit]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        openNotebookEditForm(btn.dataset.nbEdit);
      });
    });
    listEl.querySelectorAll('[data-nb-del]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        deleteNotebookEntry(btn.dataset.nbDel);
      });
    });
  }

  let activeNotebookDetailId = '';
  function openNotebookDetailModal(entryId) {
    const entry = state.notebook.entries.find((e) => e.id === entryId);
    if (!entry) return;
    activeNotebookDetailId = entry.id;
    const modal = document.getElementById('notebook-detail-modal');
    const titleEl = document.getElementById('notebook-detail-modal-title');
    const bodyEl = document.getElementById('notebook-detail-body');
    if (titleEl) titleEl.textContent = entry.title || '調査日記の詳細';
    if (bodyEl) {
      const speciesHtml = entry.speciesId && entry.speciesName
        ? `<button type="button" class="inline-manage-btn" id="nb-detail-open-sp-btn" data-sp-id="${escapeHtml(entry.speciesId)}">🔍 ${escapeHtml(entry.speciesName)} の図鑑を開く</button>`
        : entry.speciesName
        ? `<span>🐾 ${escapeHtml(entry.speciesName)}</span>`
        : '';
      const photosHtml = Array.isArray(entry.photos) && entry.photos.length > 0
        ? `<div class="notebook-detail-photos">${entry.photos.map((p) => `<img src="${escapeHtml(p)}" alt="調査写真" />`).join('')}</div>`
        : '';
      bodyEl.innerHTML = `
        <div class="notebook-detail-meta">
          <span>📅 ${escapeHtml(entry.date || '')}</span>
          ${entry.weather ? `<span>🌤 ${escapeHtml(entry.weather)}</span>` : ''}
          ${entry.location ? `<span>📍 ${escapeHtml(entry.location)}</span>` : ''}
          ${speciesHtml}
        </div>
        <h3 class="notebook-detail-title">${escapeHtml(entry.title || '無題の調査記録')}</h3>
        <p class="notebook-detail-text">${escapeHtml(entry.body || '')}</p>
        ${photosHtml}
      `;
      bodyEl.querySelector('#nb-detail-open-sp-btn')?.addEventListener('click', (e) => {
        const spId = e.currentTarget.dataset.spId;
        closeNotebookDetailModal();
        if (spId) openDetailModal(spId);
      });
    }
    modal?.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  function closeNotebookDetailModal() {
    activeNotebookDetailId = '';
    document.getElementById('notebook-detail-modal')?.classList.add('hidden');
    restoreBodyOverflowIfNoModal();
  }

  function openNotebookEditForm(entryId) {
    const entry = state.notebook.entries.find((e) => e.id === entryId);
    if (!entry) return;
    closeNotebookDetailModal();
    document.getElementById('notebook-edit-id').value = entry.id;
    document.getElementById('notebook-date-input').value = entry.date || new Date().toISOString().slice(0, 10);
    document.getElementById('notebook-weather-input').value = entry.weather || '';
    document.getElementById('notebook-title-input').value = entry.title || '';
    document.getElementById('notebook-location-input').value = entry.location || '';
    syncNotebookSpeciesOptions();
    document.getElementById('notebook-species-select').value = entry.speciesId || '';
    document.getElementById('notebook-body-input').value = entry.body || '';
    state.notebook.draftPhotos = Array.isArray(entry.photos) ? [...entry.photos] : [];
    state.notebook.formOpen = true;
    renderNotebookPhotoPreview();
    renderNotebookSection();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function deleteNotebookEntry(id) {
    const user = state.userAuth.user;
    if (!user || !id) return;
    closeNotebookDetailModal();
    const res = await SERVICES.userDeleteDiary(user.id, state.userAuth.token, id, state.settings);
    if (res?.ok && Array.isArray(res.diaries)) {
      state.notebook.entries = res.diaries;
    } else {
      state.notebook.entries = state.notebook.entries.filter((e) => e.id !== id);
    }
    renderNotebookSection();
    showToast('調査日記を削除しました');
  }

  function bindNotebookEvents() {
    document.getElementById('notebook-login-btn')?.addEventListener('click', () => openUserAuthModal('login'));
    document.getElementById('profile-login-btn')?.addEventListener('click', () => openUserAuthModal('login'));
    document.getElementById('close-notebook-detail-btn')?.addEventListener('click', closeNotebookDetailModal);
    document.getElementById('notebook-detail-close-btn')?.addEventListener('click', closeNotebookDetailModal);
    document.getElementById('notebook-detail-modal')?.addEventListener('click', (e) => {
      if (e.target.id === 'notebook-detail-modal') closeNotebookDetailModal();
    });
    document.getElementById('notebook-detail-edit-btn')?.addEventListener('click', () => {
      if (activeNotebookDetailId) openNotebookEditForm(activeNotebookDetailId);
    });
    document.getElementById('notebook-detail-delete-btn')?.addEventListener('click', () => {
      if (activeNotebookDetailId) deleteNotebookEntry(activeNotebookDetailId);
    });

    document.getElementById('notebook-new-toggle-btn')?.addEventListener('click', () => {
      const nextOpen = !state.notebook.formOpen;
      state.notebook.formOpen = nextOpen;
      if (nextOpen) {
        document.getElementById('notebook-edit-id').value = '';
        document.getElementById('notebook-date-input').value = new Date().toISOString().slice(0, 10);
        document.getElementById('notebook-weather-input').value = '';
        document.getElementById('notebook-title-input').value = '';
        document.getElementById('notebook-location-input').value = '';
        syncNotebookSpeciesOptions();
        document.getElementById('notebook-species-select').value = '';
        document.getElementById('notebook-body-input').value = '';
        state.notebook.draftPhotos = [];
        renderNotebookPhotoPreview();
      }
      renderNotebookSection();
    });

    document.getElementById('notebook-cancel-btn')?.addEventListener('click', () => {
      state.notebook.formOpen = false;
      state.notebook.draftPhotos = [];
      renderNotebookSection();
    });

    document.getElementById('notebook-photo-input')?.addEventListener('change', async (e) => {
      const files = Array.from(e.target.files || []);
      for (const file of files) {
        if (state.notebook.draftPhotos.length >= 4) break;
        const url = await compressImageToDataUrl(file);
        if (url) state.notebook.draftPhotos.push(url);
      }
      e.target.value = '';
      renderNotebookPhotoPreview();
    });

    document.getElementById('notebook-search-input')?.addEventListener('input', (e) => {
      state.notebook.searchQuery = e.target.value || '';
      renderNotebookSection();
    });

    document.getElementById('notebook-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const user = state.userAuth.user;
      if (!user) {
        openUserAuthModal('login');
        return;
      }
      const spSel = document.getElementById('notebook-species-select');
      const speciesId = spSel?.value || '';
      const speciesName = speciesId ? (spSel?.selectedOptions?.[0]?.textContent || '') : '';
      const diary = {
        id: document.getElementById('notebook-edit-id')?.value || '',
        date: document.getElementById('notebook-date-input')?.value || new Date().toISOString().slice(0, 10),
        weather: document.getElementById('notebook-weather-input')?.value.trim() || '',
        title: document.getElementById('notebook-title-input')?.value.trim() || '',
        location: document.getElementById('notebook-location-input')?.value.trim() || '',
        speciesId,
        speciesName,
        body: document.getElementById('notebook-body-input')?.value.trim() || '',
        photos: [...(state.notebook.draftPhotos || [])]
      };
      const res = await SERVICES.userSaveDiary(user.id, state.userAuth.token, diary, state.settings);
      if (res?.ok && Array.isArray(res.diaries)) {
        state.notebook.entries = res.diaries;
      }
      state.notebook.formOpen = false;
      state.notebook.draftPhotos = [];
      renderNotebookSection();
      showToast('調査日記を保存しました');
    });
  }

  function renderMyPageProfileAndLists(user) {
    const headerAv = document.getElementById('mypage-header-avatar');
    const headerFb = document.getElementById('mypage-header-avatar-fallback');
    const editAv = document.getElementById('mypage-edit-avatar-preview');
    const editFb = document.getElementById('mypage-edit-avatar-fallback');
    const avUrl = user.avatarUrl || '';
    const draftAv = state.myPage.draftAvatar !== undefined ? state.myPage.draftAvatar : avUrl;

    if (headerAv && headerFb) {
      headerAv.src = avUrl;
      headerAv.classList.toggle('hidden', !avUrl);
      headerFb.classList.toggle('hidden', Boolean(avUrl));
    }
    if (editAv && editFb) {
      editAv.src = draftAv;
      editAv.classList.toggle('hidden', !draftAv);
      editFb.classList.toggle('hidden', Boolean(draftAv));
    }
    const recropBtn = document.getElementById('mypage-avatar-recrop-btn');
    if (recropBtn) recropBtn.classList.toggle('hidden', !draftAv);

    const nameInput = document.getElementById('mypage-username-input');
    if (nameInput && document.activeElement !== nameInput) {
      nameInput.value = user.username || '';
    }
    const emailInput = document.getElementById('mypage-email-input');
    if (emailInput && document.activeElement !== emailInput) {
      emailInput.value = user.email || '';
    }
    const birthInput = document.getElementById('mypage-birthdate-input');
    if (birthInput && document.activeElement !== birthInput) {
      birthInput.value = user.birthDate || '';
      const hintEl = document.getElementById('mypage-birth-hint');
      if (hintEl) {
        const info = typeof RUBY?.computeUserAgeAndGrade === 'function' && user.birthDate ? RUBY.computeUserAgeAndGrade(user.birthDate) : { valid: false };
        if (info.valid) {
          hintEl.textContent = info.isYoung ? `🎒 ${info.label}（小学生向けUI対象）` : `👤 ${info.label}`;
          hintEl.classList.remove('hidden');
        } else {
          hintEl.textContent = '';
          hintEl.classList.add('hidden');
        }
      }
    }

    const { stats, earnedIds } = getUserEarnedAchievements(user);
    const statsEl = document.getElementById('mypage-stats-grid');
    if (statsEl) {
      statsEl.innerHTML = `
        <div class="mypage-stat-card"><span class="mypage-stat-val">${stats.posts}</span><span class="mypage-stat-lbl">投稿数</span></div>
        <div class="mypage-stat-card"><span class="mypage-stat-val">${stats.mediaPosts}</span><span class="mypage-stat-lbl">メディア</span></div>
        <div class="mypage-stat-card"><span class="mypage-stat-val">${stats.likes}</span><span class="mypage-stat-lbl">いいね</span></div>
        <div class="mypage-stat-card"><span class="mypage-stat-val">${stats.favs}</span><span class="mypage-stat-lbl">お気に入り</span></div>
      `;
    }

    const achEl = document.getElementById('mypage-achievements-list');
    if (achEl) {
      achEl.innerHTML = ACHIEVEMENT_DEFS.map((a) => {
        const earned = earnedIds.has(a.id);
        return `
          <div class="ach-card ${earned ? 'is-earned' : 'is-locked'}">
            <span class="ach-icon" aria-hidden="true">${a.icon}</span>
            <div class="ach-meta">
              <span class="ach-title">${escapeHtml(a.title)} ${earned ? '✓' : ''}</span>
              <span class="ach-desc">${escapeHtml(a.desc)}</span>
            </div>
          </div>`;
      }).join('');
    }

    // Likes tab
    const likesEl = document.getElementById('mypage-likes-list');
    if (likesEl) {
      const likedIds = Array.from(state.likes.myLikedIds);
      const likedSpecies = likedIds.map((id) => state.species.find((s) => s.id === id)).filter(Boolean);
      if (likedSpecies.length === 0) {
        likesEl.innerHTML = '<p class="auth-note">まだ「いいね」した生き物がいません。</p>';
      } else {
        likesEl.innerHTML = likedSpecies
          .map((sp) => {
            const thumb = getThumbnailMedia(sp)?.src || './assets/icons/icon.svg';
            return `
            <div class="mypage-item-row">
              <button type="button" class="mypage-item-main" data-mypage-open-sp="${escapeHtml(sp.id)}">
                <img class="mypage-item-thumb" src="${escapeHtml(thumb)}" alt="" />
                <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:700;font-size:0.86rem;">${escapeHtml(sp.name)}</span>
              </button>
              <button type="button" class="btn btn-sm" data-mypage-unlike="${escapeHtml(sp.id)}">解除</button>
            </div>`;
          })
          .join('');
        likesEl.querySelectorAll('[data-mypage-open-sp]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const id = btn.dataset.mypageOpenSp;
            closeFavoritesModal();
            if (id) openDetailModal(id);
          });
        });
        likesEl.querySelectorAll('[data-mypage-unlike]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const id = btn.dataset.mypageUnlike;
            if (id) {
              await toggleSpeciesLike(id);
              renderFavoritesModal();
            }
          });
        });
      }
    }

    // Comments tab
    const commentsEl = document.getElementById('mypage-comments-list');
    if (commentsEl) {
      const myComments = [];
      state.species.forEach((sp) => {
        (sp.comments || []).forEach((c) => {
          if ((c.authorId && c.authorId === user.id) || c.author === user.username) {
            myComments.push({ sp, c });
          }
        });
      });
      if (myComments.length === 0) {
        commentsEl.innerHTML = '<p class="auth-note">まだ投稿した発見はありません。</p>';
      } else {
        commentsEl.innerHTML = myComments
          .map(({ sp, c }) => {
            const loc = c.locationName || c.spot || '';
            return `
            <div class="mypage-item-row">
              <button type="button" class="mypage-item-main" data-mypage-open-sp="${escapeHtml(sp.id)}" style="flex-direction:column;align-items:flex-start;gap:2px;">
                <span style="font-weight:800;font-size:0.84rem;">${escapeHtml(sp.name)} ${loc ? `・ 📍 ${escapeHtml(loc)}` : ''}</span>
                <span style="font-size:0.78rem;color:var(--text-secondary);">${escapeHtml(c.text)}</span>
                <span style="font-size:0.68rem;color:var(--text-muted);">${escapeHtml(c.createdAt || '')}</span>
              </button>
              <button type="button" class="btn btn-danger btn-sm" data-mypage-del-comment="${escapeHtml(c.id)}" data-mypage-del-sp="${escapeHtml(sp.id)}">削除</button>
            </div>`;
          })
          .join('');
        commentsEl.querySelectorAll('[data-mypage-open-sp]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const id = btn.dataset.mypageOpenSp;
            closeFavoritesModal();
            if (id) openDetailModal(id);
          });
        });
        commentsEl.querySelectorAll('[data-mypage-del-comment]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const cid = btn.dataset.mypageDelComment;
            const sid = btn.dataset.mypageDelSp;
            const targetSp = state.species.find((s) => s.id === sid);
            if (!targetSp) return;
            const target = (targetSp.comments || []).find((c) => c.id === cid);
            if (target) recordDeletedComment(target);
            targetSp.comments = (targetSp.comments || []).filter((c) => c.id !== cid);
            persistSpecies(null);
            SERVICES.deleteDiscoveryComment(sid, cid, state.settings).then((res) => {
              if (res?.unavailable) {
                autoSyncSupabase({ type: 'upsert', species: targetSp });
              }
            }).catch(() => {
              if (state.settings.supabaseUrl && state.settings.supabaseAnonKey) {
                autoSyncSupabase({ type: 'upsert', species: targetSp });
              }
            });
            renderFavoritesModal();
            renderDiscoveryMap();
            renderDiscovererRanking();
            renderSpeciesGrid();
            showToast('発見を削除しました');
          });
        });
      }
    }
  }

  function renderFavoritesModal() {
    const user = state.userAuth.user;
    if (!user) return;
    const nameEl = document.getElementById('fav-account-username');
    const emailEl = document.getElementById('fav-account-email');
    const listEl = document.getElementById('fav-folder-list');
    if (nameEl) {
      const devPill = isDeveloperUser(user)
        ? ' <span class="dev-role-pill">開発者モード</span>'
        : '';
      nameEl.innerHTML = `${escapeHtml(user.username)}${devPill}`;
    }
    if (emailEl) {
      const syncHint = state.userAuth.mode === 'cloud' ? 'クラウド同期ON' : 'この端末で自動ログイン保存中';
      const birthInfo = getUserBirthInfo(user);
      const birthPart = birthInfo.valid ? ` ・ ${birthInfo.label}` : '';
      emailEl.textContent = `${user.email || ''}${birthPart} ・ ${syncHint}`;
    }
    const elemBar = document.getElementById('fav-account-elementary-bar');
    const gradeTxtEl = document.getElementById('fav-account-grade-text');
    const rubyToggleBtn = document.getElementById('fav-toggle-ruby-btn');
    const birthInfo = getUserBirthInfo(user);
    const showElemBar = birthInfo.isYoung || state.uiMode === 'elementary';
    if (elemBar) elemBar.classList.toggle('hidden', !showElemBar);
    if (gradeTxtEl && showElemBar) {
      gradeTxtEl.textContent = birthInfo.isYoung
        ? `🎒 ${birthInfo.label}向けUI`
        : `🎒 小学${getEffectiveRubyGrade()}年生向けUI`;
    }
    if (rubyToggleBtn) {
      const on = state.elementaryRuby !== false;
      rubyToggleBtn.textContent = on ? '🔤 ルビあり' : '📖 ルビなし';
      rubyToggleBtn.setAttribute('aria-pressed', String(on));
    }

    renderMyPageProfileAndLists(user);
    if (!listEl) return;

    const folders = state.userAuth.folders || [];
    const totalFav = getAllFavoritedSpeciesIdSet().size;
    const activeId = state.filters.favoriteFolderId || '';

    const rowsHtml = [
      `
      <div class="fav-folder-row ${activeId === '__all__' ? 'is-active' : ''}">
        <button type="button" class="fav-folder-main" data-fav-view="__all__">
          <span aria-hidden="true">♥</span>
          <span class="fav-folder-name">すべてのお気に入り</span>
          <span class="fav-folder-count">${totalFav}種</span>
        </button>
        <div class="fav-folder-actions">
          <button type="button" class="btn btn-sm" data-fav-view="__all__">${activeId === '__all__' ? '解除' : '一覧で見る'}</button>
        </div>
      </div>`,
      ...folders.map((f) => {
        const isActive = activeId === f.id;
        const cnt = (f.speciesIds || []).length;
        return `
        <div class="fav-folder-row ${isActive ? 'is-active' : ''}">
          <button type="button" class="fav-folder-main" data-fav-view="${escapeHtml(f.id)}">
            <span aria-hidden="true">📁</span>
            <span class="fav-folder-name">${escapeHtml(f.name)}</span>
            <span class="fav-folder-count">${cnt}種</span>
          </button>
          <div class="fav-folder-actions">
            <button type="button" class="btn btn-sm" data-fav-view="${escapeHtml(f.id)}">${isActive ? '解除' : '見る'}</button>
            <button type="button" class="btn btn-sm" data-fav-rename="${escapeHtml(f.id)}" title="フォルダ名を変更">名前変更</button>
            <button type="button" class="btn btn-danger btn-sm" data-fav-delete="${escapeHtml(f.id)}" title="フォルダを削除">削除</button>
          </div>
        </div>`;
      })
    ].join('');

    listEl.innerHTML = rowsHtml;

    listEl.querySelectorAll('[data-fav-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.favView || '';
        if (state.filters.favoriteFolderId === id) {
          state.filters.favoriteFolderId = '';
        } else {
          state.filters.favoriteFolderId = id;
          state.filters.kinds = [];
        }
        applyUserAuthUI();
        renderAll();
        closeFavoritesModal();
      });
    });

    listEl.querySelectorAll('[data-fav-rename]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.favRename;
        const folder = (state.userAuth.folders || []).find((f) => f.id === id);
        if (!folder) return;
        const next = window.prompt('新しいフォルダ名を入力してください', folder.name);
        if (next === null) return;
        const trimmed = next.trim().slice(0, 50);
        if (!trimmed) {
          showToast('フォルダ名を入力してください');
          return;
        }
        folder.name = trimmed;
        await persistFavoriteFolders();
        renderFavoritesModal();
        renderAll();
        showToast(`フォルダ名を「${trimmed}」に変更しました`);
      });
    });

    listEl.querySelectorAll('[data-fav-delete]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.favDelete;
        const folder = (state.userAuth.folders || []).find((f) => f.id === id);
        if (!folder) return;
        if (!window.confirm(`お気に入りフォルダ「${folder.name}」を削除しますか？（生き物データは消えません）`)) {
          return;
        }
        state.userAuth.folders = (state.userAuth.folders || []).filter((f) => f.id !== id);
        if (state.filters.favoriteFolderId === id) {
          state.filters.favoriteFolderId = '';
        }
        await persistFavoriteFolders();
        applyUserAuthUI();
        renderFavoritesModal();
        renderAll();
        showToast(`フォルダ「${folder.name}」を削除しました`);
      });
    });
  }

  function openFavAssignModal(speciesId) {
    if (!state.userAuth.user) {
      state.userAuth.pendingFavSpeciesId = speciesId;
      openUserAuthModal('register', 'お気に入りフォルダを使うには、ログインまたは新規登録（メール必須）をしてください。');
      return;
    }
    const sp = state.species.find((s) => s.id === speciesId);
    if (!sp) return;
    state.userAuth.activeAssignSpeciesId = speciesId;
    renderFavAssignModal();
    document.getElementById('fav-assign-modal')?.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  function closeFavAssignModal() {
    document.getElementById('fav-assign-modal')?.classList.add('hidden');
    state.userAuth.activeAssignSpeciesId = null;
    restoreBodyOverflowIfNoModal();
  }

  function renderFavAssignModal() {
    const speciesId = state.userAuth.activeAssignSpeciesId;
    const sp = state.species.find((s) => s.id === speciesId);
    const nameEl = document.getElementById('fav-assign-species-name');
    const listEl = document.getElementById('fav-assign-list');
    if (nameEl) nameEl.textContent = sp ? `「${sp.name}」を保存するフォルダを選択` : '';
    if (!listEl || !speciesId) return;

    const folders = state.userAuth.folders || [];
    if (folders.length === 0) {
      listEl.innerHTML = '<p class="auth-note" style="margin:6px 0;">まだフォルダがありません。下から新しいフォルダを作成して追加してください。</p>';
      return;
    }

    listEl.innerHTML = folders
      .map((f) => {
        const checked = Array.isArray(f.speciesIds) && f.speciesIds.includes(speciesId);
        return `
        <label class="fav-assign-row ${checked ? 'is-checked' : ''}">
          <span class="fav-assign-left">
            <input type="checkbox" data-fav-assign-folder="${escapeHtml(f.id)}" ${checked ? 'checked' : ''} />
            <span class="fav-folder-name">📁 ${escapeHtml(f.name)}</span>
          </span>
          <span class="fav-folder-count">${(f.speciesIds || []).length}種</span>
        </label>`;
      })
      .join('');

    listEl.querySelectorAll('[data-fav-assign-folder]').forEach((cb) => {
      cb.addEventListener('change', async () => {
        const fid = cb.dataset.favAssignFolder;
        const folder = (state.userAuth.folders || []).find((f) => f.id === fid);
        if (!folder) return;
        folder.speciesIds = Array.isArray(folder.speciesIds) ? folder.speciesIds : [];
        if (cb.checked) {
          if (!folder.speciesIds.includes(speciesId)) folder.speciesIds.push(speciesId);
        } else {
          folder.speciesIds = folder.speciesIds.filter((id) => id !== speciesId);
        }
        await persistFavoriteFolders();
        renderFavAssignModal();
        if (sp) updateDetailFavButton(sp);
        renderAll();
      });
    });
  }

  async function createFavoriteFolder(rawName, initialSpeciesId = '') {
    if (!state.userAuth.user) return null;
    const name = String(rawName || '').trim().slice(0, 50);
    if (!name) {
      showToast('フォルダ名を入力してください');
      return null;
    }
    const id =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `fav-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const newFolder = {
      id,
      name,
      speciesIds: initialSpeciesId ? [initialSpeciesId] : [],
      sortOrder: (state.userAuth.folders || []).length
    };
    state.userAuth.folders = [...(state.userAuth.folders || []), newFolder];
    await persistFavoriteFolders();
    applyUserAuthUI();
    renderAll();
    return newFolder;
  }

  function bindUserAuthAndFavoritesEvents() {
    document.getElementById('account-btn')?.addEventListener('click', () => {
      if (state.userAuth.user) {
        openFavoritesModal('profile');
      } else {
        openUserAuthModal('login');
      }
    });

    document.getElementById('favorites-btn')?.addEventListener('click', () => openFavoritesModal('favorites'));
    document.getElementById('open-favorites-from-search-btn')?.addEventListener('click', () => {
      closeSearchDrawer();
      openFavoritesModal('favorites');
    });

    document.getElementById('drawer-mypage-btn')?.addEventListener('click', () => {
      closeDrawer();
      if (state.userAuth.user) {
        openFavoritesModal('profile');
      } else {
        openUserAuthModal('login');
      }
    });

    document.querySelectorAll('[data-mypage-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        switchMyPageTab(btn.dataset.mypageTab);
      });
    });

    document.getElementById('mypage-avatar-input')?.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string' && reader.result) {
          openAvatarCropModal(reader.result);
        } else {
          showToast('画像の読み込みに失敗しました');
        }
      };
      reader.onerror = () => showToast('画像の読み込みに失敗しました');
      reader.readAsDataURL(file);
      e.target.value = '';
    });

    document.getElementById('mypage-avatar-recrop-btn')?.addEventListener('click', () => {
      const src = state.myPage.draftAvatar || state.userAuth.user?.avatarUrl || '';
      if (src) openAvatarCropModal(src);
    });

    document.getElementById('mypage-avatar-clear-btn')?.addEventListener('click', () => {
      state.myPage.draftAvatar = '';
      const prevEl = document.getElementById('mypage-edit-avatar-preview');
      const fbEl = document.getElementById('mypage-edit-avatar-fallback');
      const recropBtn = document.getElementById('mypage-avatar-recrop-btn');
      if (prevEl && fbEl) {
        prevEl.src = '';
        prevEl.classList.add('hidden');
        fbEl.classList.remove('hidden');
      }
      if (recropBtn) recropBtn.classList.add('hidden');
    });

    document.getElementById('mypage-birthdate-input')?.addEventListener('input', (e) => {
      const hintEl = document.getElementById('mypage-birth-hint');
      if (!hintEl) return;
      const val = e.target.value || '';
      const info = typeof RUBY?.computeUserAgeAndGrade === 'function' ? RUBY.computeUserAgeAndGrade(val) : { valid: false };
      if (!info.valid) {
        hintEl.textContent = '';
        hintEl.classList.add('hidden');
        return;
      }
      hintEl.textContent = info.isYoung
        ? `🎒 ${info.label} — 小学生向けUI（習っていない漢字にふりがな）が自動で使えます`
        : `👤 ${info.label}`;
      hintEl.classList.remove('hidden');
    });

    const showMyPageProfileError = (msg) => {
      const errEl = document.getElementById('mypage-profile-error');
      if (!errEl) return;
      errEl.textContent = msg || '';
      errEl.classList.toggle('hidden', !msg);
    };
    document.getElementById('mypage-username-input')?.addEventListener('input', () => showMyPageProfileError(''));

    document.getElementById('mypage-profile-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!state.userAuth.user) return;
      showMyPageProfileError('');
      const nextName = document.getElementById('mypage-username-input')?.value.trim() || '';
      const nextEmail = document.getElementById('mypage-email-input')?.value.trim() || '';
      const nextBirthDate = document.getElementById('mypage-birthdate-input')?.value.trim() || '';
      const nextAvatar = state.myPage.draftAvatar !== undefined ? state.myPage.draftAvatar : (state.userAuth.user.avatarUrl || '');
      const btn = document.getElementById('mypage-profile-save-btn');
      if (btn) btn.disabled = true;
      try {
        const res = await SERVICES.userUpdateProfile(
          state.userAuth.token,
          { username: nextName, avatarUrl: nextAvatar, email: nextEmail, birthDate: nextBirthDate },
          state.settings
        );
        if (!res.ok) {
          const errMsg = res.error || 'プロフィールの更新に失敗しました';
          showMyPageProfileError(errMsg);
          showToast(errMsg);
          return;
        }
        const prevName = state.userAuth.user.username;
        state.userAuth.user = {
          ...state.userAuth.user,
          ...(res.user || {}),
          username: res.user?.username || nextName,
          email: res.user?.email !== undefined ? res.user.email : nextEmail,
          birthDate: res.user?.birthDate !== undefined ? res.user.birthDate : (nextBirthDate || null),
          avatarUrl: res.user?.avatarUrl !== undefined ? res.user.avatarUrl : nextAvatar
        };
        state.userAuth.user.isDeveloper = isDeveloperUser(state.userAuth.user);
        applyDeveloperAccountMode(state.userAuth.user, { explicitLogin: false });
        applyAdminModeUI();
        // ローカル投稿済みコメントの表示名・アイコンも最新化
        state.species.forEach((sp) => {
          (sp.comments || []).forEach((c) => {
            if ((c.authorId && c.authorId === state.userAuth.user.id) || c.author === prevName) {
              c.author = state.userAuth.user.username;
              c.authorAvatar = state.userAuth.user.avatarUrl || '';
              c.authorId = state.userAuth.user.id;
            }
          });
        });
        saveUserSessionToDevice();
        applyUserAuthUI();
        renderFavoritesModal();
        renderDiscovererRanking();
        showToast('プロフィールを更新しました');
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    document.getElementById('mypage-password-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!state.userAuth.user) return;
      const currentPassword = document.getElementById('mypage-cur-pw')?.value || '';
      const newPassword = document.getElementById('mypage-new-pw')?.value || '';
      const newPassword2 = document.getElementById('mypage-new-pw2')?.value || '';
      if (newPassword !== newPassword2) {
        showToast('新しいパスワードが一致しません');
        return;
      }
      const btn = document.getElementById('mypage-pw-save-btn');
      if (btn) btn.disabled = true;
      try {
        const res = await SERVICES.userChangePassword(
          state.userAuth.token,
          { currentPassword, newPassword },
          state.settings
        );
        if (!res.ok) {
          showToast(res.error || 'パスワードの変更に失敗しました');
          return;
        }
        e.target.reset();
        showToast('パスワードを変更しました');
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    document.getElementById('detail-like-btn')?.addEventListener('click', () => {
      if (!state.activeSpeciesId) return;
      toggleSpeciesLike(state.activeSpeciesId);
    });

    document.getElementById('detail-fav-btn')?.addEventListener('click', () => {
      if (!state.activeSpeciesId) return;
      openFavAssignModal(state.activeSpeciesId);
    });

    // Auth modal tabs & close
    document.getElementById('close-user-auth-btn')?.addEventListener('click', closeUserAuthModal);
    document.getElementById('user-auth-modal')?.addEventListener('click', (e) => {
      if (e.target.id === 'user-auth-modal') closeUserAuthModal();
    });
    document.querySelectorAll('[data-auth-tab]').forEach((tab) => {
      tab.addEventListener('click', () => switchUserAuthTab(tab.dataset.authTab));
    });

    // Login form submit
    document.getElementById('user-login-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const username = document.getElementById('auth-login-username')?.value.trim() || '';
      const password = document.getElementById('auth-login-password')?.value || '';
      const submitBtn = document.getElementById('auth-login-submit-btn');
      showUserAuthError('');
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'ログイン中...';
      }
      try {
        const res = await SERVICES.userLogin({ username, password }, state.settings);
        if (!res.ok) {
          showUserAuthError(res.error || 'ログインに失敗しました');
          return;
        }
        const authUser = {
          ...res.user,
          isDeveloper: isDeveloperUser(res.user)
        };
        state.userAuth.user = authUser;
        state.userAuth.token = res.token;
        state.userAuth.mode = res.mode || 'local';
        state.userAuth.folders = Array.isArray(res.folders) ? res.folders : [];
        if (res.likeCounts || Array.isArray(res.myLikedIds)) {
          applyLikesSummary({ likeCounts: res.likeCounts, myLikedIds: res.myLikedIds });
        }
        const devActivated = applyDeveloperAccountMode(authUser, { explicitLogin: true });
        saveUserSessionToDevice();
        const pendingFavId = state.userAuth.pendingFavSpeciesId;
        const pendingLikeId = state.userAuth.pendingLikeSpeciesId;
        closeUserAuthModal();
        applyAdminModeUI();
        applyUserAuthUI();
        if (devActivated && state.settings.supabaseUrl && state.settings.supabaseAnonKey) {
          syncFromSupabaseOnBoot();
        }
        loadNotebookForCurrentUser();
        renderAll();
        showToast(
          devActivated
            ? `${authUser.username} でログインしました（開発者モードON・次回から自動ログイン）`
            : `${authUser.username} でログインしました（次回から自動ログイン）`
        );
        if (pendingLikeId && !isSpeciesLikedByMe(pendingLikeId)) {
          await toggleSpeciesLike(pendingLikeId);
        }
        if (pendingFavId) {
          openFavAssignModal(pendingFavId);
        }
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = 'ログイン';
        }
      }
    });

    // Birth date live grade preview
    document.getElementById('auth-reg-birthdate')?.addEventListener('input', (e) => {
      const hintEl = document.getElementById('auth-reg-birth-hint');
      if (!hintEl) return;
      const val = e.target.value || '';
      const info = typeof RUBY?.computeUserAgeAndGrade === 'function' ? RUBY.computeUserAgeAndGrade(val) : { valid: false };
      if (!info.valid) {
        hintEl.textContent = '';
        hintEl.classList.add('hidden');
        return;
      }
      hintEl.textContent = info.isYoung
        ? `🎒 ${info.label} — 小学生向けUI（習っていない漢字にふりがな）が自動で使えます`
        : `👤 ${info.label} — 一般向け表示で登録されます`;
      hintEl.classList.remove('hidden');
    });

    // Register form submit (username & password only; email & birthDate optional in profile)
    document.getElementById('user-register-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const username = document.getElementById('auth-reg-username')?.value.trim() || '';
      const password = document.getElementById('auth-reg-password')?.value || '';
      const password2 = document.getElementById('auth-reg-password2')?.value || '';
      const submitBtn = document.getElementById('auth-reg-submit-btn');
      showUserAuthError('');

      if (!username) {
        showUserAuthError('名前（ユーザー名）を入力してください');
        return;
      }
      if (password !== password2) {
        showUserAuthError('確認用パスワードが一致しません');
        return;
      }

      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = '登録中...';
      }
      try {
        const res = await SERVICES.userRegister({ username, password }, state.settings);
        if (!res.ok) {
          showUserAuthError(res.error || '新規登録に失敗しました');
          return;
        }
        const authUser = {
          ...res.user,
          isDeveloper: isDeveloperUser(res.user)
        };
        state.userAuth.user = authUser;
        state.userAuth.token = res.token;
        state.userAuth.mode = res.mode || 'local';
        state.userAuth.folders = Array.isArray(res.folders) ? res.folders : [];
        if (res.likeCounts || Array.isArray(res.myLikedIds)) {
          applyLikesSummary({ likeCounts: res.likeCounts, myLikedIds: res.myLikedIds });
        }
        const devActivated = applyDeveloperAccountMode(authUser, { explicitLogin: true });
        saveUserSessionToDevice();
        const pendingFavId = state.userAuth.pendingFavSpeciesId;
        const pendingLikeId = state.userAuth.pendingLikeSpeciesId;
        closeUserAuthModal();
        applyAdminModeUI();
        applyUserAuthUI();
        if (devActivated && state.settings.supabaseUrl && state.settings.supabaseAnonKey) {
          syncFromSupabaseOnBoot();
        }
        loadNotebookForCurrentUser();
        renderAll();
        const birthInfo = getUserBirthInfo(authUser);
        showToast(
          devActivated
            ? `${authUser.username} を登録しました（開発者モードON）！お気に入り・いいね・編集が使えます`
            : birthInfo.isYoung
            ? `${authUser.username} を登録しました（🎒 ${birthInfo.label}向けふりがなUI ON）！`
            : `${authUser.username} を登録しました！お気に入りフォルダといいねが使えます`
        );
        if (pendingLikeId && !isSpeciesLikedByMe(pendingLikeId)) {
          await toggleSpeciesLike(pendingLikeId);
        }
        if (pendingFavId) {
          openFavAssignModal(pendingFavId);
        }
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = '新規登録してログイン';
        }
      }
    });

    // Favorites modal events
    document.getElementById('close-favorites-btn')?.addEventListener('click', closeFavoritesModal);
    document.getElementById('favorites-modal')?.addEventListener('click', (e) => {
      if (e.target.id === 'favorites-modal') closeFavoritesModal();
    });
    document.getElementById('fav-toggle-ruby-btn')?.addEventListener('click', () => {
      const next = state.elementaryRuby === false;
      state.elementaryRuby = next;
      safeStorageSet(KEYS.elementaryRuby, next ? 'true' : 'false');
      renderUiModeControls();
      renderFavoritesModal();
      renderAll();
      if (state.activeSpeciesId && !document.getElementById('detail-modal')?.classList.contains('hidden')) {
        const sp = state.species.find((s) => s.id === state.activeSpeciesId);
        if (sp) renderDetailModal(sp);
      }
      showToast(next ? 'ふりがな（ルビ）をONにしました' : 'ふりがな（ルビ）をOFFにしました');
    });
    document.getElementById('user-logout-btn')?.addEventListener('click', async () => {
      const prevToken = state.userAuth.token;
      const wasDev = isDeveloperUser(state.userAuth.user);
      const wasElem = state.uiMode === 'elementary';
      await SERVICES.userLogout(prevToken, state.settings).catch(() => {});
      clearUserSessionFromDevice();
      state.notebook.entries = [];
      state.notebook.formOpen = false;
      if (wasDev || wasElem) {
        state.adminMode = false;
        state.uiMode = 'explorer';
        safeStorageSet(KEYS.adminMode, 'false');
        safeStorageSet(KEYS.uiMode, 'explorer');
        safeStorageSet(KEYS.adminByUser, 'false');
      }
      closeFavoritesModal();
      applyAdminModeUI();
      applyUserAuthUI();
      renderAll();
      showToast(wasDev ? 'ログアウトしました（探検者モードへ切替）' : 'ログアウトしました');
    });
    document.getElementById('fav-create-folder-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const inp = document.getElementById('fav-new-folder-name');
      const created = await createFavoriteFolder(inp?.value || '');
      if (created) {
        if (inp) inp.value = '';
        renderFavoritesModal();
        showToast(`お気に入りフォルダ「${created.name}」を作成しました`);
      }
    });

    // Species -> Folder assign modal events
    document.getElementById('close-fav-assign-btn')?.addEventListener('click', closeFavAssignModal);
    document.getElementById('fav-assign-modal')?.addEventListener('click', (e) => {
      if (e.target.id === 'fav-assign-modal') closeFavAssignModal();
    });
    document.getElementById('fav-assign-create-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const inp = document.getElementById('fav-assign-new-name');
      const speciesId = state.userAuth.activeAssignSpeciesId;
      const created = await createFavoriteFolder(inp?.value || '', speciesId || '');
      if (created) {
        if (inp) inp.value = '';
        renderFavAssignModal();
        const sp = state.species.find((s) => s.id === speciesId);
        if (sp) updateDetailFavButton(sp);
        showToast(`フォルダ「${created.name}」を作成して追加しました`);
      }
    });
  }

  // =========================================================================
  // Badge Manager Modal & Badge Species Assignment Modal (v7.5)
  // =========================================================================
  const BADGE_COLOR_LABELS = {
    red: '赤',
    gold: '金・黄',
    orange: 'オレンジ',
    green: '緑',
    marine: '青・マリン',
    purple: '紫',
    pink: 'ピンク',
    slate: 'グレー'
  };

  function refreshBadgeDependentUI() {
    const editorEl = document.getElementById('editor-modal');
    if (editorEl && !editorEl.classList.contains('hidden')) {
      const prevChecked = readEditorStatusFlags();
      setEditorStatusFlags(prevChecked);
    }
    const bulkEl = document.getElementById('bulk-edit-modal');
    if (bulkEl && !bulkEl.classList.contains('hidden')) {
      renderBulkEditStatusChecks(true);
    }
    renderAll();
    const detailEl = document.getElementById('detail-modal');
    if (detailEl && !detailEl.classList.contains('hidden') && state.activeSpeciesId) {
      const activeSp = state.species.find((s) => s.id === state.activeSpeciesId);
      if (activeSp) renderDetailModal(activeSp);
    }
  }

  function resetBadgeManagerForm() {
    state.badgeManager.editId = '';
    state.badgeManager.color = 'marine';
    state.badgeManager.icon = 'star';
    const idEl = document.getElementById('badge-mgr-edit-id');
    const nameEl = document.getElementById('badge-mgr-name');
    const headingEl = document.getElementById('badge-mgr-form-heading');
    const submitBtn = document.getElementById('badge-mgr-submit-btn');
    const cancelBtn = document.getElementById('badge-mgr-cancel-edit-btn');
    if (idEl) idEl.value = '';
    if (nameEl) nameEl.value = '';
    if (headingEl) headingEl.textContent = '新しいバッジを追加';
    if (submitBtn) submitBtn.textContent = '+ バッジを追加';
    if (cancelBtn) cancelBtn.classList.add('hidden');
  }

  function startEditingBadge(badgeId) {
    const meta = getStatusBadgeById(badgeId);
    if (!meta) return;
    state.badgeManager.editId = meta.id;
    state.badgeManager.color = meta.color || 'marine';
    state.badgeManager.icon = meta.icon || 'star';
    const idEl = document.getElementById('badge-mgr-edit-id');
    const nameEl = document.getElementById('badge-mgr-name');
    const headingEl = document.getElementById('badge-mgr-form-heading');
    const submitBtn = document.getElementById('badge-mgr-submit-btn');
    const cancelBtn = document.getElementById('badge-mgr-cancel-edit-btn');
    if (idEl) idEl.value = meta.id;
    if (nameEl) nameEl.value = meta.label;
    if (headingEl) headingEl.textContent = `「${meta.label}」を編集`;
    if (submitBtn) submitBtn.textContent = '変更を保存';
    if (cancelBtn) cancelBtn.classList.remove('hidden');
    renderBadgeManagerFormControls();
    renderBadgeManagerPreview();
    nameEl?.focus();
    const modalBody = document.querySelector('#badge-manager-modal .modal-body');
    if (modalBody) modalBody.scrollTop = 0;
  }

  function renderBadgeManagerFormControls() {
    const colorsEl = document.getElementById('badge-mgr-colors');
    if (colorsEl) {
      colorsEl.innerHTML = BADGE_COLOR_KEYS.map((col) => {
        const isSel = state.badgeManager.color === col;
        const lbl = BADGE_COLOR_LABELS[col] || col;
        return `<button type="button" class="badge-color-swatch badge-col-${col} ${isSel ? 'is-selected' : ''}" data-badge-color="${col}" role="radio" aria-checked="${isSel}" title="${escapeHtml(lbl)}" aria-label="${escapeHtml(lbl)}"></button>`;
      }).join('');
      colorsEl.querySelectorAll('[data-badge-color]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.badgeManager.color = btn.dataset.badgeColor || 'marine';
          renderBadgeManagerFormControls();
          renderBadgeManagerPreview();
        });
      });
    }

    const iconsEl = document.getElementById('badge-mgr-icons');
    if (iconsEl) {
      iconsEl.innerHTML = BADGE_ICON_LIBRARY.map((ic) => {
        const isSel = state.badgeManager.icon === ic.key;
        return `<button type="button" class="badge-icon-choice ${isSel ? 'is-selected' : ''}" data-badge-icon="${escapeHtml(ic.key)}" role="radio" aria-checked="${isSel}" title="${escapeHtml(ic.label)}" aria-label="${escapeHtml(ic.label)}">${ic.svg}</button>`;
      }).join('');
      iconsEl.querySelectorAll('[data-badge-icon]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.badgeManager.icon = btn.dataset.badgeIcon || 'star';
          renderBadgeManagerFormControls();
          renderBadgeManagerPreview();
        });
      });
    }
  }

  function renderBadgeManagerPreview() {
    const prevEl = document.getElementById('badge-mgr-preview');
    if (!prevEl) return;
    const rawName = (document.getElementById('badge-mgr-name')?.value || '').trim();
    const label = rawName || 'バッジ名';
    const colCls = getBadgeColorClass(state.badgeManager.color);
    const svg = getBadgeSvg(state.badgeManager.icon);
    prevEl.innerHTML = `<span style="display:inline-flex;align-items:center;gap:6px;"><span class="card-status-icon ${colCls}" title="${escapeHtml(label)}">${svg}</span><span class="badge badge-status ${colCls}">${svg}<span>${escapeHtml(label)}</span></span></span>`;
  }

  function renderBadgeManagerList() {
    const listEl = document.getElementById('badge-mgr-list');
    if (!listEl) return;
    const defs = getStatusBadgeDefs();
    listEl.innerHTML = defs
      .map((b, idx) => {
        const colCls = getBadgeColorClass(b.color);
        const svg = getBadgeSvg(b.icon);
        const cnt = state.species.filter((sp) => Array.isArray(sp.statusFlags) && sp.statusFlags.includes(b.id)).length;
        const canUp = idx > 0;
        const canDown = idx < defs.length - 1;
        return `
        <div class="badge-mgr-row" data-badge-row="${escapeHtml(b.id)}">
          <div class="badge-mgr-row-info">
            <span class="card-status-icon ${colCls}" aria-hidden="true">${svg}</span>
            <span class="badge-mgr-row-name">${escapeHtml(b.label)}</span>
            <span class="badge-mgr-row-count">${cnt}種</span>
          </div>
          <div class="badge-mgr-row-actions">
            <button type="button" class="btn btn-sm" data-badge-assign="${escapeHtml(b.id)}" title="このバッジを付ける生き物を選択">生き物(${cnt})</button>
            <button type="button" class="btn btn-sm" data-badge-move="${escapeHtml(b.id)}" data-dir="-1" ${canUp ? '' : 'disabled'} title="上へ移動" aria-label="上へ移動">↑</button>
            <button type="button" class="btn btn-sm" data-badge-move="${escapeHtml(b.id)}" data-dir="1" ${canDown ? '' : 'disabled'} title="下へ移動" aria-label="下へ移動">↓</button>
            <button type="button" class="btn btn-sm" data-badge-edit="${escapeHtml(b.id)}" title="名前・アイコン・色を変更">編集</button>
            <button type="button" class="btn btn-danger btn-sm" data-badge-delete="${escapeHtml(b.id)}" title="このバッジを削除">削除</button>
          </div>
        </div>`;
      })
      .join('');

    listEl.querySelectorAll('[data-badge-assign]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.badgeAssign;
        if (id) openBadgeAssignModal(id);
      });
    });

    listEl.querySelectorAll('[data-badge-move]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.badgeMove;
        const dir = Number(btn.dataset.dir || 0);
        const list = getStatusBadgeDefs();
        const idx = list.findIndex((b) => b.id === id);
        const nextIdx = idx + dir;
        if (idx < 0 || nextIdx < 0 || nextIdx >= list.length) return;
        const [moved] = list.splice(idx, 1);
        list.splice(nextIdx, 0, moved);
        saveStatusBadges();
        renderBadgeManagerList();
        refreshBadgeDependentUI();
      });
    });

    listEl.querySelectorAll('[data-badge-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.badgeEdit;
        if (id) startEditingBadge(id);
      });
    });

    listEl.querySelectorAll('[data-badge-delete]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.badgeDelete;
        const list = getStatusBadgeDefs();
        const meta = list.find((b) => b.id === id);
        if (!meta) return;
        if (list.length <= 1) {
          showToast('バッジは最低1つ以上必要です');
          return;
        }
        const cnt = state.species.filter((sp) => Array.isArray(sp.statusFlags) && sp.statusFlags.includes(id)).length;
        const msg =
          cnt > 0
            ? `バッジ「${meta.label}」を削除しますか？（現在 ${cnt}種 に付いているバッジも外れます）`
            : `バッジ「${meta.label}」を削除しますか？`;
        if (!window.confirm(msg)) return;

        TAXONOMY.statusBadges = list.filter((b) => b.id !== id);
        if (state.badgeManager.editId === id) {
          resetBadgeManagerForm();
          renderBadgeManagerFormControls();
          renderBadgeManagerPreview();
        }
        state.filters.statusFlags = (state.filters.statusFlags || []).filter((f) => f !== id);

        const changed = [];
        state.species.forEach((sp) => {
          if (Array.isArray(sp.statusFlags) && sp.statusFlags.includes(id)) {
            sp.statusFlags = sp.statusFlags.filter((f) => f !== id);
            sp.statusFlagsEdited = true;
            changed.push(sp);
          }
        });
        saveStatusBadges();
        if (changed.length > 0) {
          persistSpecies({ type: 'batch', speciesList: changed, includeRelations: false });
        }
        renderBadgeManagerList();
        refreshBadgeDependentUI();
        showToast(`バッジ「${meta.label}」を削除しました`);
      });
    });
  }

  function openBadgeManagerModal() {
    if (!state.adminMode) {
      showToast('バッジの追加・編集は開発者モードで利用できます');
      return;
    }
    resetBadgeManagerForm();
    renderBadgeManagerFormControls();
    renderBadgeManagerPreview();
    renderBadgeManagerList();
    document.getElementById('badge-manager-modal')?.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  function closeBadgeManagerModal() {
    document.getElementById('badge-manager-modal')?.classList.add('hidden');
    restoreBodyOverflowIfNoModal();
  }

  function openBadgeAssignModal(badgeId) {
    const meta = getStatusBadgeById(badgeId);
    if (!meta) return;
    state.badgeManager.assignBadgeId = meta.id;
    state.badgeManager.assignSelectedIds = new Set(
      state.species
        .filter((sp) => Array.isArray(sp.statusFlags) && sp.statusFlags.includes(meta.id))
        .map((sp) => sp.id)
    );
    state.badgeManager.assignSearch = '';
    const titleEl = document.getElementById('badge-assign-title');
    const searchEl = document.getElementById('badge-assign-search');
    if (titleEl) titleEl.textContent = `「${meta.label}」を付ける生き物を選択`;
    if (searchEl) searchEl.value = '';
    renderBadgeAssignList();
    document.getElementById('badge-assign-modal')?.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  function closeBadgeAssignModal() {
    document.getElementById('badge-assign-modal')?.classList.add('hidden');
    state.badgeManager.assignBadgeId = '';
    restoreBodyOverflowIfNoModal();
  }

  function renderBadgeAssignList() {
    const badgeId = state.badgeManager.assignBadgeId;
    const meta = getStatusBadgeById(badgeId);
    const summaryEl = document.getElementById('badge-assign-summary');
    const listEl = document.getElementById('badge-assign-list');
    if (!meta || !listEl) return;

    const sel = state.badgeManager.assignSelectedIds;
    const colCls = getBadgeColorClass(meta.color);
    if (summaryEl) {
      summaryEl.innerHTML = `<span class="badge badge-status ${colCls}">${getBadgeSvg(meta.icon)}<span>${escapeHtml(meta.label)}</span></span><span style="font-size:0.82rem;font-weight:700;color:var(--text-primary);">${sel.size}種 選択中</span>`;
    }

    const q = String(state.badgeManager.assignSearch || '').trim().toLowerCase();
    const filtered = state.species.filter((sp) => {
      if (!q) return true;
      const hay = `${sp.name || ''} ${sp.reading || ''} ${sp.scientificName || ''} ${sp.category || ''} ${sp.commonCategory || ''}`.toLowerCase();
      return hay.includes(q);
    });

    const sorted = [...filtered].sort((a, b) => {
      const aChk = sel.has(a.id) ? 0 : 1;
      const bChk = sel.has(b.id) ? 0 : 1;
      if (aChk !== bChk) return aChk - bChk;
      return String(a.reading || a.name || '').localeCompare(String(b.reading || b.name || ''), 'ja');
    });

    if (sorted.length === 0) {
      listEl.innerHTML = '<p class="auth-note" style="padding:12px 4px;">条件に一致する生き物が見つかりません。</p>';
      return;
    }

    const limit = q ? sorted.length : Math.min(sorted.length, 300);
    const slice = sorted.slice(0, limit);
    listEl.innerHTML =
      slice
        .map((sp) => {
          const checked = sel.has(sp.id);
          const thumb = getThumbnailMedia(sp)?.src || './assets/icons/icon.svg';
          const sub = [sp.category || '', sp.commonCategory || ''].filter(Boolean).join(' / ');
          return `
          <label class="badge-assign-item ${checked ? 'is-checked' : ''}">
            <input type="checkbox" data-badge-assign-sp="${escapeHtml(sp.id)}" ${checked ? 'checked' : ''} />
            <img class="badge-assign-thumb" src="${escapeHtml(thumb)}" alt="" loading="lazy" />
            <span style="min-width:0;flex:1;display:flex;flex-direction:column;gap:2px;">
              <span style="font-weight:700;font-size:0.86rem;color:var(--text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(sp.name || sp.id)}</span>
              ${sub ? `<span style="font-size:0.74rem;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(sub)}</span>` : ''}
            </span>
          </label>`;
        })
        .join('') +
      (sorted.length > limit
        ? `<p class="auth-note" style="text-align:center;margin:8px 0;">他 ${sorted.length - limit}種 は上の検索欄で絞り込んで選択できます</p>`
        : '');

    listEl.querySelectorAll('[data-badge-assign-sp]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const spId = cb.dataset.badgeAssignSp;
        if (!spId) return;
        if (cb.checked) sel.add(spId);
        else sel.delete(spId);
        cb.closest('.badge-assign-item')?.classList.toggle('is-checked', cb.checked);
        if (summaryEl) {
          summaryEl.innerHTML = `<span class="badge badge-status ${colCls}">${getBadgeSvg(meta.icon)}<span>${escapeHtml(meta.label)}</span></span><span style="font-size:0.82rem;font-weight:700;color:var(--text-primary);">${sel.size}種 選択中</span>`;
        }
      });
    });
  }

  function saveBadgeAssignChanges() {
    const badgeId = state.badgeManager.assignBadgeId;
    const meta = getStatusBadgeById(badgeId);
    if (!meta) {
      closeBadgeAssignModal();
      return;
    }
    const sel = state.badgeManager.assignSelectedIds;
    const defOrder = getStatusBadgeDefs().map((b) => b.id);
    const changed = [];

    state.species.forEach((sp) => {
      const cur = Array.isArray(sp.statusFlags) ? sp.statusFlags : [];
      const had = cur.includes(badgeId);
      const want = sel.has(sp.id);
      if (had !== want) {
        const nextSet = new Set(cur);
        if (want) nextSet.add(badgeId);
        else nextSet.delete(badgeId);
        sp.statusFlags = defOrder.filter((id) => nextSet.has(id));
        sp.statusFlagsEdited = true;
        changed.push(sp);
      }
    });

    if (changed.length > 0) {
      persistSpecies({ type: 'batch', speciesList: changed, includeRelations: false });
    }
    closeBadgeAssignModal();
    renderBadgeManagerList();
    refreshBadgeDependentUI();
    showToast(
      changed.length > 0
        ? `「${meta.label}」を ${changed.length}種 に反映しました（計 ${sel.size}種）`
        : `「${meta.label}」の変更はありませんでした`
    );
  }

  function bindBadgeManagerEvents() {
    document.getElementById('open-badge-manager-from-search-btn')?.addEventListener('click', () => {
      openBadgeManagerModal();
    });
    document.getElementById('open-badge-manager-from-editor-btn')?.addEventListener('click', () => {
      openBadgeManagerModal();
    });
    document.getElementById('open-badge-manager-from-bulk-btn')?.addEventListener('click', () => {
      openBadgeManagerModal();
    });

    document.getElementById('close-badge-mgr-btn')?.addEventListener('click', closeBadgeManagerModal);
    document.getElementById('badge-mgr-done-btn')?.addEventListener('click', closeBadgeManagerModal);
    document.getElementById('badge-manager-modal')?.addEventListener('click', (e) => {
      if (e.target.id === 'badge-manager-modal') closeBadgeManagerModal();
    });

    document.getElementById('badge-mgr-name')?.addEventListener('input', renderBadgeManagerPreview);

    document.getElementById('badge-mgr-cancel-edit-btn')?.addEventListener('click', () => {
      resetBadgeManagerForm();
      renderBadgeManagerFormControls();
      renderBadgeManagerPreview();
    });

    document.getElementById('badge-mgr-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!state.adminMode) return;
      const nameEl = document.getElementById('badge-mgr-name');
      const label = String(nameEl?.value || '').trim().slice(0, 24);
      if (!label) {
        showToast('バッジ名を入力してください');
        nameEl?.focus();
        return;
      }
      const defs = getStatusBadgeDefs();
      const editId = state.badgeManager.editId;
      const dup = defs.find((b) => b.id !== editId && b.label.toLowerCase() === label.toLowerCase());
      if (dup) {
        showToast(`「${label}」はすでに登録されています`);
        nameEl?.focus();
        return;
      }

      if (editId) {
        const target = defs.find((b) => b.id === editId);
        if (target) {
          target.label = label;
          target.icon = state.badgeManager.icon;
          target.color = state.badgeManager.color;
          saveStatusBadges();
          resetBadgeManagerForm();
          renderBadgeManagerFormControls();
          renderBadgeManagerPreview();
          renderBadgeManagerList();
          refreshBadgeDependentUI();
          showToast(`バッジ「${label}」を更新しました`);
        }
      } else {
        const newId = `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
        defs.push({
          id: newId,
          label,
          icon: state.badgeManager.icon,
          color: state.badgeManager.color
        });
        saveStatusBadges();
        resetBadgeManagerForm();
        renderBadgeManagerFormControls();
        renderBadgeManagerPreview();
        renderBadgeManagerList();
        refreshBadgeDependentUI();
        showToast(`新しいバッジ「${label}」を追加しました`);
      }
    });

    document.getElementById('badge-mgr-reset-btn')?.addEventListener('click', () => {
      if (!state.adminMode) return;
      if (!window.confirm('初期バッジ3種（絶滅危惧種・天然記念物・危険種）を初期の名前・色・アイコンに戻しますか？（追加したカスタムバッジは残ります）')) {
        return;
      }
      const defaultIds = new Set(DEFAULT_STATUS_BADGES.map((b) => b.id));
      const customs = getStatusBadgeDefs().filter((b) => !defaultIds.has(b.id));
      TAXONOMY.statusBadges = [...structuredClone(DEFAULT_STATUS_BADGES), ...customs];
      saveStatusBadges();
      resetBadgeManagerForm();
      renderBadgeManagerFormControls();
      renderBadgeManagerPreview();
      renderBadgeManagerList();
      refreshBadgeDependentUI();
      showToast('初期バッジ3種を復元しました');
    });

    document.getElementById('close-badge-assign-btn')?.addEventListener('click', closeBadgeAssignModal);
    document.getElementById('badge-assign-modal')?.addEventListener('click', (e) => {
      if (e.target.id === 'badge-assign-modal') closeBadgeAssignModal();
    });
    document.getElementById('badge-assign-search')?.addEventListener('input', (e) => {
      state.badgeManager.assignSearch = e.target.value || '';
      renderBadgeAssignList();
    });
    document.getElementById('badge-assign-save-btn')?.addEventListener('click', saveBadgeAssignChanges);
  }

  // =========================================================================
  // Map Location Picker Modal (Googleマップ / GPS / 八重山マップから発見地点を特定)
  // =========================================================================
  function parseGoogleMapsOrCoords(rawInput) {
    const str = String(rawInput || '').trim();
    if (!str) return null;

    // 1. Google Maps @lat,lng
    let m = /@(-?\d{1,3}\.\d+),\s*(-?\d{1,3}\.\d+)/.exec(str);
    if (m) return { lat: Number(m[1]), lng: Number(m[2]) };

    // 2. !3dLAT!4dLNG
    m = /!3d(-?\d{1,3}\.\d+)!4d(-?\d{1,3}\.\d+)/.exec(str);
    if (m) return { lat: Number(m[1]), lng: Number(m[2]) };

    // 3. ?q=lat,lng or ll=lat,lng or query=lat,lng
    m = /[?&](?:q|ll|query|center)=(-?\d{1,3}\.\d+)(?:,|%2C)\s*(-?\d{1,3}\.\d+)/i.exec(str);
    if (m) return { lat: Number(m[1]), lng: Number(m[2]) };

    // 4. Plain "lat, lng"
    m = /(-?\d{1,3}\.\d+)\s*[,、\s]\s*(-?\d{1,3}\.\d+)/.exec(str);
    if (m) {
      const lat = Number(m[1]);
      const lng = Number(m[2]);
      if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
        return { lat, lng };
      }
    }
    return null;
  }

  const YAEYAMA_MAP_BOUNDS = { minLat: 23.95, maxLat: 24.65, minLng: 122.85, maxLng: 124.45 };

  function renderFallbackYaeyamaSvgMap(canvasEl) {
    renderGoogleMapsEmbedFallback(canvasEl, [], {
      lat: state.mapPicker.lat,
      lng: state.mapPicker.lng,
      zoom: state.mapPicker.hasPin ? 14 : 11,
      layer: state.mapPicker.layer,
      showPinBar: false
    });
  }

  let leafletLoadPromise = null;
  function ensureLeafletLoaded() {
    if (window.L && typeof window.L.map === 'function') return Promise.resolve(true);
    if (leafletLoadPromise) return leafletLoadPromise;
    leafletLoadPromise = new Promise((resolve) => {
      if (window.location.protocol === 'file:') {
        resolve(false);
        return;
      }
      let settled = false;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        if (!ok) leafletLoadPromise = null;
        resolve(Boolean(ok));
      };

      const loadFromCdn = (cssHref, jsSrc, onFail) => {
        if (!document.querySelector('link[href*="leaflet.css"]')) {
          const css = document.createElement('link');
          css.rel = 'stylesheet';
          css.href = cssHref;
          document.head.appendChild(css);
        }
        const script = document.createElement('script');
        script.src = jsSrc;
        script.async = true;
        script.onload = () => finish(window.L && typeof window.L.map === 'function');
        script.onerror = () => onFail();
        document.head.appendChild(script);
      };

      const existingScript = document.querySelector('script[src*="leaflet"]');
      if (existingScript && existingScript.dataset.loadError !== '1') {
        const start = Date.now();
        const checkReady = () => {
          if (settled) return;
          if (window.L && typeof window.L.map === 'function') {
            finish(true);
            return;
          }
          if (existingScript.dataset.loadError === '1') {
            loadFromCdn(
              'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css',
              'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js',
              () => finish(false)
            );
            return;
          }
          if (Date.now() - start > 2500) {
            finish(false);
            return;
          }
          setTimeout(checkReady, 50);
        };
        existingScript.addEventListener(
          'error',
          () => {
            existingScript.dataset.loadError = '1';
          },
          { once: true }
        );
        checkReady();
        return;
      }

      loadFromCdn(
        'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css',
        'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js',
        () => finish(false)
      );
      setTimeout(() => {
        finish(window.L && typeof window.L.map === 'function');
      }, 2500);
    });
    return leafletLoadPromise;
  }

  function updateMapPickerReadout() {
    const readout = document.getElementById('map-picker-coords-readout');
    const gmapsLink = document.getElementById('map-picker-gmaps-link');
    const { lat, lng, hasPin } = state.mapPicker;
    if (readout) {
      readout.textContent = hasPin
        ? `選択中の座標: 緯度 ${lat.toFixed(5)}, 経度 ${lng.toFixed(5)}`
        : '地図をタップするか、現在地・GoogleマップURLから場所を指定してください';
    }
    if (gmapsLink) {
      gmapsLink.href = hasPin
        ? `https://www.google.com/maps?q=${lat.toFixed(6)},${lng.toFixed(6)}`
        : 'https://www.google.com/maps/@24.340,124.155,11z';
    }
  }

  function setMapPickerPoint(lat, lng, { pan = false } = {}) {
    state.mapPicker.lat = Number(lat);
    state.mapPicker.lng = Number(lng);
    state.mapPicker.hasPin = true;
    updateMapPickerReadout();

    if (state.mapPicker.leafletMap && window.L) {
      if (state.mapPicker.leafletMarker) {
        state.mapPicker.leafletMarker.setLatLng([state.mapPicker.lat, state.mapPicker.lng]);
      } else {
        const pinIcon = createDiscoveryPinDivIcon('選択地点');
        state.mapPicker.leafletMarker = window.L.marker(
          [state.mapPicker.lat, state.mapPicker.lng],
          pinIcon ? { icon: pinIcon } : undefined
        ).addTo(state.mapPicker.leafletMap);
      }
      if (pan) {
        state.mapPicker.leafletMap.setView([state.mapPicker.lat, state.mapPicker.lng], 14);
      }
    } else {
      const canvasEl = document.getElementById('map-picker-canvas');
      if (canvasEl) renderFallbackYaeyamaSvgMap(canvasEl);
    }
  }

  async function initMapPickerVisual() {
    const canvasEl = document.getElementById('map-picker-canvas');
    if (!canvasEl) return;

    if (!window.L || typeof window.L.map !== 'function') {
      if (!state.mapPicker.leafletMap) {
        canvasEl.innerHTML =
          '<div style="display:flex;align-items:center;justify-content:center;height:100%;color:#334155;font-size:0.84rem;font-weight:700;padding:16px;text-align:center;">🗺️ Googleマップを読み込み中...</div>';
      }
      const ok = await ensureLeafletLoaded();
      if (document.getElementById('map-picker-modal')?.classList.contains('hidden')) return;
      if (!ok) {
        renderFallbackYaeyamaSvgMap(canvasEl);
        return;
      }
    }
    if (document.getElementById('map-picker-modal')?.classList.contains('hidden')) return;

    if (!state.mapPicker.leafletMap) {
      canvasEl.innerHTML = '';
      const map = window.L.map(canvasEl).setView([state.mapPicker.lat, state.mapPicker.lng], state.mapPicker.hasPin ? 14 : 10);
      applyLeafletLayer(map, state.mapPicker, state.mapPicker.layer);
      map.on('click', (ev) => {
        setMapPickerPoint(ev.latlng.lat, ev.latlng.lng);
      });
      state.mapPicker.leafletMap = map;
      state.mapPicker.leafletMarker = null;
      if (state.mapPicker.hasPin) {
        const pinIcon = createDiscoveryPinDivIcon('選択地点');
        state.mapPicker.leafletMarker = window.L.marker(
          [state.mapPicker.lat, state.mapPicker.lng],
          pinIcon ? { icon: pinIcon } : undefined
        ).addTo(map);
      }
    } else {
      applyLeafletLayer(state.mapPicker.leafletMap, state.mapPicker, state.mapPicker.layer);
      setTimeout(() => {
        state.mapPicker.leafletMap?.invalidateSize();
      }, 60);
    }
  }

  function openMapPickerModal() {
    const draft = state.commentDraft || {};
    state.mapPicker.hasPin = typeof draft.lat === 'number' && typeof draft.lng === 'number';
    state.mapPicker.lat = state.mapPicker.hasPin ? draft.lat : 24.34;
    state.mapPicker.lng = state.mapPicker.hasPin ? draft.lng : 124.155;
    state.mapPicker.name = draft.locationName || document.getElementById('comment-location-input')?.value || '';

    const nameEl = document.getElementById('map-picker-name-input');
    const pasteEl = document.getElementById('map-picker-paste-input');
    if (nameEl) nameEl.value = state.mapPicker.name;
    if (pasteEl) pasteEl.value = '';
    updateMapPickerReadout();

    document.getElementById('map-picker-modal')?.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    initMapPickerVisual();
  }

  function closeMapPickerModal() {
    document.getElementById('map-picker-modal')?.classList.add('hidden');
    restoreBodyOverflowIfNoModal();
  }

  function bindMapPickerEvents() {
    document.getElementById('close-map-picker-btn')?.addEventListener('click', closeMapPickerModal);
    document.getElementById('map-picker-modal')?.addEventListener('click', (e) => {
      if (e.target.id === 'map-picker-modal') closeMapPickerModal();
    });

    document.getElementById('map-picker-geolocate-btn')?.addEventListener('click', () => {
      if (!navigator.geolocation) {
        showToast('このブラウザでは現在地取得に対応していません');
        return;
      }
      const btn = document.getElementById('map-picker-geolocate-btn');
      if (btn) {
        btn.disabled = true;
        btn.textContent = '📡 取得中...';
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (btn) {
            btn.disabled = false;
            btn.textContent = '📡 現在地を取得';
          }
          setMapPickerPoint(pos.coords.latitude, pos.coords.longitude, { pan: true });
          showToast('現在地を取得しました');
        },
        () => {
          if (btn) {
            btn.disabled = false;
            btn.textContent = '📡 現在地を取得';
          }
          showToast('現在地を取得できませんでした（位置情報の許可を確認してください）');
        },
        { enableHighAccuracy: true, timeout: 10000 }
      );
    });

    const handleParsePaste = () => {
      const val = document.getElementById('map-picker-paste-input')?.value || '';
      const parsed = parseGoogleMapsOrCoords(val);
      if (!parsed) {
        showToast('GoogleマップのURLまたは緯度・経度を読み取れませんでした');
        return;
      }
      setMapPickerPoint(parsed.lat, parsed.lng, { pan: true });
      showToast('Googleマップの座標を読み取りました');
    };
    document.getElementById('map-picker-parse-btn')?.addEventListener('click', handleParsePaste);

    document.getElementById('map-picker-confirm-btn')?.addEventListener('click', () => {
      const nameVal = (document.getElementById('map-picker-name-input')?.value || '').trim();
      const pasteVal = (document.getElementById('map-picker-paste-input')?.value || '').trim();
      if (!state.mapPicker.hasPin && pasteVal) {
        const parsed = parseGoogleMapsOrCoords(pasteVal);
        if (parsed) {
          setMapPickerPoint(parsed.lat, parsed.lng);
        }
      }
      if (!state.mapPicker.hasPin && !nameVal) {
        showToast('地図上の地点をタップするか、地点名を入力してください');
        return;
      }
      state.commentDraft.locationName = nameVal;
      if (state.mapPicker.hasPin) {
        state.commentDraft.lat = Number(state.mapPicker.lat.toFixed(6));
        state.commentDraft.lng = Number(state.mapPicker.lng.toFixed(6));
        state.commentDraft.mapUrl = `https://www.google.com/maps?q=${state.commentDraft.lat},${state.commentDraft.lng}`;
      }
      const locInput = document.getElementById('comment-location-input');
      const chipWrap = document.getElementById('comment-location-chip-wrap');
      if (locInput) locInput.value = state.commentDraft.locationName;
      if (chipWrap) {
        chipWrap.innerHTML =
          typeof state.commentDraft.lat === 'number' && typeof state.commentDraft.lng === 'number'
            ? `<span class="comment-location-chip"><span>📍 ${state.commentDraft.lat.toFixed(4)}, ${state.commentDraft.lng.toFixed(4)}</span><button type="button" id="comment-clear-coords-btn" title="地点座標をクリア" aria-label="地点座標をクリア">✕</button></span>`
            : '';
        chipWrap.querySelector('#comment-clear-coords-btn')?.addEventListener('click', () => {
          state.commentDraft.lat = null;
          state.commentDraft.lng = null;
          state.commentDraft.mapUrl = '';
          chipWrap.innerHTML = '';
        });
      }
      closeMapPickerModal();
      showToast('発見地点をセットしました');
    });

    document.getElementById('discovery-map-toggle-btn')?.addEventListener('click', () => {
      state.discoveryMap.collapsed = !state.discoveryMap.collapsed;
      const bodyEl = document.getElementById('discovery-map-body');
      const btn = document.getElementById('discovery-map-toggle-btn');
      if (bodyEl) bodyEl.classList.toggle('is-collapsed', state.discoveryMap.collapsed);
      if (btn) {
        btn.textContent = state.discoveryMap.collapsed ? '▼ 地図を開く' : '▲ たたむ';
        btn.setAttribute('aria-expanded', String(!state.discoveryMap.collapsed));
      }
      if (!state.discoveryMap.collapsed) {
        renderDiscoveryMap();
        setTimeout(() => state.discoveryMap.leafletMap?.invalidateSize(), 60);
      }
    });

    document.querySelectorAll('[data-map-layer]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const layer = btn.dataset.mapLayer === 'satellite' ? 'satellite' : 'standard';
        state.discoveryMap.layer = layer;
        document.querySelectorAll('[data-map-layer]').forEach((b) => {
          const isAct = b.dataset.mapLayer === layer;
          b.classList.toggle('active', isAct);
          b.setAttribute('aria-pressed', String(isAct));
        });
        if (state.discoveryMap.leafletMap) {
          applyLeafletLayer(state.discoveryMap.leafletMap, state.discoveryMap, layer);
        } else {
          renderDiscoveryMap();
        }
      });
    });

    document.querySelectorAll('[data-picker-layer]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const layer = btn.dataset.pickerLayer === 'satellite' ? 'satellite' : 'standard';
        state.mapPicker.layer = layer;
        document.querySelectorAll('[data-picker-layer]').forEach((b) => {
          const isAct = b.dataset.pickerLayer === layer;
          b.classList.toggle('active', isAct);
          b.setAttribute('aria-pressed', String(isAct));
        });
        if (state.mapPicker.leafletMap) {
          applyLeafletLayer(state.mapPicker.leafletMap, state.mapPicker, layer);
        } else {
          const canvasEl = document.getElementById('map-picker-canvas');
          if (canvasEl) renderFallbackYaeyamaSvgMap(canvasEl);
        }
      });
    });
  }

  function renderForeignFlagSvg(flagKey = 'world') {
    const k = String(flagKey || 'world').toLowerCase();
    const wrap = (inner) => `<svg class="foreign-flag-svg" viewBox="0 0 28 20" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${inner}</svg>`;
    switch (k) {
      case 'us':
        return wrap('<rect width="28" height="20" fill="#ffffff"/><rect y="0" width="28" height="2.2" fill="#dc2626"/><rect y="4.4" width="28" height="2.2" fill="#dc2626"/><rect y="8.8" width="28" height="2.2" fill="#dc2626"/><rect y="13.2" width="28" height="2.2" fill="#dc2626"/><rect y="17.6" width="28" height="2.4" fill="#dc2626"/><rect width="12.5" height="11" fill="#1d4ed8"/><circle cx="3" cy="2.8" r="0.8" fill="#fff"/><circle cx="6.2" cy="2.8" r="0.8" fill="#fff"/><circle cx="9.4" cy="2.8" r="0.8" fill="#fff"/><circle cx="4.6" cy="5.5" r="0.8" fill="#fff"/><circle cx="7.8" cy="5.5" r="0.8" fill="#fff"/><circle cx="3" cy="8.2" r="0.8" fill="#fff"/><circle cx="6.2" cy="8.2" r="0.8" fill="#fff"/><circle cx="9.4" cy="8.2" r="0.8" fill="#fff"/>');
      case 'gb':
        return wrap('<rect width="28" height="20" fill="#1e3a8a"/><path d="M0 0L28 20M28 0L0 20" stroke="#ffffff" stroke-width="3.6"/><path d="M0 0L28 20M28 0L0 20" stroke="#dc2626" stroke-width="1.8"/><path d="M14 0V20M0 10H28" stroke="#ffffff" stroke-width="5.2"/><path d="M14 0V20M0 10H28" stroke="#dc2626" stroke-width="3"/>');
      case 'au':
        return wrap('<rect width="28" height="20" fill="#1e3a8a"/><rect width="13" height="10" fill="#1e3a8a"/><path d="M0 0L13 10M13 0L0 10" stroke="#fff" stroke-width="2"/><path d="M6.5 0V10M0 5H13" stroke="#fff" stroke-width="3"/><path d="M6.5 0V10M0 5H13" stroke="#dc2626" stroke-width="1.6"/><circle cx="21" cy="6" r="1.4" fill="#fff"/><circle cx="23.5" cy="11" r="1.2" fill="#fff"/><circle cx="19" cy="14" r="1.4" fill="#fff"/><circle cx="6.5" cy="15" r="1.8" fill="#fff"/>');
      case 'fr':
        return wrap('<rect width="9.34" height="20" x="0" fill="#1d4ed8"/><rect width="9.34" height="20" x="9.33" fill="#ffffff"/><rect width="9.34" height="20" x="18.66" fill="#dc2626"/>');
      case 'it':
        return wrap('<rect width="9.34" height="20" x="0" fill="#16a34a"/><rect width="9.34" height="20" x="9.33" fill="#ffffff"/><rect width="9.34" height="20" x="18.66" fill="#dc2626"/>');
      case 'de':
        return wrap('<rect width="28" height="6.67" y="0" fill="#111827"/><rect width="28" height="6.67" y="6.67" fill="#dc2626"/><rect width="28" height="6.67" y="13.33" fill="#facc15"/>');
      case 'ru':
        return wrap('<rect width="28" height="6.67" y="0" fill="#ffffff"/><rect width="28" height="6.67" y="6.67" fill="#2563eb"/><rect width="28" height="6.67" y="13.33" fill="#dc2626"/>');
      case 'cn':
        return wrap('<rect width="28" height="20" fill="#dc2626"/><polygon points="5.5,3 6.4,5.7 9.2,5.7 6.9,7.3 7.8,10 5.5,8.4 3.2,10 4.1,7.3 1.8,5.7 4.6,5.7" fill="#facc15"/><circle cx="11.2" cy="3.2" r="0.9" fill="#facc15"/><circle cx="12.8" cy="5.4" r="0.9" fill="#facc15"/><circle cx="12.6" cy="8.1" r="0.9" fill="#facc15"/><circle cx="10.8" cy="10" r="0.9" fill="#facc15"/>');
      case 'tw':
        return wrap('<rect width="28" height="20" fill="#dc2626"/><rect width="14" height="10" fill="#1e3a8a"/><circle cx="7" cy="5" r="2.8" fill="#ffffff"/>');
      case 'kr':
        return wrap('<rect width="28" height="20" fill="#ffffff"/><path d="M14 5.5a4.5 4.5 0 0 1 0 9a2.25 2.25 0 0 1 0-4.5a2.25 2.25 0 0 0 0-4.5z" fill="#dc2626"/><path d="M14 14.5a4.5 4.5 0 0 1 0-9a2.25 2.25 0 0 0 0 4.5a2.25 2.25 0 0 1 0 4.5z" fill="#2563eb"/><path d="M4.5 5L7.5 2.5M5.5 6.2L8.5 3.7M20.5 2.5L23.5 5M19.5 3.7L22.5 6.2M4.5 15L7.5 17.5M5.5 13.8L8.5 16.3M20.5 17.5L23.5 15M19.5 16.3L22.5 13.8" stroke="#111827" stroke-width="1.3"/>');
      case 'pt':
        return wrap('<rect width="11" height="20" x="0" fill="#15803d"/><rect width="17" height="20" x="11" fill="#dc2626"/><circle cx="11" cy="10" r="3.6" fill="#facc15" stroke="#b91c1c" stroke-width="0.9"/>');
      case 'br':
        return wrap('<rect width="28" height="20" fill="#16a34a"/><polygon points="14,2.5 25,10 14,17.5 3,10" fill="#facc15"/><circle cx="14" cy="10" r="3.8" fill="#1e3a8a"/>');
      case 'es':
        return wrap('<rect width="28" height="5" y="0" fill="#dc2626"/><rect width="28" height="10" y="5" fill="#facc15"/><rect width="28" height="5" y="15" fill="#dc2626"/><rect x="6" y="7" width="3" height="5" rx="1" fill="#b91c1c"/>');
      case 'jp':
        return wrap('<rect width="28" height="20" fill="#ffffff"/><circle cx="14" cy="10" r="5.5" fill="#dc2626"/>');
      case 'th':
        return wrap('<rect width="28" height="3.3" y="0" fill="#dc2626"/><rect width="28" height="3.3" y="3.3" fill="#ffffff"/><rect width="28" height="6.8" y="6.6" fill="#1e3a8a"/><rect width="28" height="3.3" y="13.4" fill="#ffffff"/><rect width="28" height="3.3" y="16.7" fill="#dc2626"/>');
      case 'id':
        return wrap('<rect width="28" height="10" y="0" fill="#dc2626"/><rect width="28" height="10" y="10" fill="#ffffff"/>');
      case 'vn':
        return wrap('<rect width="28" height="20" fill="#dc2626"/><polygon points="14,4.2 15.6,8.8 20.5,8.8 16.5,11.6 18,16.2 14,13.4 10,16.2 11.5,11.6 7.5,8.8 12.4,8.8" fill="#facc15"/>');
      case 'nl':
        return wrap('<rect width="28" height="6.67" y="0" fill="#dc2626"/><rect width="28" height="6.67" y="6.67" fill="#ffffff"/><rect width="28" height="6.67" y="13.33" fill="#1d4ed8"/>');
      default:
        return wrap('<rect width="28" height="20" fill="#e0f2fe"/><circle cx="14" cy="10" r="6.5" fill="none" stroke="#0284c7" stroke-width="1.4"/><ellipse cx="14" cy="10" rx="3" ry="6.5" fill="none" stroke="#0284c7" stroke-width="1.2"/><line x1="7.5" y1="10" x2="20.5" y2="10" stroke="#0284c7" stroke-width="1.2"/>');
    }
  }

  let activeForeignPopupItem = null;
  function openForeignNamePopup(item, flagKey = 'world') {
    if (!item) return;
    activeForeignPopupItem = item;
    const modal = document.getElementById('foreign-name-popup');
    const flagEl = document.getElementById('foreign-popup-flag');
    const langEl = document.getElementById('foreign-popup-lang');
    const wordEl = document.getElementById('foreign-popup-word');
    if (flagEl) flagEl.innerHTML = renderForeignFlagSvg(flagKey);
    if (langEl) langEl.textContent = `${item.language || ''}${item.country ? `（${item.country}）` : ''}`;
    if (wordEl) wordEl.textContent = item.name || '';
    modal?.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  function closeForeignNamePopup() {
    document.getElementById('foreign-name-popup')?.classList.add('hidden');
    restoreBodyOverflowIfNoModal();
  }

  const avatarCropState = {
    img: null,
    zoom: 1,
    offsetX: 0,
    offsetY: 0,
    dragging: false,
    lastX: 0,
    lastY: 0
  };

  function drawAvatarCropCanvas() {
    const canvas = document.getElementById('avatar-crop-canvas');
    if (!canvas || !avatarCropState.img) return;
    const ctx = canvas.getContext('2d');
    const size = canvas.width;
    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, size, size);

    const img = avatarCropState.img;
    const baseScale = Math.max(size / img.width, size / img.height);
    const scale = baseScale * avatarCropState.zoom;
    const drawW = img.width * scale;
    const drawH = img.height * scale;
    const x = (size - drawW) / 2 + avatarCropState.offsetX;
    const y = (size - drawH) / 2 + avatarCropState.offsetY;
    ctx.drawImage(img, x, y, drawW, drawH);
  }

  function openAvatarCropModal(imgSrc) {
    if (!imgSrc) return;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      avatarCropState.img = img;
      avatarCropState.zoom = 1;
      avatarCropState.offsetX = 0;
      avatarCropState.offsetY = 0;
      const zoomEl = document.getElementById('avatar-crop-zoom');
      if (zoomEl) zoomEl.value = '1';
      drawAvatarCropCanvas();
      document.getElementById('avatar-crop-modal')?.classList.remove('hidden');
      document.body.style.overflow = 'hidden';
    };
    img.onerror = () => showToast('画像の読み込みに失敗しました');
    img.src = imgSrc;
  }

  function closeAvatarCropModal() {
    document.getElementById('avatar-crop-modal')?.classList.add('hidden');
    restoreBodyOverflowIfNoModal();
  }

  function bindAvatarCropAndForeignPopupEvents() {
    // Foreign name popup
    document.getElementById('close-foreign-popup-btn')?.addEventListener('click', closeForeignNamePopup);
    document.getElementById('foreign-name-popup')?.addEventListener('click', (e) => {
      if (e.target.id === 'foreign-name-popup') closeForeignNamePopup();
    });
    document.getElementById('foreign-popup-replay-btn')?.addEventListener('click', async () => {
      const item = activeForeignPopupItem;
      if (!item || !item.name) return;
      if (state.settings.ttsEngine === 'off') {
        showToast('音声再生がオフになっています（設定から変更できます）');
        return;
      }
      try {
        const langCode = item.langCode || SERVICES.inferLangCode(item.language, item.country);
        const result = await SERVICES.speak(item.name, langCode, state.settings);
        if (result.fallback && result.fallbackReason) {
          showToast(result.fallbackReason);
        }
      } catch (err) {
        showToast(`音声再生できませんでした: ${err.message}`);
      }
    });

    // Avatar circular crop modal
    document.getElementById('close-avatar-crop-btn')?.addEventListener('click', closeAvatarCropModal);
    document.getElementById('avatar-crop-modal')?.addEventListener('click', (e) => {
      if (e.target.id === 'avatar-crop-modal') closeAvatarCropModal();
    });
    document.getElementById('avatar-crop-zoom')?.addEventListener('input', (e) => {
      avatarCropState.zoom = Math.max(1, Math.min(3, Number(e.target.value) || 1));
      drawAvatarCropCanvas();
    });
    document.getElementById('avatar-crop-reset-btn')?.addEventListener('click', () => {
      avatarCropState.zoom = 1;
      avatarCropState.offsetX = 0;
      avatarCropState.offsetY = 0;
      const zoomEl = document.getElementById('avatar-crop-zoom');
      if (zoomEl) zoomEl.value = '1';
      drawAvatarCropCanvas();
    });

    const stage = document.querySelector('.avatar-crop-stage-wrap');
    if (stage) {
      stage.addEventListener('pointerdown', (e) => {
        avatarCropState.dragging = true;
        avatarCropState.lastX = e.clientX;
        avatarCropState.lastY = e.clientY;
        try {
          stage.setPointerCapture(e.pointerId);
        } catch {}
      });
      stage.addEventListener('pointermove', (e) => {
        if (!avatarCropState.dragging) return;
        avatarCropState.offsetX += e.clientX - avatarCropState.lastX;
        avatarCropState.offsetY += e.clientY - avatarCropState.lastY;
        avatarCropState.lastX = e.clientX;
        avatarCropState.lastY = e.clientY;
        drawAvatarCropCanvas();
      });
      const stopDrag = () => {
        avatarCropState.dragging = false;
      };
      stage.addEventListener('pointerup', stopDrag);
      stage.addEventListener('pointercancel', stopDrag);
    }

    document.getElementById('avatar-crop-confirm-btn')?.addEventListener('click', () => {
      if (!avatarCropState.img) return;
      const outSize = 256;
      const previewSize = 240;
      const outCanvas = document.createElement('canvas');
      outCanvas.width = outSize;
      outCanvas.height = outSize;
      const octx = outCanvas.getContext('2d');
      octx.beginPath();
      octx.arc(outSize / 2, outSize / 2, outSize / 2, 0, Math.PI * 2);
      octx.closePath();
      octx.clip();

      const img = avatarCropState.img;
      const baseScale = Math.max(previewSize / img.width, previewSize / img.height);
      const scale = baseScale * avatarCropState.zoom * (outSize / previewSize);
      const drawW = img.width * scale;
      const drawH = img.height * scale;
      const ratio = outSize / previewSize;
      const x = (outSize - drawW) / 2 + avatarCropState.offsetX * ratio;
      const y = (outSize - drawH) / 2 + avatarCropState.offsetY * ratio;
      octx.drawImage(img, x, y, drawW, drawH);

      const croppedDataUrl = outCanvas.toDataURL('image/png');
      state.myPage.draftAvatar = croppedDataUrl;
      const prevEl = document.getElementById('mypage-edit-avatar-preview');
      const fbEl = document.getElementById('mypage-edit-avatar-fallback');
      const recropBtn = document.getElementById('mypage-avatar-recrop-btn');
      if (prevEl && fbEl) {
        prevEl.src = croppedDataUrl;
        prevEl.classList.remove('hidden');
        fbEl.classList.add('hidden');
      }
      if (recropBtn) recropBtn.classList.remove('hidden');
      closeAvatarCropModal();
      showToast('丸形で切り抜きました（「保存」でプロフィールに反映されます）');
    });
  }

  function init() {
    loadState();
    loadCachedLikesOnBoot();
    loadSavedUserSession();
    syncKindSelectOptions();
    renderVersionBadges();
    applyTheme(state.theme);
    applyFontSize(state.fontSize);
    applyLanguage(state.lang, { persist: false });
    applyGridCols(loadSavedGridCols(), { persist: false });
    applyAdminModeUI();
    applyUserAuthUI();
    bindLockEvents();
    bindSettingsEvents();
    bindCommonCatManagerEvents();
    bindAssignSpeciesEvents();
    bindBulkEnrichEvents();
    bindCategoryThumbEvents();
    bindBulkEditEvents();
    bindImageLightboxEvents();
    bindUserAuthAndFavoritesEvents();
    bindBadgeManagerEvents();
    bindMapPickerEvents();
    bindAvatarCropAndForeignPopupEvents();
    bindNotebookEvents();
    bindMainEvents();
    initGridPinchZoom();

    // ブラウザの自動入力で検索欄にURL等が入らないよう起動時に確実にクリア
    const bootSearchInput = document.getElementById('search-input');
    const clearStaleAutofill = () => {
      if (bootSearchInput && state.filters.search === '' && document.activeElement !== bootSearchInput && bootSearchInput.value !== '') {
        bootSearchInput.value = '';
        document.getElementById('search-clear')?.classList.add('hidden');
      }
    };
    if (bootSearchInput) {
      bootSearchInput.value = '';
      setTimeout(clearStaleAutofill, 150);
      setTimeout(clearStaleAutofill, 600);
    }

    renderAll();
    syncSearchSidebarLayout();
    initPWA();
    hideLockScreen();
    restoreUserSessionOnBoot();
    loadNotebookForCurrentUser();
    refreshLikesSummaryOnBoot();

    // 開発者端末（設定JSON読込済み）はDB同期、探検者およびJSON未読込の新規端末は公開カタログを表示
    if (state.adminMode && state.settings.supabaseUrl && state.settings.supabaseAnonKey) {
      syncFromSupabaseOnBoot();
    } else if (!state.adminMode) {
      setSyncStatus('公開図鑑（探検モード）', 'idle');
      loadPublicCatalogIfAvailable();
    } else {
      setSyncStatus('開発者モード（ローカル保存）', 'idle');
      if (state.species.length === 0) {
        loadPublicCatalogIfAvailable();
      }
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
