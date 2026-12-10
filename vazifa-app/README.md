# Vazifa qabul qilish ilovasi

Onlayn darsda o'quvchilarning vazifalarini qabul qiladi va tekshirishga yordam beradi.

**Qanday ishlaydi:**
1. O'qituvchi `/admin` sahifasida vazifa kodini yaratadi (masalan `MAT-01`).
2. O'quvchi bosh sahifada shu kodni, familiyasi va ismini yozadi va vazifa rasmini (5 tagacha) joylaydi. Har qanday rasm fayli qabul qilinadi (JPG, PNG, HEIC, WEBP, GIF, BMP, TIFF, AVIF), har biri 100 MB gacha. Yuklash jarayoni foizda ko'rinib turadi, noto'g'ri fayl tanlansa darhol ogohlantiriladi.
3. Admin hamma topshiriqlarni ko'radi: kod, familiya-ism, vaqt va rasmlar. Shu yerda baho va izoh qo'yadi.
4. **Excel yuklab olish** tugmasi `.xlsx` fayl beradi. Unda kod, vazifa nomi, familiya, ism, vaqt, baho, izoh, rasm havolasi va rasmning o'zi bo'ladi. Kod bo'yicha filtr qo'yilsa, faqat shu vazifa yuklanadi.

Qo'shimcha imkoniyatlar:
- To'g'ridan-to'g'ri havola: `https://SAYT/?kod=MAT-01`. Kod avtomatik to'ldiriladi.
- Kodni **Yopish**: muddat tugagach, bu kod bo'yicha boshqa topshiriq qabul qilinmaydi.
- Rasmlarni faqat admin ko'ra oladi.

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
| `DATA_DIR` | Baza (`db.json`) va rasmlar saqlanadigan papka | `./data` |

## Internetga chiqarish (o'quvchilar ishlata olishi uchun)

Har qanday Node.js hosting mos keladi: Render, Railway, VPS va hokazo.
- Build buyrug'i: `npm install`, start buyrug'i: `npm start`, root papka: `vazifa-app`.
- `ADMIN_PASSWORD` o'zgaruvchisini qo'shing.
- **Muhim:** `DATA_DIR` doimiy diskka (persistent disk / volume) qaratilgan bo'lishi kerak. Aks holda server qayta ishga tushganda rasmlar o'chib ketadi.

> 100 MB gacha fayllar uchun hostingda yoki nginx'da so'rov hajmi chegarasini ham oshiring (masalan nginx: `client_max_body_size 510m;`).
