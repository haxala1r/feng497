# Operatör arayüzü

Enkaz altındaki robotu süren operatör için tek sayfalık HTML/CSS/JS arayüz.
Hiçbir kütüphane veya internet bağlantısı gerektirmez (robotun WiFi ağına bağlıyken internet yoktur).

| Dosya | Ne işe yarar |
|---|---|
| `index.html`, `style.css`, `app.js` | Arayüzün kendisi |
| `mock-robot.js` | Robotu taklit eder (firmware ile aynı API). Arayüzün "Demo" modu bunu kullanır. |
| `mock-server.js` | Aynı sahte robotu gerçek bir HTTP sunucusu olarak çalıştırır. |

## Mac'te çalıştırma

**En kolayı (kurulum yok):** `web` klasöründeki `index.html` dosyasına çift tıkla. Tarayıcıda açılır, "Demo" modunda sahte robotla çalışır.

**Gerçek HTTP istekleriyle test (Node.js gerekir):**
1. https://nodejs.org adresinden LTS sürümünü indirip kur (bir kere).
2. Terminal'i aç, proje klasörüne git: `cd ~/Downloads/feng497` (klasör nerede ise).
3. `node web/mock-server.js` yaz. "Sahte robot hazır" yazısını görünce tarayıcıda `http://localhost:8080` aç.
4. Sağ üstteki Bağlantı menüsünden "Yerel sunucu"yu seç. Kapatmak için Terminal'de `Ctrl + C`.

**Gerçek robotla:** Mac'i `RescueRobot` WiFi ağına bağla (şifre firmware'de), sayfayı aç, "Gerçek robot" seç.
Sayfa `https` bir siteden açılmamalı, tarayıcı `http://192.168.4.1` isteklerini engeller.
Tarayıcı "yerel ağdaki cihazlara erişim" izni sorarsa izin ver.

## Robotla nasıl konuşur

1. Arduino kendi WiFi ağını açar (telefonun hotspot'u gibi). Bilgisayar bu ağa bağlanır, robotun adresi `192.168.4.1` olur.
2. Arayüz robota normal bir web adresi ister gibi istek atar: `http://192.168.4.1/move?dir=forward&speed=180`.
3. Arduino isteği okur, motorları çalıştırır ve cevap olarak kısa bir JSON metni gönderir: `{ "ok": true, "state": "moving", ... }`.
4. Arayüz bunu her 150 ms'de bir tekrarlar: tuş basılıysa `/move`, bırakılınca `/stop`, diğer zamanlarda `/status`. Yaklaşık 0,6 saniyede bir de `/thermal` ile 8x8 sıcaklık tablosunu çeker.
5. Güvenlik: Arduino yarım saniye hiç istek almazsa (bağlantı koptu demektir) motorları kendisi durdurur. Arayüz de bağlantı koparsa kırmızı uyarı gösterir.

Kullanılan adresler ve cevaplar repodaki ana `README.md` "API Contract" bölümüyle birebir aynıdır.

## Kısayollar ve uyarılar

- W A S D veya ok tuşları sürüş (basılı tut), Boşluk acil durdurma, 1/2/3 hız, K tespiti kaydet.
- Uyarılar: bağlantı kopması, 45°'yi aşan eğim, 28-42 °C (olası canlı) ve 50 °C üstü. Eşikler `app.js` başında.
- Ana ekran canlı kamera. Termal görüntü köşede küçük pencere, kameranın üstünde katman ya da kapalı olabilir. Kamera adresi girilmemişse termal görüntü büyük alanda gösterilir. Demo modunda robotun hareketine göre değişen sahte bir enkaz görüntüsü çizilir.
- Ayarlar: görünüm, robot adresi, kamera yayını adresi (kamera Arduino'dan ayrı çalışır, MJPEG), termal görüntüyü aynalama.
