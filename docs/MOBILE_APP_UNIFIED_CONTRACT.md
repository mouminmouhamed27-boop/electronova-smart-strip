# عقد الربط الموحد لتطبيق الموبايل (Mohamed Ayman App ↔ Unified Backend)

هذا المستند يربط **تطبيق الأندرويد (`ELECTRONOVA`)** بالـ **Backend الموحد على Railway** بحيث يعمل التطبيق والموقع والـ ESP32 و Alexa و Google Assistant على **عقل واحد (Single Source of Truth)** وباختلاف الـ UI فقط.

---

## 1. عنوان الاتصال الموحد (بديل `smartnest.cz:1883` وبدون WebView)

- **Base URL (HTTPS Port 443):** `https://electronova-smart-strip.up.railway.app/api`
- **Live WebSocket Stream (WSS Port 443):** `wss://electronova-smart-strip.up.railway.app/ws/telemetry`

> ⚠️ **تنبيه مهم:** احذف الاتصال المباشر بـ `smartnest.cz` أو كشط WebView، واحذف الـ Auto Demo Mode الصامت عند عدم اتصال المشترك. **الباك إند** يتولى ربط Smartnest و Google Assistant و Alexa في الخلفية!

---

## 2. المصادقة (JWT Auth)

| الغرض | الطريقة | المسار | Body / Headers |
|---|---|---|---|
| تسجيل دخول | `POST` | `/api/auth/login` | `{ "email", "password" }` |
| إنشاء حساب | `POST` | `/api/auth/register` | `{ "name", "email", "password" }` |
| بيانات المستخدم | `GET` | `/api/auth/me` | `Authorization: Bearer <token>` |

---

## 3. الحالة الحية والتدفق اللحظي (Live State + WebSocket)

1. عند فتح التطبيق: اتصل بـ `wss://electronova-smart-strip.up.railway.app/ws/telemetry` (أو اعمل `GET /api/telemetry/live`).
2. السيرفر يرسل فوراً رسالة `init` ثم `telemetry_update` بالهيكل التالي:

```json
{
  "type": "telemetry_update",
  "data": {
    "id": "EN_SIM1",
    "isOnline": true,
    "connectionMode": "ws",
    "tariffEgp": 1.25,
    "diagnostics": {
      "ip": "192.168.1.45",
      "rssi": -54,
      "firmwareVersion": "3.0.0-unified",
      "bootSelfTest": true,
      "lastTripReason": null,
      "overcurrentTrips": 0
    },
    "assistants": {
      "enabled": true,
      "connected": true,
      "linkedChannels": 4
    },
    "safety": {
      "temperatureC": 32.4,
      "volts": 220,
      "totalAmps": 4.5,
      "totalWatts": 990,
      "totalKwh": 0.412,
      "costEgp": 0.52,
      "isOverheatLocked": false,
      "isOverloadBlocked": false,
      "isOvercurrentLatched": false,
      "isSensorFault": false,
      "alert": "OK"
    },
    "outlets": [
      { "id": 1, "name": "راوتر / جهاز أساسي", "priority": 1, "isProtected": true, "state": true, "currentAmps": 0.8, "currentWatts": 176, "totalKwh": 0.120 },
      { "id": 2, "name": "كمبيوتر", "priority": 2, "isProtected": false, "state": true, "currentAmps": 3.7, "currentWatts": 814, "totalKwh": 0.292 }
    ]
  }
}
```

---

## 4. التحكم والأمان (نفس القواعد في الموقع والباك إند)

| الوظيفة | Method | Endpoint | Body |
|---|---|---|---|
| تشغيل / فصل مخرج | `POST` | `/api/outlets/:id` | `{ "state": true }` |
| تشغيل / فصل الكل | `POST` | `/api/outlets/all` | `{ "state": false }` |
| **تعديل اسم/حماية مخرج** (يتزامن مع الموقع!) | `PATCH` | `/api/outlets/:id` | `{ "name": "مروحة", "priority": 3, "isProtected": false }` |
| مؤقت سريع (ثوانٍ) | `POST` | `/api/outlets/:id/timer` | `{ "delaySec": 60 }` |
| جدولة يومية | `POST` | `/api/schedules/:id` | `{ "enabled": true, "onTime": "08:00", "offTime": "23:00" }` |
| أمر نصي / صوتي AI | `POST` | `/api/voice/command` | `{ "transcript": "شغل الراوتر", "language": "ar" }` |
| فك قفل الأمان / اللاتش | `POST` | `/api/safety/unlock` | `{}` |
| التشغيل المتدرج | `POST` | `/api/safety/sequential-restore` | `{ "delayMs": 3000 }` |
| سجل الأحداث | `GET` | `/api/telemetry/logs` | Bearer Token |
| تحليلات الطاقة والفاتورة | `GET` | `/api/analytics/energy` | Bearer Token |

### قاعدة العرض الصارمة في التطبيق:
- إذا كان `data.isOnline === false` **لا تعرض أزرار مفتوحة ولا تنتقل لـ Demo Mode صامت** — اعرض *"المشترك غير متصل بـ ESP32 حقيقي"*، والباك إند سيرفض أي أمر بـ `HTTP 503`.
- إذا كان `isOverheatLocked || isSensorFault || isOvercurrentLatched || isOverloadBlocked` -> امنع أزرار التشغيل (`ON`) واعرض تنبيه الأمان من `safety.alert`؛ الباك إند سيرفض أوامر `ON` بـ `HTTP 403`.
