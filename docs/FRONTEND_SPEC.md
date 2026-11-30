# ElectroNova — Smart Power Strip Frontend (Full Build Spec)

> **للـ AI tool اللي هيقرأ الملف ده:** ابنِ فرونت إند كامل بالمواصفات دي بالظبط. لا تغيّر الـ Protocol (قسم 5) لأن الـ ESP32 شغال بيه. اكتب الكود كله، مع README قصير للتشغيل. اللغة الأساسية للواجهة **عربي RTL**.

---

## 1) نظرة عامة

مشروع **ElectroNova** = مشترك كهربائي ذكي (ESP32) بـ 4 مخارج، قياس تيار/قدرة/طاقة/حرارة، جدولة، مؤقتات، وحماية تلقائية.
المطلوب: **لوحة تحكم ويب حديثة جداً** (Dashboard) + **تحكم صوتي سريع وخفيف** + بنية كود نظيفة تتوصل بأي Backend لاحقاً.

- الاستضافة: **GitHub Pages** (static فقط، بدون build step إجباري).
- الاتصال الحالي: **MQTT over WebSocket** (Paho) مع broker.emqx.io:8084.
- صاحب المشروع هيبني الـ Backend بنفسه لاحقاً → الفرونت لازم يكون **مفصول تماماً عن طبقة الاتصال** (Transport Adapter، قسم 6).

## 2) Tech Stack (إلزامي)

- **Vanilla JavaScript ES Modules** (`<script type="module">`) — بدون React/Vue/build tools.
- CSS: ملفات منظمة + **CSS variables** للـ design tokens. (Tailwind CDN ممنوع؛ استخدم CSS عادي.)
- أيقونات: Font Awesome 6 CDN أو SVG inline.
- خطوط: **Cairo** (واجهة) + **Space Grotesk** (أرقام). `font-variant-numeric: tabular-nums`.
- Paho MQTT من CDN مع fallback (jsdelivr) — كما في النسخة الحالية.
- Chart: **SVG/Canvas بسيط مكتوب يدوياً** (بدون Chart.js) لتقليل الحجم.
- لا يوجد أي مفاتيح أو أسرار داخل الكود.

## 3) هيكل الملفات المطلوب

```
smart-power-strip/
├─ index.html
├─ css/
│  ├─ tokens.css        # ألوان/مسافات/خطوط (CSS variables)
│  ├─ base.css          # reset + layout + shell
│  └─ components.css    # card, btn, switch, chip, outlet, voice dock...
├─ js/
│  ├─ main.js           # bootstrap
│  ├─ config.js         # defaults + localStorage + URL params
│  ├─ strings.js        # كل النصوص الديناميكية (عربي)
│  ├─ core/
│  │  ├─ store.js       # state صغير reactive (subscribe/set)
│  │  ├─ protocol.js    # parseTelemetry() + builders للأوامر
│  │  ├─ safety.js      # قواعد الحماية (pure functions)
│  │  └─ controller.js  # كل الأوامر (setOutlet, setAll, ...) + optimistic UI
│  ├─ transport/
│  │  ├─ index.js       # createTransport(config)
│  │  ├─ mqtt.js        # الحالي (Paho)
│  │  ├─ ws.js          # WebSocket للـ backend المستقبلي
│  │  └─ mock.js        # محاكي ESP32 للتجربة بدون هاردوير
│  ├─ voice/
│  │  ├─ parser.js      # parseCommand(text) — pure, قابل للاختبار
│  │  ├─ engine.js      # SpeechRecognition wrapper
│  │  ├─ router.js      # dedupe + تنفيذ الأوامر
│  │  └─ beep.js        # WebAudio feedback
│  └─ ui/
│     ├─ render.js, router.js (hash), outletCards.js, chart.js,
│     ├─ voiceDock.js, settings.js, toast.js
├─ tests/parser.test.mjs   # اختبارات للـ voice parser (node)
└─ README.md
```

**قاعدة معمارية:** `ui/` يقرأ من الـ store فقط ويستدعي `controller`. الـ `controller` يكلم `transport`. ممنوع أي `document.getElementById` داخل `core/` أو `transport/` أو `voice/parser.js`.

## 4) التصميم (Design System)

الاتجاه: **داكن، عصري، glassmorphism خفيف، مستوحى من لوحات الـ smart-home الحديثة** (مرجع الشكل: power.salemfornet.art — theme-color `#07101f`، dark/light، شاشات بتتنقل بـ hash مثل `#screens`).

### Tokens
| Token | القيمة |
|---|---|
| bg | `#060b16 → #0a1222` gradient + radial glows (cyan/emerald) |
| surface | `rgba(18,27,46,.72)` + `backdrop-filter: blur(12px)` |
| border | `rgba(255,255,255,.08)` |
| text / dim / mute | `#eef3fb` / `#9fb0c8` / `#62738f` |
| accent | `#22d3ee` (cyan) ، accent-2 `#34d399` (emerald) |
| warn / danger | `#fbbf24` / `#fb7185` |
| radius | 10 / 16 / 22 / pill |
| spacing | سلم 4px |

- أرقام القياس بخط Space Grotesk، اتجاه LTR داخل واجهة RTL (`direction:ltr; unicode-bidi:isolate`).
- أي عنصر ON → حد أخضر + glow خفيف. أي قفل أمان → أحمر.
- Animations: دخول الشاشات (fade+translateY 8px)، pulse للـ live indicators، shake عند الرفض. احترم `prefers-reduced-motion`.
- **Mobile-first**، أقل عرض 360px، بدون horizontal scroll، touch targets ≥ 44px، `env(safe-area-inset-*)`.

### Layout
- **Topbar** ثابت: لوجو + اسم، ساعة الـ ESP (NTP badge)، chip حالة ESP32، chip حالة السحابة (ضغط = إعادة اتصال).
- **موبايل:** Bottom nav عائم (4 تبويبات). **ديسكتوب (≥900px):** Side rail.
- **Alert banner** تحت الـ topbar (sticky) للتحذيرات.
- **Voice Dock** عائم فوق الـ nav في كل الشاشات.
- Toasts أعلى الشاشة.

## 5) الـ Protocol (لا يتغير — متوافق مع ESP32 الحالي)

**Topics (قابلة للتعديل من الإعدادات):**
- Status (ESP → Web): `electronova/smartstrip/status`
- Command (Web → ESP): `electronova/smartstrip/cmd`
- LWT: `electronova/smartstrip/lwt` — payload نصي `online` / `offline`

### Telemetry (JSON) — الحقول (يدعم الاسم القصير أو الطويل)
| قصير | طويل | المعنى |
|---|---|---|
| `src` | | المصدر: `hb`,`btn`,`cmd`,`sync`,`boot`,`prot`,`timer`,`sch` |
| `tm` | `time` | الساعة `HH:MM:SS` |
| `ntp` | | boolean (متزامن مع NTP) |
| `t` | `temp_c` | الحرارة °C |
| `ta` | `total_amps` | التيار الكلي A |
| `w` | `total_w` | القدرة الكلية W |
| `tk` | `total_kwh` | الطاقة kWh |
| `c` | `cost_egp` | التكلفة ج.م (تعريفة 1.25/kWh) |
| `al` | `alert` | `OK` / `OVERHEAT_SHUTDOWN` / `LOAD_SHEDDING_<n>` |
| `s` | | `[bool×4]` حالة المخارج |
| `a` | | `[amps×4]` |
| `k` | | `[kWh×4]` |
| `sch` | | `[[enabled, "HH:MM", "HH:MM"] × 4]` |

القدرة لكل مخرج = `amps × 220`.

### Commands (JSON إلى cmd topic)
```json
{"o":1,"s":1}                              // مخرج 1 ON (s:0 = OFF)
{"all":true}                               // تشغيل الكل (false = فصل الكل)
{"sync":true}                              // طلب حالة فورية
{"schedule":2,"enabled":true,"on":"08:00","off":"23:00"}
{"outlet":3,"state":true,"delaySec":300}   // مؤقت
{"resetEnergy":true}
```

### قواعد المزامنة (Mirror)
- **Optimistic UI:** عند الأمر حدّث الواجهة فوراً + `pendingUntil = now+1500ms`.
- أثناء الـ pending تجاهل telemetry المتعارضة، **إلا** لو `src` من: `btn, cmd, sync, boot, prot, timer, sch` (دول bypass وتفرض الحالة الحقيقية).
- الرسائل `retained` لا تحدّث heartbeat.
- **Heartbeat watchdog:** لو مفيش باكت غير-retained من >20 ثانية، أو LWT=`offline` → ESP32 "منقطع".
- عند الاتصال، وعند رجوع التاب visible، وعند الضغط على chip الـ ESP: أرسل `{sync:true}`.
- Auto-reconnect مع backoff (3s → 4s → … حد أقصى 15s). `cleanSession:true`، client id عشوائي، keepAlive 45.

## 6) Transport Adapter (مهم جداً للـ Backend لاحقاً)

كل transport يرجّع نفس الـ interface:

```js
{ connect(), disconnect(), publish(obj) /* -> boolean */, isConnected() }
// handlers تتبعت عند الإنشاء:
//   onStatus('connecting'|'connected'|'disconnected')
//   onMessage({ kind:'telemetry'|'lwt', data, text, retained })
```

1. **mqtt.js** — الحالي.
2. **ws.js** — WebSocket لسيرفر صاحب المشروع: URL من الإعدادات، يستقبل نفس JSON الـ telemetry ويرسل نفس JSON الأوامر، reconnect تلقائي، رسالة LWT اختيارية `{"lwt":"online|offline"}`.
3. **mock.js** — **إلزامي**: يحاكي ESP32 كامل (4 مخارج بتيارات ~0.9/2.1/1.2/0.6A عند التشغيل، حرارة متغيرة، تراكم kWh، جدول، مؤقتات، تنفيذ الحماية، تحويل `src`). يتفعّل بـ `?mock=1` أو من الإعدادات، ويكشف `window.__mock.setTemp(70)` و `__mock.setLoad(i, amps)` لاختبار الحماية.

الاختيار من `config.transport = 'mqtt' | 'ws' | 'mock'`.

## 7) قواعد الأمان (Safety) — في الفرونت

> الفرونت **يعكس** الحماية فقط؛ القرار الفعلي دايماً على الـ ESP32.

- **Overheat:** `alert === 'OVERHEAT_SHUTDOWN'` ⇒ قفل كل أوامر **ON** (يدوي/صوتي/مؤقت/الكل) حتى تنزل الحرارة < 60°C (ESP يرفع الـ alert). لما يتفك، سجّل في اللوج.
- **Overload:** التيار الكلي > 16A ⇒ منع ON.
- **أوامر OFF مسموحة دايماً** في أي حالة.
- عند الرفض: صوت خطأ + shake للكارت + سطر في اللوج + toast. زر "تشغيل الكل" يتحول لحالة مقفولة بنص واضح ("محظور (حرارة عالية)" / "محظور (حمل > 16A)") وأيقونة قفل.
- لما overheat: كل مخرج مطفي يظهر بحالة "🔒 محظور (حرارة)" وشكل أحمر، وتتصفّر أي `pendingUntil`.
- شريط الحرارة: أخضر <45، كهرماني 45–60، أحمر >60 (المقياس لحد 65).
- شريط التيار: يتحول لأحمر فوق 15A.
- رسائل البانر:
  - Overheat: "حماية الحرارة (> 65°C): تم فصل جميع المخارج وقفل التشغيل حتى تنخفض الحرارة أقل من 60°C — أوامر الفصل متاحة دائماً."
  - Load shedding: "زيادة حمل (> 16A): تم فصل <n> تلقائياً — يمكنك إعادة التشغيل فور انخفاض التيار."

## 8) الشاشات (4 شاشات، hash routing: `#home #outlets #energy #settings`)

### 8.1 Home (الرئيسية)
- **4 KPI cards:** الحرارة (ring gauge + شريط)، التيار الكلي (`x / 16A` + شريط)، القدرة اللحظية W، الطاقة kWh + التكلفة ج.م (مع زر تصفير بـ confirm).
- **Master controls:** "تشغيل الكل" و"فصل الكل".
- **Quick tiles:** 4 مفاتيح سريعة للمخارج.
- **مخطط القدرة اللحظي:** آخر 30 نقطة (SVG area line, أول نقطة على الشمال)، حالة فارغة قبل الباكت الأولى.
- **سجل الأحداث الحي:** آخر 100 سطر، auto-scroll، زر مسح، ألوان حسب النوع (ok/warn/bad).

### 8.2 Outlets (المخارج)
أربع كروت، كل واحد:
- اسم "مخرج N" + OUT-N + وصف + Priority badge:
  1. P1 Top — راوتر / جهاز أساسي
  2. P2 High — أجهزة مكتبية / كمبيوتر
  3. P3 Med — أجهزة طرفية / إضاءة
  4. P4 Low — أحمال غير حرجة (شواحن)
- مقاييس: تيار / قدرة / طاقة.
- Switch (role="switch", aria-checked) + نص الحالة.
- **قسم الجدولة (details):** تفعيل، وقت تشغيل، وقت فصل، زر "حفظ الجدول في الـ ESP32". Badge يعرض `08:00–23:00` أو "معطّل".
  - **Edit-lock:** لا تكتب فوق حقول الجدول من telemetry أثناء ما المستخدم بيعدّل (focus أو آخر 15 ثانية).
- **المؤقت السريع:** select (10ث، 1د، 5د، 30د، 1س) + زر "ضبط" — الهدف عكس الحالة الحالية؛ يظهر عد/نص "فصل بعد 60ث" ويرجع "معطّل".
- ارسم الكروت **مرة واحدة** وحدّثها بـ patch (لا تعيد بناء الـ DOM كل telemetry).

### 8.3 Energy (الطاقة)
- إجمالي kWh والتكلفة وسعر الـ kWh (1.25).
- توزيع الاستهلاك على المخارج (bars بنسب + kWh لكل مخرج).
- أعلى مخرج استهلاكاً الآن.

### 8.4 Settings (الإعدادات)
- اختيار Transport (MQTT / WebSocket / محاكي).
- MQTT: Presets (EMQX 8084 / HiveMQ 8884)، Host، Port، SSL، topics (status/cmd).
- WebSocket URL.
- الصوت: اللغة (English / عربي)، تفعيل الأصوات (beeps)، وضع "فوري" (instant) أو "بعد انتهاء الجملة".
- "أوامر الصوت" cheat-sheet.
- حفظ في `localStorage` + زر "حفظ وإعادة الاتصال" + "رجوع للافتراضي".

## 9) ميزة الصوت (الأهم) — **سريعة، سهلة، ما تعلقش**

### المتطلبات
- زر ميكروفون عائم (Voice Dock) متاح في كل الشاشات. ضغطة واحدة = **استماع مستمر** (continuous)، ضغطة تانية = إيقاف.
- يعرض حالياً: حالة الميك، النص المسموع لحظياً (interim)، ونتيجة آخر أمر (✅ نجح / 🚫 محظور).
- Beep تأكيد (880Hz للـ ON، 440Hz للـ OFF) وbeep خطأ (190Hz sawtooth) عبر WebAudio — بدون ملفات صوت.
- زر تبديل لغة: **EN / ع**. اللغة الافتراضية en-US. الـ parser يفهم **العربي والإنجليزي معاً** بغض النظر عن لغة الـ recognizer.

### مبادئ الأداء (ما يعلقش)
1. استخدم `SpeechRecognition` بـ `continuous=true`, `interimResults=true`, `maxAlternatives=5`.
2. **نفّذ على الـ interim فوراً** لو الأمر واضح (strict match) → latency قليلة جداً. الـ fuzzy match (تصحيح الأخطاء السمعية) **على الـ final فقط** عشان ما يحصلش تشغيل غلط.
3. جرّب كل الـ alternatives (strict أولاً، ثم fuzzy على final).
4. **Auto-restart** في `onend` بعد 120ms (Chrome بيقفل الجلسة كل فترة) طالما المستخدم لم يوقفها. تعامل مع `no-speech`/`network` بإعادة تشغيل صامتة، و`not-allowed` بإيقاف ورسالة واضحة.
5. **Dedupe بدون فقد:** لكل result index احتفظ بـ Set للأوامر المنفذة (signature = `outlet:1:on`). في كل تحديث انعمل parse للنص **الكامل** ونفّذ الأوامر الجديدة فقط (يدعم "turn on 1 and 2" حيث الأول ينفذ على interim والتاني بعده). وأضف حارس تكرار عام 500ms لنفس الـ signature. نظّف الـ Map لما يكبر (>50).
6. كل المعالجة خفيفة (string ops فقط)، ممنوع أي عمل ثقيل داخل `onresult`.
7. `parser.js` pure function بلا DOM → قابل للاختبار بـ node.

### الأوامر المدعومة
**English:** `turn on all` · `turn off all` · `turn on 1` · `2 off` · `turn on 1 and 3` · `all off` · `shutdown` · `turn on one two`
**عربي (مصري/فصحى):** `شغل الكل` · `افصل الكل` · `اطفي الكل` · `شغل 1` · `افصل 2` · `اقفل التالت` · `شغل واحد وتلاتة` · `شغل المخرج الرابع`

### قواعد الـ Parser
- Normalize: lowercase، أرقام عربية ٠–٩ → 0–9، حذف التشكيل والتطويل، توحيد `أإآ→ا`, `ى→ي`, `ة→ه`، حذف علامات الترقيم، `shut down → shutdown`.
- Tokenize بالمسافات (لا تستخدم `\b` مع العربي). اقبل بادئة `و` على الأفعال/الأرقام العربية.
- **Verbs ON:** `on open start enable` | `شغل تشغيل افتح فتح وصل ولع نور فعل`
- **Verbs OFF:** `off close stop shutdown disable` | `افصل فصل اطفي طفي اطفاء اقفل قفل وقف اوقف اغلق سكر ايقاف`
- **Numbers:** `1 one first` | `2 two second` | `3 three third` | `4 four fourth` | عربي: واحد/واحده/الاول، اتنين/اثنين/التاني/الثاني، تلاته/ثلاثه/التالت/الثالث، اربعه/الرابع.
- **ALL:** `all everything every` | `الكل كله كلها جميع الجميع`
- **Fuzzy (final فقط):** ON: `own up` · OFF: `of down` · أرقام: `won want` / `to too` / `tree free` / `for fore` · ALL: `hall whole oil old call wall` + عبارات: `olaf / all of / hall of` ⇒ all off ، `alone / a loan / all in / hold on` ⇒ all on.
- **تحديد الحالة (state):** لو الجملة بتبدأ بفعل → الأرقام تأخذ الفعل **السابق** ("turn on 1 turn off 2"). لو بتبدأ برقم → الأرقام تأخذ الفعل **اللاحق** ("1 and 2 off").
- لو فيه كلمة ALL قوية → أمر "الكل" وتجاهل الأرقام.
- الناتج: `{ actions:[{type:'all'|'outlet', id?, state}], heard }` — نفس المخرج مكرر يؤخذ آخر واحد.
- لو الأمر محظور بالأمان: beep خطأ + pill أحمر "BLOCKED (Safety Lock)" — **OFF لا يُحظر أبداً**.

### المتصفحات
- يعمل على Chrome/Edge (Android + Desktop) على **HTTPS**. Safari/iOS دعمه ضعيف: اعرض رسالة "Browser Unsupported — استخدم Chrome" وعطّل الزر بدون أخطاء.

## 10) الجودة والـ Accessibility

- `lang="ar" dir="rtl"`، عناصر تحكم بـ `aria-label` عربي، switches بـ `role="switch"`، `aria-live="polite"` للبانر والـ toasts والـ voice status.
- تباين ألوان WCAG AA، focus ring واضح، كل شيء يتحرك بالكيبورد.
- بدون `innerHTML` لأي نص قادم من الشبكة/المستخدم (استخدم `textContent`) لتجنب XSS.
- معالجة كل الأخطاء بـ try/catch حول JSON.parse و localStorage و WebAudio.
- Console نظيف بلا errors عند التشغيل بدون هاردوير (mock).

## 11) اختبارات مطلوبة

`tests/parser.test.mjs` (تشتغل بـ `node --test`) تغطي على الأقل:
- `turn on all`, `turn off all`, `turn on 1`, `2 off`, `turn on 1 and 3`, `1 and 2 off`, `turn on 1 turn off 2`
- `شغل الكل`, `افصل 2`, `اطفي الكل`, `شغل واحد وتلاتة`, `اقفل التالت`, `شغل ٣`
- fuzzy: `turn on to` (strict = null, fuzzy = outlet 2) ، `olaf` ⇒ all off
- جمل لا يجب أن تطابق: `hello world`, `turn on` (بدون هدف), `one two three`

وفحص يدوي بالـ mock: overheat (`__mock.setTemp(70)`) يقفل ON ويسمح بـ OFF؛ overload يفصل مخرج 4 أولاً.

## 12) Backend (بسيط — صاحب المشروع هيبنيه)

الفرونت **لا يحتاج Backend** للتشغيل الحالي (MQTT مباشر). للـ Backend المستقبلي، الحد الأدنى:

1. **WebSocket** `wss://<host>/ws`:
   - Server → Client: نفس الـ telemetry JSON (قسم 5).
   - Client → Server: نفس JSON الأوامر.
   - Auth: token في query (`?token=`) أو أول رسالة `{auth:"..."}` — الفرونت يرسله من الإعدادات.
2. (اختياري لاحقاً) REST: `GET /api/history?range=24h` (نقاط W/kWh)، `GET/PUT /api/schedules`.

⚠️ **تحذير أمني:** broker.emqx.io عام ومفتوح — أي حد يعرف الـ topic يقدر يبعت أوامر للمشترك (تحكم في كهرباء حقيقية). للإنتاج: broker خاص بـ username/password أو Backend بـ auth، وtopics بـ ID فريد وطويل.

## 13) Definition of Done

- [ ] يفتح من GitHub Pages بدون build ويشتغل بالـ mock فوراً (`?mock=1`).
- [ ] 4 شاشات + nav موبايل/ديسكتوب + إعدادات محفوظة.
- [ ] الاتصال بـ MQTT شغال بنفس الـ topics والـ JSON.
- [ ] الصوت: بدء/إيقاف، interim فوري، عربي + إنجليزي، auto-restart، بدون تعليق للواجهة.
- [ ] قفل الأمان يمنع ON ويسمح بـ OFF في كل المسارات (يدوي/صوتي/الكل/مؤقت).
- [ ] اختبارات الـ parser تنجح.
- [ ] README: إزاحة الملفات، تشغيل محلي (`npx serve` أو `python -m http.server`)، كيف تضيف transport جديد.
