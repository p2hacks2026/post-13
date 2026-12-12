// TSDK-61 → BLE キーボード for ESP32 (Freenove ESP32-WROOM)
// 英語入力の配置(文字の出現頻度にもとづく。lib/keymap.ts の LAYOUT と同じ内容にしておくこと)で
// 押した鍵を、BLE のキーボードとしてスマホ・PC へ送る版。
// シリアルモニタ(115200bps)にも、押した鍵と入力中の文字を表示する。音はまだ入れていない。
//
// 必要なライブラリ(Arduino IDE のライブラリマネージャで検索してインストール)
//   ・HijelHID_BLEKeyboard (0.6.0 以降)   ※ESP32 ボードパッケージ 3.3.7 以降が必要
//   ・NimBLE-Arduino (2.3.8 以降)           ※上のライブラリが依存するので、一緒に入る
//
// スマホ側
//   1) 初めに、スマホの Bluetooth 設定を開き、キーボード「Memo Pad」とペアリングする
//   2) メモ帳などを開き、英語入力に切り替えておく
//   3) 鍵: スペース=Space、確定=Enter、削除=Backspace
//
// 配線(GPIO番号)
//   青ケーブル   1〜8 (読み取り側) → 13 21 32 33 25 26 27 14 (青1=13, 青2=21, 青3〜8=32 33 25 26 27 14)
//       ※ すべて内部プルアップを使うので外付け抵抗は不要(GPIO12 は使わない)
//       ※ 12 は起動時に HIGH だと起動に失敗するので、読み取り側には使わない
//   水色ケーブル 1〜8 (駆動側)     → 右のピン列を上から: 23 22 / 19 18 5 17 16 4
//       (TX・RX・GND をはさんで、23・22 と 19〜4 の2か所に分かれる)
//   鍵盤の線に 5V は絶対につながない(ESP32 は 3.3V)
//   起動中(リセット直後)は鍵を押さないこと(GPIO5 は起動時の設定に使われる)
//
// 鍵の番号 = (水色側の番号 0〜7) * 8 + (青側の番号 0〜7)。最低音(C2)が 0 番。
// MIDIノート = 36 + 鍵の番号。

const uint8_t READ_PINS[8]  = {13, 21, 32, 33, 25, 26, 27, 14};
const uint8_t DRIVE_PINS[8] = {23, 22, 19, 18, 5, 17, 16, 4};

#include <HijelHID_BLEKeyboard.h>

HijelHID_BLEKeyboard keyboard("iPhone 9 Pro Max");  // スマホの Bluetooth 設定に出る名前(29文字まで)

const uint8_t BASE_MIDI = 36;  // 最低音 C2
const uint8_t NUM_KEYS = 61;

// 配置: 英語の文字の出現頻度(Norvig, Mayzner Revisited)にもとづく。
//   頻度の高い文字を左右それぞれの手の中央に置く(ピークは左手 e、右手 t)。
//   左手は母音と y g c f p、右手は子音。頻度の低い文字(k v / j q z x)は黒鍵。
//   空白(SPC)は中央(F4)。その左が DEL、右が ENT。
//   白鍵(F4 = 65 が中央):
//     ? ! , .  y g u i a [e] o c f p  _ _  DEL SPC ENT  _ _  b w d r s [t] n h l m  _ -
struct KeyDef { uint8_t midi; char sym; };
const KeyDef LAYOUT[] = {
  // 記号(左端): C2 ? / D2 ! / E2 , / F2 .
  {36, '?'}, {38, '!'}, {40, ','}, {41, '.'},
  // 左手: G2 y / A2 g / B2 u / C3 i / D3 a / E3 e / F3 o / G3 c / A3 f / B3 p
  {43, 'y'}, {45, 'g'}, {47, 'u'}, {48, 'i'}, {50, 'a'}, {52, 'e'}, {53, 'o'}, {55, 'c'}, {57, 'f'}, {59, 'p'},
  // 中央: E4 削除(Backspace) / F4 スペース / G4 確定(Enter)
  {64, '\b'}, {65, ' '}, {67, '\n'},
  // 右手: C5 b / D5 w / E5 d / F5 r / G5 s / A5 t / B5 n / C6 h / D6 l / E6 m
  {72, 'b'}, {74, 'w'}, {76, 'd'}, {77, 'r'}, {79, 's'}, {81, 't'}, {83, 'n'}, {84, 'h'}, {86, 'l'}, {88, 'm'},
  // 記号(右端): G6 -
  {91, '-'},
  // 黒鍵(頻度の低い文字): G#2 k / A#2 v / C#5 j / D#5 q / C#6 z / D#6 x
  {44, 'k'}, {46, 'v'}, {73, 'j'}, {75, 'q'}, {85, 'z'}, {87, 'x'},
};

// 押した文字をいったん貯めて、スキャンが1周したあとに BLE で送る(送信中に鍵の読み取りが止まらないように)
char sendQueue[64];
uint8_t qHead = 0, qTail = 0;
void enqueue(char c) {
  uint8_t next = (qTail + 1) % sizeof(sendQueue);
  if (next != qHead) { sendQueue[qTail] = c; qTail = next; }  // いっぱいなら捨てる
}

// 1文字を、キーボードの物理キーとして送る(US 配列の位置。! と ? は Shift つき)
void sendChar(char c) {
  if (c >= 'a' && c <= 'z') keyboard.tap((uint8_t)(KEY_A + (c - 'a')));
  else if (c == ' ')  keyboard.tap(KEY_SPACE);
  else if (c == '\n') keyboard.tap(KEY_RETURN);
  else if (c == '\b') keyboard.tap(KEY_BACKSPACE);
  else if (c == '-')  keyboard.tap(KEY_MINUS);
  else if (c == '.')  keyboard.tap(KEY_DOT);
  else if (c == ',')  keyboard.tap(KEY_COMMA);
  else if (c == '!')  keyboard.tap(KEY_1, KEY_MOD_LSHIFT);
  else if (c == '?')  keyboard.tap(KEY_SLASH, KEY_MOD_LSHIFT);
}

char symOf[NUM_KEYS];     // 鍵の番号 → 文字(0 = 未割り当て)
uint8_t state[8];         // 確定した状態
uint8_t prevRaw[8];       // 前回の読み取り結果(チャタリング対策用)
String typed;             // いま打っている文字(シリアルで確認用)

void setup() {
  Serial.begin(115200);
  for (const auto &k : LAYOUT) {
    uint8_t idx = k.midi - BASE_MIDI;
    if (idx < NUM_KEYS) symOf[idx] = k.sym;
  }
  for (uint8_t i = 0; i < 8; i++) {
    // 読み取りピンは内部プルアップを使う
    pinMode(READ_PINS[i], READ_PINS[i] >= 34 ? INPUT : INPUT_PULLUP);
    pinMode(DRIVE_PINS[i], INPUT);  // 使っていない駆動線は Hi-Z にしておく
  }
  keyboard.setLogLevel(HIDLogLevel::Normal);
  keyboard.begin();
  Serial.println(F("READY: スマホの Bluetooth 設定から「Memo Pad」とペアリングしてください"));
}

// 駆動線 d を LOW にして、青の8本を読む(LOW = つながった)
uint8_t readRow(uint8_t d) {
  pinMode(DRIVE_PINS[d], OUTPUT);
  digitalWrite(DRIVE_PINS[d], LOW);
  delayMicroseconds(30);
  uint8_t bits = 0;
  for (uint8_t s = 0; s < 8; s++) {
    if (digitalRead(READ_PINS[s]) == LOW) bits |= (1u << s);
  }
  pinMode(DRIVE_PINS[d], INPUT);
  return bits;
}

void onKey(uint8_t idx, bool pressed) {
  uint8_t midi = BASE_MIDI + idx;
  Serial.print(pressed ? '+' : '-');
  Serial.print(idx);
  Serial.print(F("  midi="));
  Serial.print(midi);
  if (!pressed) {
    Serial.println();
    return;
  }
  char c = (idx < NUM_KEYS) ? symOf[idx] : 0;
  Serial.print(F("  -> "));
  if (c == 0) {
    Serial.println(F("(未割り当て)"));
    return;
  }
  enqueue(c);
  if (c == '\n') {
    Serial.println(F("[確定]"));
    Serial.print(F("確定: "));
    Serial.println(typed);
    typed = "";
    return;
  }
  if (c == '\b') {
    Serial.println(F("[削除]"));
    if (typed.length() > 0) typed.remove(typed.length() - 1);
  } else if (c == ' ') {
    Serial.println(F("[スペース]"));
    typed += c;
  } else {
    Serial.println(c);
    typed += c;
  }
  Serial.print(F("入力中: "));
  Serial.println(typed);
}

void loop() {
  for (uint8_t d = 0; d < 8; d++) {
    uint8_t raw = readRow(d);
    // 2回連続で同じ結果になったら確定
    if (raw == prevRaw[d] && raw != state[d]) {
      uint8_t diff = raw ^ state[d];
      for (uint8_t s = 0; s < 8; s++) {
        if (diff & (1u << s)) onKey(d * 8 + s, raw & (1u << s));
      }
      state[d] = raw;
    }
    prevRaw[d] = raw;
  }
  // 貯めた文字を送る(ペアリング済みのときだけ。そうでなければ捨てる)
  while (qHead != qTail) {
    char c = sendQueue[qHead];
    qHead = (qHead + 1) % sizeof(sendQueue);
    if (keyboard.isPaired()) sendChar(c);
  }
}
