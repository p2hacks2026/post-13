# SVYAZ-7 :: SECURE LINE 07

ピアノの鍵盤(TSDK-61 + ESP32 の BLE キーボード)で打った文字を、スパイの通信端末風の画面でやりとりする Next.js アプリ。映画撮影用(案B 緑燐光端末)。

- 画面は 1920×1080 固定。ウィンドウの大きさに合わせて拡大・縮小する
- 2 人のスパイが交互に打つ。同じ画面でも、離れた 2 台でも使える(→「離れた 2 台で使う」)。ENTER で送信 → 相手側で解読の演出 → 解読が終わると相手の手番
- 鍵を押すたびに(Space・Enter・Backspace も含めて)、曲の次の音をブラウザから鳴らす(`public/songs/senmeri.mid`)
- 音はブラウザの中で作っている(Web Audio)。音のための外部の音源やライブラリは使っていない

## 起動

```bash
npm install
npm run dev        # http://localhost:3000
```

撮影本番は、開発サーバーより本番ビルドの方が安定します。

```bash
npm run build
npm start
```

フォント(VT323)はビルド時にダウンロードして同梱されるので、一度ビルドすれば撮影現場がオフラインでも表示できます。

## 離れた 2 台で使う

Supabase Realtime で、送信した文を相手の画面に届ける。テーブルの作成は不要。

### 準備(最初の 1 回)

1. [Supabase](https://supabase.com/dashboard) でプロジェクトを作る
2. Realtime の Settings で、公開チャンネルへの接続(Allow public access)がオンになっていることを確認する
3. `.env.example` を `.env.local` にコピーし、プロジェクトの URL と publishable キーを入れる(secret キーは入れない)
4. サーバーを起動し直す。公開する場合は、公開先の環境変数にも同じ 2 つを設定してからビルドする

### 開き方

同じ `room` を指定し、片方を `agent=A`、もう片方を `agent=B` で開く。

```
/?room=otonari-8f3k2&agent=A
/?room=otonari-8f3k2&agent=B
```

- `room` は半角英数・`-`・`_` で 64 文字まで。**部屋の名前を知っている人は誰でも読み書きできる**ので、推測されにくい名前にする。秘密の内容は送らないこと
- 打てるのは自分の手番のときだけ。F7(手番)と F8(やり直し)は相手の画面にも効く
- 回線の状態は画面の下に出る: `LINK OK` / `PEER OFFLINE`(相手がいない)/ `LINK DOWN`(自分が切れている。入力は残り、送信は復帰後)/ `AGENT A IN USE ELSEWHERE`(同じ側で 2 か所から開いている)
- 相手がいないあいだに送った分は、相手がつながったときに届く。ただしログはサーバーに保存していないので、両方の画面を閉じると消える
- 何も付けずに `/` を開くと、今まで通り 1 台だけで動く(通信しない)

### 公開(Cloudflare Pages)

静的サイトとして `out/` に書き出して公開する。Supabase の 2 つの値はビルドのときに埋め込まれるので、`.env` か `.env.local` に入れてから実行する。

```bash
npm run build
npx wrangler@4 pages deploy out --project-name spy-terminal --branch main
```

GitHub に push しただけでは公開版は変わらない。変更したら、上の 2 行をもう一度実行する。

## 撮影の手順

1. ESP32 を PC に BLE キーボードとしてペアリングする
2. **PC の入力を「英数(直接入力)」にする**。日本語入力がオンだと、画面の上に `IME ON` と黄色で出る
3. ブラウザでページを開き、F11 で全画面にする(マウスカーソルは画面上では消える)
4. 起動画面で何か鍵を押す → 音が使えるようになり、起動の演出のあとメイン画面になる
5. テイクが終わったら F8 で起動画面に戻る(ログ・入力・曲の位置がリセットされる)

## キー

| キー | 動き |
|---|---|
| 鍵盤の文字(A〜Z・? ! , . -) | 入力。曲が 1 音進む |
| SPC / DEL | 空白 / 1 文字消す。曲が 1 音進む |
| ENT | 送信。曲が 1 音進む |
| F7(PC のキーボード) | 手番を入れ替える(監督用) |
| F8(PC のキーボード) | テイクのやり直し(起動画面に戻る) |
| F9(PC のキーボード) | 入力中の文を消す |
| F10(PC のキーボード) | 送信 |

F7〜F10 では曲は進みません。

注意:
- BLE キーボードと PC のキーボードは、ブラウザからは区別できません。撮影中は PC のキーボードを触らないこと
- 今の鍵盤の配置には **C・L・Q・V がない**ので、台詞は「CHI → TI」「TSUCHI → TUTI」のように、C を使わない綴りで書く

## 変えたいとき

| 変えたいもの | 場所 |
|---|---|
| 工作員のコードネーム・最初の手番・画面上部の文言 | `lib/config.ts` |
| 1 通の最大文字数・ログに残す件数・解読の速さ | `lib/config.ts` |
| 曲 | MIDI を `public/songs/` に置き、`lib/config.ts` の `SONG_URL` を変える |
| 旋律だけ / 和音も鳴らす | `lib/config.ts` の `SONG_MODE`(`melody` / `chords`) |
| 鍵盤の配置 | `lib/keymap.ts` の `LAYOUT`(ESP32 の .ino の `LAYOUT` と同じにすること) |
| 音色 | `lib/synth.ts`(倍音の強さ `HARM`、最低の長さ `MIN_LEN` など) |
| 色・文字の大きさ | `app/globals.css` |

## ファイル

```
app/
  layout.tsx        フォント(VT323)の読み込み
  page.tsx
  globals.css       見た目のすべて
components/
  RemoteTerminal.tsx  URL の指定(room・agent)を読む
  Terminal.tsx      全体の状態・キー入力・音・解読のアニメーション
  Stage.tsx         1920×1080 に固定して拡大・縮小
  BootScreen.tsx    起動画面
  Header.tsx / AgentCard.tsx / MessageLog.tsx / ComposeLine.tsx / PianoBar.tsx / Footer.tsx
lib/
  config.ts         撮影に合わせて変える値
  keymap.ts         鍵盤の配置(.ino と同じ)と、キー入力 → 文字
  terminalState.ts  画面の状態(手番・入力中の文・ログ)と reducer
  midi.ts           MIDI ファイルの読み込み(ライブラリなし)
  link.ts           相手の端末との通信(Supabase Realtime)
  synth.ts          ピアノ風の音(Web Audio)
  song.ts           押すたびに曲を 1 音進める
  cipher.ts         解読中の記号・進捗バーなどの表示用
```

## 曲の著作権

`senmeri.mid`(戦場のメリークリスマス)は著作権の保護期間中の曲です。作品を上映・公開する場合は、JASRAC などへの利用の手続きが必要になることがあります。
