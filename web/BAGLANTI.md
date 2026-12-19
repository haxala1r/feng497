# Arayüz kodu Arduino koduna nasıl bağlanıyor

Kısaca: iki kod arasında kablo veya özel bir kütüphane yok. Arduino küçük bir **web sunucusu**,
arayüz de o sunucuya istek atan bir **web sayfası**. Ortak dilleri HTTP adresleri ve JSON metni.

```
 Tarayıcı (app.js)                       WiFi "RescueRobot"                Arduino (main.ino)
 ─────────────────                       ──────────────────                ──────────────────
 fetch("http://192.168.4.1/move?dir=forward&speed=180")  ───────────►  handleClient() → handleMove() → drive()
 showState(cevap)   ◄───────────  { "ok": true, "state": "moving", ... }  ◄──  sendState()
```

## 1. İsteği gönderen yer (web/app.js)

Her 150 ms'de bir `tick()` çalışır ve duruma göre tek bir adres ister:

```js
// web/app.js · tick()
if (ui.stopPending)   r = await api("/stop");                                    // tuş bırakıldı / DUR
else if (ui.held)     r = await api(`/move?dir=${ui.held}&speed=${$("speed").value}`); // tuş basılı
else                  r = await api("/status");                                  // sadece izle
if (ui.tick++ % 4 === 0) th = await api("/thermal");                             // ~0,6 sn'de bir
```

`api()` asıl isteği yapar. Gerçek robot modunda adresin başı `http://192.168.4.1` olur:

```js
// web/app.js · api()
const res = await fetch(base() + target, { signal: ctrl.signal });   // ör. http://192.168.4.1/status
const body = res.status === 204 ? null : await res.json();          // JSON metnini nesneye çevir
```

## 2. İsteği karşılayan yer (firmware/main/main.ino)

Arduino gelen isteğin ilk satırını (`GET /move?dir=forward&speed=180 HTTP/1.1`) okur, yolu ayırır ve eşleştirir:

```cpp
// firmware/main/main.ino · handleClient()
if (strcmp(path, "/ping") == 0)         { lastFeed = millis(); respond(client, 204, ...); }
else if (strcmp(path, "/move") == 0)    { lastFeed = millis(); handleMove(client, query); }
else if (strcmp(path, "/stop") == 0)    { lastFeed = millis(); stop(); sendState(client); }
else if (strcmp(path, "/status") == 0)  { lastFeed = millis(); sendState(client); }
else if (strcmp(path, "/thermal") == 0) { lastFeed = millis(); sendThermal(client); }
```

`handleMove()` `dir` ve `speed` değerlerini okuyup `drive()` ile motor pinlerine PWM verir,
sonra `sendState()` durumu JSON olarak geri yollar. Her cevapta `Access-Control-Allow-Origin: *`
başlığı var; bu olmasa tarayıcı cevabı sayfaya vermezdi.

## 3. Hangi arayüz parçası hangi uç noktayı kullanıyor

| Arayüzde | İstek | Arduino'da | Cevaptan kullanılan |
|---|---|---|---|
| Yön tuşları / W A S D (basılıyken) | `/move?dir=…&speed=…` | `handleMove()` → `drive()` | `state`, `dir`, `speed` |
| Tuş bırakılınca, DUR, Boşluk | `/stop` | `stop()` | `state` |
| Boşta (tuş yokken) | `/status` | `sendState()` | `pitch`, `roll`, `rollover_warning`, `max_temp` |
| Termal görüntü, sıcak nokta halkası | `/thermal` | `sendThermal()` | `pixels` (64 değer) |
| Hız kaydırıcısı | `/move` içindeki `speed` | `constrain(atoi(value), 0, 255)` | — |
| Sıcaklık grafiği, "olası canlı" uyarısı | `/status` | `maxTemp` | `max_temp` |
| Robot çizimindeki eğim, devrilme uyarısı | `/status` | `pitch()`, `roll()` | `pitch`, `roll`, `rollover_warning` |

## 4. Güvenlik: watchdog

Her istek Arduino'da `lastFeed`'i günceller. `loop()` içinde:

```cpp
if (currentState == MOVING && millis() - lastFeed > WATCHDOG_MS) stop();   // 500 ms
```

Arayüz 150 ms'de bir istek attığı için normalde bu hiç tetiklenmez. WiFi koparsa istekler
ulaşmaz, robot yarım saniye içinde kendi kendine durur. Arayüz de istek 400 ms içinde
cevaplanmazsa "Bağlantı yok" gösterir ve sürüş tuşlarını kilitler.

## 5. Robot olmadan deneme

`web/mock-robot.js` firmware'deki aynı adresleri ve JSON alanlarını taklit eder. Demo modunda
`api()` fetch yerine bunu çağırır; `node web/mock-server.js` ise aynı şeyi gerçek bir HTTP
sunucusu olarak `localhost:8080`'de çalıştırır, böylece `fetch` yolu da robot olmadan test edilir.
