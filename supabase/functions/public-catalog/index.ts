// Supabase Edge Function: public-catalog (Read-Only Public Species Catalog API)
// 閲覧者モード端末から秘密鍵・Anon Key を一切持たずに最新の公開図鑑データを取得するための
// 読み取り専用（GET のみ）エンドポイント。
//
// Supabase が自動的に注入する SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY をサーバー側のみで使用します。
// POST / PUT / PATCH / DELETE などの書き込み系メソッドはすべて 405 で拒否します。

import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, OPTIONS'
};

const PAGE_SIZE = 1000;
const MAX_PAGES = 20;

interface RawMediaRow {
  id: string;
  media_type?: string;
  url?: string;
  caption?: string;
  is_thumbnail?: boolean;
  storage_provider?: string;
  provider_file_id?: string;
  sort_order?: number;
}

interface RawCommentRow {
  id: string;
  author?: string;
  spot?: string;
  body?: string;
  created_at?: string;
}

interface RawSpeciesRow {
  slug: string;
  name: string;
  reading?: string;
  local_name?: string;
  realm: string;
  category: string;
  common_category?: string;
  habitat_places?: string[];
  marine_zone?: string | null;
  size?: string;
  tax_kingdom?: string;
  tax_phylum?: string;
  tax_class?: string;
  tax_order?: string;
  tax_family?: string;
  tax_genus?: string;
  scientific_name?: string;
  foreign_names?: unknown[];
  basic_info?: string;
  etymology?: string;
  habitat?: string;
  ecology?: string;
  caution?: string;
  status_flags?: string[];
  rarity?: number;
  tags?: string[];
  species_media?: RawMediaRow[];
  species_comments?: RawCommentRow[];
}

function mapSpeciesRow(r: RawSpeciesRow) {
  const media = (r.species_media || [])
    .slice()
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
    .map((m) => ({
      id: m.id,
      type: m.media_type === 'video' ? 'video' : 'image',
      src: m.url || '',
      caption: m.caption || '',
      isThumbnail: Boolean(m.is_thumbnail),
      storageProvider: m.storage_provider || 'google_drive',
      providerFileId: m.provider_file_id || ''
    }))
    .filter((m) => Boolean(m.src));

  const comments = (r.species_comments || [])
    .slice()
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
    .map((c: Record<string, unknown>) => {
      const rawSpot = String(c.spot || '').trim();
      const spotMatch = rawSpot.match(/@(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
      const spotLoc = rawSpot.replace(/@-?\d+(?:\.\d+)?\s*,\s*(-?\d+(?:\.\d+)?)/g, '').trim();
      const lat = typeof c.lat === 'number' ? c.lat : (spotMatch ? Number(spotMatch[1]) : null);
      const lng = typeof c.lng === 'number' ? c.lng : (spotMatch ? Number(spotMatch[2]) : null);
      return {
        id: c.id,
        author: c.author || '探検家',
        spot: spotLoc,
        locationName: String(c.location_name || spotLoc || ''),
        lat: typeof lat === 'number' && Number.isFinite(lat) ? lat : null,
        lng: typeof lng === 'number' && Number.isFinite(lng) ? lng : null,
        mapUrl: String(c.map_url || (typeof lat === 'number' && typeof lng === 'number' ? `https://www.google.com/maps?q=${lat},${lng}` : '')),
        media: Array.isArray(c.media) ? c.media : [],
        createdAt: c.created_at ? String(c.created_at).slice(0, 16).replace('T', ' ') : '',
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
    updatedAt: (r as Record<string, unknown>).updated_at || ''
  };
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }
  if (req.method !== 'GET') {
    return new Response(JSON.stringify({ error: 'Method Not Allowed (read-only endpoint)' }), {
      status: 405,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
    });
  }

  try {
    const supabaseUrl = (Deno.env.get('SUPABASE_URL') || '').replace(/\/+$/, '');
    const apiKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || Deno.env.get('SUPABASE_ANON_KEY') || '';
    if (!supabaseUrl || !apiKey) {
      return new Response(JSON.stringify({ error: 'Supabase environment variables are not configured' }), {
        status: 500,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
      });
    }

    // app_settings（種類・生息場所・形・サムネイル設定）も並列取得（未作成でもエラーにしない）
    const settingsPromise = fetch(`${supabaseUrl}/rest/v1/app_settings?select=key,value`, {
      headers: {
        apikey: apiKey,
        Authorization: `Bearer ${apiKey}`
      }
    })
      .then(async (res) => {
        if (!res.ok) return {};
        const rows = (await res.json()) as Array<{ key?: string; value?: unknown }>;
        if (!Array.isArray(rows)) return {};
        const map: Record<string, unknown> = {};
        rows.forEach((row) => {
          if (row?.key && row.value !== undefined) {
            map[row.key] = row.value;
          }
        });
        return map;
      })
      .catch(() => ({} as Record<string, unknown>));

    const allRows: RawSpeciesRow[] = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const from = page * PAGE_SIZE;
      const to = from + PAGE_SIZE - 1;
      const res = await fetch(
        `${supabaseUrl}/rest/v1/species?select=*,species_media(*),species_comments(*)&order=updated_at.desc`,
        {
          headers: {
            apikey: apiKey,
            Authorization: `Bearer ${apiKey}`,
            Range: `${from}-${to}`,
            'Range-Unit': 'items'
          }
        }
      );

      if (res.status === 416) break; // Range Not Satisfiable = no more rows
      if (!res.ok) {
        const detail = await res.text();
        return new Response(JSON.stringify({ error: `DB fetch failed: ${res.status}`, detail }), {
          status: 502,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
        });
      }

      const chunk = (await res.json()) as RawSpeciesRow[];
      if (!Array.isArray(chunk) || chunk.length === 0) break;
      allRows.push(...chunk);
      if (chunk.length < PAGE_SIZE) break;
    }

    const settingsMap = await settingsPromise;
    const species = allRows.map(mapSpeciesRow);

    return new Response(
      JSON.stringify({
        publicCatalog: true,
        source: 'supabase-edge-readonly',
        fetchedAt: new Date().toISOString(),
        count: species.length,
        commonCategories: settingsMap.common_categories || null,
        categoryThumbnails: settingsMap.category_thumbnails || null,
        species
      }),
      {
        status: 200,
        headers: {
          ...CORS_HEADERS,
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=15, stale-while-revalidate=60'
        }
      }
    );
  } catch (err) {
    return new Response(JSON.stringify({ error: String((err as Error)?.message || err) }), {
      status: 500,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
    });
  }
});
