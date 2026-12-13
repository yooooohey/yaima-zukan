/**
 * 八重山生き物図鑑 v0.2 — 分類マスタ・6段階生物学的グループ・初期データ・AI検証済みリファレンス
 * バージョン管理: 0.1刻み (0.1 → 0.2 → 0.3 ...)
 */

window.YAEYAMA_CONFIG = {
  appName: '八重山生き物図鑑',
  version: '8.9',
  fixedPassword: '8800', // 変更不可・端末の初回起動時のみ要求
  developerEmails: ['yooooohey@gmail.com'],
  defaultTheme: 'light',
  defaultFontSize: 'medium',
  defaultTtsEngine: 'google-cloud-tts',
  defaultMediaProvider: 'google_drive',
  defaultDriveFolderId: '',
  storagePrefix: 'yaeyama_zukan_v1_'
};

window.YAEYAMA_SPECIES_STATUS_PRESETS = {
  // 国の特別天然記念物・国の天然記念物（種指定・群落指定代表植物）・沖縄県指定・与那国町指定天然記念物
  monument: [
    'イリオモテヤマネコ',
    'カンムリワシ',
    'ヤエヤマセマルハコガメ',
    'セマルハコガメ',
    'キシノウエトカゲ',
    'オカヤドカリ',
    'ムラサキオカヤドカリ',
    'ナキオカヤドカリ',
    'キンバト',
    'リュウキュウキンバト',
    'カラスバト',
    'ジュゴン',
    'ヨナグニサン',
    'コノハチョウ',
    'ヨナグニウマ',
    'ヤエヤマヤシ',
    'ニッパヤシ',
    'サキシマスオウノキ',
    'ヤンバルクイナ',
    'ノグチゲラ',
    'リュウキュウヤマガメ',
    'アサヒナキマダラセセリ',
    'フタオチョウ',
    'アマミヤマシギ'
  ],
  // 環境省レッドリスト・沖縄県レッドデータブック・IUCN 絶滅危惧種
  endangered: [
    'イリオモテヤマネコ',
    'ヤエヤマオオコウモリ',
    'カグラコウモリ',
    'ヤエヤマコキクガシラコウモリ',
    'ヤエヤマセマルハコガメ',
    'セマルハコガメ',
    'ヤエヤマイシガメ',
    'キシノウエトカゲ',
    'サキシマカナヘビ',
    'イワサキセダカヘビ',
    'イワサキワモンベニヘビ',
    'オオハナサキガエル',
    'コガタハナサキガエル',
    'ヤエヤマハラブチガエル',
    'アイフィンガーガエル',
    'アオウミガメ',
    'アカウミガメ',
    'タイマイ',
    'ジュゴン',
    'カンムリワシ',
    'キンバト',
    'リュウキュウキンバト',
    'ムラサキサギ',
    'ズグロミゾゴイ',
    'チュウダイズアカアオバト',
    'サシバ',
    'ベニアジサシ',
    'エリグロアジサシ',
    'シロチドリ',
    'セイタカシギ',
    'リュウキュウサンコウチョウ',
    'ツルクイナ',
    'ヤシガニ',
    'ヨナグニサン',
    'ヤエヤママルバネクワガタ',
    'チャイロマルバネクワガタ',
    'イリオモテミナミヤンマ',
    'イリオモテボタル',
    'ツダナナフシ',
    'イワサキコノハチョウ',
    'マサキウラナミジャノメ',
    'ヤエヤマサナエ',
    'ヤエヤマヤシ',
    'ニッパヤシ',
    'イリオモテラン',
    'ナゴラン',
    'ヤエヤマシタン',
    'ツルラン',
    'ジンベエザメ',
    'ナンヨウマンタ',
    'メガネモチノウオ',
    'タマカイ',
    'アカシュモクザメ',
    'ヒラシュモクザメ',
    'トンガリサカタザメ',
    'シノノメサカタザメ',
    'トラフザメ',
    'オグロメジロザメ',
    'オオジャコ',
    'ヒメジャコ',
    'ヒレジャコ',
    'シラナミガイ',
    'アオサンゴ',
    'クシハダミドリイシ',
    'クシハダミドリイシ（テーブルサンゴ）',
    'イバラタツ'
  ],
  // 八重山諸島の主な有毒・危険生物（刺毒・咬傷・シガテラ毒・毒蛇・毒植物・毒きのこ）
  dangerous: [
    'サキシマハブ',
    'イワサキワモンベニヘビ',
    'ハブクラゲ',
    'カツオノエボシ',
    'ヒョウモンダコ',
    'オニヒトデ',
    'ガンガゼ',
    'オニダルマオコゼ',
    'ハナミノカサゴ',
    'ネッタイミノカサゴ',
    'ミズヒキミノカサゴ',
    'キミオコゼ',
    'オニカサゴ',
    'ウルマカサゴ',
    'サツマカサゴ',
    'ネッタイフサカサゴ',
    'コクチフサカサゴ',
    'ゴンズイ',
    'ミナミゴンズイ',
    'アイゴ',
    'ヒメアイゴ',
    'ヒフキアイゴ',
    'ゴマアイゴ',
    'アミアイゴ',
    'ハナアイゴ',
    'サンゴアイゴ',
    'シモフリアイゴ',
    'マジリアイゴ',
    'アンボイナ',
    'タガヤサンミナシ',
    'ニシキミナシ',
    'ナンヨウクロミナシ',
    'アジロガイ',
    'アナサンゴモドキ',
    'イタアナサンゴモドキ',
    'ゴマモンガラ',
    'キヘリモンガラ',
    'ドクウツボ',
    'オニカマス',
    'ダツ',
    'ハマダツ',
    'テンジクダツ',
    'バラハタ',
    'バラフエダイ',
    'イッテンフエダイ',
    'オオメジロザメ',
    'イタチザメ',
    'マダラエイ',
    'マダラトビエイ',
    'イバラエイ',
    'オグロオトメエイ',
    'ヤッコエイ',
    'クワズイモ',
    'ミフクラギ',
    'オオシロカラカサタケ',
    'ドクベニタケ',
    'ミナミシビレタケ'
  ]
};

window.YAEYAMA_TAXONOMY = {
  statusBadges: [
    { id: 'endangered', label: '絶滅危惧種', icon: 'shield', color: 'red' },
    { id: 'monument', label: '天然記念物', icon: 'crown', color: 'gold' },
    { id: 'dangerous', label: '危険種', icon: 'warning', color: 'orange' }
  ],
  rarityLevels: [
    { level: 1, label: 'よく見かける', stars: '★☆☆☆☆' },
    { level: 2, label: '見かけやすい', stars: '★★☆☆☆' },
    { level: 3, label: 'やや珍しい', stars: '★★★☆☆' },
    { level: 4, label: '珍しい', stars: '★★★★☆' },
    { level: 5, label: '超レア', stars: '★★★★★' }
  ],
  realms: [
    { id: 'all', label: 'すべて' },
    { id: 'marine', label: '水生生物' },
    { id: 'terrestrial', label: '陸生生物' }
  ],
  kinds: [
    { id: 'marine', label: '水生生物', icon: '水生生物' },
    { id: '昆虫', label: '昆虫', icon: '昆虫' },
    { id: '植物', label: '植物', icon: '植物' },
    { id: '動物', label: '動物', icon: '動物' },
    { id: '鳥', label: '鳥', icon: '鳥' }
  ],
  habitatPlaces: [
    { id: 'サンゴ礁', label: 'サンゴ礁', hint: 'リーフ・礁池・サンゴ群落など' },
    { id: '砂地', label: '砂地', hint: '海底の砂地・砂礫底など' },
    { id: '岩礁', label: '岩礁', hint: '岩場・オーバーハング・タイドプールなど' },
    { id: '外洋・ドロップオフ', label: '外洋・ドロップオフ', hint: '潮通しの良い水路・礁外縁・深場など' },
    { id: '藻場', label: '藻場', hint: '海草藻場・海藻帯など' },
    { id: '干潟・河口', label: '干潟・河口', hint: '泥干潟・汽水域・河口など' },
    { id: 'マングローブ', label: 'マングローブ', hint: 'マングローブ林・後背湿地など' },
    { id: '川・沢', label: '川・沢', hint: '河川・渓流・沢沿いなど' },
    { id: '湿地・水辺', label: '湿地・水辺', hint: '淡水湿地・池・水田・水辺など' },
    { id: '砂浜・海岸', label: '砂浜・海岸', hint: '砂浜・磯・内湾の浅瀬など' },
    { id: '海岸林', label: '海岸林', hint: 'アダン林・防風林・林縁など' },
    { id: '森・林', label: '森・林', hint: '亜熱帯照葉樹林・山林・林床など' },
    { id: '草地・農地', label: '草地・農地', hint: '草原・牧草地・畑・農耕地など' },
    { id: '市街地・公園', label: '市街地・公園', hint: '集落・庭・公園など' }
  ],
  marineCategories: [
    { id: '海綿動物', label: '海綿動物', hint: 'カイメンの仲間' },
    { id: '刺胞動物', label: '刺胞動物', hint: 'クラゲ・ウミトサカ・イソギンチャク・イシサンゴなど' },
    { id: '扁形動物', label: '扁形動物', hint: 'ヒラムシの仲間' },
    { id: '環形動物', label: '環形動物', hint: 'ケヤリムシ・カンザシゴカイの仲間' },
    { id: '節足動物', label: '節足動物', hint: 'エビ・シャコ・ヤドカリ・カニの仲間' },
    { id: '軟体動物', label: '軟体動物', hint: '二枚貝・巻貝・ウミウシ・イカ・タコなど' },
    { id: '触手動物', label: '触手動物', hint: 'コケムシの仲間' },
    { id: '棘皮動物', label: '棘皮動物', hint: 'ウミシダ・ヒトデ・ウニ・ナマコなど' },
    { id: '原索動物', label: '原索動物', hint: 'ホヤの仲間' },
    { id: '魚類', label: '魚類', hint: 'サメ・エイ・スズメダイ・ハタ・ベラ・ハゼなど' },
    { id: '爬虫類', label: '爬虫類', hint: 'ウミガメ・ウミヘビなど' },
    { id: '哺乳類', label: '哺乳類', hint: 'クジラ・イルカ・ジュゴンなど' },
    { id: '海藻・海草', label: '海藻・海草', hint: 'ウミブドウ・スガモなど' },
    { id: 'その他', label: 'その他', hint: 'その他の水生生物' }
  ],
  marineCommonCategories: [
    // 海綿動物
    ...[
      'カイメン'
    ].map((name) => ({ id: name, label: name, group: '海綿動物', parentCategory: '海綿動物', hint: '海綿動物' })),
    // 刺胞動物
    ...[
      'クラゲ',
      'ウミヒドラ',
      'ウミトサカ',
      'ヤギ、イソバナ',
      'イソギンチャク',
      'イシサンゴ'
    ].map((name) => ({ id: name, label: name, group: '刺胞動物', parentCategory: '刺胞動物', hint: '刺胞動物' })),
    // 扁形動物
    ...[
      'ヒラムシ'
    ].map((name) => ({ id: name, label: name, group: '扁形動物', parentCategory: '扁形動物', hint: '扁形動物' })),
    // 環形動物
    ...[
      'ケヤリムシ・カンザシゴカイ'
    ].map((name) => ({ id: name, label: name, group: '環形動物', parentCategory: '環形動物', hint: '環形動物' })),
    // 節足動物
    ...[
      'エビ・シャコ',
      'ヤドカリ',
      'カニ'
    ].map((name) => ({ id: name, label: name, group: '節足動物', parentCategory: '節足動物', hint: '節足動物' })),
    // 軟体動物
    ...[
      '二枚貝・巻貝',
      'ウミウシ',
      'イカ・タコ'
    ].map((name) => ({ id: name, label: name, group: '軟体動物', parentCategory: '軟体動物', hint: '軟体動物' })),
    // 触手動物
    ...[
      'コケムシ'
    ].map((name) => ({ id: name, label: name, group: '触手動物', parentCategory: '触手動物', hint: '触手動物' })),
    // 棘皮動物
    ...[
      'ウミシダ',
      'ヒトデ',
      'ウニ',
      'ナマコ'
    ].map((name) => ({ id: name, label: name, group: '棘皮動物', parentCategory: '棘皮動物', hint: '棘皮動物' })),
    // 原索動物
    ...[
      'ホヤ'
    ].map((name) => ({ id: name, label: name, group: '原索動物', parentCategory: '原索動物', hint: '原索動物' })),
    // 魚類
    ...[
      'サメ・エイ',
      'ウツボ',
      'エソ',
      'イザリウオ・ウバウオ',
      'イットウダイ・アカマツカサ・マトウダイ',
      'ウミテング・ヨウジウオ',
      'カサゴ',
      'ハタ',
      'メギス・タナバタウオ・キントキダイ',
      'テンジクダイ',
      'タカベ・キス・キツネアマダイ',
      'アジ・ブリ',
      'フエダイ・タカサゴ・イサキ・クマササハナムロ・イットウダイ・フエフキダイ',
      'ヒメジ',
      'キンメダイ・ハタンポ・イスズミ',
      'ツバメウオ',
      'チョウチョウウオ',
      'キンチャクダイ',
      'タカノハダイ・イシダイ・ウマヅラハギ',
      'スズメダイ',
      'ゴンベ・タカノハダイ',
      'ベラ',
      'ブダイ',
      'ヘビギンポ・トラギス・ミシマオコゼ',
      'ギンポ・テグリ',
      'ハゼ',
      'アイゴ',
      'ハギ',
      'カマス・サバ・コバンザメ・カレイ',
      'モンガラカワハギ・カワハギ',
      'フグ'
    ].map((name) => ({ id: name, label: name, group: '魚類', parentCategory: '魚類', hint: '魚類' })),
    // 爬虫類（既存維持）
    { id: 'ウミガメ', label: 'ウミガメ', group: '爬虫類', parentCategory: '爬虫類', hint: '爬虫類' },
    { id: 'ウミヘビ', label: 'ウミヘビ', group: '爬虫類', parentCategory: '爬虫類', hint: '爬虫類' },
    // 哺乳類（既存維持）
    { id: 'クジラ', label: 'クジラ', group: '哺乳類', parentCategory: '哺乳類', hint: '哺乳類' },
    // 海藻・海草（既存維持）
    { id: '海藻・海草', label: '海藻・海草', group: '海藻・海草', parentCategory: '海藻・海草', hint: '海藻・海草' },
    // その他
    { id: 'その他', label: 'その他', group: 'その他', parentCategory: 'その他', hint: 'その他' }
  ],
  marineZones: [
    { id: 'プランクトン', label: 'プランクトン（浮遊生物）', short: 'プランクトン', desc: '流れに任せて漂う（クラゲ、微生物など）' },
    { id: 'ネクトン', label: 'ネクトン（遊泳生物）', short: 'ネクトン', desc: '自力で泳ぎ回る（魚、イルカ、イカ、ウミガメなど）' },
    { id: 'ベントス', label: 'ベントス（底生生物）', short: 'ベントス', desc: '海底や岩にくっついて住む（サンゴ、貝、カニ、ウニなど）' }
  ],
  terrestrialCategories: [
    { id: '昆虫', label: '昆虫', hint: 'チョウ・トンボ・クワガタ・ホタルなど' },
    { id: '植物', label: '植物', hint: 'サガリバナ・マングローブ・ランなど' },
    { id: '動物', label: '動物', hint: 'ヤマネコ・コウモリ・トカゲ・カメなど' },
    { id: '鳥', label: '鳥', hint: 'カンムリワシ・アカショウビンなど' }
  ],
  terrestrialCommonCategories: {
    動物: [
      { id: 'ネコ・ケモノ', label: 'ネコ・ケモノ', hint: 'ヤマネコ・イノシシ・シカ・ネズミなど' },
      { id: 'コウモリ', label: 'コウモリ', hint: 'ヤエヤマオオコウモリ・コキクガシラコウモリなど' },
      { id: 'トカゲ・ヤモリ', label: 'トカゲ・ヤモリ', hint: 'キシノウエトカゲ・キノボリトカゲ・ヤモリなど' },
      { id: 'ヘビ', label: 'ヘビ', hint: 'サキシマハブ・サキシママダラ・ヒメハブなど' },
      { id: 'カメ', label: 'カメ', hint: 'セマルハコガメ・ヤエヤマイシガメなど' },
      { id: 'カエル・イモリ', label: 'カエル・イモリ', hint: 'アイフィンガーガエル・ヤエヤマアオガエル・イモリなど' },
      { id: 'カニ・ヤドカリ（陸・川）', label: 'カニ・ヤドカリ（陸・川）', hint: 'ヤシガニ・オカガニ・オカヤドカリなど' },
      { id: 'クモ・サソリ・ムカデ', label: 'クモ・サソリ・ムカデ', hint: 'オオジョロウグモ・ヤエヤマサソリ・ムカデなど' },
      { id: 'カタツムリ・その他の小動物', label: 'カタツムリ・その他の小動物', hint: 'マイマイ・ナメクジ・ミミズなど' }
    ],
    昆虫: [
      { id: 'チョウ', label: 'チョウ', hint: 'オオゴマダラ・ツマベニチョウ・アゲハなど' },
      { id: 'ガ', label: 'ガ', hint: 'ヨナグニサン・スズメガ・ヤママユなど' },
      { id: 'トンボ', label: 'トンボ', hint: 'ヤンマ・ハグロトンボ・イトトンボなど' },
      { id: 'カブトムシ・クワガタ', label: 'カブトムシ・クワガタ', hint: 'ヤエヤママルバネクワガタ・サキシマヒラタなど' },
      { id: 'コガネムシ・カミキリ・甲虫', label: 'コガネムシ・カミキリ・甲虫', hint: 'ホタル・タマムシ・カミキリ・テントウムシなど' },
      { id: 'バッタ・コオロギ・カマキリ', label: 'バッタ・コオロギ・カマキリ', hint: 'バッタ・キリギリス・ナナフシ・カマキリなど' },
      { id: 'セミ・カメムシ', label: 'セミ・カメムシ', hint: 'イワサキクサゼミ・クマゼミ・カメムシなど' },
      { id: 'ハチ・アリ', label: 'ハチ・アリ', hint: 'スズメバチ・ミツバチ・アシナガバチ・アリなど' },
      { id: 'ハエ・アブ・カ', label: 'ハエ・アブ・カ', hint: 'ハナアブ・ムシヒキアブ・カなど' },
      { id: '水生昆虫', label: '水生昆虫', hint: 'ゲンゴロウ・タガメ・アメンボなど' },
      { id: 'その他の昆虫', label: 'その他の昆虫', hint: 'カゲロウ・シミ・その他の虫' }
    ],
    植物: [
      { id: 'マングローブ・海辺の植物', label: 'マングローブ・海辺の植物', hint: 'ヒルギ類・サガリバナ・アダン・モンパノキなど' },
      { id: '亜熱帯の森の木・高木', label: '亜熱帯の森の木・高木', hint: 'ガジュマル・サキシマスオウノキ・デイゴなど' },
      { id: '低木・花木（花が目立つ木）', label: '低木・花木（花が目立つ木）', hint: 'ハイビスカス・ブーゲンビリア・サンダンカなど' },
      { id: '草花・野草', label: '草花・野草', hint: '月桃・テッポウユリ・道端の草花など' },
      { id: 'ラン', label: 'ラン', hint: 'ナリヤラン・ツルラン・着生ランなど' },
      { id: 'つる植物', label: 'つる植物', hint: 'モダマ・イルカンダ・カズラ類など' },
      { id: 'シダ・コケ', label: 'シダ・コケ', hint: 'ヒカゲヘゴ・オオタニワタリ・コケ類など' },
      { id: 'ヤシ・タケ・ススキ', label: 'ヤシ・タケ・ススキ', hint: 'ヤエヤマヤシ・クロツグ・リュウキュウチクなど' },
      { id: '水辺・湿地の植物', label: '水辺・湿地の植物', hint: 'スイレン・アシ・水草など' },
      { id: '食用・薬草・果樹', label: '食用・薬草・果樹', hint: 'シークヮーサー・パパイヤ・長命草など' },
      { id: 'キノコ・菌類', label: 'キノコ・菌類', hint: 'ヤコウタケ・森のキノコなど' },
      { id: '外来植物・その他の植物', label: '外来植物・その他の植物', hint: '帰化植物・その他の植物' }
    ],
    鳥: [
      { id: 'ワシ・タカ・フクロウ（猛禽類）', label: 'ワシ・タカ・フクロウ（猛禽類）', hint: 'カンムリワシ・サシバ・コノハズクなど' },
      { id: 'サギ・ツル・水辺の大きな鳥', label: 'サギ・ツル・水辺の大きな鳥', hint: 'クロサギ・アマサギ・ムラサキサギ・ズグロミゾゴイなど' },
      { id: 'シギ・チドリ（干潟・砂浜の鳥）', label: 'シギ・チドリ（干潟・砂浜の鳥）', hint: 'シロチドリ・キアシシギ・イソシギなど' },
      { id: 'カモ・カモメ・アジサシ（海・湖の鳥）', label: 'カモ・カモメ・アジサシ（海・湖の鳥）', hint: 'エリグロアジサシ・ベニアジサシ・カモ類など' },
      { id: 'カワセミ・アカショウビン', label: 'カワセミ・アカショウビン', hint: 'リュウキュウアカショウビン・カワセミなど' },
      { id: 'ハト・クイナ', label: 'ハト・クイナ', hint: 'キンバト・カラスバト・シロハラクイナなど' },
      { id: 'カラス・ムクドリ・ヒヨドリ（中型の鳥）', label: 'カラス・ムクドリ・ヒヨドリ（中型の鳥）', hint: 'オサハシブトガラス・ヒヨドリ・シロガシラなど' },
      { id: 'スズメ・メジロ・ウグイス（小鳥）', label: 'スズメ・メジロ・ウグイス（小鳥）', hint: 'リュウキュウメジロ・サンコウチョウ・セッカなど' },
      { id: 'ツバメ・アマツバメ', label: 'ツバメ・アマツバメ', hint: 'リュウキュウツバメ・アマツバメなど' },
      { id: '渡り鳥・旅鳥・迷鳥', label: '渡り鳥・旅鳥・迷鳥', hint: '季節の渡り鳥・珍しい迷鳥など' },
      { id: 'その他の鳥', label: 'その他の鳥', hint: '上記以外の鳥類' }
    ]
  },
  bioRanks: [
    { key: 'kingdom', label: '界' },
    { key: 'phylum', label: '門' },
    { key: 'class', label: '綱' },
    { key: 'order', label: '目' },
    { key: 'family', label: '科' },
    { key: 'genus', label: '属' }
  ],
  islands: [
    '石垣島', '西表島', '竹富島', '黒島', '小浜島',
    '波照間島', '与那国島', '鳩間島', '石西礁湖', 'その他'
  ]
};

window.YAEYAMA_INITIAL_SPECIES = [
  {
    id: 'nanyou-manta',
    name: 'ナンヨウマンタ',
    reading: 'なんようまんた',
    localName: 'カマンタ（沖縄方言）',
    realm: 'marine',
    category: '魚類',
    commonCategory: 'サメ・エイ',
    marineZone: 'ネクトン',
    size: '体盤幅 3.0〜4.5m（最大約5.5m）、体重 1〜1.5トン',
    taxonomy: {
      kingdom: '動物界',
      phylum: '脊索動物門',
      class: '軟骨魚綱',
      order: 'トビエイ目',
      family: 'トビエイ科',
      genus: 'オニイトマキエイ属'
    },
    scientificName: 'Mobula alfredi',
    foreignNames: [
      { country: 'アメリカ・イギリス', language: '英語', langCode: 'en-US', name: 'Reef Manta Ray' },
      { country: '台湾・中国', language: '中国語', langCode: 'zh-TW', name: '阿氏前口蝠鱝' },
      { country: '韓国', language: '韓国語', langCode: 'ko-KR', name: '암초만타가오리' },
      { country: 'フランス', language: 'フランス語', langCode: 'fr-FR', name: 'Raie manta de récif' }
    ],
    basicInfo: '八重山諸島・石垣島を代表する世界最大級のエイの仲間。2009年までオニイトマキエイと同種とされていたが、沿岸のサンゴ礁域に定住する別種として独立した。腹部の黒い斑点模様は人間の指紋のように個体ごとに異なり、個体識別に使われる。',
    etymology: '「マンタ（Manta）」はスペイン語で「毛布・マント」を意味し、大きな胸びれを広げて泳ぐ姿に由来する。種小名 alfredi は19世紀に標本採集を支援したエジンバラ公アルフレッド王子への献名。',
    habitat: '石垣島・川平石崎（マンタスクランブル）、黒島周辺、西表島・ヨナラ水道など、潮通しのよいサンゴ礁外縁・水深5〜40m域。',
    ecology: '大きな口を開けて泳ぎながら、鰓耙（さいは）で動物プランクトンを濾し取って食べる濾過摂食者。石垣島ではホンソメワケベラなどの掃除魚に寄生虫を取ってもらう「クリーニングステーション」へ定期的に現れる。卵胎生で、約1年の妊娠期間を経て1尾の子を産む。',
    caution: 'IUCNレッドリスト危急種（VU）。ダイビング時は進行方向を塞がず、触れないことが観察マナー。',
    media: [
      {
        id: 'm-manta-1',
        type: 'image',
        src: './assets/images/manta_ray.jpg',
        caption: '石垣島・川平周辺の澄んだサンゴ礁上を悠々と滑空するナンヨウマンタ',
        isThumbnail: true,
        storageProvider: 'google_drive'
      }
    ],
    tags: ['石垣島', '川平湾', '黒島', 'エイ', 'ダイビング', '絶滅危惧種'],
    comments: [
      {
        id: 'c-manta-1',
        author: '川平ガイド',
        spot: '石垣島',
        createdAt: '2026-10-18 14:20',
        text: '秋口は北風になる前の川平石崎で3〜5枚同時にホバリングしているのをよく見かけます。お腹の模様で見分けるのが楽しいです。'
      }
    ]
  },
  {
    id: 'kakure-kumanomi',
    name: 'カクレクマノミ',
    reading: 'かくれくまのみ',
    localName: 'クマノミ',
    realm: 'marine',
    category: '魚類',
    commonCategory: 'スズメダイ',
    marineZone: 'ネクトン',
    size: '全長 7〜11cm',
    taxonomy: {
      kingdom: '動物界',
      phylum: '脊索動物門',
      class: '条鰭綱',
      order: 'スズキ目',
      family: 'スズメダイ科',
      genus: 'クマノミ属'
    },
    scientificName: 'Amphiprion ocellaris',
    foreignNames: [
      { country: 'アメリカ・イギリス', language: '英語', langCode: 'en-US', name: 'Ocellaris Clownfish' },
      { country: '台湾・中国', language: '中国語', langCode: 'zh-TW', name: '眼斑雙鋸魚' },
      { country: '韓国', language: '韓国語', langCode: 'ko-KR', name: '흰동가리' },
      { country: 'ドイツ', language: 'ドイツ語', langCode: 'de-DE', name: 'Falscher Clownfisch' }
    ],
    basicInfo: '鮮やかなオレンジ色の体に3本の白い横帯と細い黒縁をもつ、八重山のサンゴ礁で最も親しまれている熱帯魚。強い刺胞毒をもつハタゴイソギンチャクやセンジュイソギンチャクと共生し、外敵から身を守る。',
    etymology: '和名の「カクレ」はイソギンチャクの触手の間に隠れる習性、「クマノミ」は歌舞伎の隈取りに似た模様と「実（魚）」に由来するとされる。属名 Amphiprion はギリシャ語で「両側にノコギリ（鰓蓋の鋸歯）」の意。',
    habitat: '石西礁湖をはじめ石垣島・竹富島・西表島・小浜島などの浅いサンゴ礁・礁池（水深1〜15m）。',
    ecology: '1つのイソギンチャクに複数の個体で家族群をつくる。最も大きい個体がメス、2番目がオス、それ以外は未成熟個体となり、メスがいなくなるとオスが性転換してメスになる「雄性先熟」の習性をもつ。',
    caution: '',
    media: [
      {
        id: 'm-clown-1',
        type: 'image',
        src: './assets/images/clownfish.jpg',
        caption: 'ハタゴイソギンチャクの触手から顔を出すカクレクマノミ',
        isThumbnail: true,
        storageProvider: 'google_drive'
      }
    ],
    tags: ['石西礁湖', 'シュノーケリング', '熱帯魚', '共生', 'サンゴ礁'],
    comments: []
  },
  {
    id: 'minami-handou-iruka',
    name: 'ミナミハンドウイルカ',
    reading: 'みなみはんどういるか',
    localName: 'ピトゥ（八重山・沖縄方言でイルカ類）',
    realm: 'marine',
    category: '哺乳類',
    commonCategory: 'クジラ',
    marineZone: 'ネクトン',
    size: '体長 2.0〜2.6m、体重 150〜230kg',
    taxonomy: {
      kingdom: '動物界',
      phylum: '脊索動物門',
      class: '哺乳綱',
      order: '鯨偶蹄目',
      family: 'マイルカ科',
      genus: 'ハンドウイルカ属'
    },
    scientificName: 'Tursiops aduncus',
    foreignNames: [
      { country: 'アメリカ・イギリス', language: '英語', langCode: 'en-US', name: 'Indo-Pacific Bottlenose Dolphin' },
      { country: '台湾・中国', language: '中国語', langCode: 'zh-TW', name: '印太瓶鼻海豚' },
      { country: '韓国', language: '韓国語', langCode: 'ko-KR', name: '남방큰돌고래' },
      { country: 'オーストラリア', language: '英語', langCode: 'en-AU', name: 'Coastal Bottlenose Dolphin' }
    ],
    basicInfo: '一般的なハンドウイルカよりやや小柄で吻（くちばし）が長く、成体になると腹部に灰色の斑点が現れるのが特徴の沿岸性イルカ。八重山諸島周辺の暖かいサンゴ礁外洋や海峡を群れで回遊する。',
    etymology: '「ハンドウ」は沖縄・南西諸島での呼び名「ハントウ」や、水瓶（半胴）に似た頭部の丸みに由来する諸説がある。種小名 aduncus はラテン語で「鉤状に曲がった（背びれ・吻の形状）」を意味する。',
    habitat: '石垣島・西表島・黒島・与那国島周辺の沿岸域およびサンゴ礁外縁のチャネル（水路）。',
    ecology: '高い社会性をもち、数頭〜数十頭の群れで協力して魚類や頭足類（イカ・タコ）を追い込んで捕食する。エコロケーション（反響定位）を使って水中の地形や獲物を正確に把握し、個体固有の「シグネチャーホイッスル（名前のような鳴き声）」で仲間と交信する。',
    caution: '',
    media: [
      {
        id: 'm-dolphin-1',
        type: 'image',
        src: './assets/images/dolphin.jpg',
        caption: '八重山の青い海を滑るように泳ぐミナミハンドウイルカ',
        isThumbnail: true,
        storageProvider: 'google_drive'
      }
    ],
    tags: ['石垣島', '西表島', 'イルカ', '回遊', '外洋'],
    comments: []
  },
  {
    id: 'ao-umigame',
    name: 'アオウミガメ',
    reading: 'あおうみがめ',
    localName: 'カーミー（八重山方言）',
    realm: 'marine',
    category: '爬虫類',
    commonCategory: 'ウミガメ',
    marineZone: 'ネクトン',
    size: '甲長 80〜110cm、体重 100〜180kg',
    taxonomy: {
      kingdom: '動物界',
      phylum: '脊索動物門',
      class: '爬虫綱',
      order: 'カメ目',
      family: 'ウミガメ科',
      genus: 'アオウミガメ属'
    },
    scientificName: 'Chelonia mydas',
    foreignNames: [
      { country: 'アメリカ・イギリス', language: '英語', langCode: 'en-US', name: 'Green Sea Turtle' },
      { country: '台湾・中国', language: '中国語', langCode: 'zh-TW', name: '綠蠵龜' },
      { country: '韓国', language: '韓国語', langCode: 'ko-KR', name: '푸른바다거북' },
      { country: 'スペイン', language: 'スペイン語', langCode: 'es-ES', name: 'Tortuga verde' }
    ],
    basicInfo: '八重山諸島の海草藻場やサンゴ礁で非常に観察頻度が高い大型ウミガメ。甲羅は茶褐色〜オリーブ色で、頭部の前額板が1対（2枚）である点でタイマイと見分けられる。',
    etymology: '外見が青いわけではなく、主食である海草・海藻に含まれる色素によって体内の脂肪が緑色（日本語の古称で「青」）を帯びることに由来する。英名 Green Sea Turtle も同じ由来。',
    habitat: '黒島、竹富島、波照間島、石垣島・米原や名蔵湾、西表島の藻場およびサンゴ礁域。夏季には島の砂浜へ産卵に上陸する。',
    ecology: '幼体期は雑食だが、成長すると主にリュウキュウスガモなどの海草や海藻を食べる草食性へと変化する。1回の呼吸で数十分〜数時間潜水でき、夜間にサンゴの棚の下で眠る姿も見られる。絶滅危惧種に指定され、黒島研究所などで長期保護調査が行われている。',
    caution: 'IUCNレッドリスト絶滅危惧種（EN）。産卵期の夜間に浜辺でライトを当てないよう注意が必要。',
    media: [
      {
        id: 'm-turtle-1',
        type: 'image',
        src: './assets/images/sea_turtle.jpg',
        caption: 'サンゴ礁の上をゆったりと泳ぐアオウミガメ',
        isThumbnail: true,
        storageProvider: 'google_drive'
      }
    ],
    tags: ['黒島', '竹富島', '波照間島', 'ウミガメ', 'シュノーケリング', '絶滅危惧種'],
    comments: [
      {
        id: 'c-turtle-1',
        author: '八重山ウォッチャー',
        spot: '黒島',
        createdAt: '2026-11-03 10:05',
        text: '満潮時の浅瀬の藻場で食事中の個体に出会えました。驚かせないように距離を保つとずっと隣を泳いでくれます。'
      }
    ]
  },
  {
    id: 'otohime-ebi',
    name: 'オトヒメエビ',
    reading: 'おとひめえび',
    localName: 'サンゴ礁の掃除エビ',
    realm: 'marine',
    category: '節足動物',
    commonCategory: 'エビ・シャコ',
    marineZone: 'ベントス',
    size: '体長 5〜7cm（触角を含めると約15cm）',
    taxonomy: {
      kingdom: '動物界',
      phylum: '節足動物門',
      class: '軟甲綱',
      order: '十脚目',
      family: 'オトヒメエビ科',
      genus: 'オトヒメエビ属'
    },
    scientificName: 'Stenopus hispidus',
    foreignNames: [
      { country: 'アメリカ・イギリス', language: '英語', langCode: 'en-US', name: 'Banded Coral Shrimp' },
      { country: '台湾・中国', language: '中国語', langCode: 'zh-TW', name: '美人蝦' },
      { country: '韓国', language: '韓国語', langCode: 'ko-KR', name: '산호줄무늬새우' },
      { country: 'ドイツ', language: 'ドイツ語', langCode: 'de-DE', name: 'Gebänderte Scherengarnele' }
    ],
    basicInfo: '白地に鮮やかな赤の横縞模様と、体長の2倍以上ある純白の長い触角をもつ美しいサンゴ礁の甲殻類。第3胸脚がひときわ長く発達し、立派なハサミを備えている。',
    etymology: '紅白の華やかな色彩と長くたなびく白い触角が、竜宮城の「乙姫様」の羽衣を思わせることから命名された。英名 Barber-pole Shrimp は理容店の赤白サインポールに由来。',
    habitat: '石垣島・西表島・石西礁湖のサンゴ礁の岩陰、オーバーハング、亀裂の奥（水深2〜30m）。',
    ecology: '雌雄のペアで同じ岩穴に長く暮らす強い一夫一婦制で知られる。長い白い触角を左右に振ってウツボやハタなどの大型魚に合図を送り、近づいてきた魚の体表や口内の寄生虫を食べる「クリーナー（掃除屋）」として共生関係を築く。',
    caution: '',
    media: [
      {
        id: 'm-shrimp-1',
        type: 'image',
        src: './assets/images/banded_shrimp.jpg',
        caption: '長い白い触角を広げて岩陰で待機するオトヒメエビ',
        isThumbnail: true,
        storageProvider: 'google_drive'
      }
    ],
    tags: ['石西礁湖', 'サンゴ礁', 'エビ', '共生', 'マクロ撮影'],
    comments: []
  },
  {
    id: 'ao-umiushi',
    name: 'アオウミウシ',
    reading: 'あおうみうし',
    localName: '海の宝石',
    realm: 'marine',
    category: '軟体動物',
    commonCategory: 'ウミウシ',
    marineZone: 'ベントス',
    size: '体長 2〜4cm',
    taxonomy: {
      kingdom: '動物界',
      phylum: '軟体動物門',
      class: '腹足綱',
      order: '裸鰓目',
      family: 'イロウミウシ科',
      genus: 'アオウミウシ属'
    },
    scientificName: 'Hypselodoris festiva',
    foreignNames: [
      { country: 'アメリカ・イギリス', language: '英語', langCode: 'en-US', name: 'Festive Sea Slug' },
      { country: '台湾・中国', language: '中国語', langCode: 'zh-TW', name: '節慶高海蛞蝓' },
      { country: '韓国', language: '韓国語', langCode: 'ko-KR', name: '파랑갯민숭달팽이' },
      { country: 'フランス', language: 'フランス語', langCode: 'fr-FR', name: 'Nudibranche festif' }
    ],
    basicInfo: '鮮やかなコバルトブルーの体に黄色の縁取りや縦線、朱色の触角と二次鰓をもつ巻貝の仲間（貝殻は退化している）。マクロ派ダイバーや磯観察で絶大な人気を誇る軟体動物。',
    etymology: '「ウミウシ」は頭部の2本の触角が牛の角に見えることに由来する。種小名 festiva はラテン語で「お祭りの・華やかな」を意味し、その鮮やかな体色を表現している。',
    habitat: '八重山諸島各地のサンゴ礁の岩礁域、転石の下、タイドプール（潮だまり）から水深20m前後。',
    ecology: 'カイメン（海綿動物）を主な餌とし、餌に含まれる毒成分を体内に取り込んで外敵から身を守る。目立つ鮮やかな体色は「食べると毒がある」ことを示す警戒色。雌雄同体で、個体同士が出会うと互いに精子を交換して帯状の卵塊を岩に産み付ける。',
    caution: '',
    media: [
      {
        id: 'm-nudi-1',
        type: 'image',
        src: './assets/images/blue_nudibranch.jpg',
        caption: '鮮やかな青と黄の対比が美しいアオウミウシ',
        isThumbnail: true,
        storageProvider: 'google_drive'
      }
    ],
    tags: ['ウミウシ', 'マクロ撮影', '磯観察', 'サンゴ礁'],
    comments: []
  },
  {
    id: 'ao-hitode',
    name: 'アオヒトデ',
    reading: 'あおひとで',
    localName: 'アオヒトデ',
    realm: 'marine',
    category: '棘皮動物',
    commonCategory: 'ヒトデ',
    marineZone: 'ベントス',
    size: '腕の長さ（輻長）10〜18cm、直径 20〜35cm',
    taxonomy: {
      kingdom: '動物界',
      phylum: '棘皮動物門',
      class: 'ヒトデ綱',
      order: 'アカヒトデ目',
      family: 'ホウキボシ科',
      genus: 'アオヒトデ属'
    },
    scientificName: 'Linckia laevigata',
    foreignNames: [
      { country: 'アメリカ・イギリス', language: '英語', langCode: 'en-US', name: 'Blue Sea Star' },
      { country: '台湾・中国', language: '中国語', langCode: 'zh-TW', name: '藍指海星' },
      { country: '韓国', language: '韓国語', langCode: 'ko-KR', name: '파랑불가사리' },
      { country: 'フランス', language: 'フランス語', langCode: 'fr-FR', name: 'Étoile de mer bleue' }
    ],
    basicInfo: '白いサンゴ砂の上で目を引く、絵の具のような濃いコバルトブルーの体色をもつ代表的な熱帯性ヒトデ。5本の細長く滑らかな腕をもち、八重山の浅瀬や礁池でよく見られる。',
    etymology: '鮮やかな青い体色そのままに「アオヒトデ」。属名 Linckia は18世紀のドイツの博物学者ヨハン・ハインリヒ・リンクへの献名、種小名 laevigata はラテン語で「滑らかな」の意。',
    habitat: '石垣島（米原・白保）、竹富島、小浜島、西表島などの浅いサンゴ礁・礁池の砂礫底（水深0.5〜15m）。',
    ecology: '海底の岩やサンゴ礫の表面についた微細な藻類、デトリタス（有機物の砕片）、細菌膜などを胃を外に翻転させて消化吸収する。驚くべき再生能力をもち、ちぎれた1本の腕だけから体全体を再生することもある（彗星状個体＝コメット）。',
    caution: '',
    media: [
      {
        id: 'm-star-1',
        type: 'image',
        src: './assets/images/blue_starfish.jpg',
        caption: '白いサンゴ砂と透明な浅瀬に映えるアオヒトデ',
        isThumbnail: true,
        storageProvider: 'google_drive'
      }
    ],
    tags: ['白保', '竹富島', '浅瀬', 'シュノーケリング', 'ヒトデ'],
    comments: []
  },
  {
    id: 'kushihada-midoriishi',
    name: 'クシハダミドリイシ（テーブルサンゴ）',
    reading: 'くしはだみどりいし',
    localName: 'ウル（八重山方言でサンゴ）',
    realm: 'marine',
    category: '刺胞動物',
    commonCategory: 'イシサンゴ',
    marineZone: 'ベントス',
    size: '群体直径 50cm〜2.5m以上',
    taxonomy: {
      kingdom: '動物界',
      phylum: '刺胞動物門',
      class: '花虫綱',
      order: 'イシサンゴ目',
      family: 'ミドリイシ科',
      genus: 'ミドリイシ属'
    },
    scientificName: 'Acropora hyacinthus',
    foreignNames: [
      { country: 'アメリカ・イギリス', language: '英語', langCode: 'en-US', name: 'Table Coral' },
      { country: '台湾・中国', language: '中国語', langCode: 'zh-TW', name: '風信子軸孔珊瑚' },
      { country: '韓国', language: '韓国語', langCode: 'ko-KR', name: '테이블산호' },
      { country: 'フランス', language: 'フランス語', langCode: 'fr-FR', name: 'Corail tabulaire' }
    ],
    basicInfo: '日本最大のサンゴ礁海域である石西礁湖の景観を形づくる代表的な造礁サンゴ。テーブルのように水平に広がる群体構造をもち、無数のスズメダイ類や甲殻類の隠れ家となっている。',
    etymology: '短い小枝が櫛（くし）の歯のように密に並ぶ表面構造から「クシハダ（櫛肌）」。種小名 hyacinthus はヒヤシンスの花穂に似た形状や淡い紫桃色を帯びる群体色に由来する。',
    habitat: '石西礁湖（石垣島〜西表島間）、白保海域、鳩間島・黒島周辺の浅く波当たりのよいサンゴ礁斜面（水深1〜15m）。',
    ecology: '植物のように見えるが、微小なポリプが集まって石灰質の骨格を作る動物。体内に「褐虫藻」という微細藻類を共生させ、光合成産物をエネルギー源とする。八重山では毎年4〜6月の満月前後の夜に一斉産卵（バンドルの放出）が起こり、海面が神秘的なピンク色に染まる。',
    caution: '高水温による白化現象やオニヒトデの食害に脆弱。シュノーケリング時はフィンで蹴ったり立たないよう注意。',
    media: [
      {
        id: 'm-coral-1',
        type: 'image',
        src: './assets/images/table_coral.jpg',
        caption: '石西礁湖に幾重にも広がるクシハダミドリイシのテーブル群体',
        isThumbnail: true,
        storageProvider: 'google_drive'
      }
    ],
    tags: ['石西礁湖', '白保', 'サンゴ', '一斉産卵', 'サンゴ礁'],
    comments: []
  },
  {
    id: 'habu-kurage',
    name: 'ハブクラゲ',
    reading: 'はぶくらげ',
    localName: 'イラ（沖縄方言で刺すクラゲの総称）',
    realm: 'marine',
    category: '刺胞動物',
    commonCategory: 'クラゲ',
    marineZone: 'プランクトン',
    size: '傘高 10〜15cm、触手の長さ 1.5〜4m',
    taxonomy: {
      kingdom: '動物界',
      phylum: '刺胞動物門',
      class: '箱虫綱',
      order: '立方クラゲ目',
      family: 'ネッタイアンドンクラゲ科',
      genus: 'ネッタイアンドンクラゲ属'
    },
    scientificName: 'Chironex yamaguchii',
    foreignNames: [
      { country: 'アメリカ・イギリス', language: '英語', langCode: 'en-US', name: 'Habu Box Jellyfish' },
      { country: '台湾・中国', language: '中国語', langCode: 'zh-TW', name: '山口氏箱水母' },
      { country: '韓国', language: '韓国語', langCode: 'ko-KR', name: '하부해파리' }
    ],
    basicInfo: '沖縄・八重山諸島の夏の浅瀬に現れる、極めて強い刺胞毒をもつ立方クラゲ（ボックスジェリーフィッシュ）。半透明で水中では非常に見つけにくく、八重山で海に入る際に必ず知っておくべき要注意生物。',
    etymology: '毒ヘビの「ハブ」に匹敵するほど強い毒をもつことから命名された。種小名 yamaguchii は沖縄のクラゲ研究に貢献した琉球大学の山口正士名誉教授への献名（2009年新種記載）。',
    habitat: '石垣島・西表島などの内湾、砂浜、河口付近の浅瀬。特に6〜10月の水温が高い時期に多く出現する。',
    ecology: '浮遊生物（プランクトン）に分類されるが、立方クラゲ類は24個の眼点と一定の推進力をもち、小魚やアミ類を捕食するために浅い岸辺へ集まる性質がある。雨の後や満潮時、クラゲ防止ネットの外側では特に遭遇リスクが高まる。',
    caution: '【危険生物】刺されたら海から上がり、こすらずに食酢（酢酸）をたっぷりかけて触手を取り除き、氷で冷やして速やかに医療機関へ（真水は刺胞を刺激するため厳禁）。ラッシュガード着用とネット内遊泳が有効。',
    media: [
      {
        id: 'm-jelly-1',
        type: 'image',
        src: './assets/images/box_jellyfish.jpg',
        caption: '浅瀬の光の中で透き通るように漂うハブクラゲ',
        isThumbnail: true,
        storageProvider: 'google_drive'
      }
    ],
    tags: ['危険生物', '要注意', 'クラゲ', '夏', '海水浴'],
    comments: []
  },
  {
    id: 'umibudou',
    name: 'ウミブドウ（クビレズタ）',
    reading: 'うみぶどう（くびれずた）',
    localName: 'グリーンキャビア',
    realm: 'marine',
    category: '海藻・海草',
    commonCategory: '海藻・海草',
    marineZone: 'ベントス',
    size: '直立枝の高さ 5〜15cm（匍匐茎は数十cm以上に広がる）',
    taxonomy: {
      kingdom: '植物界',
      phylum: '緑藻植物門',
      class: 'アオサ藻綱',
      order: 'ハネモ目',
      family: 'イワズタ科',
      genus: 'イワズタ属'
    },
    scientificName: 'Caulerpa lentillifera',
    foreignNames: [
      { country: 'アメリカ・イギリス', language: '英語', langCode: 'en-US', name: 'Sea Grapes' },
      { country: '台湾・中国', language: '中国語', langCode: 'zh-TW', name: '長莖葡萄蕨藻' },
      { country: '韓国', language: '韓国語', langCode: 'ko-KR', name: '바다포도' },
      { country: 'フィリピン', language: 'タガログ語', langCode: 'fil-PH', name: 'Lato' }
    ],
    basicInfo: 'ブドウの房のように小さな球状の小枝（小嚢）がびっしりと並ぶ熱帯・亜熱帯性の緑藻。プチプチとした独特の食感で八重山・沖縄の郷土食材としても名高いが、実は全体が「1つの巨大な単細胞」でできている不思議な生き物。',
    etymology: '標準和名の「クビレズタ」は、粒の根元に「くびれ」があるツタ状の海藻（イワズタ類）であることに由来。通称「ウミブドウ」はその見た目から。種小名 lentillifera は「レンズ豆のような粒をつける」の意。',
    habitat: '八重山諸島の潮間帯下部〜水深数mの静かなサンゴ礁内の砂地・礫底。石垣島などでは陸上養殖も盛ん。',
    ecology: '細胞壁に仕切りがなく、多数の核をもつ巨大な単細胞（多核単細胞藻類）として匍匐茎を伸ばしながら広がる。傷つくと細胞質が一気に流出するのを防ぐため、瞬時にゲル状の栓を作って修復する仕組みをもつ。低水温（15℃以下）に弱く、冷蔵庫に入れるとしぼむ。',
    caution: '',
    media: [
      {
        id: 'm-grapes-1',
        type: 'image',
        src: './assets/images/sea_grapes.jpg',
        caption: '太陽の光が差し込む浅瀬のサンゴ砂地に自生するクビレズタ（ウミブドウ）',
        isThumbnail: true,
        storageProvider: 'google_drive'
      }
    ],
    tags: ['海藻', '浅瀬', '郷土食', '単細胞', '石垣島'],
    comments: []
  },
  {
    id: 'iriomote-yamaneko',
    name: 'イリオモテヤマネコ',
    reading: 'いりおもてやまねこ',
    localName: 'ヤママヤー（西表方言で「山の猫」）',
    realm: 'terrestrial',
    category: '動物',
    commonCategory: 'ネコ・ケモノ',
    marineZone: null,
    size: '頭胴長 50〜60cm、尾長 23〜24cm、体重 3〜5kg',
    taxonomy: {
      kingdom: '動物界',
      phylum: '脊索動物門',
      class: '哺乳綱',
      order: '食肉目',
      family: 'ネコ科',
      genus: 'ベンガルヤマネコ属'
    },
    scientificName: 'Prionailurus bengalensis iriomotensis',
    foreignNames: [
      { country: 'アメリカ・イギリス', language: '英語', langCode: 'en-US', name: 'Iriomote Cat' },
      { country: '台湾・中国', language: '中国語', langCode: 'zh-TW', name: '西表山貓' },
      { country: '韓国', language: '韓国語', langCode: 'ko-KR', name: '이리오모테살쾡이' },
      { country: 'フランス', language: 'フランス語', langCode: 'fr-FR', name: "Chat d'Iriomote" }
    ],
    basicInfo: '沖縄県・西表島のみに生息するベンガルヤマネコの固有亜種。1965年に学術的に発見され「20世紀最大の生物学的発見」と称された。国の特別天然記念物に指定されており、推定生息数は約100頭前後。',
    etymology: '生息地である西表島に由来する。西表島では古くから「ヤママヤー（山の猫）」「ヤマピカリャー（山で目が光るもの）」と呼ばれ畏敬されてきた。',
    habitat: '西表島全域の亜熱帯照葉樹林、マングローブ林縁、河川沿い、海岸林、湿地帯などの低地を中心に生息。',
    ecology: '主に薄明薄暮性〜夜行性で、単独で縄張りをもって生活する。哺乳類だけでなく鳥類、カエル、トカゲ、カニ、昆虫、魚まで70種以上を食べる極めて幅広い食性をもち、木登りや泳ぎも得意。耳の裏の白い斑点（虎耳状斑）と太い尻尾が特徴。',
    caution: '国の特別天然記念物・環境省絶滅危惧IA類（CR）。西表島での運転時は法定速度（40km/h以下）を厳守し、交通事故（ロードキル）防止に協力を。',
    media: [
      {
        id: 'm-cat-1',
        type: 'image',
        src: './assets/images/iriomote_cat.jpg',
        caption: '西表島の苔むした亜熱帯の渓流沿いを歩くイリオモテヤマネコ',
        isThumbnail: true,
        storageProvider: 'google_drive'
      }
    ],
    tags: ['西表島', '固有種', '特別天然記念物', '絶滅危惧種', '夜行性', '世界自然遺産'],
    comments: [
      {
        id: 'c-cat-1',
        author: '西表島自然保護スタッフ',
        spot: '西表島',
        createdAt: '2026-11-12 07:45',
        text: '明け方の県道沿いは特に飛び出しが増える時間帯です。ヤマネコ看板のある区間では減速運転をお願いします！'
      }
    ]
  },
  {
    id: 'sagaribana',
    name: 'サガリバナ',
    reading: 'さがりばな',
    localName: 'キーフジ（沖縄方言）',
    realm: 'terrestrial',
    category: '植物',
    commonCategory: 'マングローブ・海辺の植物',
    marineZone: null,
    size: '樹高 5〜10m、花序の長さ 30〜80cm',
    taxonomy: {
      kingdom: '植物界',
      phylum: '被子植物門',
      class: '双子葉植物綱',
      order: 'ツツジ目',
      family: 'サガリバナ科',
      genus: 'サガリバナ属'
    },
    scientificName: 'Barringtonia racemosa',
    foreignNames: [
      { country: 'アメリカ・イギリス', language: '英語', langCode: 'en-US', name: 'Powder-puff Tree' },
      { country: '台湾・中国', language: '中国語', langCode: 'zh-TW', name: '穗花棋盤腳' },
      { country: '韓国', language: '韓国語', langCode: 'ko-KR', name: '바링토니아' }
    ],
    basicInfo: '初夏から夏の夜にだけ花を咲かせ、夜明けとともに散ってしまう「一夜限りの幻の花」。白や淡いピンク色の綿毛のような雄しべが房状に垂れ下がり、バニラのような甘く上品な香りを漂わせる。',
    etymology: '長い総状花序が枝からカーテンのように垂れ下がって咲く姿から「サガリバナ（下がり花）」。属名 Barringtonia は18世紀イギリスの博物学者デインズ・バリントンに由来。',
    habitat: '西表島（仲間川・浦内川・マイラ川流域）、石垣島（平久保サガリバナ群落・宮良川周辺）などのマングローブ後背湿地や淡水湿地。',
    ecology: '見頃は6月下旬〜7月頃。夜間に活動するガ類やヤエヤマオオコウモリを甘い香りで誘引して受粉する。朝陽が昇る頃には花がぽとりと川面に落ち、水面を埋め尽くして流れていく幻想的な光景（早朝カヤック観察が人気）が見られる。果実は海流に浮かんで分散する海流散布植物。',
    caution: '',
    media: [
      {
        id: 'm-saga-1',
        type: 'image',
        src: './assets/images/sagaribana.jpg',
        caption: '夜明けのマングローブ川面に散り浮かぶサガリバナ',
        isThumbnail: true,
        storageProvider: 'google_drive'
      }
    ],
    tags: ['西表島', '石垣島', 'マングローブ', '夏', '夜咲き', 'カヤック'],
    comments: []
  },
  {
    id: 'oogomadara',
    name: 'オオゴマダラ',
    reading: 'おおごまだら',
    localName: '南国の貴婦人',
    realm: 'terrestrial',
    category: '昆虫',
    commonCategory: 'チョウ',
    marineZone: null,
    size: '開張（翅を広げた幅）12〜14cm（日本最大級のチョウ）',
    taxonomy: {
      kingdom: '動物界',
      phylum: '節足動物門',
      class: '昆虫綱',
      order: 'チョウ目',
      family: 'タテハチョウ科',
      genus: 'オオゴマダラ属'
    },
    scientificName: 'Idea leuconoe',
    foreignNames: [
      { country: 'アメリカ・イギリス', language: '英語', langCode: 'en-US', name: 'Paper Kite Butterfly' },
      { country: '台湾・中国', language: '中国語', langCode: 'zh-TW', name: '大帛斑蝶' },
      { country: '韓国', language: '韓国語', langCode: 'ko-KR', name: '왕알락나비' },
      { country: 'ドイツ', language: 'ドイツ語', langCode: 'de-DE', name: 'Weiße Baumnymphe' }
    ],
    basicInfo: '白地に黒い斑点と繊細な脈模様をもつ日本最大級のチョウ。ふわりと新聞紙が舞うように優雅に滑空する姿から、石垣島や竹富島など八重山各地の象徴的存在となっている。サナギは鏡のように輝く黄金色。',
    etymology: '大きな体にゴマ（胡麻）を散らしたようなまだら模様があることから「オオゴマダラ」。英名 Paper Kite は白い紙凧のようにゆったり舞う飛び方に由来する。',
    habitat: '石垣島、竹富島、西表島、小浜島、黒島など八重山諸島全域の林縁、海岸林、集落の庭やハイビスカス・ブーゲンビリア周辺。',
    ecology: '幼虫はキョウチクトウ科のつる性植物「ホウライカガミ」の葉を食べ、植物に含まれるアルカロイド系毒成分を体内に蓄積する。そのため成虫も鳥などの捕食者に襲われにくく、逃げ急ぐ必要がないため、優雅でゆっくりとした独特の飛び方ができる。',
    caution: '',
    media: [
      {
        id: 'm-kite-1',
        type: 'image',
        src: './assets/images/paper_kite.svg',
        caption: '八重山の亜熱帯植物に舞い降りたオオゴマダラ（図鑑プレート）',
        isThumbnail: true,
        storageProvider: 'google_drive'
      }
    ],
    tags: ['石垣島', '竹富島', 'チョウ', '黄金のサナギ', '年間観察'],
    comments: []
  },
  {
    id: 'kanmuriwashi',
    name: 'カンムリワシ',
    reading: 'かんむりわし',
    localName: 'ピィーピィー（鳴き声にちなむ愛称）',
    realm: 'terrestrial',
    category: '鳥',
    commonCategory: 'ワシ・タカ・フクロウ（猛禽類）',
    marineZone: null,
    size: '全長 約55cm、翼開長 115〜125cm',
    taxonomy: {
      kingdom: '動物界',
      phylum: '脊索動物門',
      class: '鳥綱',
      order: 'タカ目',
      family: 'タカ科',
      genus: 'カンムリワシ属'
    },
    scientificName: 'Spilornis cheela perplexus',
    foreignNames: [
      { country: 'アメリカ・イギリス', language: '英語', langCode: 'en-US', name: 'Ryukyu Crested Serpent Eagle' },
      { country: '台湾・中国', language: '中国語', langCode: 'zh-TW', name: '大冠鷲' },
      { country: '韓国', language: '韓国語', langCode: 'ko-KR', name: '관수리' },
      { country: 'フランス', language: 'フランス語', langCode: 'fr-FR', name: 'Serpentaire bacha' }
    ],
    basicInfo: '日本では石垣島と西表島のみに定住繁殖する、国の特別天然記念物の猛禽類。後頭部に白と黒の冠羽をもち、鮮やかな黄色の目と蠟膜（くちばしの付け根）が精悍な印象を与える。',
    etymology: '興奮時や警戒時に後頭部の羽毛を冠（かんむり）のように逆立てる姿に由来する。英名の Serpent Eagle（ヘビワシ）はヘビなどの爬虫類を好んで捕食する生態から。',
    habitat: '石垣島および西表島の森林、農耕地、牧草地、水田、河川沿いの電柱や枯れ木の上など。',
    ecology: '見晴らしのよい電柱や枝の上からじっと地面を観察し、サキシマハブなどのヘビ、トカゲ、カエル、カニ、大型昆虫などを見つけて急降下し捕らえる。繁殖期（春先）には「ピィー、ピィー、ピョー」と澄んだ声で鳴きながら上昇気流に乗って旋回飛翔を行う。',
    caution: '国の特別天然記念物・環境省絶滅危惧IA類（CR）。道路沿いに降りていることもあるため、観察時は車内から静かに見守ること。',
    media: [
      {
        id: 'm-eagle-1',
        type: 'image',
        src: './assets/images/crested_eagle.svg',
        caption: '八重山の森を見渡す枝に止まるカンムリワシ（図鑑プレート）',
        isThumbnail: true,
        storageProvider: 'google_drive'
      }
    ],
    tags: ['石垣島', '西表島', '特別天然記念物', '絶滅危惧種', '猛禽類', '固有亜種'],
    comments: []
  }
];

/**
 * AI自動入力（ローカル検証済み図鑑リファレンス）
 * APIキー未設定時でも、確かな分類・生態ソースがある八重山代表種については厳密なデータのみ自動入力する。
 * ここに含まれず外部AIソースでも確認できない項目・種は絶対に推測せず空白のままにする。
 */
window.YAEYAMA_AI_VERIFIED_DB = {
  'ヤシガニ': {
    verified: true,
    sourceNote: '環境省レッドリスト・WoRMS・琉球大学生物資料に基づく検証済みデータ',
    reading: 'やしがに',
    localName: 'マッカン（八重山方言）',
    realm: 'marine',
    category: '節足動物',
    commonCategory: 'ヤドカリ',
    marineZone: 'ベントス',
    size: '甲長 10〜15cm、脚を広げると最大約1m、体重 最大4kg',
    taxonomy: { kingdom: '動物界', phylum: '節足動物門', class: '軟甲綱', order: '十脚目', family: 'オカヤドカリ科', genus: 'ヤシガニ属' },
    scientificName: 'Birgus latro',
    foreignNames: [
      { country: 'アメリカ・イギリス', language: '英語', langCode: 'en-US', name: 'Coconut Crab' },
      { country: '台湾・中国', language: '中国語', langCode: 'zh-TW', name: '椰子蟹' },
      { country: '韓国', language: '韓国語', langCode: 'ko-KR', name: '야자집게' }
    ],
    basicInfo: '陸上生活に適応した世界最大のオカヤドカリの仲間。成体は貝殻を背負わず、強大なハサミ（挟む力はライオンの噛む力に匹敵）をもつ。幼生期は海でプランクトンとして育つ。',
    etymology: 'ヤシの実を割って食べることから「ヤシガニ」と呼ばれるが、カニではなくヤドカリの仲間。種小名 latro はラテン語で「盗賊」の意。',
    habitat: '石垣島・西表島・竹富島・黒島・波照間島などの海岸林（アダン林）や石灰岩の岩穴。',
    ecology: '主に夜行性で雑食（アダンの果実、木の実、小動物、死骸など）。夏に抱卵したメスが満潮の夜に海岸へ降りて海中でゾエア幼生を放幼する。',
    caution: '環境省絶滅危惧II類（VU）。石垣市などで保護条例あり。強いハサミに注意。',
    tags: ['夜行性', '絶滅危惧種', 'ヤドカリ', '海岸林', '石垣島']
  },
  'コブシメ': {
    verified: true,
    sourceNote: 'WoRMS・沖縄美ら海水族館図鑑データに基づく検証済みデータ',
    reading: 'こぶしめ',
    localName: 'クブシミ（沖縄方言）',
    realm: 'marine',
    category: '軟体動物',
    commonCategory: 'イカ・タコ',
    marineZone: 'ネクトン',
    size: '外套長 最大50cm、体重 10kg前後',
    taxonomy: { kingdom: '動物界', phylum: '軟体動物門', class: '頭足綱', order: 'コウイカ目', family: 'コウイカ科', genus: 'コウイカ属' },
    scientificName: 'Sepia latimanus',
    foreignNames: [
      { country: 'アメリカ・イギリス', language: '英語', langCode: 'en-US', name: 'Broadclub Cuttlefish' },
      { country: '台湾・中国', language: '中国語', langCode: 'zh-TW', name: '擬目烏賊' },
      { country: '韓国', language: '韓国語', langCode: 'ko-KR', name: '넓적갑오징어' }
    ],
    basicInfo: '八重山のサンゴ礁に生息する世界最大級のコウイカの仲間。瞬時に体色や皮膚の質感を変化させる高度な擬態能力をもつ。',
    etymology: '沖縄方言の「クブシミ」に由来する。種小名 latimanus はラテン語で「広い手（腕）」の意。',
    habitat: '石垣島・西表島・石西礁湖のサンゴ礁斜面（水深3〜30m）。',
    ecology: '冬から春にかけて枝サンゴの隙間に白い卓球の玉のような卵を1粒ずつ産み付ける。産卵期にはオス同士が鮮やかな縞模様を出してメスをめぐり威嚇し合う。',
    caution: '',
    tags: ['イカ', 'サンゴ礁', '産卵', 'ダイビング', '石西礁湖']
  },
  'ジュゴン': {
    verified: true,
    sourceNote: '環境省レッドリスト・WoRMSに基づく検証済みデータ',
    reading: 'じゅごん',
    localName: 'ザン（沖縄方言）',
    realm: 'marine',
    category: '哺乳類',
    commonCategory: '',
    marineZone: 'ネクトン',
    size: '体長 2.5〜3.0m、体重 250〜450kg',
    taxonomy: { kingdom: '動物界', phylum: '脊索動物門', class: '哺乳綱', order: 'カイギュウ目', family: 'ジュゴン科', genus: 'ジュゴン属' },
    scientificName: 'Dugong dugon',
    foreignNames: [
      { country: 'アメリカ・イギリス', language: '英語', langCode: 'en-US', name: 'Dugong' },
      { country: '台湾・中国', language: '中国語', langCode: 'zh-TW', name: '儒艮' },
      { country: '韓国', language: '韓国語', langCode: 'ko-KR', name: '듀공' }
    ],
    basicInfo: '浅海の海草を食べて生きる草食性の海生哺乳類。人魚伝説のモデルになったとされ、国の天然記念物に指定されている。',
    etymology: 'マレー語・タガログ語の「duyung（海の貴婦人・人魚）」に由来する。',
    habitat: 'かつて八重山諸島（新城島・石西礁湖周辺）や沖縄本島沿岸の海草藻場に生息。現在は国内個体数が極めて少なく絶滅が危惧されている。',
    ecology: '海底の海草（リュウキュウスガモ、ウミヒルモなど）を柔らかい口先で掘り起こして食べる。数分おきに海面へ浮上して呼吸する。',
    caution: '国の天然記念物・環境省絶滅危惧IA類（CR）。',
    tags: ['絶滅危惧種', '天然記念物', '藻場', '海生哺乳類']
  },
  'タイマイ': {
    verified: true,
    sourceNote: 'IUCN・黒島研究所資料に基づく検証済みデータ',
    reading: 'たいまい',
    localName: 'ベッコウガメ',
    realm: 'marine',
    category: '爬虫類',
    commonCategory: 'ウミガメ',
    marineZone: 'ネクトン',
    size: '甲長 70〜90cm、体重 40〜80kg',
    taxonomy: { kingdom: '動物界', phylum: '脊索動物門', class: '爬虫綱', order: 'カメ目', family: 'ウミガメ科', genus: 'タイマイ属' },
    scientificName: 'Eretmochelys imbricata',
    foreignNames: [
      { country: 'アメリカ・イギリス', language: '英語', langCode: 'en-US', name: 'Hawksbill Sea Turtle' },
      { country: '台湾・中国', language: '中国語', langCode: 'zh-TW', name: '玳瑁' },
      { country: '韓国', language: '韓国語', langCode: 'ko-KR', name: '대모거북' }
    ],
    basicInfo: 'タカのくちばしのように尖った口先と、瓦のように重なり合う美しいべっ甲模様の甲羅をもつウミガメ。',
    etymology: '中国語名「玳瑁（たいまい）」の音読みに由来。英名 Hawksbill はタカのくちばし状の口から。',
    habitat: '石西礁湖、黒島、竹富島、石垣島、西表島周辺のサンゴ礁域。',
    ecology: '尖ったくちばしでサンゴの隙間にあるカイメン（海綿動物）やソフトコーラルを好んで食べる。アオウミガメよりサンゴ礁への依存度が高い。',
    caution: 'IUCN近絶滅種（CR）・環境省絶滅危惧IB類。',
    tags: ['ウミガメ', 'サンゴ礁', '絶滅危惧種', '黒島', '石西礁湖']
  },
  'オニヒトデ': {
    verified: true,
    sourceNote: 'WoRMS・環境省サンゴ礁保全資料に基づく検証済みデータ',
    reading: 'おにひとで',
    localName: 'オニヒトデ',
    realm: 'marine',
    category: '棘皮動物',
      commonCategory: 'ヒトデ',
    marineZone: 'ベントス',
    size: '直径 30〜50cm（腕は10〜20本前後）',
    taxonomy: { kingdom: '動物界', phylum: '棘皮動物門', class: 'ヒトデ綱', order: 'アカヒトデ目', family: 'オニヒトデ科', genus: 'オニヒトデ属' },
    scientificName: 'Acanthaster planci',
    foreignNames: [
      { country: 'アメリカ・イギリス', language: '英語', langCode: 'en-US', name: 'Crown-of-thorns Starfish' },
      { country: '台湾・中国', language: '中国語', langCode: 'zh-TW', name: '棘冠海星' },
      { country: '韓国', language: '韓国語', langCode: 'ko-KR', name: '악마불가사리' }
    ],
    basicInfo: '全身が鋭い有毒の棘で覆われた大型のヒトデ。造礁サンゴのポリプを専門に捕食し、大発生するとサンゴ礁に甚大な被害を与える。',
    etymology: '全身の鋭い棘が鬼の金棒を思わせることから。英名は「茨の冠のヒトデ」。',
    habitat: '石西礁湖・石垣島・西表島周辺のサンゴ礁域。',
    ecology: '夜間に活動してミドリイシ類などの造礁サンゴの上に覆いかぶさり、胃を外に出してサンゴの軟体部を消化する。天敵はホラガイやフリソデエビなど。',
    caution: '【危険生物】棘に強い毒があり、刺されると激痛と腫れを引き起こすため絶対に素手で触れないこと。',
    tags: ['危険生物', 'サンゴ礁', 'ヒトデ', '石西礁湖']
  },
  'ヤエヤマオオコウモリ': {
    verified: true,
    sourceNote: '環境省・日本哺乳類学会資料に基づく検証済みデータ',
    reading: 'やえやまおおこうもり',
    localName: 'カーブヤー（八重山方言）',
    realm: 'terrestrial',
    category: '動物',
    commonCategory: 'コウモリ',
    marineZone: '',
    size: '前腕長 12〜14cm、翼開長 約80〜90cm、体重 350〜550g',
    taxonomy: { kingdom: '動物界', phylum: '脊索動物門', class: '哺乳綱', order: '翼手目', family: 'オオコウモリ科', genus: 'オオコウモリ属' },
    scientificName: 'Pteropus dasymallus yayeyamae',
    foreignNames: [
      { country: 'アメリカ・イギリス', language: '英語', langCode: 'en-US', name: 'Yaeyama Flying Fox' },
      { country: '台湾・中国', language: '中国語', langCode: 'zh-TW', name: '八重山狐蝠' },
      { country: '韓国', language: '韓国語', langCode: 'ko-KR', name: '야에야마큰박쥐' }
    ],
    basicInfo: '八重山諸島に広く分布する大型の果実食コウモリ。夕暮れ時に市街地や公園のガジュマル・ヤシの木へ飛来する姿が日常的に見られる。',
    etymology: '分布域である八重山諸島にちなむクビワオオコウモリの亜種名。',
    habitat: '石垣島・西表島・竹富島・黒島・与那国島など八重山諸島各地の森林・防風林・市街地公園。',
    ecology: '超音波ではなく視覚と嗅覚を使って果実・花の蜜・若葉を探す。サガリバナやフクギなどの種子散布・受粉を担う森の重要な生態系パートナー。',
    caution: '',
    tags: ['石垣島', '西表島', '夜行性', 'コウモリ', '固有亜種']
  },
  'ヤエヤマヒメボタル': {
    verified: true,
    sourceNote: '環境省・石垣島自然観察資料に基づく検証済みデータ',
    reading: 'やえやまひめぼたる',
    localName: 'ホタル',
    realm: 'terrestrial',
    category: '昆虫',
    commonCategory: 'コガネムシ・カミキリ・甲虫',
    marineZone: '',
    size: '体長 約4〜5mm（日本最小級のホタル）',
    taxonomy: { kingdom: '動物界', phylum: '節足動物門', class: '昆虫綱', order: 'コウチュウ目', family: 'ホタル科', genus: 'ヒメボタル属' },
    scientificName: 'Luciola filiformis yayeyamana',
    foreignNames: [
      { country: 'アメリカ・イギリス', language: '英語', langCode: 'en-US', name: 'Yaeyama Firefly' },
      { country: '台湾・中国', language: '中国語', langCode: 'zh-TW', name: '八重山姬螢' }
    ],
    basicInfo: '3〜5月の日没後30〜40分間だけ、石垣島や西表島の森の林床で数千匹が一斉に光の絨毯のように点滅する陸生ホタル。',
    etymology: '八重山諸島に固有分布する小型（姫）ホタルであることに由来。',
    habitat: '石垣島（バンナ公園周辺など）および西表島の湿潤な森林の林床。',
    ecology: '幼虫は陸生で、林床の小さな陸貝（カタツムリ類）を食べて育つ。成虫のオスは地上数十cm〜1mを飛びながら強く明滅し、草葉で待つメスを探す。',
    caution: '観察時は懐中電灯やスマホの光を当てないことがマナー。',
    tags: ['石垣島', '西表島', '春', '固有亜種', 'ホタル']
  },
  'リュウキュウアカショウビン': {
    verified: true,
    sourceNote: '日本鳥類目録に基づく検証済みデータ',
    reading: 'りゅうきゅうあかしょうびん',
    localName: 'コッカル（八重山方言）',
    realm: 'terrestrial',
    category: '鳥',
    commonCategory: 'カワセミ・アカショウビン',
    marineZone: '',
    size: '全長 約27cm',
    taxonomy: { kingdom: '動物界', phylum: '脊索動物門', class: '鳥綱', order: 'ブッポウソウ目', family: 'カワセミ科', genus: 'ショウビン属' },
    scientificName: 'Halcyon coromanda bangsi',
    foreignNames: [
      { country: 'アメリカ・イギリス', language: '英語', langCode: 'en-US', name: 'Ryukyu Ruddy Kingfisher' },
      { country: '台湾・中国', language: '中国語', langCode: 'zh-TW', name: '赤翡翠' },
      { country: '韓国', language: '韓国語', langCode: 'ko-KR', name: '호반새' }
    ],
    basicInfo: '燃えるような鮮やかな赤色の羽毛と大きく赤いクチバシをもつ夏鳥。「キョロロロロ…」と澄んだ声で鳴き、八重山の初夏の訪れを告げる。',
    etymology: '「ショウビン」はカワセミ類の古称。全身が赤く、琉球列島に飛来する亜種であることから命名。',
    habitat: '石垣島・西表島・竹富島などの森林、渓流沿い、マングローブ林縁（4〜9月頃に飛来・繁殖）。',
    ecology: '樹上から地面や水辺を見張り、サワガニ、トカゲ、カエル、セミなどの大型昆虫を捕食する。シロアリの蟻塚や樹洞に穴を掘って営巣する。',
    caution: '',
    tags: ['夏鳥', '石垣島', '西表島', 'カワセミ', '森林']
  },
  'ヤエヤマヒルギ': {
    verified: true,
    sourceNote: '環境省・植物分類資料に基づく検証済みデータ',
    reading: 'やえやまひるぎ',
    localName: 'ピニキ（八重山方言）',
    realm: 'terrestrial',
    category: '植物',
    commonCategory: 'マングローブ・海辺の植物',
    marineZone: '',
    size: '樹高 5〜12m',
    taxonomy: { kingdom: '植物界', phylum: '被子植物門', class: '双子葉植物綱', order: 'キントラノオ目', family: 'ヒルギ科', genus: 'ヤエヤマヒルギ属' },
    scientificName: 'Rhizophora stylosa',
    foreignNames: [
      { country: 'アメリカ・イギリス', language: '英語', langCode: 'en-US', name: 'Spotted Mangrove / Stilted Mangrove' },
      { country: '台湾・中国', language: '中国語', langCode: 'zh-TW', name: '紅海欖' }
    ],
    basicInfo: 'タコの足のように四方へ広がる特徴的な「支柱根」をもつ、八重山のマングローブ林を代表する高木。',
    etymology: '八重山諸島に広大な群落をつくるヒルギ（マングローブ構成樹種）であることから。',
    habitat: '西表島（仲間川・浦内川）および石垣島（名蔵アンパル・宮良川・吹通川）の河口汽水域の泥干潟。',
    ecology: '満潮時に海水に浸かる過酷な環境で、根で塩分を濾過し、余分な塩分を古い葉に集めて落葉させることで適応している。樹上で発芽して細長い「胎生種子」となり、干潟へ落下して突き刺さるか海流に乗って分散する。',
    caution: '',
    tags: ['マングローブ', '西表島', '石垣島', '汽水域', '植物']
  },
  'セマルハコガメ': {
    verified: true,
    sourceNote: '環境省レッドリスト・国の天然記念物指定資料に基づく検証済みデータ',
    reading: 'せまるはこがめ',
    localName: 'ヤマガメ',
    realm: 'terrestrial',
    category: '動物',
    commonCategory: 'カメ',
    marineZone: '',
    size: '甲長 13〜18cm',
    taxonomy: { kingdom: '動物界', phylum: '脊索動物門', class: '爬虫綱', order: 'カメ目', family: 'イシガメ科', genus: 'ハコガメ属' },
    scientificName: 'Cuora flavomarginata evelynae',
    foreignNames: [
      { country: 'アメリカ・イギリス', language: '英語', langCode: 'en-US', name: 'Yellow-margined Box Turtle' },
      { country: '台湾・中国', language: '中国語', langCode: 'zh-TW', name: '食蛇龜' }
    ],
    basicInfo: 'ドーム状に丸く盛り上がった背甲をもつ陸生ガメ。危険を感じると腹甲の蝶番を閉じて頭と手足を完全に甲羅の中にしまい込む。',
    etymology: '背甲が丸く（背丸）、箱のように甲羅を閉じられること（箱亀）に由来。',
    habitat: '石垣島および西表島の森林、林床、沢沿い、農地周辺。',
    ecology: '陸生傾向が強く、落ち葉の下や湿った林床でミミズ、昆虫、カタツムリ、落下した果実などを食べる雑食性。雨上がりの朝夕によく活動する。',
    caution: '国の天然記念物・環境省絶滅危惧II類（VU）。採集・持ち出しは法律で禁止されている。',
    tags: ['石垣島', '西表島', '天然記念物', '絶滅危惧種', 'カメ']
  }
};
