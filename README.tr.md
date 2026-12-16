<p align="center">
  <img src="src-tauri/icons/source.png" width="128" height="128" alt="Chips Sound simgesi">
</p>

<h1 align="center">Chips Sound</h1>

<p align="center">
  <b>Her mikrofon. Her kanal. Ayrı bir kayıt.</b><br>
  macOS için ücretsiz, açık kaynak çok kanallı ses kaydedici.
</p>

<p align="center">
  <a href="https://github.com/osmanndmrc/chips-sound/releases/latest"><b>macOS için indir</b></a> ·
  <a href="https://chips.papership.digital">Web sitesi</a> ·
  <a href="README.md">English</a>
</p>

<p align="center">
  <img src="docs/screenshots/record-tr.png" alt="Chips Sound üç cihazdan beş kanal kaydediyor" width="900">
</p>

Chips Sound bütün mikrofonlarını aynı anda kaydeder ve onları cihaza göre değil **kanala** göre ayırır. İki vericili tek bir DJI Mic Mini alıcısı iki konuşmacı, MacBook'un dahili mikrofonu oda sesi, AirPods yedek kanal olur. Her kanal ayrı ve hizalı bir WAV dosyasına yazılır; dosyalar doğrudan Premiere, Resolve, Final Cut, Logic ya da Audition'a atılabilir.

Podcast ve röportaj, video çekiminde ses, saha kaydı, uzun toplantı ve dersler için yapıldı.

## Özellikler

- **Her kanal ayrı bir kayıt.** İstediğin kadar giriş cihazı aynı anda (USB, dahili ve Bluetooth bir arada); Audio MIDI Ayarları'nda Birleşik Aygıt kurmana gerek yok. Her kanal tek tek açılır, adlandırılır, kazancı ayarlanır ve dinlenir.
- **Kaymayı düzelten hizalama.** Her cihaz kendi saatiyle çalışır. Take bitince Chips Sound her cihazın gerçek örnekleme hızını ölçer, oturum hızına yeniden örnekler ve bütün kanalları hizalar.
- **Üç çıktı biçimi.** Kanal başına 24-bit WAV, bütün kanalları taşıyan çok kanallı WAV ve dinlemek için bütün sesleri ortada toplayan stereo miks. Çok kanallı dosya, kurgu programları için her kanalı ayrı tutar (QuickTime gibi bir oynatıcı 1. kanalı sola, 2. kanalı sağa koyar; bu normaldir). İşaretler `markers.csv`'ye, take bilgileri `take.json`'a yazılır.
- **Canlı ve kayıt sonrası temizlik.** Gürültü azaltma, netlik (EQ ve kompresör), -16 LUFS seviye eşitleme ve konuşmayan kanalı kısan kapı. Ham kayda hiç dokunulmaz.
- **Canlı dinleme.** Herhangi bir kanalı kulaklıktan dinle, `T` ile ham ve temiz arasında geç.
- **Çok kanallı oynatma.** Her take konuşmacı başına bir şeritle açılır: sustur, solo, ses, işaretler, dalga formunda gezinme, aynı noktadan ham/temiz karşılaştırma.
- **Uzun kayıtlar için.** Kayıt ve oynatma diskten akışla yapılır; klaket diskte kaç saatlik yer kaldığını gösterir.
- **Mono alıcı uyarısı.** Kablosuz alıcı iki kanala aynı sesi gönderiyorsa uygulama bunu fark eder ve stereoya nasıl geçeceğini söyler.
- **Ayarlar, tema ve dil.** Koyu ve açık tema, hazır İngilizce ve Türkçe, topluluk çevirileri için düz JSON dosyaları.
- GitHub Releases üzerinden **otomatik güncelleme**.

<p align="center">
  <img src="docs/screenshots/play-tr.png" alt="Chips Sound'da çok kanallı oynatma" width="900">
</p>

## Kurulum

1. [Releases](https://github.com/osmanndmrc/chips-sound/releases/latest) sayfasından son `.dmg`'yi indir. Apple Silicon ve Intel Mac'ler için tek (universal) sürümdür, macOS 12 ve üstü.
2. **Chips Sound**'u Uygulamalar klasörüne sürükle.
3. **İlk açılış:** uygulama henüz Apple onaylı (notarized) değil, macOS geliştiriciyi doğrulayamadığını söyler. Uygulamalar'da Chips Sound'a sağ tıkla, **Aç**'ı seç, sonra yine **Aç**. Bunu bir kez yapman yeterli.
4. macOS sorduğunda mikrofon iznini ver. Reddettiysen Sistem Ayarları › Gizlilik ve Güvenlik › Mikrofon'dan Chips Sound'u aç.

Chips Sound yeni sürümleri GitHub'dan denetler ve kendini güncellemeyi önerir (Ayarlar'dan kapatabilirsin).

## Kullanım

| Tuş | Kayıt görünümü | Dinle görünümü |
|---|---|---|
| `Boşluk` | Kaydı başlat / durdur | Oynat / duraklat |
| `M` | Bütün kanallara işaret koy | |
| `T` | Dinlerken ham / temiz | Ham / temiz sürüm |
| `1`–`9` | Kanalı kayda ekle / çıkar | Kanalı sustur |
| `←` `→` | | 5 sn geri / ileri |

- Soldaki listeden cihazı aç, kaydetmek istediğin kanalları işaretle, kanal adına tıklayıp konuşmacının adını yaz. Dosya adları bu isimlerden oluşur.
- Bluetooth mikrofonlar (AirPods) varsayılan olarak kapalıdır: açınca kulaklık sesi telefon kalitesine düşer ve kayıt 16–24 kHz olur. Yedek kanal olarak kullan.
- Şeritteki kulaklık düğmesiyle o kanalı dinle; hoparlör değil kulaklık kullan, yoksa açık mikrofonlar geri besleme yapar.

### DJI Mic Mini: iki verici, iki ayrı kayıt

DJI Mic Mini alıcısı iki vericiyi tek USB bağlantısında taşır. Alıcı **stereo** modda olmalı; mono (ve "Ms") modunda iki ses karışıp iki kanala da aynı ses gider, ayrılamaz.

- Alıcıdaki **eşleştirme tuşuna iki kez bas**. Işık **camgöbeği** = stereo, **yeşil** = mono.
- Ya da DJI Mimo › kayıt modu › **S** (Ms değil).
- Stereoda TX1 sol kanaldan, TX2 sağ kanaldan gelir. Chips Sound bunları iki ayrı konuşmacı olarak gösterir; alıcı hâlâ monoysa uyarır.

## Çıktı

```
~/Music/Chips Sound/<Oturum>/S03-T07/
  S03-T07_01_Osman.wav         kanal başına, 24-bit, oturum hızında, hizalı
  S03-T07_02_Elif.wav
  S03-T07_01_Osman_clean.wav   temizlenmiş kopya ("Temiz kopya" açıksa)
  S03-T07_multitrack.wav       bütün kanallar tek dosyada (isteğe bağlı)
  S03-T07_mix.wav              stereo miks (isteğe bağlı)
  markers.csv                  işaretler
  take.json                    cihazlar, hızlar, süre, temizlik ayarları
```

## Temizlik

Her şeritte kanal başına açılıp kapanan dört düğme var:

| Düğme | Ne yapar |
|---|---|
| Gürültü | RNNoise ile fan, klima, trafik gibi sabit dip sesi siler (48 kHz cihazlarda) |
| Netlik | 80 Hz altı uğultuyu keser, 280 Hz çamurunu azaltır, 3,5 kHz'i öne çıkarır, hafif kompresör |
| Seviye | Kayıt bitince kanalı -16 LUFS'a (podcast standardı) getirir, tepeler -1 dBFS ile sınırlanır |
| Kapı | Konuşmacı konuşmazken kanalını 15 dB kısar; mikrofonuna sızan diğer sesler gider |

**Temiz kopya** açıksa her kanalın yanına temizlenmiş bir dosya çıkar; çok kanallı dosya ve miks temiz kopyalardan yapılır. Canlı dinlemede aynı zincir anında çalışır (bütün take'i ölçtüğü için seviye eşitleme hariç).

## Kaynaktan derleme

[Rust](https://rustup.rs) ve Node.js 20+ gerekir.

```sh
npm install
npm run tauri dev     # uygulamayı geliştirme modunda çalıştır
npm run tauri build   # Chips Sound.app ve .dmg üret
```

`npm run dev` yalnızca arayüzü tarayıcıda, sentetik ses çalan bir **demo motoru** ile açar; arayüz üzerinde çalışırken işe yarar.

Ses motoru `src-tauri/src/audio/` altında: `cpal` ile CoreAudio kaydı ve kilitsiz halka bellekler, cihaz başına yazıcı iş parçacıkları, `rubato` ile kayma düzeltme, `nnnoiseless` ve `ebur128` ile temizlik, akışlı oynatma.

## Çeviri

Her dil [`src/locales/`](src/locales) içinde tek bir JSON dosyasıdır. `en.json`'u `<dil-kodu>.json` olarak kopyala (ör. `de.json`), değerleri çevir, anahtarları ve `{yer tutucuları}` olduğu gibi bırak, pull request aç. Uygulama yeni dosyayı kendiliğinden bulur ve Ayarlar › Dil'de listeler. Ayrıntılar [CONTRIBUTING.md](CONTRIBUTING.md)'de.

## Bilinen sınırlar

- Aynı adlı iki alıcı sıralarına göre ayrılır (Alıcı A / B); USB portları yer değiştirirse harfler de değişebilir.
- Kazanç dijitaldir, preamp değil: kırpılmayı geri getiremez. Seviyeyi alıcıda ayarla.
- Bluetooth mikrofonların gecikmesi USB'den yüksektir; kurguda kesin senkron için kaydın başında el çırp ya da `M` ile işaret koy.
- Kayıt sürerken açılan cihaz bir sonraki take'te kayda katılır.

## Lisans

[Apache-2.0](LICENSE)

## Yapımcı

[Osman Demirci](https://osmandemirci.com.tr) · [PaperShip Digital](https://www.papership.digital)
