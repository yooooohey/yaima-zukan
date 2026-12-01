// Supabase Edge Function: tts (Google Cloud Text-to-Speech Proxy)
// APIキーをクライアントに露出せず、外国語名の音声合成(MP3 base64)を返却する
//
// Secrets required:
//   GOOGLE_CLOUD_TTS_API_KEY=...

import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }

  try {
    const { text, languageCode = 'en-US', speakingRate = 1.0 } = await req.json();
    if (!text || typeof text !== 'string') {
      return new Response(JSON.stringify({ error: 'text is required' }), {
        status: 400,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
      });
    }

    const apiKey = Deno.env.get('GOOGLE_CLOUD_TTS_API_KEY');
    if (!apiKey) {
      return new Response(JSON.stringify({ error: 'GOOGLE_CLOUD_TTS_API_KEY が設定されていません' }), {
        status: 500,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
      });
    }

    const ttsRes = await fetch(
      `https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          input: { text },
          voice: { languageCode },
          audioConfig: {
            audioEncoding: 'MP3',
            speakingRate: Number(speakingRate) || 1.0
          }
        })
      }
    );

    if (!ttsRes.ok) {
      const detail = await ttsRes.text();
      return new Response(JSON.stringify({ error: `Google Cloud TTS Error: ${ttsRes.status}`, detail }), {
        status: 502,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
      });
    }

    const data = await ttsRes.json();
    return new Response(JSON.stringify({ audioContent: data.audioContent }), {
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
