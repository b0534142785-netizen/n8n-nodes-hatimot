# n8n-nodes-hatimot

נוד ל-n8n לאתר החתימות הדיגיטליות: שולחים מסמך לחתימה, עוקבים אחרי המצב, ומורידים את המסמך החתום.

## מה יש בחבילה

**חתימות דיגיטליות** (פעולות):
- **בקשת חתימה:** יצירה מקובץ (קובץ מהנוד הקודם או קישור), יצירה מתבנית, קבלת פרטים, רשימה, ביטול, שליחה מחדש, תזכורת, הארכת תוקף, היסטוריה, הורדת המסמך (חתום או מקורי), תיעוד מלא.
- **תבנית:** יצירה, קבלת פרטים, רשימה, עדכון, מחיקה.
- **התראה:** רשימה, מחיקה, בדיקה, משלוחים אחרונים.

אפשר להשתמש בנוד גם ככלי של סוכן AI.

**חתימות דיגיטליות - טריגר:** מתחיל תהליך כשמשהו קורה: מסמך נשלח, נפתח, נחתם, נדחה, בוטל או פג תוקף. הנוד נרשם לבד באתר כשמפעילים את התהליך, ונמחק כשמכבים. כל הודעה נבדקת בחתימה סודית, והודעה מזויפת נדחית.

## חיבור

1. באתר החתימות: "הגדרות" ← "מפתח חדש". מעתיקים את המפתח (מתחיל ב-hk_).
2. ב-n8n: חיבור חדש "חתימות דיגיטליות API". ממלאים את כתובת האתר ואת המפתח.

## התקנה

ב-n8n: הגדרות (Settings) ← Community nodes ← Install, וכותבים `n8n-nodes-hatimot`.

הנוד כתוב בעברית, ולכן לא יעבור את האישור של n8n Cloud. הוא עובד ב-n8n בהתקנה עצמית.

---

## English

n8n community node for the Hatimot e-signature site.

- **Hatimot** (action node, usable as an AI tool): signature requests (create from PDF file/URL or template, get, list with cursor pagination, cancel, resend, remind, extend, events, download signed/original PDF, audit), templates (CRUD) and webhooks (list, delete, test, deliveries).
- **Hatimot Trigger**: registers a webhook on activation (`POST /api/v1/webhooks`) and removes it on deactivation. Every delivery is verified with `X-Hatimot-Signature` (`v1=` HMAC-SHA256 of `timestamp.rawBody`), and deliveries older than 5 minutes are rejected. Optional filter by `externalId`.
- **Credentials**: site base URL + API key (`Authorization: Bearer hk_...`), tested with `GET /api/v1/me`.

The UI is in Hebrew. Development: `npm install`, `npm run build`, `npm run lint`, `npm test` (offline test against a local mock server).

License: MIT
