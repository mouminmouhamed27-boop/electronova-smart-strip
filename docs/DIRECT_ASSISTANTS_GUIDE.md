# دليل الربط المباشر مع Google Assistant و Amazon Alexa (أسرع طريقة بدون وسطاء)

## 1. مقارنة الطرق (ليه الربط المباشر على موقعك هو الأسرع؟)

| الطريقة | عدد المحطات (Hops) | سرعة الاستجابة | هل تحتاج مواقع وسيطة؟ | الملاحظات |
|---|---|---|---|---|
| **الربط المباشر على باك إند موقعك (مُطبّق الآن)** | **1 Hop** (`Google/Alexa → Railway → ESP32`) | **~200–450 ms (الأسرع)** | **لا (صفر مواقع وسيطة)** | يعمل بـ OAuth 2.0 مدمج + Webhooks مباشرة في موقعك |
| **Smartnest.cz** (بديل اختياري مجاني) | 2 Hops (`Google/Alexa → Smartnest → Railway → ESP32`) | ~500–1200 ms | موقع Smartnest | مجاني لـ 5 أجهزة ولا يحتاج Console جوجل/أمازون (أبطأ بسبب الوسيط) |
| **Sinric Pro** | 2 Hops | ~500–1200 ms | موقع Sinric | المجاني 3 أجهزة فقط (غير كافٍ لـ 4 مخارج) |

---

## 2. روابط موقعك الجاهزة للربط المباشر

استبدل `https://YOUR_DOMAIN` برابط موقعك على Railway (مثال: `https://electronova-smart-strip.up.railway.app`):

- **OAuth Authorization URL:** `https://YOUR_DOMAIN/oauth/authorize`
- **OAuth Token URL:** `https://YOUR_DOMAIN/oauth/token`
- **Google Smart Home Fulfillment URL:** `https://YOUR_DOMAIN/api/assistants/google`
- **Alexa Fulfillment URL (Custom Skill + Smart Home):** `https://YOUR_DOMAIN/api/assistants/alexa`

---

## 3. ربط Google Assistant / Google Home (مباشرةً بدون وسطاء)

1. افتح [Google Home Developer Console](https://console.home.google.com/) → أنشئ مشروع **Cloud-to-cloud**.
2. في **Fulfillment URL** ضع:
   `https://YOUR_DOMAIN/api/assistants/google`
3. في **Account Linking (OAuth 2.0)**:
   - **Authorization URL:** `https://YOUR_DOMAIN/oauth/authorize`
   - **Token URL:** `https://YOUR_DOMAIN/oauth/token`
   - **Client ID / Secret:** ضع أي قيم وتطابقها في متغيرات Railway (`ASSISTANT_OAUTH_CLIENT_ID` و `ASSISTANT_OAUTH_CLIENT_SECRET`).
4. افتح تطبيق **Google Home** على الموبايل → **Works with Google** → اختر مشروعك → سجل دخول بحساب ElectroNova (`admin@electronova.local`).
5. ستظهر فوراً الـ 4 مخارج + مفتاح المشترك الكلي! قل:
   - `"Hey Google, turn on Outlet 1"` أو `"شغّل مخرج واحد"`

---

## 4. ربط Amazon Alexa (بطريقتين على نفس الـ Endpoint)

### أ) Alexa Custom Skill — **مباشر 100% HTTPS بدون AWS Lambda**
1. افتح [Alexa Developer Console](https://developer.amazon.com/alexa/console/ask) → **Create Skill** → اختر **Custom** و **Provision your own**.
2. في **Endpoint** اختر **HTTPS** وضع:
   `https://YOUR_DOMAIN/api/assistants/alexa`
   واختر شهادة SSL: *"My development endpoint is a sub-domain of a domain that has a wildcard certificate from a certificate authority"*.
3. فعّل في متغيرات Railway:
   - `ALEXA_SKILL_ID=amzn1.ask.skill.xxxx`
   - `ALEXA_VERIFY_SIGNATURE=true`
4. جرب فوراً: `"Alexa, open ElectroNova"` ثم `"turn on router"`.

### ب) Alexa Smart Home Skill (أوامر مباشرة مثل `"Alexa, turn on Router"`)
أمازون تشترط وجود **AWS Lambda** كوسيط داخلي داخل AWS لـ Smart Home Skills (مجاني حتى مليون طلب شهرياً). استخدم هذا الكود البسيط (20 سطر فقط) ليمرر الطلب فوراً لموقعك بأقل زمن استجابة:

```javascript
// AWS Lambda (Node.js 20/22) — Forwarder مباشر إلى موقع ElectroNova
export const handler = async (event) => {
  const res = await fetch('https://YOUR_DOMAIN/api/assistants/alexa', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(event),
  });
  return await res.json();
};
```
وفي **Account Linking** داخل Alexa Developer Console ضع نفس روابط `/oauth/authorize` و `/oauth/token` الخاصة بموقعك!
