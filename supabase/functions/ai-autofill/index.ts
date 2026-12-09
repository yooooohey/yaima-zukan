// Supabase Edge Function: ai-autofill
// 1. テキスト入力 ({ name }): 生き物名から信頼できるソースに基づく項目のみJSON返却
// 2. 撮影画像入力 ({ imageBase64, mimeType }): Gemini Vision で写真から八重山の生き物を判定しJSON返却
// 不明な項目は絶対に推測せず空文字 "" / 空配列 [] を返す
//
// Secrets required:
//   GEMINI_API_KEY=...

import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

const SCHEMA_INSTRUCTION = `【厳格なルール】
1. 信頼できる生物学・分類学・公的図鑑ソース（WoRMS、GBIF、FishBase、環境省レッドリスト、国立科学博物館、沖縄美ら海水族館等）で確認できる事実のみを回答してください。
2. 推測・創作・うろ覚えの補完は絶対に行わないでください。
3. 信頼できる根拠がない、または不明な項目は必ず空文字 ""（配列は []、marineZoneは陸生または不明なら ""）にしてください。
4. 対象が実在する生物と特定できない場合は、verified: false とし、すべての情報フィールドを空文字・空配列にしてください。

以下のJSONのみを返してください（Markdownコードブロック不要）:
{
  "verified": true または false,
  "name": "標準和名（特定できない場合は空文字）",
  "sourceNote": "参照した分類学的根拠の簡潔な説明（不明時は空文字）",
  "reading": "ひらがな読み",
  "localName": "沖縄・八重山方言名や別名（不明時は空文字）",
  "realm": "marine" または "terrestrial" または "",
  "category": "魚類|哺乳類|爬虫類|甲殻類|軟体動物|棘皮動物|刺胞動物|海藻・海草|動物|植物|昆虫|鳥 のいずれか、不明時は空文字",
  "commonCategory": "分かりやすい分類・体の形が似ている仲間（海の生き物: アジ/エイ/カサゴ/グルクン/サメ/タイ/ハタ/ベラ/マグロ/イカ/シャコガイ/タコ/イセエビ/エビ/カニ/ヤドカリ/ウニ/クジラ/クラゲ/ナマコ/ホヤ等、動物: ネコ・ケモノの仲間/コウモリの仲間/トカゲ・ヤモリの仲間/ヘビの仲間/カメの仲間/カエル・イモリの仲間/カニ・ヤドカリの仲間（陸・川）/クモ・サソリ・ムカデの仲間等、昆虫: チョウの仲間/ガの仲間/トンボの仲間/カブトムシ・クワガタの仲間/コガネムシ・カミキリ・甲虫の仲間/バッタ・コオロギ・カマキリの仲間/セミ・カメムシの仲間/ハチ・アリの仲間/水生昆虫の仲間等、植物: マングローブ・海辺の植物/亜熱帯の森の木・高木/低木・花木（花が目立つ木）/草花・野草/ランの仲間/つる植物/シダ・コケの仲間/ヤシ・タケ・ススキの仲間/食用・薬草・果樹/キノコ・菌類等、鳥: ワシ・タカ・フクロウ（猛禽類）/サギ・ツル・水辺の大きな鳥/シギ・チドリ（干潟・砂浜の鳥）/カモ・カモメ・アジサシ（海・湖の鳥）/カワセミ・アカショウビンの仲間/ハト・クイナの仲間/カラス・ムクドリ・ヒヨドリ（中型の鳥）/スズメ・メジロ・ウグイス（小鳥）/ツバメ・アマツバメの仲間等。不明時は空文字）",
  "size": "標準的なサイズ",
  "taxonomy": {
    "kingdom": "界（例: 動物界）",
    "phylum": "門",
    "class": "綱",
    "order": "目",
    "family": "科",
    "genus": "属"
  },
  "scientificName": "学名（ラテン語二名法）",
  "foreignNames": [
    { "country": "国名", "language": "言語名（英語・フランス語・イタリア語・ドイツ語・ロシア語・中国語・韓国語・ポルトガル語）", "langCode": "BCP-47言語コード(en-US, fr-FR, it-IT, de-DE, ru-RU, zh-CN, ko-KR, pt-PT)", "name": "外国語名" }
  ],
  "basicInfo": "基本情報",
  "etymology": "命名由来",
  "habitat": "八重山諸島を中心とした生息域",
  "ecology": "生態（食性・行動・繁殖など）",
  "caution": "保護状況・危険生物の注意点（該当なし・不明時は空文字）",
  "tags": ["関連タグ"]
}`;

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }

  try {
    const body = await req.json();
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    const imageBase64 = typeof body?.imageBase64 === 'string' ? body.imageBase64.trim() : '';
    const mimeType = typeof body?.mimeType === 'string' ? body.mimeType.trim() : 'image/jpeg';

    if (!name && !imageBase64) {
      return new Response(JSON.stringify({ error: 'name または imageBase64 を指定してください' }), {
        status: 400,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
      });
    }

    const apiKey = Deno.env.get('GEMINI_API_KEY');
    if (!apiKey) {
      return new Response(JSON.stringify({ error: 'GEMINI_API_KEY が設定されていません' }), {
        status: 500,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
      });
    }

    const parts: any[] = [];
    if (imageBase64) {
      parts.push({
        inline_data: {
          mime_type: mimeType,
          data: imageBase64
        }
      });
      parts.push({
        text: `あなたは沖縄県八重山諸島の自然科学・生物学に精通した図鑑編集者です。
添付された写真に写っている生き物を識別し、和名（name）および詳細項目を出力してください。
写真が不鮮明または生物を確実に特定できない場合は無理に推測せず verified: false としてください。
${name ? `補助ヒント: ${name}\n` : ''}\n${SCHEMA_INSTRUCTION}`
      });
    } else {
      parts.push({
        text: `あなたは沖縄県八重山諸島の自然科学・生物学に精通した図鑑編集者です。
対象生物名: 「${name}」\n\n${SCHEMA_INSTRUCTION}`
      });
    }

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json'
        }
      })
    });

    if (!res.ok) {
      const errText = await res.text();
      return new Response(JSON.stringify({ error: `Gemini API Error: ${res.status}`, detail: errText }), {
        status: 502,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
      });
    }

    const payload = await res.json();
    const rawText = payload?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
    const parsed = JSON.parse(rawText);

    return new Response(JSON.stringify(parsed), {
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
