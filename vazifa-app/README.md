# Vazifa qabul qilish ilovasi

Onlayn darsda o'quvchilarning vazifalarini qabul qiladi va tekshirishga yordam beradi.

**O'quvchilar va shaxsiy kodlar:** admin panelning «O'quvchilar» bo'limiga ro'yxatni qo'yasiz (har qatorga «Familiya Ism Kod», masalan «Gulomov Ulugbek 147»). Kodni o'zingiz berasiz; yozilmasa, 5 belgili kod avtomatik beriladi. Ro'yxat bo'lsa, o'quvchi saytga faqat o'z kodi bilan kiradi, «Salom, Familiya Ism!» ko'radi va ism yozmaydi. Har bir vazifa va test bo'yicha **topshirmaganlar** ro'yxati chiqadi. «Kodni o'zgartirish» tugmasi bilan kodni almashtirish mumkin, eski kod bekor bo'ladi. Kodlarni nusxalab Telegram'ga tashlash yoki Excel qilib yuklab olish mumkin.

**Testlar:** admin test yaratadi: nomi, kodi, variantlar soni (A–C … A–F), javob kaliti (`ABCDA BCDAB`, `1A 2B 3C` yoki `1-A 2-B`, kirillcha harflar ham bo'ladi; .txt faylidan yuklash mumkin) va oxirgi muddat. O'quvchi «Test topshirish» bo'limida kodni yozadi, javoblarini yozadi, «Tekshirish» tugmasini bosadi va nechta to'g'ri topganini darhol ko'radi. Har bir o'quvchi testni bir marta topshiradi: admin natijani o'chirsa, qayta topshirishi mumkin bo'ladi. Admin panelda har bir javob to'g'ri yoki noto'g'riligi ko'rinadi, Excel faylda ham ranglab ko'rsatiladi. Muddat tugagach test o'zi yopiladi. Oddiy vazifalarga ham muddat qo'yish mumkin.

**Qanday ishlaydi:**
1. O'qituvchi `/admin` sahifasida vazifa kodini yaratadi (masalan `MAT-01`).
2. O'quvchi bosh sahifada shu kodni, familiyasi va ismini yozadi va vazifa rasmini (5 tagacha) joylaydi. Har qanday rasm fayli qabul qilinadi (JPG, PNG, HEIC, WEBP, GIF, BMP, TIFF, AVIF), har biri 100 MB gacha. Yuklash jarayoni foizda ko'rinib turadi, noto'g'ri fayl tanlansa darhol ogohlantiriladi.
3. Admin hamma topshiriqlarni ko'radi: kod, familiya-ism, vaqt va rasmlar. Shu yerda baho va izoh qo'yadi.
4. **Excel yuklab olish** tugmasi `.xlsx` fayl beradi. Unda kod, vazifa nomi, familiya, ism, vaqt, baho, izoh, rasm havolasi va rasmning o'zi bo'ladi. Kod bo'yicha filtr qo'yilsa, faqat shu vazifa yuklanadi.

Qo'shimcha imkoniyatlar:
- To'g'ridan-to'g'ri havola: `https://SAYT/?kod=MAT-01`. Kod avtomatik to'ldiriladi.
- Kodni **Yopish**: muddat tugagach, bu kod bo'yicha boshqa topshiriq qabul qilinmaydi.
- Rasmlarni faqat admin ko'ra oladi.

## Telegram bot

O'quvchilar vazifa va testni Telegram bot orqali ham topshira oladi. Bot sayt bilan bir xil ma'lumotlardan foydalanadi, shuning uchun hamma natija admin panelda bir joyda ko'rinadi.

1. Telegram'da @BotFather ga `/newbot` yuboring, nom va manzil bering va token oling. Tokenni hech kimga yubormang.
2. Render → xizmat → Environment bo'limida `TELEGRAM_BOT_TOKEN` o'zgaruvchisini qo'shing va qiymatiga tokenni qo'ying. Saqlang, sayt qayta ishga tushadi.
3. Bot o'zini avtomatik sozlaydi: webhook manzili Render'ning `RENDER_EXTERNAL_URL` qiymatidan olinadi. Boshqa joyda ishlatsangiz, `PUBLIC_URL` ni yozing, masalan `https://vazifa.example.uz`.

**O'quvchi uchun:** botga `/start` yuboradi va shaxsiy kodini yozadi, masalan `147`. Shundan keyin pastda menyu chiqadi:
- 📥 Vazifa yuborish: vazifani tanlaydi, rasmlarni (5 tagacha) va javoblarni yuboradi, so'ng «✅ Yuborish» ni bosadi.
- 📝 Test topshirish: testni tanlaydi, javoblarni yozadi va tasdiqlaydi. Natija va xato savollar darhol chiqadi.
- 📋 Vazifalarim va 📊 Natijalarim: topshirilgan ishlar, baholar va izohlar.
- 🎥 Jonli dars va 🎬 Dars yozuvlari.

Bitta kod bilan botga faqat bitta Telegram akkaunt kira oladi: boshqa odam shu kodni yozsa, bot uni kiritmaydi. O'quvchi botdan o'zi chiqa olmaydi. Admin panelning «O'quvchilar» ro'yxatida botga ulangan o'quvchi yonida 🤖 tugmasi turadi. Uni bosib tasdiqlasangiz, o'quvchi botdan uziladi va yangi telefondan qayta kira oladi. «Kodni o'zgartirish» tugmasi ham o'quvchini botdan chiqaradi.

**Natijalarni kanalga yuborish.** Avval botni Telegram kanalingizga **admin** qilib qo'shing va unga «Xabar yuborish» huquqini bering. Keyin admin panelda **Testlar → 📢 Natijalarni kanalga yuborish** bo'limini oching:
1. Kanal manzilini yozing, masalan `@ulugbekkimyoo`.
2. «Avtomatik yuborish» belgisini qo'ying va saqlang.
3. «Sinov xabari» tugmasi bilan bot kanalga yoza olishini tekshiring.

Shundan keyin har bir test va javob kaliti bor vazifaning muddati tugashi bilan bot kanalga natijalar reytingini (🥇🥈🥉), o'rtacha foizni, topshirmaganlar sonini va to'g'ri javoblarni yuboradi. Bir test uchun natija bir marta yuboriladi. Muddat o'zgartirilsa, natija yangi muddatda qayta yuboriladi. Avtomatik yuborish yoqilishidan oldin tugagan testlar yuborilmaydi. Ularni va istalgan boshqa test yoki vazifani «📢 Kanalga» tugmasi bilan qo'lda yuborish mumkin.

Bepul Render'da sayt uxlab yotgan bo'lsa, natija sayt uyg'ongach yuboriladi, ya'ni birinchi kirish yoki botga yozilgan birinchi xabardan keyin.

Bepul Render tarifida sayt 15 daqiqa ishlatilmasa uxlab qoladi. Shunda bot birinchi xabarga 30–60 soniyada javob beradi, keyingi xabarlarga tez javob beradi.

## Ishga tushirish

```bash
cd vazifa-app
npm install
ADMIN_PASSWORD="kuchli-parol" npm start
```

Shundan keyin oching: http://localhost:3000 (o'quvchilar) va http://localhost:3000/admin (admin).

| O'zgaruvchi | Nima uchun | Standart qiymat |
|---|---|---|
| `ADMIN_PASSWORD` | Admin paroli (**albatta o'zgartiring**) | `admin123` |
| `PORT` | Port | `3000` |
| `MAX_MB` | Bitta rasmning maksimal hajmi (MB) | `100` |
| `DATA_DIR` | Baza (`db.json`) va rasmlar saqlanadigan papka (Supabase bo'lmasa) | `./data` |
| `SUPABASE_URL` | Supabase loyiha manzili (bepul saqlash uchun) | — |
| `SUPABASE_SERVICE_KEY` | Supabase **secret / service_role** kaliti | — |
| `SUPABASE_BUCKET` | Rasmlar saqlanadigan bucket nomi (server o'zi yaratadi) | `vazifa` |

## Internetga bepul chiqarish: Render + Supabase

Render'ning bepul serveri uxlab qolganda diskidagi hamma narsa o'chadi. Shuning uchun ma'lumot va rasmlar bepul **Supabase Storage**'da saqlanadi.

**1. Supabase (5 daqiqa)**
1. https://supabase.com saytida GitHub orqali kiring, so'ng **New project** ni bosing. Nom bering, masalan `vazifa`, parol qo'ying, Region: Frankfurt.
2. Loyiha tayyor bo'lgach, **Project Settings → API Keys** sahifasini oching (yoki **Settings → API**) va ikkita qiymatni ko'chiring:
   - **Project URL**: `https://xxxx.supabase.co`
   - **secret** kalit (`sb_secret_...`) yoki eski ko'rinishdagi **service_role** kalit. ⚠️ Bu kalitni hech kimga bermang.
3. Bucket va jadval yaratish shart emas: server birinchi ishga tushganda `vazifa` bucketini o'zi yaratadi.

**2. Render**
- Root Directory: `vazifa-app`, Build: `npm install`, Start: `npm start`.
- Environment bo'limiga quyidagilarni qo'shing: `ADMIN_PASSWORD`, `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`. `DATA_DIR` va disk kerak emas.
- Logs'da `Ma'lumotlar saqlanadi: Supabase (bucket "vazifa")` yozuvi chiqsa, hammasi to'g'ri ulangan.

**Bilish kerak bo'lgan cheklovlar (bepul tarif):**
- Render: 15 daqiqa hech kim kirmasa, sayt uxlaydi. Keyingi ochilish 30–60 soniya kechikadi, lekin ma'lumot yo'qolmaydi.
- Supabase: jami 1 GB joy, bitta fayl 50 MB gacha. Sayt 1,5 MB dan katta rasmlarni yuborishdan oldin o'zi kichraytiradi (uzun tomoni 2400px, matn o'qiladigan sifatda). Shunday qilib, odatda bitta rasm 0,3–1 MB joy egallaydi.
- Supabase: loyihaga 7 kun hech kim kirmasa, u to'xtatib qo'yiladi (pause). Supabase sahifasida **Restore** ni bosib qayta yoqasiz, ma'lumot saqlanib qoladi.

## Pullik variant: Render disk

Supabase o'rniga Render'ning Starter tarifi va diskidan foydalanish ham mumkin:
- Disk qo'shing, Mount Path: `/data`.
- `DATA_DIR=/data` o'zgaruvchisini qo'shing.
- Hostingda so'rov hajmi chegarasini ham oshiring, masalan nginx'da: `client_max_body_size 510m;`.
