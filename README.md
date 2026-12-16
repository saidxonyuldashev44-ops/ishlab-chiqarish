# Ishlab chiqarish hisobi

Sex uchun hisob ilovasi: buyurtmalar, ishlab chiqarish, mijozlar, to'lovlar, xarajatlar,
doimiy xarajatlar, tabel, ombor (tunuka listlari), qalinlik bo'yicha hisobot, foyda va
umumiy hisobot. Ilgari Claude artifakti bo'lgan ilova endi o'z serveri va bazasiga ega.

**Texnologiyalar:** Node.js (Express) · SQLite (better-sqlite3) · oddiy HTML/CSS/JS frontend ·
Server-Sent Events orqali real vaqt sinxronlash (bir nechta odam bir vaqtda ishlay oladi).

## Ishga tushirish

```bash
npm install
cp .env.example .env      # kerak bo'lsa parol va boshqa sozlamalarni kiriting
npm start                 # http://localhost:3000
```

Ishlab chiqish rejimi (fayl o'zgarsa server qayta ishga tushadi): `npm run dev`.

### Docker

```bash
docker build -t ishlab .
docker run -d -p 3000:3000 -v ishlab-data:/app/data --env-file .env ishlab
```

## Tuzilma

```
server/
  index.js        Express server: REST API, real vaqt oqimi, AI proksi, statik fayllar
  db.js           SQLite hujjat ombori (docs va locks jadvallari)
public/
  index.html      Sahifa
  css/            Uslublar
  js/app.js       Ilovaning o'zi (sahifalar, hisob-kitoblar, hisobotlar, eksport)
  js/api-client.js  Brauzer ↔ server aloqa qatlami
scripts/
  backup.js       Bazadan JSON zaxira nusxa
  import.js       JSON'dan bazaga yuklash
```

## Ma'lumotlar

Barcha yozuvlar `data/ishlab.db` faylida saqlanadi. To'plamlar (collection):

| To'plam | Mazmuni |
|---|---|
| `mijozlar` | Mijozlar (bevosita / vositachi orqali) |
| `ishlab` | Ishlab chiqarish yozuvlari (m², narx, tunuka qalinligi) |
| `tolov` | To'lovlar |
| `xarajat` | Xarajatlar (tunuka xaridi, ish haqi, kommunal, ijara...) |
| `list` | Ombor: tunuka list kirim/chiqim |
| `reja` | Oylik reja |
| `xodimlar`, `tabel`, `soatlar`, `kunlik` | Xodimlar va ish vaqti |
| `doimiy` | Doimiy xarajatlar |
| `bz_orders`, `bz_settings`, `bz_idslots` | Buyurtmalar, narx/koeffitsiyent sozlamalari, raqam band qilish |
| `oy_yopish` | Yopilgan oylar |
| `sozlama` | Umumiy sozlamalar |

### Zaxira nusxa

- Brauzerdan: `GET /api/backup` — JSON fayl yuklab olinadi.
- Buyruq bilan: `npm run backup` yoki `npm run import -- fayl.json [--replace]`.

## API

| Usul | Yo'l | Vazifasi |
|---|---|---|
| GET | `/api/c/:col` | To'plamdagi barcha yozuvlar |
| GET | `/api/d/:col/:id` | Bitta yozuv |
| PUT | `/api/d/:col/:id` | Yozuvni yaratish/almashtirish |
| PATCH | `/api/d/:col/:id` | Yozuvni qisman yangilash |
| DELETE | `/api/d/:col/:id` | O'chirish |
| POST | `/api/lock/:col/:id` | Qisqa muddatli qulf (`{holder, ttlMs}`) |
| GET | `/api/events` | Real vaqt o'zgarishlar oqimi (SSE) |
| GET/POST | `/api/backup`, `/api/restore` | Zaxira olish / tiklash |
| POST | `/api/ai` | AI tahlil (`ANTHROPIC_API_KEY` kerak) |

## Xavfsizlik

Internetga chiqarishdan oldin `.env` faylida `APP_USER` va `APP_PASSWORD` ni albatta
belgilang va HTTPS (masalan, Nginx yoki Caddy orqali) ishlating.
