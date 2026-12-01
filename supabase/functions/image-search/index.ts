// Supabase Edge Function: image-search
// Google Custom Search JSON API (searchType=image) を使って画像候補を取得する
// 未設定時は Wikimedia Commons API にフォールバック
//
// Secrets (Google イメージ検索):
//   GOOGLE_CSE_API_KEY=...   (Custom Search API キー)
//   GOOGLE_CSE_CX=...        (Programmable Search Engine ID・画像検索ON)

import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

async function searchGoogleImages(query: string, apiKey: string, cx: string) {
  const url =
    `https://www.googleapis.com/customsearch/v1?key=${encodeURIComponent(apiKey)}` +
    `&cx=${encodeURIComponent(cx)}&q=${encodeURIComponent(query)}&searchType=image&num=8&safe=active&hl=ja`;

  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Google Custom Search HTTP ${res.status}`);
  }
  const data = await res.json();
  const items = (data.items || []).map((it: any) => ({
    title: it.title || query,
    imageUrl: it.link,
    thumbnailUrl: it.image?.thumbnailLink || it.link,
    contextLink: it.image?.contextLink || '',
    source: it.displayLink || 'Google Images'
  }));
  return { provider: 'google_cse', items };
}

async function searchWikimediaImages(query: string) {
  const url =
    `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6` +
    `&gsrsearch=${encodeURIComponent(query)}&gsrlimit=8&prop=imageinfo&iiprop=url|mime|extmetadata` +
    `&iiurlwidth=640&format=json&origin=*`;

  const res = await fetch(url);
  if (!res.ok) throw new Error(`Wikimedia HTTP ${res.status}`);
  const data = await res.json();
  const pages = Object.values(data?.query?.pages || {}) as any[];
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
  return { provider: 'wikimedia', items };
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }

  try {
    const { query } = await req.json();
    const q = String(query || '').trim();
    if (!q) {
      return new Response(JSON.stringify({ error: 'query is required' }), {
        status: 400,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
      });
    }

    const apiKey = Deno.env.get('GOOGLE_CSE_API_KEY');
    const cx = Deno.env.get('GOOGLE_CSE_CX');

    if (apiKey && cx) {
      const result = await searchGoogleImages(q, apiKey, cx);
      return new Response(JSON.stringify(result), {
        status: 200,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
      });
    }

    const fallback = await searchWikimediaImages(q);
    return new Response(JSON.stringify(fallback), {
      status: 200,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
    });
  }
});
