/**
 * 八重山生き物図鑑 — 小学生向け学年別漢字判定 & ルビ（ふりがな）エンジン
 * - 文部科学省 学習指導要領「学年別漢字配当表」（小1〜小6・1,026字）準拠
 * - 指定学年までに習わない漢字にのみ <ruby> でふりがなを付与（ルビあり/なし切替可）
 */
(function (global) {
  'use strict';

  // 学年別漢字配当表（1〜6年）
  const GRADE_KANJI = {
    1: '一右雨円王音下火花貝学気九休玉金空月犬見五口校左三山子四糸字耳七車手十出女小上森人水正生青夕石赤千川先早草足村大男竹中虫町天田土二日入年白八百文木本名目立力林六',
    2: '引羽雲園遠何科夏家歌画回会海絵外角楽活間丸岩顔汽記帰弓牛魚京強教近兄形計元言原戸古午後語工公広交光考行高黄合谷国黒今才細作算止市矢姉思紙寺自時室社弱首秋週春書少場色食心新親図数西声星晴切雪船線前組走多太体台地池知茶昼長鳥朝直通弟店点電刀冬当東答頭同道読南二肉馬売買麦半番父風分聞米歩母方北毎妹万明鳴毛門夜野友用曜来里理話',
    3: '悪安暗医委意育員院飲運泳駅央横屋温化荷界開階寒感漢館岸起期客究急級宮球去橋業曲局銀区苦具君係軽血決研県庫湖向幸港号根祭皿仕死使始指歯詩次事持式実写者主守取酒受州拾終習集住重宿所暑助昭消商章勝乗植申身神真深進世整昔全相送想息速族他打対待代第題炭短談着注柱丁帳調追定庭笛鉄転都度投豆島湯登等動童農波配倍箱畑発反坂板皮悲美鼻筆氷表秒病品負部服福物平返勉放味命面問役薬由油有遊予羊洋葉陽様落流旅両緑礼列練路和',
    4: '愛案以衣位茨印英栄塩億加果貨課芽改械害街各覚完官管関観願希季紀喜旗器機議求救給挙漁共協鏡競極訓軍郡径型景芸欠結建健験固功好候航康告差菜最材昨札刷殺察参産残氏司試児治辞失借種周祝順初松笑唱焼象照賞臣信成省清静席積折節説浅戦選然争倉巣束側続卒孫帯隊達単置仲貯兆腸低底停的典伝徒努灯堂働特得毒熱念敗梅博飯飛費必票標不夫付府副粉兵別辺変便包法望牧末満未脈民無約勇要養浴利陸良料量輪類令冷例歴連老労録',
    5: '圧移因永営衛易益液演応往桜恩可仮価河過賀快解格確額刊幹慣眼基寄規技義逆久旧居許境均禁句群経潔件券険検限現減故個護効厚耕鉱構興講混査再災妻採際在財罪雑酸賛支志枝師資飼示似識質舎謝授修述術準序招承証条状常情織職制性政勢精製税責績接設舌絶銭善祖素総造像増則測属率損退貸態団断築張提程適敵統銅導徳独任燃能破犯判版比肥非備俵評貧布婦富武復複仏編弁保墓報豊防貿暴務迷綿輸余預容略留領',
    6: '胃異遺域宇映延沿我灰拡革閣割株干巻看簡危机揮貴疑吸供胸郷勤筋系敬警劇激穴絹権憲源厳己呼誤后孝皇紅降鋼刻穀骨困砂座済裁策冊蚕至私姿視詞誌磁射捨尺若樹収宗就衆従縦縮熟純処署諸除将傷障城蒸針仁垂推寸盛聖誠宣専泉洗染善奏窓創装層操蔵臓存尊宅担探誕段暖値宙忠著庁頂潮賃痛展討党糖届難乳認納脳派拝背肺俳班晩否批秘腹奮並陛閉片補暮宝訪亡忘棒枚幕密盟模訳郵優幼欲翌乱卵覧裏律臨朗論'
  };

  const KANJI_GRADE_MAP = new Map();
  Object.keys(GRADE_KANJI).forEach((gStr) => {
    const g = Number(gStr);
    for (const ch of GRADE_KANJI[gStr]) {
      if (!KANJI_GRADE_MAP.has(ch)) KANJI_GRADE_MAP.set(ch, g);
    }
  });

  function isKanjiChar(ch) {
    if (!ch) return false;
    const code = ch.codePointAt(0);
    return (code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3400 && code <= 0x4dbf) || ch === '々';
  }

  function getKanjiGrade(ch) {
    if (!isKanjiChar(ch)) return 0;
    return KANJI_GRADE_MAP.get(ch) || 7;
  }

  // UI・図鑑用語・生物分類・八重山地域の熟語辞書（長い語を優先マッチ）
  const COMPOUND_READINGS = {
    // モード・アカウント・UI基本
    '開発者モード': 'かいはつしゃもーど',
    '同定者モード': 'どうていしゃもーど',
    '探検者モード': 'たんけんしゃもーど',
    '小学生モード': 'しょうがくせいもーど',
    '探検者': 'たんけんしゃ',
    '探検家': 'たんけんか',
    '発見地点': 'はっけんちてん',
    '観察メモ': 'かんさつめも',
    '現在地': 'げんざいち',
    '地図': 'ちず',
    '場所': 'ばしょ',
    '特定': 'とくてい',
    '添付': 'てんぷ',
    '投稿': 'とうこう',
    '観察': 'かんさつ',
    '座標': 'ざひょう',
    'お気に入りフォルダ': 'おきにいりふぉるだ',
    'すべてのお気に入り': 'すべてのおきにいり',
    'お気に入り': 'おきにいり',
    '生年月日': 'せいねんがっぴ',
    '小学生': 'しょうがくせい',
    '未就学児': 'みしゅうがくじ',
    '開発者': 'かいはつしゃ',
    '同定者': 'どうていしゃ',
    '新規登録': 'しんきとうろく',
    '自動ログイン': 'じどうろぐいん',
    'メールアドレス': 'めーるあどれす',
    '確認用': 'かくにんよう',
    '初期登録': 'しょきとうろく',
    '登録者': 'とうろくしゃ',
    '管理者': 'かんりしゃ',
    '利用者': 'りようしゃ',
    '対象者': 'たいしょうしゃ',
    'アカウント': 'あかうんと',

    // バッジ・レア度
    '絶滅危惧種': 'ぜつめつきぐしゅ',
    '特別天然記念物': 'とくべつてんねんきねんぶつ',
    '天然記念物': 'てんねんきねんぶつ',
    '危険種': 'きけんしゅ',
    '準絶滅危惧': 'じゅんぜつめつきぐ',
    '危急種': 'ききゅうしゅ',
    '固有種': 'こゆうしゅ',
    '外来種': 'がいらいしゅ',
    '在来種': 'ざいらいしゅ',
    '夜行性': 'やこうせい',
    '昼行性': 'ちゅうこうせい',
    '撮影人気': 'さつえいにんき',
    'レア度順': 'れあどじゅん',
    'レア度': 'れあど',
    '超レア': 'ちょうれあ',
    '珍しい': 'めずらしい',
    'やや珍しい': 'ややめずらしい',
    '見かけやすい': 'みかけやすい',
    'よく見かける': 'よくみかける',
    '未設定': 'みせってい',
    'バッジ': 'ばっじ',

    // 種類・分類・形・生息場所
    '水生生物': 'すいせいせいぶつ',
    '陸生生物': 'りくせいせいぶつ',
    '生き物図鑑': 'いきものずかん',
    '八重山生き物図鑑': 'やえやまいきものずかん',
    '八重山諸島': 'やえやましょとう',
    '琉球列島': 'りゅうきゅうれっとう',
    '石垣島': 'いしがきじま',
    '西表島': 'いりおもてじま',
    '与那国島': 'よなぐにじま',
    '竹富島': 'たけとみじま',
    '小浜島': 'こはまじま',
    '黒島': 'くろしま',
    '波照間島': 'はてるまじま',
    '鳩間島': 'はとまじま',
    '沖縄県': 'おきなわけん',
    '生き物': 'いきもの',
    '生息場所': 'せいそくばしょ',
    '生息地': 'せいそくち',
    'すんでいる場所': 'すんでいるばしょ',
    '種類': 'しゅるい',
    '分類': 'ぶんるい',
    '生物学的': 'せいぶつがくてき',
    '特徴': 'とくちょう',
    '基本情報': 'きほんじょうほう',
    '名前の由来': 'なまえのゆらい',
    '生態': 'せいたい',
    '注意点': 'ちゅういてん',
    '危険・注意': 'きけん・ちゅうい',
    '大きさ': 'おおきさ',
    '体長': 'たいちょう',
    '全長': 'ぜんちょう',
    '外国語名': 'がいこくごめい',
    '外国語': 'がいこくご',
    '学名': 'がくめい',
    '和名': 'わめい',
    '方言名': 'ほうげんめい',
    '島言葉': 'しまくとぅば',
    '読み方': 'よみかた',
    '写真': 'しゃしん',
    '動画': 'どうが',
    '拡大': 'かくだい',
    '詳細': 'しょうさい',
    '情報': 'じょうほう',

    // 検索・並び替え・設定UI
    '検索・絞り込み': 'けんさく・しぼりこみ',
    'キーワード検索': 'きーわーどけんさく',
    '絞り込み': 'しぼりこみ',
    '検索': 'けんさく',
    '並び替え': 'ならびかえ',
    '標準順': 'ひょうじゅんじゅん',
    '分類順': 'ぶんるいじゅん',
    'いいね順': 'いいねじゅん',
    '名前順': 'なまえじゅん',
    '一覧を見る': 'いちらんをみる',
    '一覧': 'いちらん',
    '表示件数': 'ひょうじけんすう',
    '該当なし': 'がいとうなし',
    'リセット': 'りせっと',
    'すべて': 'すべて',
    '表示言語': 'ひょうじげんご',
    '外観テーマ': 'がいかんてーま',
    '文字の大きさ': 'もじのおおきさ',
    '音声再生': 'おんせいさいせい',
    '再生速度': 'さいせいそくど',
    '日本語': 'にほんご',
    '標準': 'ひょうじゅん',
    'ゆっくり': 'ゆっくり',
    'やや速め': 'ややはやめ',
    'ライト': 'らいと',
    'ダーク': 'だーく',
    '設定': 'せってい',
    '閉じる': 'とじる',
    '保存': 'ほぞん',
    '変更': 'へんこう',
    '削除': 'さくじょ',
    '編集': 'へんしゅう',
    '追加': 'ついか',
    '登録': 'とうろく',
    '作成': 'さくせい',
    '解除': 'かいじょ',
    '完了': 'かんりょう',
    '戻る': 'もどる',
    '進む': 'すすむ',
    '前へ': 'まえへ',
    '次へ': 'つぎへ',
    'コピー': 'こぴー',
    '共有': 'きょうゆう',
    '通知': 'つうち',
    '同期': 'どうき',
    '公開図鑑': 'こうかいずかん',
    '閲覧モード': 'えつらんもーど',
    'ルビあり': 'るびあり',
    'ルビなし': 'るびなし',
    'ふりがな': 'ふりがな',

    // 動物・海洋生物・植物の分類・生息場所語彙
    '魚類': 'ぎょるい',
    '甲殻類': 'こうかくるい',
    '軟体動物': 'なんたいどうぶつ',
    '棘皮動物': 'きょくひどうぶつ',
    '刺胞動物': 'しほうどうぶつ',
    '両生類': 'りょうせいるい',
    '爬虫類': 'はちゅうるい',
    '哺乳類': 'ほにゅうるい',
    '鳥類': 'ちょうるい',
    '昆虫類': 'こんちゅうるい',
    '無脊椎動物': 'むせきついどうぶつ',
    '昆虫': 'こんちゅう',
    '植物': 'しょくぶつ',
    '動物': 'どうぶつ',
    '海藻': 'かいそう',
    '海草': 'うみくさ',
    '珊瑚': 'さんご',
    'サンゴ礁': 'さんごしょう',
    '礁池': 'しょうち',
    '干潟': 'ひがた',
    '岩礁': 'がんしょう',
    '砂底': 'さてい',
    '泥底': 'でいてい',
    'マングローブ': 'まんぐろーぶ',
    '汽水域': 'きすいいき',
    '淡水': 'たんすい',
    '河川': 'かせん',
    '渓流': 'けいりゅう',
    '海岸': 'かいがん',
    '森林': 'しんりん',
    '亜熱帯': 'あねったい',
    '熱帯': 'ねったい',
    '湿地': 'しっち',
    '草原': 'そうげん',
    '草地': 'くさち',
    '農耕地': 'のうこうち',
    '市街地': 'しがいち',
    '洞窟': 'どうくつ',
    '深海': 'しんかい',
    '外洋': 'がいよう',
    '沿岸': 'えんがん',
    '浅瀬': 'あさせ',
    '潮間帯': 'ちょうかんたい',
    '夜間': 'やかん',
    '昼間': 'ひるま',
    '群れ': 'むれ',
    '単独': 'たんどく',
    '共生': 'きょうせい',
    '擬態': 'ぎたい',
    '保護色': 'ほごしょく',
    '毒針': 'どくばり',
    '毒棘': 'どくきょく',
    '有毒': 'ゆうどく',
    '猛毒': 'もうどく',
    '食中毒': 'しょくちゅうどく',
    '繁殖期': 'はんしょくき',
    '産卵': 'さんらん',
    '孵化': 'ふか',
    '幼生': 'ようせい',
    '成体': 'せいたい',
    '稚魚': 'ちぎょ',
    '成魚': 'せいぎょ',
    '雌雄': 'しゆう',
    '体色': 'たいしょく',
    '模様': 'もよう',
    '斑点': 'はんてん',
    '背びれ': 'せびれ',
    '尾びれ': 'おびれ',
    '胸びれ': 'むなびれ',
    '触角': 'しょっかく',
    '触手': 'しょくしゅ',
    '甲羅': 'こうら',
    '貝殻': 'かいがら',
    '羽毛': 'うもう',
    '翼': 'つばさ',
    '嘴': 'くちばし',
    '花びら': 'はなびら',
    '果実': 'かじつ',
    '種子': 'しゅし',
    '樹皮': 'じゅひ',
    '根元': 'ねもと'
  };

  // 単漢字フォールバック読み（熟語辞書にない漢字用）
  const SINGLE_KANJI_READINGS = {
    '界': 'かい', '門': 'もん', '綱': 'こう', '目': 'もく', '科': 'か', '属': 'ぞく', '種': 'しゅ',
    '類': 'るい', '魚': 'さかな', '鳥': 'とり', '虫': 'むし', '貝': 'かい', '蟹': 'かに', '蝦': 'えび',
    '海老': 'えび', '亀': 'かめ', '蛇': 'へび', '蛙': 'かえる', '蝶': 'ちょう', '蛾': 'が', '蜂': 'はち',
    '蟻': 'あり', '蜘蛛': 'くも', '蛍': 'ほたる', '蜻蛉': 'とんぼ', '蝉': 'せみ', '蟹': 'かに',
    '鮫': 'さめ', 'エイ': 'えい', '鯨': 'くじら', 'イルカ': 'いるか', '蛸': 'たこ', '烏賊': 'いか',
    '珊瑚': 'さんご', '海': 'うみ', '川': 'かわ', '山': 'やま', '森': 'もり', '林': 'はやし', '島': 'しま',
    '岩': 'いわ', '砂': 'すな', '泥': 'どろ', '石': 'いし', '木': 'き', '草': 'くさ', '花': 'はな',
    '葉': 'は', '実': 'み', '根': 'ね', '幹': 'みき', '枝': 'えだ', '色': 'いろ', '形': 'かたち',
    '体': 'からだ', '頭': 'あたま', '目': 'め', '口': 'くち', '歯': 'は', '尾': 'お', '羽': 'はね',
    '脚': 'あし', '足': 'あし', '爪': 'つめ', '角': 'つの', '殻': 'から', '骨': 'ほね', '鱗': 'うろこ',
    '毒': 'どく', '針': 'はり', '棘': 'とげ', '牙': 'きば', '爪': 'つめ',
    '大': 'おお', '小': 'ちい', '長': 'なが', '短': 'みじか', '広': 'ひろ', '狭': 'せま',
    '深': 'ふか', '浅': 'あさ', '高': 'たか', '低': 'ひく', '強': 'つよ', '弱': 'よわ',
    '多': 'おお', '少': 'すく', '新': 'あたら', '古': 'ふる', '美': 'うつく', '珍': 'めずら',
    '赤': 'あか', '青': 'あお', '黄': 'き', '緑': 'みどり', '白': 'しろ', '黒': 'くろ', '茶': 'ちゃ',
    '紫': 'むらさき', '桃': 'もも', '金': 'きん', '銀': 'ぎん',
    '春': 'はる', '夏': 'なつ', '秋': 'あき', '冬': 'ふゆ', '朝': 'あさ', '昼': 'ひる', '夜': 'よる',
    '北': 'きた', '南': 'みなみ', '東': 'ひがし', '西': 'にし',
    '名': 'な', '称': 'しょう', '記': 'き', '録': 'ろく', '数': 'かず', '順': 'じゅん',
    '全': 'ぜん', '部': 'ぶ', '他': 'ほか', '例': 'れい', '約': 'やく', '以': 'い', '上': 'じょう',
    '下': 'か', '内': 'ない', '外': 'がい', '前': 'まえ', '後': 'あと', '間': 'あいだ', '中': 'なか',
    '表': 'おもて', '裏': 'うら', '横': 'よこ', '縦': 'たて', '側': 'がわ', '辺': 'あたり',
    '特': 'とく', '別': 'べつ', '重': 'じゅう', '要': 'よう', '必': 'ひつ', '須': 'す',
    '可': 'か', '能': 'のう', '不': 'ふ', '未': 'み', '無': 'む', '有': 'ゆう',
    '選': 'せん', '択': 'たく', '定': 'てい', '決': 'けつ', '確': 'かく', '認': 'にん',
    '表': 'ひょう', '示': 'じ', '非': 'ひ', '開': 'かい', '閉': 'へい',
    '観': 'かん', '察': 'さつ', '発': 'はっ', '見': 'けん', '護': 'ご', '保': 'ほ', '全': 'ぜん',
    '絶': 'ぜつ', '滅': 'めつ', '危': 'き', '惧': 'ぐ', '天': 'てん', '然': 'ねん', '記': 'き', '念': 'ねん',
    '物': 'ぶつ', '危': 'き', '険': 'けん', '件': 'けん', '覧': 'らん', '専': 'せん', '用': 'よう',
    '齢': 'れい', '歳': 'さい', '年': 'ねん', '月': 'がつ', '日': 'にち', '生': 'せい',
    '学': 'がく', '校': 'こう', '級': 'きゅう', '低': 'てい', '高': 'こう',
    '絵': 'え', '図': 'ず', '館': 'かん', '鑑': 'かん', '頁': 'ぺーじ', '項': 'こう',
    '欄': 'らん', '枠': 'わく', '線': 'せん', '点': 'てん', '丸': 'まる', '星': 'ほし',
    '盾': 'たて', '王': 'おう', '冠': 'かんむり', '警': 'けい', '告': 'こく', '旗': 'はた', '波': 'なみ',
    '個': 'こ', '複': 'ふく', '単': 'たん', '一': 'いち', '括': 'かつ', '反': 'はん', '映': 'えい',
    '整': 'せい', '理': 'り', '替': 'か', '並': 'なら', '順': 'じゅん',
    '載': 'さい', '読': 'よ', '込': 'こ', '書': 'か', '出': 'だ', '入': 'い', '力': 'りょく',
    '送': 'そう', '信': 'しん', '受': 'じゅ', '取': 'しゅ', '得': 'とく',
    '連': 'れん', '携': 'けい', '接': 'せつ', '続': 'ぞく', '切': 'せつ', '断': 'だん',
    '端': 'たん', '末': 'まつ', '画': 'が', '面': 'めん', '音': 'おん', '声': 'せい',
    '話': 'わ', '言': 'げん', '語': 'ご', '訳': 'やく', '文': 'ぶん', '章': 'しょう',
    '説': 'せつ', '明': 'めい', '注': 'ちゅう', '意': 'い', '警': 'けい', '戒': 'かい',
    '棲': 'す', '住': 'す', '泳': 'およ', '飛': 'と', '走': 'はし', '歩': 'ある', '鳴': 'な', '啼': 'な',
    '食': 'た', '餌': 'えさ', '捕': 'つか', '獲': 'え', '狙': 'ねら', '隠': 'かく', '潜': 'ひそ',
    '育': 'そだ', '増': 'ふ', '減': 'へ', '守': 'まも', '傷': 'きず', '刺': 'さ', '噛': 'か', '咬': 'か'
  };

  const SORTED_COMPOUND_KEYS = Object.keys(COMPOUND_READINGS).sort((a, b) => b.length - a.length);
  // 高速検索用先頭文字インデックス
  const COMPOUND_BY_FIRST = new Map();
  SORTED_COMPOUND_KEYS.forEach((k) => {
    const first = k[0];
    if (!COMPOUND_BY_FIRST.has(first)) COMPOUND_BY_FIRST.set(first, []);
    COMPOUND_BY_FIRST.get(first).push(k);
  });

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /**
   * 文字列内に指定学年より難しい漢字が含まれているか判定
   */
  function hasHardKanji(text, maxGrade) {
    const str = String(text || '');
    for (const ch of str) {
      if (isKanjiChar(ch) && getKanjiGrade(ch) > maxGrade) {
        return true;
      }
    }
    return false;
  }

  /**
   * テキスト内の「maxGrade より上の学年の漢字」に <ruby> を付与した HTML を返す
   */
  function toRubyHtml(text, maxGrade = 3) {
    const str = String(text || '');
    if (!str || maxGrade >= 7) return escapeHtml(str);
    if (!hasHardKanji(str, maxGrade)) return escapeHtml(str);

    let out = '';
    let i = 0;
    while (i < str.length) {
      const ch = str[i];
      const candidates = COMPOUND_BY_FIRST.get(ch);
      let matchedKey = '';
      if (candidates) {
        for (let c = 0; c < candidates.length; c++) {
          const k = candidates[c];
          if (str.startsWith(k, i)) {
            matchedKey = k;
            break;
          }
        }
      }

      if (matchedKey) {
        if (hasHardKanji(matchedKey, maxGrade)) {
          const reading = COMPOUND_READINGS[matchedKey];
          out += `<ruby class="ym-ruby">${escapeHtml(matchedKey)}<rt>${escapeHtml(reading)}</rt></ruby>`;
        } else {
          out += escapeHtml(matchedKey);
        }
        i += matchedKey.length;
        continue;
      }

      if (isKanjiChar(ch) && getKanjiGrade(ch) > maxGrade) {
        const rd = SINGLE_KANJI_READINGS[ch];
        if (rd) {
          out += `<ruby class="ym-ruby">${escapeHtml(ch)}<rt>${escapeHtml(rd)}</rt></ruby>`;
        } else {
          out += escapeHtml(ch);
        }
      } else {
        out += escapeHtml(ch);
      }
      i += 1;
    }
    return out;
  }

  /**
   * 生き物名など（読みが分かっている場合）のルビ付きHTML
   */
  function renderNameWithReadingHtml(name, reading, maxGrade = 3, enabled = true) {
    const n = String(name || '');
    if (!enabled || maxGrade >= 7 || !hasHardKanji(n, maxGrade)) {
      return escapeHtml(n);
    }
    const r = String(reading || '').trim();
    if (r) {
      return `<ruby class="ym-ruby">${escapeHtml(n)}<rt>${escapeHtml(r)}</rt></ruby>`;
    }
    return toRubyHtml(n, maxGrade);
  }

  /**
   * 生年月日 (YYYY-MM-DD) から年齢・日本の学年を計算する
   * 日本の学校年度は 4月2日〜翌年4月1日生まれが同学年
   */
  function computeUserAgeAndGrade(birthDateStr, nowDate = new Date()) {
    const raw = String(birthDateStr || '').trim();
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
    if (!m) {
      return { valid: false, age: null, grade: null, isElementary: false, isYoung: false, label: '' };
    }
    const by = Number(m[1]);
    const bm = Number(m[2]);
    const bd = Number(m[3]);
    const birth = new Date(by, bm - 1, bd);
    if (
      Number.isNaN(birth.getTime()) ||
      birth.getFullYear() !== by ||
      birth.getMonth() !== bm - 1 ||
      birth.getDate() !== bd ||
      birth > nowDate
    ) {
      return { valid: false, age: null, grade: null, isElementary: false, isYoung: false, label: '' };
    }

    const ny = nowDate.getFullYear();
    const nm = nowDate.getMonth() + 1;
    const nd = nowDate.getDate();

    let age = ny - by;
    if (nm < bm || (nm === bm && nd < bd)) {
      age -= 1;
    }

    // 年度計算（4月1日生まれは前年度扱い）
    const birthNendo = bm < 4 || (bm === 4 && bd === 1) ? by - 1 : by;
    const curNendo = nm < 4 || (nm === 4 && nd === 1) ? ny - 1 : ny;
    const gradeRaw = curNendo - birthNendo - 6; // 小1 = 1, 小6 = 6

    if (gradeRaw <= 0) {
      return {
        valid: true,
        age,
        grade: 1,
        isElementary: true,
        isYoung: true,
        label: `未就学（${age}歳）`
      };
    }
    if (gradeRaw >= 1 && gradeRaw <= 6) {
      return {
        valid: true,
        age,
        grade: gradeRaw,
        isElementary: true,
        isYoung: true,
        label: `小学${gradeRaw}年生（${age}歳）`
      };
    }
    return {
      valid: true,
      age,
      grade: gradeRaw,
      isElementary: false,
      isYoung: false,
      label: age < 16 ? `中学生（${age}歳）` : `${age}歳`
    };
  }

  // DOM ノード単位で可逆的にルビを適用／解除する
  const RUBY_SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'INPUT', 'SELECT', 'OPTION', 'CODE', 'PRE', 'SVG', 'RUBY', 'RT', 'RP']);
  const rubyOrigTextMap = new WeakMap();

  function restoreRubyNodes(rootEl) {
    if (!rootEl) return;
    const wrapped = rootEl.querySelectorAll('.ym-ruby-node');
    wrapped.forEach((span) => {
      const orig = rubyOrigTextMap.get(span) ?? span.textContent;
      const txt = document.createTextNode(orig);
      span.replaceWith(txt);
    });
  }

  function applyRubyToRoot(rootEl, maxGrade = 3, enabled = true) {
    if (!rootEl) return;
    restoreRubyNodes(rootEl);
    if (!enabled || maxGrade >= 7) return;

    const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const val = node.nodeValue;
        if (!val || !val.trim()) return NodeFilter.FILTER_REJECT;
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        if (RUBY_SKIP_TAGS.has(parent.tagName)) return NodeFilter.FILTER_REJECT;
        if (parent.closest('[data-no-ruby], ruby, .ym-ruby-node, code, pre, svg')) {
          return NodeFilter.FILTER_REJECT;
        }
        if (!hasHardKanji(val, maxGrade)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });

    const targets = [];
    let cur;
    while ((cur = walker.nextNode())) {
      targets.push(cur);
    }

    targets.forEach((textNode) => {
      const orig = textNode.nodeValue;
      const html = toRubyHtml(orig, maxGrade);
      if (!html.includes('<ruby')) return;
      const span = document.createElement('span');
      span.className = 'ym-ruby-node';
      rubyOrigTextMap.set(span, orig);
      span.innerHTML = html;
      textNode.replaceWith(span);
    });
  }

  global.YAEYAMA_RUBY = {
    isKanjiChar,
    getKanjiGrade,
    hasHardKanji,
    toRubyHtml,
    renderNameWithReadingHtml,
    computeUserAgeAndGrade,
    applyRubyToRoot,
    restoreRubyNodes
  };
})(window);
