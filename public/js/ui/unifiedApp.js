/**
 * ElectroNova Unified Web UI Renderer & Controller Binding
 * Faithfully matches the ElectroNova Mobile App (D:\sps) 5-tab structure & Obsidian/Amber identity.
 * Uses XSS-safe DOM updates (textContent) for all dynamic server/device values.
 */

import { store } from '../core/store.js';
import {
  isOverheatLocked,
  isOverloadLocked,
  isSensorFaultLocked,
  isOvercurrentLatched,
  isDeviceReady,
  getOutletTripInfo,
  getSafetyThresholds
} from '../core/safety.js';

const I18N = {
  ar: {
    'tabs.outlets': 'المقابس',
    'tabs.routines': 'الروتين',
    'tabs.activity': 'النشاط',
    'tabs.appearance': 'المظهر',
    'tabs.settings': 'الإعدادات',
    'tabs.users': 'المستخدمين',
    'tabs.about': 'عنّا',
    'brand.stripName': 'المشترك الذكي S4',
    'brand.sub': 'هندسة الأزهر',
    'auth.signIn': 'دخول',
    'auth.signOut': 'تسجيل الخروج',
    'auth.register': 'إنشاء حساب',
    'auth.subtitle': 'تسجيل الدخول للتحكم الآمن بالمشترك',
    'auth.name': 'الاسم',
    'auth.email': 'البريد الإلكتروني',
    'auth.password': 'كلمة المرور',
    'auth.or': 'أو',
    'common.retry': 'إعادة',
    'common.refresh': 'تحديث',
    'common.cancel': 'إلغاء',
    'common.confirm': 'تأكيد',
    'common.confirmTitle': 'تأكيد الإجراء',
    'common.close': 'إغلاق',
    'safety.unlock': 'فك القفل',
    'safety.seqRestore': 'تشغيل متدرج',
    'outlets.totalCurrent': 'إجمالي تيار المشترك',
    'outlets.safeLoad': 'الحمل ضمن النطاق الآمن',
    'outlets.warnLoad': 'تحذير: اقتراب من حد تخفيف الأحمال',
    'outlets.dangerLoad': 'خطر: تجاوز الحد الأقصى للمشترك',
    'thermal.title': 'حرارة المشترك',
    'thermal.sub': 'فصل حراري تلقائي عند تجاوز 65°C',
    'thermal.ampLimits': 'حدود الأمبير',
    'thermal.activityLog': 'السجل',
    'outlets.livePower': 'القدرة الحالية',
    'outlets.energyToday': 'الطاقة',
    'outlets.masterControl': 'التحكم الرئيسي',
    'outlets.allOn': 'تشغيل الكل',
    'outlets.allOff': 'إيقاف الكل',
    'outlets.protected': 'محمي',
    'voice.ptt': 'تحدث',
    'voice.send': 'تنفيذ',
    'routines.schedulesTitle': 'الجداول اليومية',
    'routines.schedulesSub': 'ضبط وقت التشغيل والإيقاف اليومي لكل مقبس (بتوقيت القاهرة)',
    'routines.timersTitle': 'المؤقتات السريعة',
    'routines.timersSub': 'تشغيل مؤقت عد تنازلي لعكس حالة المقبس تلقائياً',
    'activity.energyTitle': 'ملخص الطاقة والتكلفة',
    'activity.totalKwh': 'إجمالي الاستهلاك',
    'activity.costEgp': 'التكلفة المقدرة',
    'activity.peakWatts': 'أقصى قدرة',
    'activity.projCost': 'التوقع الشهري',
    'activity.kpiKwhHint': 'استهلاك الجلسة',
    'activity.kpiCostHint': 'بالتعريفة المصرية',
    'activity.kpiPeakHint': 'أعلى سحب مسجّل',
    'activity.kpiProjHint': 'تقدير 30 يوم',
    'activity.outletBreakdown': 'تفصيل استهلاك المقابس',
    'activity.outletBreakdownSub': 'نسبة كل مقبس من الاستهلاك الكلي',
    'activity.logTitle': 'سجل النشاط وحوادث الحماية',
    'activity.filterAll': 'الكل',
    'activity.filterCmd': 'التحكم',
    'activity.filterAlert': 'الحماية',
    'activity.filterSys': 'النظام',
    'activity.clearLog': 'حذف السجل',
    'appearance.themeTitle': 'المظهر واللغة',
    'appearance.modeLabel': 'الوضع الداكن / الفاتح',
    'appearance.dark': 'داكن',
    'appearance.light': 'فاتح',
    'appearance.langLabel': 'اللغة واتجاه الواجهة',
    'appearance.accentTitle': 'لون التمييز الأساسي',
    'appearance.outletsTitle': 'تخصيص المقابس',
    'appearance.outletsSub': 'تعديل الاسم والأولوية وحماية المقبس (يتزامن مع تطبيق الموبايل)',
    'settings.accountTitle': 'حساب المستخدم',
    'settings.googleSyncTitle': 'حساب جوجل والمزامنة السحابية',
    'settings.guestBadge': 'وضع الضيف • محفوظ محلياً فقط',
    'settings.syncedBadge': 'متصل ومُزامن سحابياً',
    'settings.googleSignInBtn': 'تسجيل الدخول بحساب جوجل',
    'settings.googleGuestSub': 'سجّل دخولك بحساب جوجل لمزامنة أجهزتك وإعداداتك سحابياً',
    'settings.googleNotConfigured': 'تسجيل الدخول بحساب جوجل غير مُفعّل حالياً (لم يتم ضبط GOOGLE_WEB_CLIENT_ID على السيرفر).',
    'settings.diagTitle': 'اتصال وتشخيص المشترك',
    'settings.deviceId': 'معرف الجهاز',
    'settings.connMode': 'بروتوكول الاتصال',
    'settings.ip': 'عنوان IP',
    'settings.rssi': 'قوة الإشارة (RSSI)',
    'settings.firmware': 'إصدار الفيرموير',
    'settings.uptime': 'مدة التشغيل',
    'settings.safetyTitle': 'حدود الأمان والحماية',
    'settings.limOutletCont': 'الحد المستمر للمقبس الواحد',
    'settings.limOutletInst': 'الفصل الفوري للمقبس',
    'settings.limWarn': 'تحذير تخفيف الأحمال التلقائي',
    'settings.limStripMax': 'الحد الإجمالي للمشترك (فصل فوري)',
    'settings.limThermal': 'الفصل الحراري (DS18B20)',
    'settings.ownerTitle': 'إجراءات المالك فقط',
    'settings.ownerSub': 'محمية بصلاحية Owner من الباك إند',
    'settings.resetEnergy': 'تصفير عداد الطاقة',
    'settings.otaTitle': 'تحديث الفيرموير عن بُعد (OTA)',
    'settings.otaUrl': 'رابط ملف الفيرموير HTTPS (اختياري إذا تم ضبطه في السيرفر)',
    'settings.otaVersion': 'رقم الإصدار (اختياري)',
    'settings.otaBtn': 'إرسال تحديث OTA',
    'outletModal.nameLabel': 'اسم المقبس / الجهاز',
    'outletModal.iconLabel': 'أيقونة الجهاز',
    'outletModal.autoDetect': 'تلقائي حسب الاسم',
    'outletModal.save': 'حفظ التخصيص',
    'activity.tariffNote': 'التعريفة المصرية التلقائية',
    'accent.amber': 'ذهبي',
    'accent.cobalt': 'أزرق',
    'accent.cyan': 'سماوي',
    'accent.emerald': 'زمردي',
    'accent.coral': 'مرجاني',
    'accent.violet': 'بنفسجي',
    'routines.enable': 'تفعيل',
    'routines.onTime': 'تشغيل (ON)',
    'routines.offTime': 'إيقاف (OFF)',
    'routines.saveSchedule': 'حفظ الجدول',
    'routines.startTimer': 'ضبط',
    'appearance.outletName': 'اسم المقبس',
    'appearance.priority': 'الأولوية (1–4)',
    'appearance.prioHigh': 'P1 (الأعلى)',
    'appearance.prioLow': 'P4 (يُفصل أولاً)',
    'appearance.saveCust': 'حفظ التخصيص',
    'about.tagline': 'هندسة الجيل القادم من إدارة الطاقة المنزلية الذكية',
    'about.stripBadge': '4 مقابس ذكية',
    'about.desc': 'مشترك كهربائي ذكي رباعي المخارج مبني على ESP32 مع حماية فورية متعددة المستويات للتيار والحرارة، قياس لحظي للاستهلاك والتكلفة، وتحكم سلس عبر الويب وتطبيق الموبايل والأوامر الصوتية.',
    'about.featuresHeading': 'لماذا ELECTRONOVA؟',
    'about.featuresSub': 'أهم المزايا الهندسية والأمنية المدمجة في المنظومة',
    'about.feat1Title': 'منظومة متكاملة للطاقة الذكية والأمان اليومي',
    'about.feat1Desc': 'قياس دقيق للتيار والقدرة والتكلفة على كل مقبس مع معالجة فورية عبر معالج ESP32 المدمج.',
    'about.feat2Title': 'التحكم عن بُعد من أي مكان',
    'about.feat2Desc': 'استجابة فورية عبر WebSocket والسحابة مع مزامنة لحظية مع الأزرار اليدوية وتطبيق الموبايل.',
    'about.feat3Title': 'هندسة الأمان الكهربائي أولاً',
    'about.feat3Desc': 'فصل تلقائي عند تجاوز 65°C أو حمل زائد 16A+ حتى بدون إنترنت مع حماية للأجهزة الحيوية.',
    'about.feat4Title': 'خصوصية كاملة وملكية محمية',
    'about.feat4Desc': 'اتصال مشفّر يربط المشترك بحسابك وحدك بصلاحيات واضحة وبدون أي تتبع خفي.',
    'about.feat5Title': 'تصميم عربي سلس وعصري',
    'about.feat5Desc': 'واجهة سريعة باللغتين العربية والإنجليزية مع جداول يومية وأوامر صوتية ذكية.',
    'about.feat6Title': 'مراقبة الاستهلاك والتكلفة اللحظية',
    'about.feat6Desc': 'عرض حي للأمبير والواط والكيلوواط مع حساب التكلفة بالتعريفة المصرية التلقائية وتوقعات الشهر.',
    'about.stepsHeading': 'كيف تبدأ في 4 خطوات',
    'about.stepsSub': 'إعداد سريع لتشغيل مشترك ELECTRONOVA خلال دقيقتين',
    'about.step1Title': 'توصيل المشترك بالكهرباء',
    'about.step1Desc': 'وصّل مشترك SmartPower S4 بمصدر التيار وتأكد من إضاءة مؤشر التشغيل.',
    'about.step2Title': 'الربط بشبكة الواي فاي',
    'about.step2Desc': 'اربط وحدة ESP32 بشبكة الواي فاي المنزلية لبدء المزامنة السحابية.',
    'about.step3Title': 'إدخال معرّف الجهاز',
    'about.step3Desc': 'افتح الإعدادات وأدخل معرّف المشترك ورمز الأمان لربطه بحسابك.',
    'about.step4Title': 'التحكم والمراقبة اللحظية',
    'about.step4Desc': 'تحكم بالمقابس الأربعة، اضبط الجداول اليومية، وراقب الاستهلاك والحماية لحظياً.',
    'about.specOutletsVal': '4 مقابس مستقلة',
    'about.specLimitsVal': '16A كلي / 10A للمقبس',
    'about.specThermalVal': 'فصل حراري 65°C',
    'pairing.bannerMsg': 'لم يتم ربط مشترك بعد — اضغط هنا لربط مشتركك الذكي',
    'pairing.bannerBtn': 'ربط مشترك',
    'pairing.linkedTitle': 'المشتركات المربوطة بحسابك',
    'pairing.linkedSub': 'إدارة المشترك الذكي المرتبط بحسابك وإعادة الربط',
    'pairing.addStripBtn': '+ إضافة مشترك',
    'pairing.modalTitle': 'إضافة وربط مشترك ذكي',
    'pairing.reconnectBtn': 'إعادة الربط',
    'pairing.connectedNow': 'متصل حالياً',
    'pairing.cardTitle': 'ربط المشترك والاتصال',
    'pairing.cardSub': 'أدخل معرّف المشترك الذكي ورمز الأمان للربط المباشر',
    'pairing.deviceIdLabel': 'معرّف المشترك (Device ID)',
    'pairing.tokenLabel': 'رمز الأمان / التوكن (اختياري)',
    'pairing.saveConnect': 'حفظ والاتصال بالمشترك',
    'pairing.unbind': 'فك الربط',
    'pairing.statusUnpaired': 'غير مرتبط',
    'safetyPrefs.title': 'الأمان والحماية الذكية',
    'safetyPrefs.sub': 'حماية إضافية ضد الإيقاف غير المقصود للأجهزة',
    'safetyPrefs.confirmMasterTitle': 'تأكيد قبل إيقاف المشترك بالكامل',
    'safetyPrefs.confirmMasterSub': 'عرض نافذة تأكيد قبل تنفيذ أمر «إيقاف الكل»',
    'safetyPrefs.confirmSingleTitle': 'تأكيد قبل إيقاف أي مقبس منفرد',
    'safetyPrefs.confirmSingleSub': 'عرض نافذة تأكيد قبل فصل أي جهاز يعمل حالياً',
    'stripModal.title': 'تعديل اسم المشترك',
    'stripModal.label': 'اسم المشترك',
    'stripModal.save': 'حفظ',
    'totalModal.openHint': 'التفاصيل',
    'totalModal.title': 'التيار الكلي للمشترك',
    'totalModal.sub': 'مراقبة التيار والقدرة وتوزيع الحمل على المقابس الـ 4 مع حماية 16A',
    'totalModal.backHome': 'العودة للرئيسية',
    'totalModal.zoneSafe': 'آمن',
    'totalModal.zoneWarn': 'تحذير',
    'totalModal.zoneTrip': 'فصل',
    'totalModal.kpiKwh': 'استهلاك اليوم',
    'totalModal.kpiWatts': 'إجمالي القدرة',
    'totalModal.kpiMargin': 'الهامش الآمن المتبقي',
    'totalModal.kpiVoltage': 'الجهد الكهربائي',
    'totalModal.protTitle': 'حماية المشترك الرئيسية (16A) وتوزيع الحمل',
    'totalModal.protDesc': 'يفصل المشترك تلقائياً عند تجاوز 16.0A لحماية الدوائر، مع تخفيف أحمال ذكي عند الاقتراب من الحد الآمن.',
    'admin.title': 'لوحة إدارة المستخدمين',
    'admin.subtitle': 'نظرة شاملة على الحسابات المسجلة، حالة النشاط، والأجهزة المرتبطة',
    'admin.kpiTotal': 'إجمالي المستخدمين',
    'admin.kpiTotalHint': 'الحسابات المسجلة',
    'admin.kpiActive': 'نشطون مؤخراً',
    'admin.kpiActiveHint': 'خلال آخر 24 ساعة',
    'admin.kpiGoogle': 'حسابات جوجل',
    'admin.kpiGoogleHint': 'تسجيل عبر Google',
    'admin.kpiLinked': 'الحسابات المرتبطة',
    'admin.kpiLinkedHint': 'المشتركات المربوطة',
    'admin.filterAll': 'الكل',
    'admin.filterAdmin': 'أدمن',
    'admin.filterGoogle': 'Google',
    'admin.filterEmail': 'بريد',
    'admin.filterActive': 'نشط مؤخراً',
    'admin.colUser': 'المستخدم',
    'admin.colRole': 'الصلاحية',
    'admin.colProvider': 'نوع الدخول',
    'admin.colDevice': 'المشترك المرتبط',
    'admin.colCreated': 'تاريخ التسجيل',
    'admin.colLastSeen': 'آخر نشاط',
    'admin.colActions': 'إجراءات',
    'admin.detailId': 'معرّف المستخدم',
    'admin.detailActivities': 'عدد الأنشطة',
    'admin.detailRecent': 'أحدث الأنشطة',
    'admin.copyEmail': 'نسخ البريد',
    'admin.emailCopied': 'تم نسخ البريد الإلكتروني',
    'admin.noUsers': 'لا يوجد مستخدمون مطابقون للبحث.',
    'admin.loading': 'جاري تحميل قائمة المستخدمين...'
  },
  en: {
    'tabs.outlets': 'Outlets',
    'tabs.routines': 'Routines',
    'tabs.activity': 'Activity',
    'tabs.appearance': 'Appearance',
    'tabs.settings': 'Settings',
    'tabs.users': 'Users',
    'tabs.about': 'About',
    'brand.stripName': 'SmartPower S4',
    'brand.sub': 'Al-Azhar Eng',
    'auth.signIn': 'Sign In',
    'auth.signOut': 'Sign Out',
    'auth.register': 'Create Account',
    'auth.subtitle': 'Sign in for secure power strip control',
    'auth.name': 'Name',
    'auth.email': 'Email',
    'auth.password': 'Password',
    'auth.or': 'OR',
    'common.retry': 'Retry',
    'common.refresh': 'Refresh',
    'common.cancel': 'Cancel',
    'common.confirm': 'Confirm',
    'common.confirmTitle': 'Confirm Action',
    'common.close': 'Close',
    'safety.unlock': 'Unlock Safety',
    'safety.seqRestore': 'Sequential Restore',
    'outlets.totalCurrent': 'Total Strip Current',
    'outlets.safeLoad': 'Load within safe operating range',
    'outlets.warnLoad': 'Warning: approaching load-shedding threshold',
    'outlets.dangerLoad': 'Danger: strip maximum current exceeded',
    'thermal.title': 'Strip Temperature',
    'thermal.sub': 'Auto thermal cutoff above 65°C',
    'thermal.ampLimits': 'Amp Limits',
    'thermal.activityLog': 'Activity Log',
    'outlets.livePower': 'Live Power',
    'outlets.energyToday': 'Energy',
    'outlets.masterControl': 'Master Power Control',
    'outlets.allOn': 'Turn On All',
    'outlets.allOff': 'Turn Off All',
    'outlets.protected': 'Protected',
    'voice.ptt': 'Speak',
    'voice.send': 'Send',
    'routines.schedulesTitle': 'Daily Schedules',
    'routines.schedulesSub': 'Automated daily ON / OFF schedules per outlet (Cairo time)',
    'routines.timersTitle': 'Quick Countdown Timers',
    'routines.timersSub': 'Toggle an outlet automatically after a countdown',
    'activity.energyTitle': 'Energy & Cost Summary',
    'activity.totalKwh': 'Total Energy',
    'activity.costEgp': 'Estimated Cost',
    'activity.peakWatts': 'Peak Power',
    'activity.projCost': 'Monthly Forecast',
    'activity.kpiKwhHint': 'Session usage',
    'activity.kpiCostHint': 'Egyptian tariff',
    'activity.kpiPeakHint': 'Peak recorded draw',
    'activity.kpiProjHint': '30-day estimate',
    'activity.outletBreakdown': 'Per-Outlet Energy Share',
    'activity.outletBreakdownSub': 'Share of total strip consumption per outlet',
    'activity.logTitle': 'Activity & Safety Log',
    'activity.filterAll': 'All',
    'activity.filterCmd': 'Controls',
    'activity.filterAlert': 'Safety',
    'activity.filterSys': 'System',
    'activity.clearLog': 'Clear Log',
    'appearance.themeTitle': 'Theme & Language',
    'appearance.modeLabel': 'Dark / Light Mode',
    'appearance.dark': 'Dark',
    'appearance.light': 'Light',
    'appearance.langLabel': 'Language & Direction',
    'appearance.accentTitle': 'Primary Accent Color',
    'appearance.outletsTitle': 'Outlet Customization',
    'appearance.outletsSub': 'Edit name, priority (1–4), and critical protection (synced with Mobile App)',
    'settings.accountTitle': 'User Account',
    'settings.googleSyncTitle': 'Google Account & Cloud Sync',
    'settings.guestBadge': 'Guest Mode • Saved locally only',
    'settings.syncedBadge': 'Connected & Cloud Synced',
    'settings.googleSignInBtn': 'Sign in with Google',
    'settings.googleGuestSub': 'Sign in with Google to sync your devices and settings to the cloud',
    'settings.googleNotConfigured': 'Google Sign-In is currently unavailable (GOOGLE_WEB_CLIENT_ID is not configured on the server).',
    'settings.diagTitle': 'Strip Connection & Diagnostics',
    'settings.deviceId': 'Device ID',
    'settings.connMode': 'Connection Mode',
    'settings.ip': 'IP Address',
    'settings.rssi': 'Wi-Fi Signal (RSSI)',
    'settings.firmware': 'Firmware Version',
    'settings.uptime': 'Uptime',
    'settings.safetyTitle': 'Safety Protection Limits',
    'settings.limOutletCont': 'Per-Outlet Continuous Limit',
    'settings.limOutletInst': 'Per-Outlet Instant Cutoff',
    'settings.limWarn': 'Load-Shedding Warning',
    'settings.limStripMax': 'Total Strip Cutoff',
    'settings.limThermal': 'Thermal Cutoff (DS18B20)',
    'settings.ownerTitle': 'Owner-Only Actions',
    'settings.ownerSub': 'Protected by Owner role on backend',
    'settings.resetEnergy': 'Reset Energy Counter',
    'settings.otaTitle': 'Over-The-Air Firmware Update (OTA)',
    'settings.otaUrl': 'HTTPS Firmware Binary URL (optional if configured on server)',
    'settings.otaVersion': 'Version Tag (optional)',
    'settings.otaBtn': 'Trigger OTA Update',
    'outletModal.nameLabel': 'Outlet / Device Name',
    'outletModal.iconLabel': 'Device Icon',
    'outletModal.autoDetect': 'Auto from name',
    'outletModal.save': 'Save Changes',
    'activity.tariffNote': 'Automatic Egyptian Tiered Tariff',
    'accent.amber': 'Gold',
    'accent.cobalt': 'Cobalt',
    'accent.cyan': 'Cyan',
    'accent.emerald': 'Emerald',
    'accent.coral': 'Coral',
    'accent.violet': 'Violet',
    'routines.enable': 'Enable',
    'routines.onTime': 'Turn ON',
    'routines.offTime': 'Turn OFF',
    'routines.saveSchedule': 'Save Schedule',
    'routines.startTimer': 'Start',
    'appearance.outletName': 'Outlet Name',
    'appearance.priority': 'Priority (1–4)',
    'appearance.prioHigh': 'P1 (Highest)',
    'appearance.prioLow': 'P4 (Shed First)',
    'appearance.saveCust': 'Save Changes',
    'about.tagline': 'Engineering The Next Generation of Smart Home Power Management',
    'about.stripBadge': '4 Smart Outlets',
    'about.desc': 'An ESP32-powered 4-outlet smart power strip featuring multi-level instant current and thermal protection, real-time energy and cost metering, and seamless control across Web, Mobile, and Voice assistants.',
    'about.featuresHeading': 'Why ELECTRONOVA?',
    'about.featuresSub': 'Core engineering and electrical safety advantages built in',
    'about.feat1Title': 'Integrated Smart Power & Everyday Safety',
    'about.feat1Desc': 'Accurate per-outlet current, power, and cost metering with instant processing on the embedded ESP32.',
    'about.feat2Title': 'Remote Control From Anywhere',
    'about.feat2Desc': 'Instant WebSocket & Cloud responsiveness with real-time sync across hardware buttons and mobile.',
    'about.feat3Title': 'Electrical Safety Engineering First',
    'about.feat3Desc': 'Automatic cutoff above 65°C or 16A+ overload even without internet, plus critical device protection.',
    'about.feat4Title': 'Full Privacy & Protected Ownership',
    'about.feat4Desc': 'Encrypted connection binding your strip exclusively to your account with zero hidden tracking.',
    'about.feat5Title': 'Seamless Modern Bilingual Experience',
    'about.feat5Desc': 'Fast Arabic & English interface with automated daily schedules and smart voice commands.',
    'about.feat6Title': 'Real-Time Energy & Cost Metering',
    'about.feat6Desc': 'Live amps, watts, and kWh tracking with automatic Egyptian tiered tariff billing and monthly forecasts.',
    'about.stepsHeading': 'Get Started in 4 Steps',
    'about.stepsSub': 'Quick setup to get your ELECTRONOVA strip running in 2 minutes',
    'about.step1Title': 'Plug In the Power Strip',
    'about.step1Desc': 'Connect SmartPower S4 to AC power and verify the power indicator LED lights up.',
    'about.step2Title': 'Connect to Wi-Fi Network',
    'about.step2Desc': 'Connect the ESP32 module to your home Wi-Fi network to enable cloud sync.',
    'about.step3Title': 'Enter Your Device ID',
    'about.step3Desc': 'Open Settings and enter your strip Device ID and security token to pair it.',
    'about.step4Title': 'Control & Monitor Live',
    'about.step4Desc': 'Toggle all 4 outlets, set daily routines, and monitor live load & safety metrics.',
    'about.specOutletsVal': '4 Independent Outlets',
    'about.specLimitsVal': '16A Total / 10A Per Outlet',
    'about.specThermalVal': '65°C Thermal Cutoff',
    'pairing.bannerMsg': 'No smart strip paired yet — click here to pair your device',
    'pairing.bannerBtn': 'Pair Strip',
    'pairing.linkedTitle': 'Linked Smart Strips',
    'pairing.linkedSub': 'Manage smart power strips paired to your account',
    'pairing.addStripBtn': '+ Add Strip',
    'pairing.modalTitle': 'Add & Pair Smart Strip',
    'pairing.reconnectBtn': 'Reconnect',
    'pairing.connectedNow': 'Connected Now',
    'pairing.cardTitle': 'Strip Pairing & Connection',
    'pairing.cardSub': 'Enter your smart strip Device ID and security token to connect directly',
    'pairing.deviceIdLabel': 'Strip Device ID',
    'pairing.tokenLabel': 'Security Token (Optional)',
    'pairing.saveConnect': 'Save & Connect Strip',
    'pairing.unbind': 'Unbind Strip',
    'pairing.statusUnpaired': 'Not Paired',
    'safetyPrefs.title': 'Smart Safety & Protection',
    'safetyPrefs.sub': 'Extra safeguards against accidental power shutoffs',
    'safetyPrefs.confirmMasterTitle': 'Confirm before turning off all outlets',
    'safetyPrefs.confirmMasterSub': 'Show a confirmation prompt before running Turn Off All',
    'safetyPrefs.confirmSingleTitle': 'Confirm before turning off a single outlet',
    'safetyPrefs.confirmSingleSub': 'Show a confirmation prompt before shutting off an active device',
    'stripModal.title': 'Rename Power Strip',
    'stripModal.label': 'Strip Name',
    'stripModal.save': 'Save',
    'totalModal.openHint': 'Details',
    'totalModal.title': 'Total Strip Current',
    'totalModal.sub': 'Live current, power, and load distribution across 4 outlets with 16A protection',
    'totalModal.backHome': 'Back to Home',
    'totalModal.zoneSafe': 'Safe',
    'totalModal.zoneWarn': 'Warning',
    'totalModal.zoneTrip': 'Trip',
    'totalModal.kpiKwh': "Today's Energy",
    'totalModal.kpiWatts': 'Total Power',
    'totalModal.kpiMargin': 'Remaining Safe Margin',
    'totalModal.kpiVoltage': 'Line Voltage',
    'totalModal.protTitle': 'Main 16A Strip Protection & Load Distribution',
    'totalModal.protDesc': 'Automatically trips above 16.0A to protect circuits, with smart load shedding near the safe continuous limit.',
    'admin.title': 'User Management Dashboard',
    'admin.subtitle': 'Overview of all registered accounts, recent activity, and linked smart strips',
    'admin.kpiTotal': 'Total Users',
    'admin.kpiTotalHint': 'Registered accounts',
    'admin.kpiActive': 'Active Recently',
    'admin.kpiActiveHint': 'Within last 24h',
    'admin.kpiGoogle': 'Google Accounts',
    'admin.kpiGoogleHint': 'Google Sign-In',
    'admin.kpiLinked': 'Linked Accounts',
    'admin.kpiLinkedHint': 'Paired smart strips',
    'admin.filterAll': 'All',
    'admin.filterAdmin': 'Super Admin',
    'admin.filterGoogle': 'Google',
    'admin.filterEmail': 'Email',
    'admin.filterActive': 'Active',
    'admin.colUser': 'User',
    'admin.colRole': 'Role',
    'admin.colProvider': 'Provider',
    'admin.colDevice': 'Linked Strip',
    'admin.colCreated': 'Registered',
    'admin.colLastSeen': 'Last Activity',
    'admin.colActions': 'Actions',
    'admin.detailId': 'User ID',
    'admin.detailActivities': 'Activity Count',
    'admin.detailRecent': 'Recent Activity',
    'admin.copyEmail': 'Copy Email',
    'admin.emailCopied': 'Email copied to clipboard',
    'admin.noUsers': 'No matching users found.',
    'admin.loading': 'Loading registered users...'
  }
};

const SVG_POWER = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2v10"/><path d="M18.4 6.6a9 9 0 1 1-12.77.04"/></svg>';
const SVG_LOCK_OPEN = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg>';
const SVG_SHIELD_SM = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/></svg>';
const SVG_USER_SM = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>';

const DEVICE_ICON_DEFAULTS = { 1: 'router', 2: 'monitor', 3: 'lamp', 4: 'fan' };

const OUTLET_ICON_CATALOG = [
  { key: 'router', ar: 'راوتر', en: 'Router' },
  { key: 'monitor', ar: 'كمبيوتر', en: 'Computer' },
  { key: 'lamp', ar: 'إضاءة', en: 'Lamp' },
  { key: 'fan', ar: 'مروحة', en: 'Fan' },
  { key: 'tv', ar: 'تلفاز', en: 'TV' },
  { key: 'coffee', ar: 'قهوة / مطبخ', en: 'Kitchen' },
  { key: 'printer', ar: 'طابعة', en: 'Printer' },
  { key: 'speaker', ar: 'سماعات', en: 'Speaker' },
  { key: 'refrigerator', ar: 'ثلاجة', en: 'Fridge' },
  { key: 'gamepad', ar: 'ألعاب', en: 'Gaming' },
  { key: 'cpu', ar: 'سيرفر', en: 'Desktop' },
  { key: 'shield', ar: 'جهاز أساسي', en: 'Essential' },
  { key: 'plug', ar: 'شاحن / قابس', en: 'Charger' }
];

const OUTLET_PREFS_STORAGE_KEY = 'electronova_outlet_prefs_v1';

function loadOutletPrefs() {
  try {
    const raw = localStorage.getItem(OUTLET_PREFS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (_) {
    return {};
  }
}

function saveOutletPrefs(prefs) {
  try {
    localStorage.setItem(OUTLET_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch (_) {}
}

function detectIconFromName(name, fallbackId = null) {
  const n = String(name || '').toLowerCase();
  if (/راوتر|router|wifi|واي\s*فاي|مودم|إنترنت|انترنت|نت/.test(n)) return 'router';
  if (/تلفاز|تلفزيون|tv|شاشة\s*عرض|شاشة\s*تلفاز/.test(n)) return 'tv';
  if (/كمبيوتر|لابتوب|حاسوب|شاشة|محطة|pc|laptop|monitor|mac|workstation/.test(n)) return 'monitor';
  if (/مصباح|إضاءة|اضاءة|لمبة|نور|كشاف|lamp|light|desk/.test(n)) return 'lamp';
  if (/مروحة|تكييف|مكيف|هواء|منقي|دفاية|fan|ac|air/.test(n)) return 'fan';
  if (/قهوة|مطبخ|غلاية|كاتل|سخان|ميكروويف|coffee|kitchen|kettle/.test(n)) return 'coffee';
  if (/طابعة|سكانر|printer/.test(n)) return 'printer';
  if (/سماعة|سماعات|صوت|ساوند|speaker|audio/.test(n)) return 'speaker';
  if (/ثلاجة|فريزر|ديب|fridge|refrigerator/.test(n)) return 'refrigerator';
  if (/ألعاب|العاب|بلايستيشن|إكس\s*بوكس|game|console|ps5|xbox/.test(n)) return 'gamepad';
  if (/سيرفر|معالج|مكتبي|cpu|server|desktop/.test(n)) return 'cpu';
  if (/جهاز\s*أساسي|اساسي|أساسي|حماية|محمي|كاميرا|shield|security/.test(n)) return 'shield';
  if (/شاحن|شواحن|قابس|مقبس|charger|plug/.test(n)) return 'plug';
  return (fallbackId && DEVICE_ICON_DEFAULTS[fallbackId]) || 'plug';
}

function resolveDeviceIcon(outlet, localPref = null) {
  const valid = OUTLET_ICON_CATALOG.map((item) => item.key);
  if (localPref?.iconMode === 'manual' && valid.includes(localPref.icon)) {
    return localPref.icon;
  }
  const explicit = String(outlet?.icon || '').toLowerCase().trim();
  if (valid.includes(explicit)) return explicit;
  const effectiveName = localPref?.name || outlet?.name || '';
  return detectIconFromName(effectiveName, outlet?.id);
}

const DEFAULT_OUTLET_EN_MAP = {
  'راوتر / جهاز أساسي': 'Router / Essential',
  'كمبيوتر / محطة عمل': 'Computer / Workstation',
  'إضاءة المعمل / طرفيات': 'Lab Lighting / Peripherals',
  'مروحة المكتب': 'Desk Fan'
};

function localizeOutletName(rawName, id, lang) {
  const clean = String(rawName || '').trim();
  if (lang !== 'en') return clean || `مقبس ${id}`;
  if (!clean) return `Outlet ${id}`;
  if (DEFAULT_OUTLET_EN_MAP[clean]) return DEFAULT_OUTLET_EN_MAP[clean];
  const m = clean.match(/^مقبس\s*(\d+)$/);
  if (m) return `Outlet ${m[1]}`;
  return clean;
}

function localizeLogText(text, lang) {
  const raw = String(text || '');
  if (lang !== 'en' || !/[\u0600-\u06FF]/.test(raw)) return raw;
  const exactMap = {
    'تشغيل جميع المخارج': 'All outlets turned ON',
    'فصل جميع المخارج': 'All outlets turned OFF',
    'تصفير عداد الطاقة': 'Energy counter reset',
    'تم الاطلاع على إنذار الحماية': 'Protection alert acknowledged',
    'تم الاتصال بالسيرفر': 'Connected to server',
    'تم قطع الاتصال بالسيرفر': 'Disconnected from server'
  };
  if (exactMap[raw]) return exactMap[raw];
  return raw
    .replace(/جاري الاتصال بالسيرفر/g, 'Connecting to server')
    .replace(/تم الاتصال بالسيرفر/g, 'Connected to server')
    .replace(/انقطع الاتصال/g, 'Connection lost')
    .replace(/تشغيل مخرج (\d+)/g, 'Outlet $1 turned ON')
    .replace(/فصل مخرج (\d+)/g, 'Outlet $1 turned OFF')
    .replace(/تحديث جدول مخرج (\d+)/g, 'Schedule updated for Outlet $1')
    .replace(/تحديث إعدادات مخرج (\d+)/g, 'Settings updated for Outlet $1')
    .replace(/تحديث اسم\/حماية مخرج (\d+)/g, 'Name/protection updated for Outlet $1')
    .replace(/ضبط مؤقت لمخرج (\d+)/g, 'Timer set for Outlet $1')
    .replace(/مقبس (\d+)/g, 'Outlet $1')
    .replace(/[\u0600-\u06FF]+/g, 'System event');
}

function localizeLogSource(source, lang) {
  const raw = String(source || '');
  if (lang !== 'en') return raw;
  const map = { 'النظام': 'System', 'ويب': 'Web', 'موبايل': 'Mobile', 'صوتي': 'Voice', 'حماية': 'Safety', 'جدول': 'Schedule' };
  return map[raw] || raw.replace(/[\u0600-\u06FF]+/g, 'System');
}

function t(lang, key) {
  return I18N[lang]?.[key] || I18N.ar[key] || key;
}

function setBidiParts(el, parts) {
  if (!el) return;
  el.textContent = '';
  for (const part of parts) {
    if (typeof part === 'string') {
      el.appendChild(document.createTextNode(part));
    } else if (part && typeof part.ltr === 'string') {
      const span = document.createElement('span');
      span.dir = 'ltr';
      span.className = 'en-tabular';
      span.textContent = part.ltr;
      el.appendChild(span);
    }
  }
}

function formatDuration(sec, lang) {
  const n = Math.max(0, Math.floor(Number(sec) || 0));
  if (!n) return '--';
  const h = Math.floor(n / 3600);
  const m = Math.floor((n % 3600) / 60);
  const s = n % 60;
  if (lang === 'en') {
    if (h > 0) return `${h}h ${m}m`;
    if (m > 0) return `${m}m ${s}s`;
    return `${s}s`;
  }
  if (h > 0) return `${h} س ${m} د`;
  if (m > 0) return `${m} د ${s} ث`;
  return `${s} ث`;
}

function formatCountdown(sec) {
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

export function triggerShake(targetKey) {
  const idMatch = String(targetKey || '').match(/(\d)$/);
  const el = idMatch
    ? document.getElementById(`outletCard${idMatch[1]}`)
    : document.getElementById('outletsGrid');
  if (!el) return;
  el.classList.remove('shake');
  void el.offsetWidth;
  el.classList.add('shake');
  setTimeout(() => el.classList.remove('shake'), 400);
}

export function initUnifiedApp(controller, { showToast }) {
  let authMode = 'login';
  let pendingConfirmFn = null;
  let googleInitializedClientId = null;
  const editLockUntil = {};

  const markEditing = (key) => {
    editLockUntil[key] = Date.now() + 15000;
  };
  const isEditing = (key) => Date.now() < (editLockUntil[key] || 0);

  // ── Modals ──
  const authModal = document.getElementById('authModal');
  const confirmModal = document.getElementById('confirmModal');
  const outletCustomizeModal = document.getElementById('outletCustomizeModal');
  const stripNameModal = document.getElementById('stripNameModal');
  const addStripModal = document.getElementById('addStripModal');
  const provisioningWizardModal = document.getElementById('provisioningWizardModal');

  const SAFETY_PREFS_KEY = 'electronova_safety_prefs_v1';
  function loadSafetyPrefs() {
    try {
      const raw = localStorage.getItem(SAFETY_PREFS_KEY);
      if (!raw) return { confirmMasterOff: true, confirmSingleOff: false };
      const parsed = JSON.parse(raw);
      return {
        confirmMasterOff: parsed?.confirmMasterOff !== false,
        confirmSingleOff: Boolean(parsed?.confirmSingleOff)
      };
    } catch (_) {
      return { confirmMasterOff: true, confirmSingleOff: false };
    }
  }
  function saveSafetyPrefs(next) {
    try {
      localStorage.setItem(SAFETY_PREFS_KEY, JSON.stringify(next));
    } catch (_) {}
  }
  let safetyPrefs = loadSafetyPrefs();

  let outletPrefs = loadOutletPrefs();
  let editingOutletId = null;
  let modalIconMode = 'auto';
  let modalSelectedIcon = 'plug';

  const openModal = (el) => {
    el?.classList.remove('hidden');
    el?.setAttribute('aria-hidden', 'false');
  };
  const closeModal = (el) => {
    el?.classList.add('hidden');
    el?.setAttribute('aria-hidden', 'true');
  };

  function renderOutletModalIconState() {
    const previewImg = document.getElementById('modalOutletPreviewImg');
    const autoBtn = document.getElementById('btnModalIconAuto');
    if (previewImg) {
      previewImg.src = `/assets/svg/devices-3d/${modalSelectedIcon}-on.svg`;
    }
    if (autoBtn) {
      autoBtn.classList.toggle('active', modalIconMode === 'auto');
    }
    document.querySelectorAll('#modalIconPickerGrid .icon-pick-btn').forEach((btn) => {
      const isSelected = btn.getAttribute('data-icon-key') === modalSelectedIcon;
      btn.classList.toggle('active', isSelected);
      btn.setAttribute('aria-checked', String(isSelected));
    });
  }

  function buildModalIconPicker() {
    const grid = document.getElementById('modalIconPickerGrid');
    if (!grid) return;
    const lang = store.getState().lang === 'en' ? 'en' : 'ar';
    grid.textContent = '';
    OUTLET_ICON_CATALOG.forEach((item) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'icon-pick-btn';
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', 'false');
      btn.setAttribute('data-icon-key', item.key);

      const img = document.createElement('img');
      img.src = `/assets/svg/devices-3d/${item.key}-on.svg`;
      img.alt = lang === 'en' ? item.en : item.ar;
      img.width = 34;
      img.height = 34;

      const lbl = document.createElement('span');
      lbl.textContent = lang === 'en' ? item.en : item.ar;

      btn.appendChild(img);
      btn.appendChild(lbl);
      btn.addEventListener('click', () => {
        modalIconMode = 'manual';
        modalSelectedIcon = item.key;
        renderOutletModalIconState();
      });
      grid.appendChild(btn);
    });
  }

  function openOutletCustomizeModal(id) {
    const st = store.getState();
    const lang = st.lang === 'en' ? 'en' : 'ar';
    const o = (st.outlets || []).find((item) => item.id === id);
    const pref = outletPrefs[id] || {};
    editingOutletId = id;

    buildModalIconPicker();

    const displayName = pref.name || o?.name || (lang === 'en' ? `Outlet ${id}` : `مقبس ${id}`);
    modalIconMode = pref.iconMode === 'manual' ? 'manual' : 'auto';
    modalSelectedIcon = modalIconMode === 'manual' && pref.icon
      ? pref.icon
      : detectIconFromName(displayName, id);

    const titleEl = document.getElementById('modalOutletTitle');
    const subEl = document.getElementById('modalOutletSub');
    const nameInput = document.getElementById('modalOutletNameInput');
    if (titleEl) {
      titleEl.textContent = lang === 'en' ? `Customize Outlet 0${id}` : `تخصيص مقبس 0${id}`;
    }
    if (subEl) {
      subEl.textContent = lang === 'en'
        ? 'Edit device name and auto/manual 3D icon'
        : 'عدّل الاسم واختر الأيقونة المناسبة للجهاز';
    }
    if (nameInput) {
      nameInput.value = displayName;
      nameInput.placeholder = lang === 'en'
        ? 'e.g. Router, Laptop, Desk Lamp, Fan...'
        : 'مثال: راوتر، لابتوب، إضاءة المكتب، مروحة...';
    }

    renderOutletModalIconState();
    openModal(outletCustomizeModal);
    setTimeout(() => nameInput?.focus(), 40);
  }

  document.getElementById('btnCloseOutletModal')?.addEventListener('click', () => closeModal(outletCustomizeModal));
  document.getElementById('btnCancelOutletModal')?.addEventListener('click', () => closeModal(outletCustomizeModal));
  outletCustomizeModal?.addEventListener('click', (e) => {
    if (e.target === outletCustomizeModal) closeModal(outletCustomizeModal);
  });

  document.getElementById('modalOutletNameInput')?.addEventListener('input', (e) => {
    if (modalIconMode === 'auto') {
      modalSelectedIcon = detectIconFromName(e.target.value, editingOutletId);
      renderOutletModalIconState();
    }
  });

  document.getElementById('btnModalIconAuto')?.addEventListener('click', () => {
    modalIconMode = 'auto';
    const currentName = document.getElementById('modalOutletNameInput')?.value || '';
    modalSelectedIcon = detectIconFromName(currentName, editingOutletId);
    renderOutletModalIconState();
  });

  document.getElementById('outletCustomizeForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!editingOutletId) return;
    const id = editingOutletId;
    const lang = store.getState().lang === 'en' ? 'en' : 'ar';
    const name = (document.getElementById('modalOutletNameInput')?.value || '').trim().slice(0, 60);
    if (!name) return;

    const finalIcon = modalIconMode === 'manual'
      ? modalSelectedIcon
      : detectIconFromName(name, id);

    // Always persist icon + name override in localStorage so telemetry never wipes user customization
    outletPrefs = {
      ...outletPrefs,
      [id]: { name, icon: finalIcon, iconMode: modalIconMode }
    };
    saveOutletPrefs(outletPrefs);

    // Sync name with backend PATCH /api/outlets/:id when authenticated
    let syncedToServer = false;
    if (store.getState().user) {
      syncedToServer = Boolean(await controller.updateOutletMeta(id, { name }));
    }

    // Update store immediately so all tabs (Outlets, Routines, Appearance) reflect the new name
    store.setState((prev) => ({
      ...prev,
      outlets: (prev.outlets || []).map((o) => (o.id === id ? { ...o, name, icon: finalIcon } : o))
    }));

    closeModal(outletCustomizeModal);
    showToast?.(
      syncedToServer
        ? (lang === 'en' ? 'Outlet customized & synced' : 'تم حفظ ومزامنة تخصيص المقبس')
        : (lang === 'en' ? 'Outlet customized locally' : 'تم حفظ تخصيص المقبس'),
      'ok'
    );
  });

  function openConfirmModal({ heading, message, confirmText, onConfirm }) {
    const h = document.getElementById('confirmHeading');
    const m = document.getElementById('confirmMessage');
    const b = document.getElementById('btnAcceptConfirm');
    if (h) h.textContent = heading || 'تأكيد الإجراء';
    if (m) m.textContent = message || '';
    if (b) b.textContent = confirmText || t(store.getState().lang, 'common.confirm');
    pendingConfirmFn = onConfirm;
    openModal(confirmModal);
  }

  controller.setConfirmHandler?.(openConfirmModal);

  document.getElementById('btnCloseConfirm')?.addEventListener('click', () => closeModal(confirmModal));
  document.getElementById('btnCancelConfirm')?.addEventListener('click', () => closeModal(confirmModal));
  document.getElementById('btnAcceptConfirm')?.addEventListener('click', async () => {
    const fn = pendingConfirmFn;
    pendingConfirmFn = null;
    closeModal(confirmModal);
    if (typeof fn === 'function') await fn();
  });

  function setAuthTab(mode) {
    authMode = mode === 'register' ? 'register' : 'login';
    const isReg = authMode === 'register';
    const lang = store.getState().lang;
    document.getElementById('tabAuthLogin')?.classList.toggle('active', !isReg);
    document.getElementById('tabAuthRegister')?.classList.toggle('active', isReg);
    document.getElementById('authNameWrap')?.classList.toggle('hidden', !isReg);
    const nameInput = document.getElementById('authNameInput');
    if (nameInput) nameInput.required = isReg;
    const submitBtn = document.getElementById('btnSubmitAuth');
    if (submitBtn) submitBtn.textContent = isReg ? t(lang, 'auth.register') : t(lang, 'auth.signIn');
    document.getElementById('authFormError')?.classList.add('hidden');
  }

  function ensureGoogleIdInitialized(clientId) {
    if (!clientId || !window.google?.accounts?.id) return false;
    if (googleInitializedClientId !== clientId) {
      window.google.accounts.id.initialize({
        client_id: clientId,
        callback: async (response) => {
          const errBox = document.getElementById('authFormError');
          const noticeBox = document.getElementById('settingsGoogleNotice');
          errBox?.classList.add('hidden');
          try {
            if (!response?.credential) throw new Error('Missing Google credential');
            await controller.googleLogin(response.credential);
            closeModal(authModal);
            showToast?.(store.getState().lang === 'en' ? 'Signed in with Google' : 'تم تسجيل الدخول بحساب Google', 'ok');
          } catch (err) {
            const msg = err.message || 'فشل تسجيل الدخول عبر Google';
            if (errBox && !authModal?.classList.contains('hidden')) {
              errBox.textContent = msg;
              errBox.classList.remove('hidden');
            }
            if (noticeBox) {
              noticeBox.textContent = msg;
              noticeBox.classList.remove('hidden');
            }
            showToast?.(msg, 'err');
          }
        }
      });
      googleInitializedClientId = clientId;
    }
    return true;
  }

  function renderGoogleSignInButton(authConfig) {
    const section = document.getElementById('googleSignInSection');
    const container = document.getElementById('googleBtnContainer');
    if (!section || !container) return;

    const enabled = Boolean(authConfig?.googleEnabled && authConfig?.googleWebClientId);
    section.classList.toggle('hidden', !enabled);
    if (!enabled) return;

    const clientId = authConfig.googleWebClientId;
    const tryMount = (attemptsLeft = 10) => {
      if (ensureGoogleIdInitialized(clientId)) {
        container.textContent = '';
        window.google.accounts.id.renderButton(container, {
          theme: store.getState().theme === 'light' ? 'outline' : 'filled_black',
          size: 'large',
          shape: 'pill',
          width: 320,
          text: 'signin_with',
          locale: store.getState().lang === 'en' ? 'en' : 'ar'
        });
      } else if (attemptsLeft > 0) {
        setTimeout(() => tryMount(attemptsLeft - 1), 300);
      }
    };
    tryMount();
  }

  function triggerGoogleSignIn(authConfig) {
    const lang = store.getState().lang === 'en' ? 'en' : 'ar';
    const enabled = Boolean(authConfig?.googleEnabled && authConfig?.googleWebClientId);
    if (!enabled) {
      const msg = t(lang, 'settings.googleNotConfigured');
      const notice = document.getElementById('settingsGoogleNotice');
      if (notice) {
        notice.textContent = msg;
        notice.classList.remove('hidden');
      }
      showToast?.(msg, 'warn');
      return;
    }

    if (ensureGoogleIdInitialized(authConfig.googleWebClientId)) {
      try {
        window.google.accounts.id.prompt((notification) => {
          if (notification?.isNotDisplayed?.() || notification?.isSkippedMoment?.()) {
            openAuthModal();
          }
        });
        return;
      } catch (_) {
        // Fallback to auth modal with rendered Google button
      }
    }
    openAuthModal();
  }

  function ensureGoogleCloudSyncCard() {
    let card = document.getElementById('googleCloudSyncCard');
    if (card) return card;

    const grid = document.querySelector('#screen-settings .settings-bento-grid');
    if (!grid) return null;

    card = document.createElement('article');
    card.id = 'googleCloudSyncCard';
    card.className = 'en-surface card settings-grid-card google-sync-card';
    card.innerHTML = `
      <div class="card-header">
        <h2 class="card-title">
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.64z"/>
            <path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.94-2.91l-3.87-3c-1.07.72-2.44 1.15-4.07 1.15-3.13 0-5.78-2.11-6.73-4.96H1.27v3.09A12 12 0 0 0 12 24z"/>
            <path fill="#FBBC05" d="M5.27 14.28A7.2 7.2 0 0 1 4.89 12c0-.79.14-1.56.38-2.28V6.63H1.27A12 12 0 0 0 0 12c0 1.94.46 3.77 1.27 5.37l4-3.09z"/>
            <path fill="#EA4335" d="M12 4.76c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.27 6.63l4 3.09C6.22 6.87 8.87 4.76 12 4.76z"/>
          </svg>
          <span id="googleSyncCardTitle">حساب جوجل والمزامنة السحابية</span>
        </h2>
        <span id="googleSyncStatusBadge" class="badge google-sync-badge">وضع الضيف • محفوظ محلياً فقط</span>
      </div>
      <div class="google-sync-body">
        <div class="google-sync-profile">
          <span id="googleSyncAvatar" class="avatar-circle google-sync-avatar"></span>
          <div class="google-sync-info">
            <div id="googleSyncUserName" class="google-sync-name">وضع الضيف</div>
            <div id="googleSyncUserMeta" class="google-sync-meta">سجّل دخولك بحساب جوجل لمزامنة أجهزتك وإعداداتك سحابياً</div>
          </div>
        </div>
        <div class="google-sync-actions">
          <button id="btnSettingsGoogleSignIn" type="button" class="btn google-signin-cta hidden">
            <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
              <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.64z"/>
              <path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.94-2.91l-3.87-3c-1.07.72-2.44 1.15-4.07 1.15-3.13 0-5.78-2.11-6.73-4.96H1.27v3.09A12 12 0 0 0 12 24z"/>
              <path fill="#FBBC05" d="M5.27 14.28A7.2 7.2 0 0 1 4.89 12c0-.79.14-1.56.38-2.28V6.63H1.27A12 12 0 0 0 0 12c0 1.94.46 3.77 1.27 5.37l4-3.09z"/>
              <path fill="#EA4335" d="M12 4.76c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.27 6.63l4 3.09C6.22 6.87 8.87 4.76 12 4.76z"/>
            </svg>
            <span id="btnSettingsGoogleSignInLabel">تسجيل الدخول بحساب جوجل</span>
          </button>
          <button id="btnSettingsGoogleLogout" type="button" class="btn btn-sm btn-danger hidden">تسجيل الخروج</button>
        </div>
      </div>
      <div id="settingsGoogleNotice" class="google-sync-notice hidden" role="status"></div>
    `;
    grid.prepend(card);

    card.querySelector('#btnSettingsGoogleSignIn')?.addEventListener('click', () => {
      triggerGoogleSignIn(store.getState().authConfig || {});
    });
    card.querySelector('#btnSettingsGoogleLogout')?.addEventListener('click', () => {
      controller.logout();
    });
    return card;
  }

  function openAuthModal(hint = null) {
    const errBox = document.getElementById('authFormError');
    if (hint && errBox) {
      errBox.textContent = hint;
      errBox.classList.remove('hidden');
    } else if (errBox) {
      errBox.classList.add('hidden');
    }
    const authCfg = store.getState().authConfig || {};
    document.getElementById('authTabsRow')?.classList.toggle('hidden', !authCfg.allowRegistration);
    if (!authCfg.allowRegistration) setAuthTab('login');
    renderGoogleSignInButton(authCfg);
    openModal(authModal);
    setTimeout(() => document.getElementById('authEmailInput')?.focus(), 40);
  }

  document.getElementById('tabAuthLogin')?.addEventListener('click', () => setAuthTab('login'));
  document.getElementById('tabAuthRegister')?.addEventListener('click', () => setAuthTab('register'));
  document.getElementById('btnCloseAuthModal')?.addEventListener('click', () => closeModal(authModal));
  authModal?.addEventListener('click', (e) => {
    if (e.target === authModal) closeModal(authModal);
  });
  confirmModal?.addEventListener('click', (e) => {
    if (e.target === confirmModal) closeModal(confirmModal);
  });

  document.getElementById('authForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errBox = document.getElementById('authFormError');
    errBox?.classList.add('hidden');
    const email = document.getElementById('authEmailInput').value.trim();
    const password = document.getElementById('authPasswordInput').value;
    const name = document.getElementById('authNameInput').value.trim();

    try {
      if (authMode === 'register') {
        await controller.register(name, email, password);
      } else {
        await controller.login(email, password);
      }
      document.getElementById('authPasswordInput').value = '';
      closeModal(authModal);
      showToast?.(store.getState().lang === 'en' ? 'Signed in successfully' : 'تم تسجيل الدخول بنجاح', 'ok');
    } catch (err) {
      if (errBox) {
        errBox.textContent = err.message || 'فشل تسجيل الدخول';
        errBox.classList.remove('hidden');
      }
    }
  });

  // ── Build Static 4-Outlet Grids (Tab 1 Outlets, Tab 2 Routines, Tab 4 Appearance) ──
  function buildOutletsGrid() {
    const grid = document.getElementById('outletsGrid');
    if (!grid) return;
    grid.innerHTML = [1, 2, 3, 4].map((id) => {
      const defIcon = DEVICE_ICON_DEFAULTS[id] || 'plug';
      return `
      <article id="outletCard${id}" class="en-surface outlet-tile is-offline">
        <!-- Top Row: 3D Appliance Icon Stage (62x62) + Circular Power Cap (44x44) -->
        <div class="outlet-top-row">
          <div class="icon-3d-stage" aria-hidden="true">
            <div class="icon-backlight"></div>
            <img id="outletDeviceImg${id}" class="device-3d-img" src="/assets/svg/devices-3d/${defIcon}-off.svg" alt="" width="62" height="62">
          </div>
          <button id="outletSwitch${id}" type="button" class="power-btn" role="switch" aria-checked="false" aria-label="Toggle outlet ${id}">
            ${SVG_POWER}
          </button>
        </div>

        <!-- Middle Block: Port Code + Shield + State Dot + State + Device Name -->
        <div class="outlet-middle">
          <div class="port-caption-row">
            <span id="outletPortCode${id}" class="port-code">مقبس <span dir="ltr" class="en-tabular">0${id}</span></span>
            <span id="outletProt${id}" class="port-shield hidden" title="محمي من الإيقاف الشامل">
              ${SVG_SHIELD_SM}
            </span>
            <span id="outletStateDot${id}" class="state-dot"></span>
            <span id="outletStateText${id}" class="port-state">متوقف</span>
            <span id="outletPrio${id}" class="port-prio en-tabular" dir="ltr">P${id}</span>
          </div>
          <h3 id="outletName${id}" class="device-name">مقبس ${id}</h3>
        </div>

        <!-- Bottom Block: Live Telemetry + 3px Load Bar + Micro Limit OR Tripped Banner -->
        <div class="outlet-footer">
          <div id="outletMetricsWrap${id}" class="outlet-metrics-wrap">
            <div class="metrics-row">
              <span class="en-tabular metric-primary" dir="ltr"><span id="outletAmps${id}">-- A</span> · <span id="outletWatts${id}">-- W</span></span>
              <span id="outletKwh${id}" class="en-tabular metric-sub" dir="ltr">0.00 kWh</span>
            </div>
            <div class="loadbar-row">
              <div class="loadbar-track" aria-hidden="true">
                <div id="outletLoadBar${id}" class="loadbar-fill"></div>
              </div>
              <span id="outletLimit${id}" class="limit-micro">حد <span dir="ltr" class="en-tabular">9A</span></span>
            </div>
          </div>

          <div id="outletTripBox${id}" class="trip-banner hidden">
            <span id="outletTripMsg${id}" class="trip-banner-msg">تم الفصل</span>
            <button id="btnOutletReenable${id}" type="button" class="trip-unlock-link">فك القفل</button>
          </div>
        </div>
      </article>
    `;
    }).join('');

    [1, 2, 3, 4].forEach((id) => {
      document.getElementById(`outletCard${id}`)?.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        openOutletCustomizeModal(id);
      });

      document.getElementById(`outletSwitch${id}`)?.addEventListener('click', () => {
        const st = store.getState();
        const o = st.outlets.find((item) => item.id === id);
        if (!o?.state && getOutletTripInfo(st, id)) {
          openConfirmModal({
            heading: st.lang === 'en' ? `Re-enable ${o?.name || `Outlet ${id}`}` : `تأكيد إعادة تشغيل ${o?.name || `مقبس ${id}`}`,
            message: st.lang === 'en'
              ? 'This outlet tripped for protection. Verify connected load before re-enabling.'
              : 'تم فصل هذا المقبس للحماية. تأكد من سلامة الحمل قبل إعادة التشغيل.',
            onConfirm: () => controller.reenableTrippedOutlet(id)
          });
          return;
        }
        if (o?.state && safetyPrefs.confirmSingleOff) {
          const pref = outletPrefs[id];
          const devName = localizeOutletName((pref?.name && pref.name.trim()) ? pref.name.trim() : o.name, id, st.lang);
          openConfirmModal({
            heading: st.lang === 'en' ? `Turn off ${devName}?` : `تأكيد إيقاف ${devName}`,
            message: st.lang === 'en'
              ? 'Power will be cut to this outlet immediately.'
              : 'سيتم فصل الكهرباء عن هذا المقبس الآن.',
            onConfirm: () => controller.setOutlet(id, false, { shakeTarget: `outlet-${id}` })
          });
          return;
        }
        controller.setOutlet(id, !(o?.state), { shakeTarget: `outlet-${id}` });
      });

      document.getElementById(`btnOutletReenable${id}`)?.addEventListener('click', () => {
        const st = store.getState();
        const o = st.outlets.find((item) => item.id === id);
        openConfirmModal({
          heading: st.lang === 'en' ? `Re-enable ${o?.name || `Outlet ${id}`}` : `تأكيد إعادة تشغيل ${o?.name || `مقبس ${id}`}`,
          message: st.lang === 'en'
            ? 'Verify the connected load before re-enabling.'
            : 'تأكد من فحص الحمل قبل إعادة تشغيل المقبس.',
          onConfirm: () => controller.reenableTrippedOutlet(id)
        });
      });
    });
  }

  function buildRoutinesGrids() {
    const schGrid = document.getElementById('routinesSchedulesGrid');

    if (schGrid) {
      schGrid.innerHTML = [1, 2, 3, 4].map((id) => `
        <article class="en-surface routine-card">
          <div class="routine-card-head">
            <div class="routine-outlet-id">
              <span class="ch-pill en-tabular" dir="ltr">CH-0${id}</span>
              <span id="schOutletName${id}" class="routine-outlet-name">مقبس ${id}</span>
            </div>
            <label class="en-toggle" for="schEnabled${id}">
              <span id="schEnabledLbl${id}" class="en-toggle-label" data-i18n="routines.enable">تفعيل</span>
              <input id="schEnabled${id}" type="checkbox" class="en-toggle-input">
              <span class="en-toggle-track" aria-hidden="true"><span class="en-toggle-thumb"></span></span>
            </label>
          </div>
          <div class="routine-times-row">
            <div class="field">
              <label class="field-label" for="schOnTime${id}" data-i18n="routines.onTime">تشغيل (ON)</label>
              <input id="schOnTime${id}" type="time" class="input input-compact en-tabular" dir="ltr" value="08:00">
            </div>
            <div class="field">
              <label class="field-label" for="schOffTime${id}" data-i18n="routines.offTime">إيقاف (OFF)</label>
              <input id="schOffTime${id}" type="time" class="input input-compact en-tabular" dir="ltr" value="23:00">
            </div>
          </div>
          <div class="routine-card-foot">
            <button id="btnSaveSch${id}" type="button" class="btn btn-sm btn-soft-accent" data-i18n="routines.saveSchedule">حفظ الجدول</button>
          </div>
        </article>
      `).join('');

      [1, 2, 3, 4].forEach((id) => {
        ['schEnabled', 'schOnTime', 'schOffTime'].forEach((prefix) => {
          document.getElementById(`${prefix}${id}`)?.addEventListener('change', () => markEditing(`sch-${id}`));
        });
        document.getElementById(`btnSaveSch${id}`)?.addEventListener('click', async () => {
          const enabled = document.getElementById(`schEnabled${id}`)?.checked || false;
          const onTime = document.getElementById(`schOnTime${id}`)?.value || '08:00';
          const offTime = document.getElementById(`schOffTime${id}`)?.value || '23:00';
          editLockUntil[`sch-${id}`] = 0;
          await controller.setSchedule(id, enabled, onTime, offTime);
        });
      });
    }
  }

  function buildCustomizeGrid() {
    const grid = document.getElementById('customizeOutletsGrid');
    if (!grid) return;
    grid.innerHTML = [1, 2, 3, 4].map((id) => `
      <article class="en-surface customize-card">
        <div class="routine-card-head">
          <span class="ch-pill en-tabular" dir="ltr">CH-0${id}</span>
          <label class="en-toggle" for="custProt${id}">
            <span class="en-toggle-label" data-i18n="outlets.protected">محمي</span>
            <input id="custProt${id}" type="checkbox" class="en-toggle-input">
            <span class="en-toggle-track" aria-hidden="true"><span class="en-toggle-thumb"></span></span>
          </label>
        </div>
        <div class="field">
          <label class="field-label" for="custName${id}" data-i18n="appearance.outletName">اسم المقبس</label>
          <input id="custName${id}" type="text" class="input input-compact" maxlength="60">
        </div>
        <div class="field">
          <label class="field-label" for="custPrio${id}" data-i18n="appearance.priority">الأولوية (1–4)</label>
          <select id="custPrio${id}" class="select input-compact">
            <option value="1" data-i18n="appearance.prioHigh">P1 (الأعلى)</option>
            <option value="2">P2</option>
            <option value="3">P3</option>
            <option value="4" data-i18n="appearance.prioLow">P4 (يُفصل أولاً)</option>
          </select>
        </div>
        <div class="routine-card-foot">
          <button id="btnSaveCust${id}" type="button" class="btn btn-sm btn-soft-accent" data-i18n="appearance.saveCust">حفظ التخصيص</button>
        </div>
      </article>
    `).join('');

    [1, 2, 3, 4].forEach((id) => {
      ['custName', 'custPrio', 'custProt'].forEach((prefix) => {
        document.getElementById(`${prefix}${id}`)?.addEventListener('input', () => markEditing(`cust-${id}`));
        document.getElementById(`${prefix}${id}`)?.addEventListener('change', () => markEditing(`cust-${id}`));
      });
      document.getElementById(`btnSaveCust${id}`)?.addEventListener('click', async () => {
        const name = (document.getElementById(`custName${id}`)?.value || '').trim();
        const priority = parseInt(document.getElementById(`custPrio${id}`)?.value || String(id), 10);
        const isProtected = Boolean(document.getElementById(`custProt${id}`)?.checked);
        editLockUntil[`cust-${id}`] = 0;
        if (name) {
          const prevPref = outletPrefs[id] || { iconMode: 'auto' };
          const nextIcon = prevPref.iconMode === 'manual' && prevPref.icon
            ? prevPref.icon
            : detectIconFromName(name, id);
          outletPrefs = { ...outletPrefs, [id]: { ...prevPref, name, icon: nextIcon } };
          saveOutletPrefs(outletPrefs);
        }
        await controller.updateOutletMeta(id, { name, priority, isProtected });
      });
    });
  }

  buildOutletsGrid();
  buildRoutinesGrids();
  buildCustomizeGrid();

  document.getElementById('btnCloseStripNameModal')?.addEventListener('click', () => closeModal(stripNameModal));
  document.getElementById('btnCancelStripName')?.addEventListener('click', () => closeModal(stripNameModal));
  stripNameModal?.addEventListener('click', (e) => {
    if (e.target === stripNameModal) closeModal(stripNameModal);
  });

  document.getElementById('btnEditStripName')?.addEventListener('click', () => {
    const st = store.getState();
    const lang = st.lang === 'en' ? 'en' : 'ar';
    let savedName = st.deviceName || '';
    if (!savedName) {
      try { savedName = localStorage.getItem('electronova_device_name') || ''; } catch (_) {}
    }
    const currentDisplay = savedName || t(lang, 'brand.stripName');
    const input = document.getElementById('stripNameInput');
    if (input) {
      input.value = currentDisplay;
      input.placeholder = lang === 'en' ? 'e.g. Studio Desk Strip' : 'مثال: مشترك مكتب الاستوديو';
    }
    openModal(stripNameModal);
    setTimeout(() => {
      input?.focus();
      input?.select();
    }, 40);
  });

  document.getElementById('stripNameForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const lang = store.getState().lang === 'en' ? 'en' : 'ar';
    const nextName = (document.getElementById('stripNameInput')?.value || '').trim().slice(0, 60);
    if (!nextName) return;
    await controller.updateDeviceName(nextName);
    closeModal(stripNameModal);
    showToast?.(lang === 'en' ? 'Strip name updated' : 'تم تحديث اسم المشترك', 'ok');
  });

  const PAIRING_STORAGE_KEY = 'electronova_pairing_v1';
  function loadPairingState() {
    try {
      const raw = localStorage.getItem(PAIRING_STORAGE_KEY);
      if (!raw) return { paired: false, deviceId: '', token: '' };
      const p = JSON.parse(raw);
      return {
        paired: Boolean(p?.paired),
        deviceId: String(p?.deviceId || '').trim(),
        token: String(p?.token || '').trim()
      };
    } catch (_) {
      return { paired: false, deviceId: '', token: '' };
    }
  }
  function savePairingState(next) {
    try {
      localStorage.setItem(PAIRING_STORAGE_KEY, JSON.stringify(next));
    } catch (_) {}
  }
  let pairingState = loadPairingState();

  function openAddStripModal() {
    const idInput = document.getElementById('pairDeviceIdInput');
    const tokInput = document.getElementById('pairTokenInput');
    if (idInput) idInput.value = pairingState.deviceId || store.getState().deviceId || 'EN_SIM1';
    if (tokInput) tokInput.value = pairingState.token || '';
    openModal(addStripModal);
    setTimeout(() => idInput?.focus(), 40);
  }

  document.getElementById('btnOpenAddStripModal')?.addEventListener('click', openAddStripModal);
  document.getElementById('btnCloseAddStripModal')?.addEventListener('click', () => closeModal(addStripModal));
  document.getElementById('btnCancelAddStripModal')?.addEventListener('click', () => closeModal(addStripModal));
  addStripModal?.addEventListener('click', (e) => {
    if (e.target === addStripModal) closeModal(addStripModal);
  });

  // ── 4-Step ESP32 Provisioning Wizard + Mock Mode Switch ──
  let wizStep = 1;
  const wizVerifyRes = document.getElementById('wizVerifyResult');

  function setWizStep(step) {
    wizStep = Math.max(1, Math.min(4, Number(step) || 1));
    document.querySelectorAll('#wizStepBar .wiz-step').forEach((btn) => {
      const n = Number(btn.dataset.wizStep);
      btn.classList.toggle('active', n === wizStep);
      btn.classList.toggle('done', n < wizStep);
    });
    for (let i = 1; i <= 4; i++) {
      document.getElementById(`wizStep${i}`)?.classList.toggle('active', i === wizStep);
    }
    const prevBtn = document.getElementById('btnWizPrev');
    const nextBtn = document.getElementById('btnWizNext');
    const doneBtn = document.getElementById('btnWizDone');
    if (prevBtn) prevBtn.disabled = wizStep === 1;
    nextBtn?.classList.toggle('hidden', wizStep === 4);
    doneBtn?.classList.toggle('hidden', wizStep !== 4);
  }

  function openProvisionWizard() {
    if (wizVerifyRes) {
      wizVerifyRes.className = 'wiz-verify-res hidden';
      wizVerifyRes.textContent = '';
    }
    setWizStep(1);
    openModal(provisioningWizardModal);
  }

  document.getElementById('btnOpenProvisionWizard')?.addEventListener('click', openProvisionWizard);
  document.getElementById('btnCloseProvisionWizard')?.addEventListener('click', () => closeModal(provisioningWizardModal));
  document.getElementById('btnWizDone')?.addEventListener('click', () => closeModal(provisioningWizardModal));
  document.getElementById('btnWizPrev')?.addEventListener('click', () => setWizStep(wizStep - 1));
  document.getElementById('btnWizNext')?.addEventListener('click', () => setWizStep(wizStep + 1));
  document.querySelectorAll('#wizStepBar .wiz-step').forEach((btn) => {
    btn.addEventListener('click', () => setWizStep(Number(btn.dataset.wizStep)));
  });
  provisioningWizardModal?.addEventListener('click', (e) => {
    if (e.target === provisioningWizardModal) closeModal(provisioningWizardModal);
  });

  document.getElementById('btnCopyPortalUrl')?.addEventListener('click', async () => {
    const url = 'http://192.168.4.1';
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(url);
      showToast?.('تم نسخ http://192.168.4.1', 'ok');
    } catch (_) {
      showToast?.('افتح http://192.168.4.1 في المتصفح', 'info');
    }
  });

  const btnVerifyCloudConn = document.getElementById('btnVerifyCloudConn');
  btnVerifyCloudConn?.addEventListener('click', async () => {
    if (!controller.checkCloudConnection) return;
    btnVerifyCloudConn.disabled = true;
    try {
      const res = await controller.checkCloudConnection();
      if (wizVerifyRes) {
        wizVerifyRes.classList.remove('hidden', 'is-ok', 'is-warn');
        if (res.isOnline) {
          wizVerifyRes.classList.add('is-ok');
          wizVerifyRes.textContent = `تم تأكيد الاتصال بنجاح! المشترك (${res.deviceId}) متصل الآن بسحابة ElectroNova.`;
          showToast?.('تم تأكيد اتصال المشترك بالسحابة', 'ok');
        } else {
          wizVerifyRes.classList.add('is-warn');
          wizVerifyRes.textContent = 'المشترك لم يظهر متصلاً بعد. تأكد من حفظ الواي فاي على 192.168.4.1 ثم أعد الفحص.';
        }
      }
    } finally {
      btnVerifyCloudConn.disabled = false;
    }
  });

  document.getElementById('btnToggleMockMode')?.addEventListener('click', () => {
    const isMock = store.getState().transportType === 'mock';
    const nextTransport = isMock ? 'backend' : 'mock';
    controller.updateConfigAndReconnect?.({ transport: nextTransport });
    showToast?.(
      nextTransport === 'mock'
        ? 'تم تفعيل وضع المحاكاة المحلي (بيانات تجريبية)'
        : 'تم الرجوع إلى السيرفر الرسمي (Backend)',
      'info'
    );
  });

  document.getElementById('btnOpenPairingFromHome')?.addEventListener('click', () => {
    window.location.hash = '#settings';
    setTimeout(() => {
      const card = document.getElementById('pairingSettingsCard');
      card?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      card?.classList.add('pairing-highlight');
      setTimeout(() => card?.classList.remove('pairing-highlight'), 1400);
      openAddStripModal();
    }, 80);
  });

  document.getElementById('btnPairReconnect')?.addEventListener('click', () => {
    const lang = store.getState().lang === 'en' ? 'en' : 'ar';
    if (!pairingState.paired && !store.getState().isOnline) {
      openAddStripModal();
      return;
    }
    controller.requestSync?.();
    showToast?.(lang === 'en' ? 'Reconnecting to smart strip...' : 'جاري إعادة الاتصال بالمشترك...', 'ok');
  });

  document.getElementById('pairingForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const lang = store.getState().lang === 'en' ? 'en' : 'ar';
    const devId = (document.getElementById('pairDeviceIdInput')?.value || '').trim();
    const devTok = (document.getElementById('pairTokenInput')?.value || '').trim();
    if (!devId) return;

    pairingState = { paired: true, deviceId: devId, token: devTok };
    savePairingState(pairingState);
    editLockUntil['pairing-form'] = 0;

    if (store.getState().user?.role === 'owner' && typeof controller.switchDevice === 'function') {
      try { await controller.switchDevice(devId); } catch (_) {}
    } else {
      store.patch({ deviceId: devId });
    }
    controller.requestSync?.();
    closeModal(addStripModal);
    render(store.getState());
    showToast?.(
      lang === 'en' ? `Paired with ${devId} — syncing...` : `تم ربط المشترك ${devId} — جاري الاتصال...`,
      'ok'
    );
  });

  document.getElementById('btnPairUnbind')?.addEventListener('click', () => {
    const lang = store.getState().lang === 'en' ? 'en' : 'ar';
    pairingState = { paired: false, deviceId: '', token: '' };
    savePairingState(pairingState);
    editLockUntil['pairing-form'] = 0;
    const idInput = document.getElementById('pairDeviceIdInput');
    const tokInput = document.getElementById('pairTokenInput');
    if (idInput) idInput.value = '';
    if (tokInput) tokInput.value = '';
    render(store.getState());
    showToast?.(
      lang === 'en' ? 'Strip unbound successfully' : 'تم فك ربط المشترك بنجاح',
      'warn'
    );
  });

  // Total Strip Current Details Modal (click or Enter/Space on #totalCurrentCard)
  const totalCurrentModal = document.getElementById('totalCurrentModal');
  const totalCurrentCardEl = document.getElementById('totalCurrentCard');
  const openTotalCurrentModal = () => {
    render(store.getState());
    openModal(totalCurrentModal);
  };
  totalCurrentCardEl?.addEventListener('click', openTotalCurrentModal);
  totalCurrentCardEl?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openTotalCurrentModal();
    }
  });
  document.getElementById('btnCloseTotalCurrentModal')?.addEventListener('click', () => closeModal(totalCurrentModal));
  document.getElementById('btnBackTotalCurrentModal')?.addEventListener('click', () => closeModal(totalCurrentModal));
  totalCurrentModal?.addEventListener('click', (e) => {
    if (e.target === totalCurrentModal) closeModal(totalCurrentModal);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && totalCurrentModal && !totalCurrentModal.classList.contains('hidden')) {
      closeModal(totalCurrentModal);
    }
  });

  // Smart Safety Confirmation Toggles
  document.getElementById('swConfirmMasterOff')?.addEventListener('change', (e) => {
    safetyPrefs = { ...safetyPrefs, confirmMasterOff: Boolean(e.target.checked) };
    saveSafetyPrefs(safetyPrefs);
  });
  document.getElementById('swConfirmSingleOff')?.addEventListener('change', (e) => {
    safetyPrefs = { ...safetyPrefs, confirmSingleOff: Boolean(e.target.checked) };
    saveSafetyPrefs(safetyPrefs);
  });

  // ── Topbar & Tab Controls ──
  document.getElementById('btnQuickRefresh')?.addEventListener('click', () => {
    const btn = document.getElementById('btnQuickRefresh');
    btn?.classList.add('is-syncing');
    controller.requestSync();
    setTimeout(() => btn?.classList.remove('is-syncing'), 750);
  });
  document.getElementById('btnOfflineRetry')?.addEventListener('click', () => controller.requestSync());
  document.getElementById('btnRefreshActivity')?.addEventListener('click', () => controller.refreshAnalytics());

  document.getElementById('btnLangToggle')?.addEventListener('click', () => {
    const next = store.getState().lang === 'en' ? 'ar' : 'en';
    controller.setLanguage(next);
  });
  document.getElementById('btnLangAr')?.addEventListener('click', () => controller.setLanguage('ar'));
  document.getElementById('btnLangEn')?.addEventListener('click', () => controller.setLanguage('en'));

  document.getElementById('btnThemeToggle')?.addEventListener('click', () => controller.toggleTheme());
  document.getElementById('btnThemeDark')?.addEventListener('click', () => controller.applyTheme('dark'));
  document.getElementById('btnThemeLight')?.addEventListener('click', () => controller.applyTheme('light'));

  document.getElementById('accentSwatches')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-accent-pick]');
    if (!btn) return;
    controller.applyAccent(btn.getAttribute('data-accent-pick'));
  });

  document.getElementById('btnAuthTopbar')?.addEventListener('click', () => {
    if (store.getState().user) {
      window.location.hash = '#settings';
    } else {
      openAuthModal();
    }
  });

  document.getElementById('btnSettingsAuth')?.addEventListener('click', () => {
    if (store.getState().user) {
      controller.logout();
    } else {
      openAuthModal();
    }
  });

  // Single Smart Master Power Toggle Button (respects confirmMasterOff preference)
  document.getElementById('btnMasterToggle')?.addEventListener('click', () => {
    const st = store.getState();
    const lang = st.lang === 'en' ? 'en' : 'ar';
    const anyOn = Boolean(st.isOnline) && (st.outlets || []).some((o) => Boolean(o.state));
    if (anyOn) {
      if (safetyPrefs.confirmMasterOff) {
        openConfirmModal({
          heading: lang === 'en' ? 'Turn off all outlets?' : 'تأكيد إيقاف كل المقابس',
          message: lang === 'en' ? 'This will cut power to all outlets immediately.' : 'سيتم فصل الكهرباء عن كل المقابس الآن.',
          onConfirm: () => controller.setAll(false)
        });
      } else {
        controller.setAll(false);
      }
    } else {
      controller.setAll(true);
    }
  });

  document.getElementById('btnSafetyUnlock')?.addEventListener('click', () => {
    const lang = store.getState().lang;
    openConfirmModal({
      heading: lang === 'en' ? 'Unlock safety protection?' : 'تأكيد فك قفل الأمان',
      message: lang === 'en'
        ? 'Confirm loads and temperature are safe before unlocking.'
        : 'تأكد من فحص الأحمال ودرجة الحرارة قبل فك القفل.',
      onConfirm: () => controller.unlockSafety()
    });
  });

  document.getElementById('btnSequentialRestore')?.addEventListener('click', () => controller.sequentialRestore());

  // Voice Push-to-Talk (Web Speech API -> /api/voice/command) + Floating Mic FAB + Text Command
  let speechRec = null;
  let speechListening = false;
  let speechCapturedText = '';
  let speechDispatched = false;

  function setVoiceListeningUi(active, statusOverride = null) {
    speechListening = Boolean(active);
    const lang = store.getState().lang === 'en' ? 'en' : 'ar';
    const fabBtn = document.getElementById('btnVoiceFab');
    const fabStatus = document.getElementById('voiceFabStatus');
    const pttBtn = document.getElementById('btnPushToTalk');
    const voicePill = document.getElementById('voiceStatusPill');

    fabBtn?.classList.toggle('listening', speechListening);
    fabBtn?.setAttribute('aria-pressed', String(speechListening));
    pttBtn?.classList.toggle('listening', speechListening);
    pttBtn?.setAttribute('aria-pressed', String(speechListening));

    const label = statusOverride || (speechListening
      ? (lang === 'en' ? 'Listening...' : 'جاري الاستماع...')
      : (lang === 'en' ? 'Ready' : 'جاهز'));

    if (fabStatus) {
      fabStatus.textContent = label;
      fabStatus.classList.toggle('hidden', !speechListening);
    }
    if (voicePill) {
      voicePill.textContent = label;
    }
  }

  function stopWebSpeechVoice() {
    if (speechRec) {
      try { speechRec.stop(); } catch (_) {}
    }
    setVoiceListeningUi(false);
  }

  function toggleWebSpeechVoice() {
    const lang = store.getState().lang === 'en' ? 'en' : 'ar';

    if (speechListening) {
      stopWebSpeechVoice();
      return;
    }

    const SR = typeof window !== 'undefined'
      ? (window.SpeechRecognition || window.webkitSpeechRecognition)
      : null;

    if (!SR) {
      showToast?.(
        lang === 'en'
          ? 'Speech recognition is not supported in this browser — type your command manually'
          : 'المتصفح لا يدعم التعرف الصوتي — يمكنك كتابة الأمر يدوياً',
        'warn'
      );
      document.getElementById('voiceTextInput')?.focus();
      return;
    }

    try {
      const rec = new SR();
      speechRec = rec;
      speechCapturedText = '';
      speechDispatched = false;

      rec.lang = lang === 'en' ? 'en-US' : 'ar-EG';
      rec.continuous = false;
      rec.interimResults = true;
      rec.maxAlternatives = 3;

      rec.onstart = () => {
        setVoiceListeningUi(true);
      };

      rec.onresult = (event) => {
        let interim = '';
        let finalStr = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const piece = event.results[i]?.[0]?.transcript || '';
          if (event.results[i].isFinal) {
            finalStr += piece;
          } else {
            interim += piece;
          }
        }
        const combined = (finalStr || interim).trim();
        if (combined) {
          speechCapturedText = combined;
          const input = document.getElementById('voiceTextInput');
          if (input) input.value = combined;
          const fabStatus = document.getElementById('voiceFabStatus');
          if (fabStatus) fabStatus.textContent = combined;
        }
        if (finalStr.trim() && !speechDispatched) {
          speechDispatched = true;
          const textToSend = finalStr.trim();
          setVoiceListeningUi(false, lang === 'en' ? 'Executing...' : 'جاري التنفيذ...');
          controller.executeSmartCommand(textToSend).then((ok) => {
            const input = document.getElementById('voiceTextInput');
            if (ok && input) input.value = '';
          }).catch(() => {});
        }
      };

      rec.onerror = (event) => {
        const code = event?.error || '';
        setVoiceListeningUi(false);
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          showToast?.(
            lang === 'en'
              ? 'Microphone permission denied — allow access in browser settings or type manually'
              : 'تم رفض إذن الميكروفون — اسمح بالوصول من إعدادات المتصفح أو اكتب الأمر يدوياً',
            'bad'
          );
        } else if (code === 'no-speech') {
          showToast?.(
            lang === 'en' ? 'No speech detected — try speaking again' : 'لم يتم التقاط صوت — حاول التحدث مجدداً',
            'warn'
          );
        } else if (code === 'audio-capture') {
          showToast?.(
            lang === 'en' ? 'No microphone found on this device' : 'لم يتم العثور على ميكروفون متصل',
            'bad'
          );
        } else if (code !== 'aborted') {
          showToast?.(
            lang === 'en' ? 'Voice recognition interrupted — try again' : 'توقف التعرف الصوتي — حاول مرة أخرى',
            'warn'
          );
        }
      };

      rec.onend = () => {
        const pending = speechCapturedText.trim();
        const shouldDispatch = Boolean(pending && !speechDispatched);
        speechRec = null;
        if (shouldDispatch) {
          speechDispatched = true;
          setVoiceListeningUi(false, lang === 'en' ? 'Executing...' : 'جاري التنفيذ...');
          controller.executeSmartCommand(pending).then((ok) => {
            const input = document.getElementById('voiceTextInput');
            if (ok && input) input.value = '';
          }).catch(() => {});
        } else if (speechListening) {
          setVoiceListeningUi(false);
        }
      };

      rec.start();
    } catch (_) {
      setVoiceListeningUi(false);
      showToast?.(
        lang === 'en' ? 'Could not start microphone — try typing your command' : 'تعذر تشغيل الميكروفون — يمكنك كتابة الأمر يدوياً',
        'warn'
      );
    }
  }

  const handleVoiceTrigger = () => {
    const st = store.getState();
    if (st.transportType === 'backend' && typeof controller.toggleLiveVoice === 'function') {
      controller.toggleLiveVoice();
      return;
    }
    toggleWebSpeechVoice();
  };
  document.getElementById('btnVoiceFab')?.addEventListener('click', handleVoiceTrigger);
  document.getElementById('btnPushToTalk')?.addEventListener('click', handleVoiceTrigger);
  document.getElementById('voiceTextForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('voiceTextInput');
    const txt = (input?.value || '').trim();
    if (!txt) return;
    const ok = await controller.executeSmartCommand(txt);
    if (ok && input) input.value = '';
  });

  // Activity Log Filters & Clear Log
  document.getElementById('activityFilterPills')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-filter]');
    if (!btn) return;
    controller.setActivityFilter(btn.getAttribute('data-filter'));
  });

  document.getElementById('btnClearLogs')?.addEventListener('click', () => {
    const lang = store.getState().lang === 'en' ? 'en' : 'ar';
    openConfirmModal({
      heading: lang === 'en' ? 'Clear activity log?' : 'تأكيد حذف سجل النشاط',
      message: lang === 'en'
        ? 'All recorded activity and safety events will be permanently cleared.'
        : 'سيتم حذف جميع أحداث النشاط والحماية المسجلة نهائياً.',
      confirmText: lang === 'en' ? 'Clear Log' : 'حذف السجل',
      onConfirm: async () => {
        const ok = await controller.clearLogs();
        if (ok) {
          showToast?.(lang === 'en' ? 'Activity log cleared' : 'تم حذف سجل النشاط', 'ok');
        }
      }
    });
  });

  // Owner-only Settings actions
  document.getElementById('btnOwnerResetEnergy')?.addEventListener('click', () => {
    const lang = store.getState().lang;
    openConfirmModal({
      heading: lang === 'en' ? 'Reset cumulative energy?' : 'تصفير عداد الطاقة التراكمية',
      message: lang === 'en' ? 'This resets kWh and EGP counters to zero.' : 'سيتم تصفير عداد الكيلوواط والتكلفة إلى صفر.',
      onConfirm: () => controller.resetEnergy()
    });
  });

  document.getElementById('otaForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const url = (document.getElementById('otaUrlInput')?.value || '').trim();
    const version = (document.getElementById('otaVersionInput')?.value || '').trim();
    const payload = {};
    if (url) payload.url = url;
    if (version) payload.version = version;
    await controller.triggerOtaUpdate(payload);
  });

  // ── Admin Users Dashboard State & Modal ──
  const SUPER_ADMIN_EMAIL = 'mohamedayman21172@gmail.com';
  let adminSearchQuery = '';
  let adminFilter = 'all';
  let selectedAdminUser = null;
  const userDetailModal = document.getElementById('userDetailModal');

  function isAdminUserClient(u) {
    if (!u || typeof u !== 'object') return false;
    const role = String(u.role || '').trim().toLowerCase();
    const email = String(u.email || '').trim().toLowerCase();
    return Boolean(u.isAdmin === true || role === 'owner' || role === 'admin' || email === SUPER_ADMIN_EMAIL);
  }

  function formatAdminDate(iso, lang) {
    if (!iso) return '—';
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return '—';
    try {
      return new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'ar-EG', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      }).format(new Date(ms));
    } catch (_) {
      return new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
    }
  }

  function formatRelativeSeen(iso, lang) {
    if (!iso) return lang === 'en' ? 'Never' : 'لم يسجل بعد';
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return '—';
    const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
    if (diffSec < 60) return lang === 'en' ? 'Just now' : 'الآن';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return lang === 'en' ? `${diffMin}m ago` : `منذ ${diffMin} د`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return lang === 'en' ? `${diffHr}h ago` : `منذ ${diffHr} س`;
    const diffDay = Math.floor(diffHr / 24);
    if (diffDay < 30) return lang === 'en' ? `${diffDay}d ago` : `منذ ${diffDay} يوم`;
    return formatAdminDate(iso, lang);
  }

  async function copyEmailToClipboard(email, lang) {
    if (!email) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(email);
      } else {
        const ta = document.createElement('textarea');
        ta.value = email;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      showToast?.(t(lang, 'admin.emailCopied'), 'ok');
    } catch (_) {
      showToast?.(email, 'info');
    }
  }

  function closeUserDetailModal() {
    selectedAdminUser = null;
    if (userDetailModal) {
      userDetailModal.classList.add('hidden');
      userDetailModal.setAttribute('aria-hidden', 'true');
    }
  }

  function renderAvatarInto(el, u, fallbackSvg) {
    if (!el) return;
    const photoUrl = (u?.avatar || u?.picture || u?.avatarUrl || '').trim();
    const initial = u?.name ? u.name.trim().charAt(0).toUpperCase() : (u?.email ? u.email.trim().charAt(0).toUpperCase() : '');
    const currentUrl = el.dataset.avatarUrl || '';

    if (photoUrl) {
      if (currentUrl === photoUrl && el.querySelector('img')) return;
      el.dataset.avatarUrl = photoUrl;
      el.classList.add('has-photo');
      el.textContent = '';
      const img = document.createElement('img');
      img.src = photoUrl;
      img.alt = u?.name || 'User';
      img.referrerPolicy = 'no-referrer';
      img.loading = 'lazy';
      img.onerror = () => {
        el.dataset.avatarUrl = '';
        el.classList.remove('has-photo');
        el.textContent = initial || '';
        if (!initial) el.innerHTML = fallbackSvg;
      };
      el.appendChild(img);
      return;
    }

    el.dataset.avatarUrl = '';
    el.classList.remove('has-photo');
    if (initial) {
      el.textContent = initial;
    } else {
      el.innerHTML = fallbackSvg;
    }
  }

  function openUserDetailModal(u, lang) {
    if (!userDetailModal || !u) return;
    selectedAdminUser = u;
    const av = document.getElementById('userDetailAvatar');
    renderAvatarInto(av, u, SVG_USER_SM);

    const nameEl = document.getElementById('userDetailName');
    const emailEl = document.getElementById('userDetailEmail');
    const roleBadge = document.getElementById('userDetailRoleBadge');
    const idEl = document.getElementById('userDetailId');
    const provEl = document.getElementById('userDetailProvider');
    const devEl = document.getElementById('userDetailDevice');
    const actEl = document.getElementById('userDetailActivities');
    const createdEl = document.getElementById('userDetailCreated');
    const seenEl = document.getElementById('userDetailLastSeen');
    const recentList = document.getElementById('userDetailRecentList');

    if (nameEl) nameEl.textContent = u.name || 'User';
    if (emailEl) emailEl.textContent = u.email || '--';
    if (roleBadge) {
      roleBadge.textContent = u.isAdmin ? 'Super Admin' : (lang === 'en' ? 'User' : 'مستخدم');
      roleBadge.className = u.isAdmin ? 'badge badge-accent' : 'badge badge-ok';
    }
    if (idEl) idEl.textContent = u.id || '--';
    if (provEl) {
      provEl.textContent = u.authProvider === 'google'
        ? 'Google OAuth'
        : (lang === 'en' ? 'Email & Password' : 'البريد وكلمة المرور');
    }
    if (devEl) {
      devEl.textContent = u.deviceId
        ? `${u.deviceId} (${u.deviceOnline ? (lang === 'en' ? 'Online' : 'متصل') : (lang === 'en' ? 'Offline' : 'غير متصل')})`
        : (lang === 'en' ? 'Not linked' : 'غير مرتبط');
    }
    if (actEl) actEl.textContent = String(u.activityCount ?? 0);
    if (createdEl) createdEl.textContent = formatAdminDate(u.createdAt, lang);
    if (seenEl) seenEl.textContent = formatAdminDate(u.lastActiveAt || u.lastLoginAt, lang);

    if (recentList) {
      recentList.textContent = '';
      const actions = Array.isArray(u.recentActions) ? u.recentActions : [];
      if (actions.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'card-sub';
        empty.textContent = lang === 'en' ? 'No recent logged actions.' : 'لا توجد أنشطة مسجلة مؤخراً.';
        recentList.appendChild(empty);
      } else {
        actions.forEach((act) => {
          const row = document.createElement('div');
          row.className = 'admin-recent-row';
          const actName = document.createElement('span');
          actName.className = 'admin-recent-action';
          actName.textContent = String(act.action || '--');
          const actTime = document.createElement('span');
          actTime.className = 'admin-recent-time en-tabular';
          actTime.dir = 'ltr';
          actTime.textContent = formatRelativeSeen(act.timestamp, lang);
          row.appendChild(actName);
          row.appendChild(actTime);
          recentList.appendChild(row);
        });
      }
    }

    userDetailModal.classList.remove('hidden');
    userDetailModal.setAttribute('aria-hidden', 'false');
  }

  document.getElementById('btnCloseUserDetailModal')?.addEventListener('click', closeUserDetailModal);
  document.getElementById('btnCloseUserDetailDone')?.addEventListener('click', closeUserDetailModal);
  userDetailModal?.addEventListener('click', (e) => {
    if (e.target === userDetailModal) closeUserDetailModal();
  });
  document.getElementById('btnCopyUserEmail')?.addEventListener('click', () => {
    if (selectedAdminUser?.email) {
      copyEmailToClipboard(selectedAdminUser.email, store.getState().lang === 'en' ? 'en' : 'ar');
    }
  });
  document.getElementById('btnRefreshAdminUsers')?.addEventListener('click', () => {
    controller.refreshAdminUsers();
  });
  document.getElementById('adminUsersSearch')?.addEventListener('input', (e) => {
    adminSearchQuery = String(e.target.value || '').trim().toLowerCase();
    render(store.getState());
  });
  document.querySelectorAll('#adminUsersFilterPills [data-admin-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      adminFilter = btn.getAttribute('data-admin-filter') || 'all';
      document.querySelectorAll('#adminUsersFilterPills [data-admin-filter]').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      render(store.getState());
    });
  });

  // ── Reactive Store Subscription ──
  function render(state) {
    const lang = state.lang === 'en' ? 'en' : 'ar';

    // Apply static i18n labels
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      if (key) el.textContent = t(lang, key);
    });
    // Strip Title Heading (supports direct custom rename + localized default)
    const resolveStripTitle = () => {
      let savedStripName = state.deviceName || '';
      if (!savedStripName) {
        try { savedStripName = localStorage.getItem('electronova_device_name') || ''; } catch (_) {}
      }
      if (lang === 'en' && (!savedStripName || savedStripName === 'المشترك الذكي S4')) {
        return t('en', 'brand.stripName');
      }
      return savedStripName || t(lang, 'brand.stripName');
    };
    const stripTitleEl = document.getElementById('stripTitleHeading');
    if (stripTitleEl) stripTitleEl.textContent = resolveStripTitle();

    const langBtn = document.getElementById('btnLangToggle');
    if (langBtn) langBtn.textContent = lang === 'en' ? 'AR' : 'EN';
    const themeToggleBtn = document.getElementById('btnThemeToggle');
    if (themeToggleBtn) {
      const nextLbl = state.theme === 'light'
        ? (lang === 'en' ? 'Switch to Dark Mode' : 'التبديل للوضع الداكن')
        : (lang === 'en' ? 'Switch to Light Mode' : 'التبديل للوضع الفاتح');
      themeToggleBtn.title = nextLbl;
      themeToggleBtn.setAttribute('aria-label', nextLbl);
    }
    const voiceInput = document.getElementById('voiceTextInput');
    if (voiceInput) {
      voiceInput.placeholder = lang === 'en'
        ? 'Type a voice command... e.g., turn on 1 or shutdown'
        : 'اكتب أمراً صوتياً... مثال: شغل الراوتر أو اطفي الكل';
    }

    // Account UI (Topbar + Settings) with Google photo (referrerpolicy="no-referrer") & clean fallback
    const user = state.user;
    const isAdmin = isAdminUserClient(user);
    const isOwner = isAdmin || user?.role === 'owner';
    const navTabUsers = document.getElementById('navTabUsers');
    if (navTabUsers) {
      navTabUsers.classList.toggle('hidden', !isAdmin);
    }
    if (!isAdmin && state.route === 'users') {
      if (window.location.hash !== '#outlets') {
        window.location.hash = '#outlets';
      }
    }
    const topbarLabel = document.getElementById('topbarAuthLabel');
    const topbarAvatar = document.getElementById('topbarAvatar');
    const renderUserAvatar = renderAvatarInto;

    if (topbarLabel) topbarLabel.textContent = user ? (user.name || user.email) : t(lang, 'auth.signIn');
    renderUserAvatar(topbarAvatar, user, SVG_USER_SM);

    // Strict Safety & Connectivity State
    const isOnline = Boolean(state.isOnline);
    const ready = isDeviceReady(state);
    const safety = state.safety || {};
    const anyLock = isOverheatLocked(safety) || isOverloadLocked(safety) || isOvercurrentLatched(safety) || isSensorFaultLocked(safety);

    // Strip status pill + 220V + Temp
    const statusPill = document.getElementById('stripStatusPill');
    const statusText = document.getElementById('stripStatusText');
    if (statusPill) {
      statusPill.classList.toggle('online', isOnline);
      statusPill.classList.toggle('offline', !isOnline);
    }
    if (statusText) {
      statusText.textContent = isOnline
        ? (lang === 'en' ? 'Connected' : 'متصل الآن')
        : (lang === 'en' ? 'Disconnected' : 'غير متصل');
    }

    const voltsEl = document.getElementById('liveVolts');
    if (voltsEl) voltsEl.textContent = `${Math.round(Number(safety.volts ?? 220))}V`;
    const tempEl = document.getElementById('liveTemp');
    if (tempEl) tempEl.textContent = isOnline ? `${Number(safety.temperatureC ?? 0).toFixed(1)}°C` : '--.-°C';

    // Pair Hardware Banner on Home Screen + Pairing Card in Settings
    const isEffectivelyPaired = Boolean(pairingState.paired || isOnline);
    const pairBanner = document.getElementById('pairHardwareBanner');
    if (pairBanner) {
      pairBanner.classList.toggle('hidden', isEffectivelyPaired);
    }

    const pairBadge = document.getElementById('pairingStatusBadge');
    const unbindBtn = document.getElementById('btnPairUnbind');
    const reconnectLabel = document.getElementById('btnPairReconnectLabel');
    const linkedNameEl = document.getElementById('linkedStripName');
    const linkedIdEl = document.getElementById('linkedStripId');
    const linkedFwEl = document.getElementById('linkedStripFw');

    if (linkedNameEl) {
      linkedNameEl.textContent = resolveStripTitle();
    }
    if (linkedIdEl) {
      linkedIdEl.textContent = pairingState.deviceId || state.deviceId || 'EN_SIM1';
    }
    if (linkedFwEl) {
      linkedFwEl.textContent = state.diagnostics?.firmwareVersion
        ? `FW ${state.diagnostics.firmwareVersion}`
        : 'FW --';
    }
    if (pairBadge) {
      pairBadge.classList.remove('badge-ok', 'badge-accent', 'badge-danger');
      if (isOnline) {
        pairBadge.classList.add('badge-ok');
        pairBadge.textContent = lang === 'en' ? 'Connected Now' : 'متصل الآن';
      } else if (pairingState.paired) {
        pairBadge.classList.add('badge-accent');
        pairBadge.textContent = lang === 'en' ? 'Paired (Waiting)' : 'مرتبط (بانتظار الاتصال)';
      } else {
        pairBadge.classList.add('badge-danger');
        pairBadge.textContent = lang === 'en' ? 'Not Paired' : 'غير مرتبط';
      }
    }
    if (reconnectLabel) {
      reconnectLabel.textContent = isOnline
        ? t(lang, 'pairing.connectedNow')
        : t(lang, 'pairing.reconnectBtn');
    }
    if (unbindBtn) {
      unbindBtn.disabled = !pairingState.paired && !isOnline;
    }

    // Sync Smart Safety confirmation switches
    const swMaster = document.getElementById('swConfirmMasterOff');
    const swSingle = document.getElementById('swConfirmSingleOff');
    if (swMaster) swMaster.checked = Boolean(safetyPrefs.confirmMasterOff);
    if (swSingle) swSingle.checked = Boolean(safetyPrefs.confirmSingleOff);

    // Offline Banner (Exact strict safety message)
    const offlineBanner = document.getElementById('offlineBanner');
    const offlineMsg = document.getElementById('offlineBannerMsg');
    if (offlineBanner) offlineBanner.classList.toggle('hidden', isOnline);
    if (offlineMsg) {
      offlineMsg.textContent = lang === 'en'
        ? 'Power strip is not connected to a real ESP32'
        : 'المشترك غير متصل بـ ESP32 حقيقي';
    }

    // Safety Lock Banner
    const safetyBanner = document.getElementById('safetyBanner');
    const safetyMsg = document.getElementById('safetyBannerMsg');
    if (safetyBanner) safetyBanner.classList.toggle('hidden', !anyLock);
    if (safetyMsg && anyLock) {
      safetyMsg.textContent = `${lang === 'en' ? 'Safety Lock Active' : 'قفل الأمان مُفعّل'}: ${safety.alert || 'LOCKED'}`;
    }

    // Total Strip Current Card (synced dynamically from server safety.thresholds)
    const thresholds = getSafetyThresholds(safety);
    const maxRatedAmps = thresholds.maxRatedAmps;
    const safeContAmps = thresholds.safeContinuousAmps;
    const totalAmps = isOnline ? Number(safety.totalAmps || 0) : 0;
    const totalPct = Math.min(100, Math.max(0, (totalAmps / maxRatedAmps) * 100));
    const isTotalDanger = anyLock || totalAmps >= maxRatedAmps || totalAmps > 13.0;
    const isTotalWarn = !isTotalDanger && (totalAmps >= Math.min(safeContAmps, 11.0));

    const totalCardEl = document.getElementById('totalCurrentCard');
    const gaugeBoxEl = document.getElementById('loadGaugeBox');
    const ampsValEl = document.getElementById('totalAmpsVal');
    const ampsMaxEl = document.getElementById('totalAmpsMax');
    const ampsTrackEl = document.getElementById('totalAmpsTrack');
    const ampsBarEl = document.getElementById('totalAmpsBar');
    const loadNoteEl = document.getElementById('totalLoadStatusNote');
    if (totalCardEl) totalCardEl.classList.toggle('en-surface--tripped', isTotalDanger);
    if (gaugeBoxEl) {
      gaugeBoxEl.classList.remove('icon-box--safe', 'icon-box--warn', 'icon-box--danger');
      gaugeBoxEl.classList.add(isTotalDanger ? 'icon-box--danger' : isTotalWarn ? 'icon-box--warn' : 'icon-box--safe');
    }
    if (ampsValEl) {
      ampsValEl.textContent = totalAmps.toFixed(1);
      ampsValEl.classList.toggle('is-danger', isTotalDanger);
    }
    if (ampsMaxEl) ampsMaxEl.textContent = ` / ${Number.isInteger(maxRatedAmps) ? maxRatedAmps : maxRatedAmps.toFixed(1)}A`;
    if (ampsTrackEl) {
      ampsTrackEl.setAttribute('aria-valuemax', String(maxRatedAmps));
      ampsTrackEl.setAttribute('aria-valuenow', totalAmps.toFixed(2));
    }
    if (ampsBarEl) {
      ampsBarEl.style.width = `${totalPct}%`;
      ampsBarEl.classList.toggle('danger', isTotalDanger);
      ampsBarEl.classList.toggle('warn', isTotalWarn);
    }
    if (loadNoteEl) {
      loadNoteEl.classList.toggle('is-danger', isTotalDanger);
      if (isTotalDanger) {
        setBidiParts(loadNoteEl, [t(lang, 'outlets.dangerLoad'), ' (', { ltr: `${maxRatedAmps}A` }, ')']);
      } else if (isTotalWarn) {
        setBidiParts(loadNoteEl, [t(lang, 'outlets.warnLoad'), ' (', { ltr: `${safeContAmps.toFixed(1)}A` }, ')']);
      } else {
        loadNoteEl.textContent = t(lang, 'outlets.safeLoad');
      }
    }
    const wattsEl = document.getElementById('totalWattsVal');
    if (wattsEl) wattsEl.textContent = isOnline ? `${Math.round(Number(safety.totalWatts || 0))} W` : '-- W';
    const kwhEl = document.getElementById('totalKwhVal');
    if (kwhEl) kwhEl.textContent = isOnline ? `${Number(safety.totalKwh || 0).toFixed(2)} kWh` : '-- kWh';
    const loadCardTempEl = document.getElementById('loadCardTempVal');
    if (loadCardTempEl) loadCardTempEl.textContent = isOnline ? `${Number(safety.temperatureC ?? 0).toFixed(1)}°C` : '--.-°C';

    const loadHealthPill = document.getElementById('loadHealthPill');
    if (loadHealthPill) {
      loadHealthPill.classList.remove('badge-ok', 'badge-accent', 'badge-danger');
      if (isTotalDanger) {
        loadHealthPill.classList.add('badge-danger');
        loadHealthPill.textContent = lang === 'en' ? 'Alert' : 'تنبيه';
      } else if (isTotalWarn) {
        loadHealthPill.classList.add('badge-accent');
        loadHealthPill.textContent = lang === 'en' ? 'High Load' : 'حمل مرتفع';
      } else {
        loadHealthPill.classList.add('badge-ok');
        loadHealthPill.textContent = lang === 'en' ? 'Safe' : 'آمن';
      }
    }

    // Sync Total Strip Current Details Modal (Gauge + 4 KPIs + 4-Outlet Load Distribution)
    const modalMaxBadge = document.getElementById('totalModalMaxBadge');
    const modalGaugeArc = document.getElementById('totalModalGaugeArc');
    const modalAmpsVal = document.getElementById('totalModalAmpsVal');
    const modalAmpsMax = document.getElementById('totalModalAmpsMax');
    const modalStatusBadge = document.getElementById('totalModalStatusBadge');
    const modalKwh = document.getElementById('totalModalKwh');
    const modalWatts = document.getElementById('totalModalWatts');
    const modalMargin = document.getElementById('totalModalMargin');
    const modalVoltage = document.getElementById('totalModalVoltage');
    const modalDistGrid = document.getElementById('totalModalOutletsDist');

    if (modalMaxBadge) {
      modalMaxBadge.textContent = `MAX ${Number.isInteger(maxRatedAmps) ? maxRatedAmps : maxRatedAmps.toFixed(1)}A`;
    }
    if (modalGaugeArc) {
      modalGaugeArc.style.strokeDashoffset = String(Math.max(0, 100 - totalPct));
      modalGaugeArc.classList.remove('is-safe', 'is-warn', 'is-danger');
      modalGaugeArc.classList.add(isTotalDanger ? 'is-danger' : isTotalWarn ? 'is-warn' : 'is-safe');
    }
    if (modalAmpsVal) modalAmpsVal.textContent = totalAmps.toFixed(1);
    if (modalAmpsMax) modalAmpsMax.textContent = `/ ${maxRatedAmps.toFixed(1)} A`;
    if (modalStatusBadge) {
      modalStatusBadge.classList.remove('badge-ok', 'badge-accent', 'badge-danger');
      if (isTotalDanger) {
        modalStatusBadge.classList.add('badge-danger');
        modalStatusBadge.textContent = lang === 'en' ? 'Trip' : 'فصل';
      } else if (isTotalWarn) {
        modalStatusBadge.classList.add('badge-accent');
        modalStatusBadge.textContent = lang === 'en' ? 'Warning' : 'تحذير';
      } else {
        modalStatusBadge.classList.add('badge-ok');
        modalStatusBadge.textContent = lang === 'en' ? 'Safe' : 'آمن';
      }
    }
    if (modalKwh) modalKwh.textContent = isOnline ? `${Number(safety.totalKwh || 0).toFixed(2)} kWh` : '-- kWh';
    if (modalWatts) modalWatts.textContent = isOnline ? `${Math.round(Number(safety.totalWatts || 0))} W` : '-- W';
    if (modalMargin) {
      const marginAmps = Math.max(0, maxRatedAmps - totalAmps);
      modalMargin.textContent = `${marginAmps.toFixed(1)} A`;
    }
    if (modalVoltage) {
      const volts = Number(safety.voltage || 220);
      modalVoltage.textContent = `${Math.round(volts)} V`;
    }
    if (modalDistGrid) {
      modalDistGrid.textContent = '';
      const stripDenom = Math.max(totalAmps, 0.01);
      (state.outlets || []).forEach((o) => {
        const pref = outletPrefs[o.id];
        const oName = localizeOutletName((pref?.name && pref.name.trim()) ? pref.name.trim() : o.name, o.id, lang);
        const oAmps = isOnline && o.state ? Math.max(0, Number(o.amps || 0)) : 0;
        const sharePct = totalAmps > 0.01 ? Math.min(100, Math.round((oAmps / stripDenom) * 100)) : 0;
        const capPct = Math.min(100, Math.round((oAmps / Math.max(thresholds.perOutletMaxAmps || 9, 1)) * 100));
        const isHotOutlet = oAmps >= (thresholds.perOutletSafeAmps || 7);

        const row = document.createElement('div');
        row.className = 'total-dist-row';

        const top = document.createElement('div');
        top.className = 'total-dist-top';

        const left = document.createElement('div');
        left.className = 'total-dist-name-wrap';
        const ch = document.createElement('span');
        ch.className = 'ch-pill ch-pill--xs en-tabular';
        ch.dir = 'ltr';
        ch.textContent = `0${o.id}`;
        const nm = document.createElement('span');
        nm.className = 'total-dist-name';
        nm.textContent = oName;
        left.appendChild(ch);
        left.appendChild(nm);

        const right = document.createElement('span');
        right.className = 'total-dist-metrics en-tabular';
        right.dir = 'ltr';
        right.textContent = `${oAmps.toFixed(2)} A · ${sharePct}%`;

        top.appendChild(left);
        top.appendChild(right);

        const track = document.createElement('div');
        track.className = 'total-dist-track';
        const fill = document.createElement('div');
        fill.className = `total-dist-fill${!o.state || !isOnline ? ' is-off' : isHotOutlet ? ' is-danger' : ''}`;
        fill.style.width = `${Math.max(o.state && isOnline && oAmps > 0 ? 4 : 0, capPct)}%`;
        track.appendChild(fill);

        row.appendChild(top);
        row.appendChild(track);
        modalDistGrid.appendChild(row);
      });
    }

    const chipPerOutletMax = document.getElementById('chipPerOutletMax');
    const chipStripMax = document.getElementById('chipStripMax');
    const chipThermalMax = document.getElementById('chipThermalMax');
    if (chipPerOutletMax) {
      if (lang === 'en') {
        setBidiParts(chipPerOutletMax, ['Limit ', { ltr: `${thresholds.perOutletMaxAmps}A` }, ' / outlet']);
      } else {
        setBidiParts(chipPerOutletMax, ['حد ', { ltr: `${thresholds.perOutletMaxAmps}A` }, ' / مقبس']);
      }
    }
    if (chipStripMax) {
      if (lang === 'en') {
        setBidiParts(chipStripMax, [{ ltr: `${maxRatedAmps}A` }, ' Total']);
      } else {
        setBidiParts(chipStripMax, ['سعة ', { ltr: `${maxRatedAmps}A` }, ' كلي']);
      }
    }
    if (chipThermalMax) {
      if (lang === 'en') {
        setBidiParts(chipThermalMax, ['Thermal ', { ltr: `${thresholds.overheatTripC}°C` }]);
      } else {
        setBidiParts(chipThermalMax, ['فصل حراري ', { ltr: `${thresholds.overheatTripC}°C` }]);
      }
    }

    // Sync Settings -> Safety Limits Overview from server thresholds
    const limOutletContEl = document.getElementById('limOutletContVal');
    const limOutletInstEl = document.getElementById('limOutletInstVal');
    const limWarnEl = document.getElementById('limWarnVal');
    const limStripMaxEl = document.getElementById('limStripMaxVal');
    const limThermalEl = document.getElementById('limThermalVal');
    if (limOutletContEl) limOutletContEl.textContent = `${thresholds.perOutletSafeAmps.toFixed(1)} A`;
    if (limOutletInstEl) limOutletInstEl.textContent = `${thresholds.perOutletMaxAmps.toFixed(1)} A`;
    if (limWarnEl) limWarnEl.textContent = `${safeContAmps.toFixed(1)} A`;
    if (limStripMaxEl) limStripMaxEl.textContent = `${maxRatedAmps.toFixed(1)} A`;
    if (limThermalEl) limThermalEl.textContent = `${thresholds.overheatTripC.toFixed(1)} °C`;

    // Thermal & Safety Quick Access Card (Section 3.6)
    const tempVal = isOnline ? Number(safety.temperatureC ?? 0) : 0;
    const tempLimit = Number(thresholds.overheatTripC || 65);
    const tempPct = isOnline ? Math.min(100, Math.max(0, (tempVal / tempLimit) * 100)) : 0;
    const isTempDanger = isOverheatLocked(safety) || (isOnline && tempVal >= tempLimit - 5);
    const isTempWarn = !isTempDanger && isOnline && tempVal >= tempLimit - 15;

    const thermalTempEl = document.getElementById('thermalTempVal');
    const thermalBadgeEl = document.getElementById('thermalStatusBadge');
    const thermalFillEl = document.getElementById('thermalProgressFill');
    const thermalBoxEl = document.getElementById('thermalIconBox');
    const thermalSubEl = document.getElementById('thermalSubText');
    const thermalNetEl = document.getElementById('thermalNetworkMeta');
    const thermalWifiIcon = document.getElementById('thermalWifiIcon');

    if (thermalTempEl) {
      thermalTempEl.textContent = isOnline ? `${tempVal.toFixed(1)}°C` : '--.-°C';
      thermalTempEl.classList.toggle('is-danger', isTempDanger);
    }
    if (tempEl) tempEl.classList.toggle('is-danger', isTempDanger);
    if (thermalSubEl) {
      if (lang === 'en') {
        setBidiParts(thermalSubEl, ['Auto thermal cutoff above ', { ltr: `${tempLimit}°C` }]);
      } else {
        setBidiParts(thermalSubEl, ['فصل حراري تلقائي عند تجاوز ', { ltr: `${tempLimit}°C` }]);
      }
    }
    if (thermalBoxEl) {
      thermalBoxEl.classList.remove('icon-box--safe', 'icon-box--warn', 'icon-box--danger');
      thermalBoxEl.classList.add(isTempDanger ? 'icon-box--danger' : isTempWarn ? 'icon-box--warn' : 'icon-box--safe');
    }
    if (thermalBadgeEl) {
      thermalBadgeEl.classList.remove('badge-ok', 'badge-accent', 'badge-danger');
      if (isTempDanger) {
        thermalBadgeEl.classList.add('badge-danger');
        thermalBadgeEl.textContent = lang === 'en' ? 'Danger' : 'خطر';
      } else if (isTempWarn) {
        thermalBadgeEl.classList.add('badge-accent');
        thermalBadgeEl.textContent = lang === 'en' ? 'Elevated' : 'مرتفع';
      } else {
        thermalBadgeEl.classList.add('badge-ok');
        thermalBadgeEl.textContent = lang === 'en' ? 'Safe' : 'آمن';
      }
    }
    if (thermalFillEl) {
      thermalFillEl.style.width = `${tempPct}%`;
      thermalFillEl.classList.toggle('danger', isTempDanger);
      thermalFillEl.classList.toggle('warn', isTempWarn);
    }
    const protectedCount = (state.outlets || []).filter((o) => Boolean(o.isProtected)).length;
    if (thermalNetEl) {
      const connLabel = isOnline
        ? (state.diagnostics?.ip || (state.connectionMode || 'ESP32').toUpperCase())
        : (lang === 'en' ? 'Offline' : 'غير متصل');
      thermalNetEl.textContent = lang === 'en'
        ? `${connLabel} · ${protectedCount} protected outlets`
        : `${connLabel} · ${protectedCount} مقابس محمية`;
    }
    if (thermalWifiIcon) {
      thermalWifiIcon.style.color = isOnline ? 'var(--color-status-online)' : 'var(--color-status-error)';
    }

    // 4 Outlets Grid (2×2 Tactile Socket Grid — Section 3.4)
    (state.outlets || []).forEach((o) => {
      const card = document.getElementById(`outletCard${o.id}`);
      const devImg = document.getElementById(`outletDeviceImg${o.id}`);
      const nameEl = document.getElementById(`outletName${o.id}`);
      const prioEl = document.getElementById(`outletPrio${o.id}`);
      const protEl = document.getElementById(`outletProt${o.id}`);
      const stateDot = document.getElementById(`outletStateDot${o.id}`);
      const oAmpsEl = document.getElementById(`outletAmps${o.id}`);
      const oWattsEl = document.getElementById(`outletWatts${o.id}`);
      const oKwhEl = document.getElementById(`outletKwh${o.id}`);
      const oLimitEl = document.getElementById(`outletLimit${o.id}`);
      const oBarEl = document.getElementById(`outletLoadBar${o.id}`);
      const oStateEl = document.getElementById(`outletStateText${o.id}`);
      const sw = document.getElementById(`outletSwitch${o.id}`);
      const metricsWrap = document.getElementById(`outletMetricsWrap${o.id}`);
      const tripBox = document.getElementById(`outletTripBox${o.id}`);
      const tripMsg = document.getElementById(`outletTripMsg${o.id}`);
      const reenableBtn = document.getElementById(`btnOutletReenable${o.id}`);

      const tripInfo = getOutletTripInfo(state, o.id);
      const isOn = Boolean(o.state);
      const isTripped = Boolean(tripInfo && !isOn);
      const isEnergized = isOnline && isOn;
      const blockOn = anyLock && !isOn;
      const oAmpsNum = isOnline ? Number(o.currentAmps || 0) : 0;
      const oMaxAmps = Number(o.maxAmps ?? thresholds.perOutletMaxAmps ?? 9);
      const oPct = Math.min(100, Math.max(0, (oAmpsNum / Math.max(1, oMaxAmps)) * 100));

      const pref = outletPrefs[o.id] || null;
      const rawName = (pref?.name && pref.name.trim()) ? pref.name.trim() : o.name;
      const effectiveName = localizeOutletName(rawName, o.id, lang);
      const portCodeEl = document.getElementById(`outletPortCode${o.id}`);
      if (portCodeEl) {
        setBidiParts(portCodeEl, [lang === 'en' ? 'Outlet ' : 'مقبس ', { ltr: `0${o.id}` }]);
      }

      if (card) {
        card.classList.toggle('is-on', isEnergized);
        card.classList.toggle('en-surface--active', isEnergized);
        card.classList.toggle('is-offline', !isOnline);
        card.classList.toggle('is-tripped', isTripped);
        card.classList.toggle('en-surface--tripped', isTripped);
      }
      if (devImg) {
        const iconKey = resolveDeviceIcon(o, pref);
        const targetSrc = `/assets/svg/devices-3d/${iconKey}-${isEnergized ? 'on' : 'off'}.svg`;
        if (devImg.getAttribute('src') !== targetSrc) {
          devImg.setAttribute('src', targetSrc);
        }
        devImg.alt = effectiveName;
      }
      if (nameEl) nameEl.textContent = effectiveName;
      if (prioEl) prioEl.textContent = `P${o.priority || o.id}`;
      if (protEl) protEl.classList.toggle('hidden', !o.isProtected);
      if (oAmpsEl) oAmpsEl.textContent = isOnline ? `${oAmpsNum.toFixed(1)}A` : '-- A';
      if (oWattsEl) oWattsEl.textContent = isOnline ? `${Math.round(Number(o.currentWatts || 0))}W` : '-- W';
      if (oKwhEl) oKwhEl.textContent = isOnline ? `${Number(o.totalKwh || 0).toFixed(2)} kWh` : '-- kWh';
      if (oLimitEl) {
        if (lang === 'en') {
          setBidiParts(oLimitEl, ['Max ', { ltr: `${oMaxAmps}A` }]);
        } else {
          setBidiParts(oLimitEl, ['حد ', { ltr: `${oMaxAmps}A` }]);
        }
      }
      if (oBarEl) {
        oBarEl.style.width = `${isEnergized ? Math.max(oPct, oAmpsNum > 0 ? 6 : 0) : 0}%`;
        oBarEl.classList.toggle('danger', oPct >= 90 || oAmpsNum >= oMaxAmps);
        oBarEl.classList.toggle('warn', oPct >= 70 && oPct < 90 && oAmpsNum < oMaxAmps);
      }
      if (stateDot) {
        stateDot.classList.toggle('state-dot--on', isEnergized);
        stateDot.classList.toggle('state-dot--tripped', isTripped);
      }
      if (oStateEl) {
        oStateEl.classList.toggle('port-state--on', isEnergized);
        oStateEl.classList.toggle('port-state--tripped', isTripped);
        oStateEl.textContent = !isOnline
          ? (lang === 'en' ? 'Offline' : 'غير متصل')
          : isTripped
            ? (lang === 'en' ? 'Tripped' : 'مفصول')
            : isOn
              ? (lang === 'en' ? 'ON' : 'يعمل')
              : (lang === 'en' ? 'OFF' : 'متوقف');
      }
      if (sw) {
        sw.setAttribute('aria-checked', String(isEnergized));
        sw.classList.toggle('power-btn--on', isEnergized);
        sw.classList.toggle('power-btn--tripped', isTripped);
        sw.disabled = !isOnline || !ready || (blockOn && !isTripped);
        const wantIcon = isTripped ? 'lock' : 'power';
        if (sw.dataset.icon !== wantIcon) {
          sw.dataset.icon = wantIcon;
          sw.innerHTML = isTripped ? SVG_LOCK_OPEN : SVG_POWER;
        }
      }
      if (metricsWrap) metricsWrap.classList.toggle('hidden', isTripped);
      if (tripBox) tripBox.classList.toggle('hidden', !isTripped);
      if (tripMsg && tripInfo) {
        if (tripInfo.reason) {
          tripMsg.textContent = tripInfo.reason;
        } else if (lang === 'en') {
          setBidiParts(tripMsg, ['Tripped (', { ltr: `>${oMaxAmps}A` }, ')']);
        } else {
          setBidiParts(tripMsg, ['تم الفصل (', { ltr: `>${oMaxAmps}A` }, ')']);
        }
      }
      if (reenableBtn) {
        reenableBtn.textContent = lang === 'en' ? 'Unlock' : 'فك القفل';
      }
    });

    // Master Summary Status Dot, Active Border, Protected Chip & Title (Section 3.5)
    const onCount = (state.outlets || []).filter((o) => Boolean(o.state)).length;
    const masterCard = document.getElementById('masterControlCard');
    const masterDot = document.getElementById('masterStateDot');
    const masterTitle = document.getElementById('masterSummaryTitle');
    const masterProtChip = document.getElementById('masterProtectedChip');
    const masterProtCount = document.getElementById('masterProtectedCount');
    const hasActiveOutlet = isOnline && onCount > 0;

    if (masterCard) masterCard.classList.toggle('en-surface--active', hasActiveOutlet);
    if (masterDot) masterDot.classList.toggle('is-active', hasActiveOutlet);
    if (masterProtChip) masterProtChip.classList.toggle('hidden', protectedCount === 0);
    if (masterProtCount) {
      masterProtCount.textContent = lang === 'en' ? `${protectedCount} protected` : `${protectedCount} محمي`;
    }
    if (masterTitle) {
      if (!isOnline) {
        masterTitle.textContent = lang === 'en' ? 'Control paused (Offline)' : 'التحكم متوقف مؤقتاً';
      } else if (onCount === 4) {
        masterTitle.textContent = lang === 'en' ? 'All devices are ON now' : 'جميع الأجهزة تعمل الآن';
      } else if (onCount === 0) {
        masterTitle.textContent = lang === 'en' ? 'All outlets are OFF' : 'جميع المقابس متوقفة';
      } else {
        masterTitle.textContent = lang === 'en' ? `${onCount} of 4 devices ON` : `${onCount} من 4 أجهزة قيد التشغيل`;
      }
    }

    // Single Smart Master Toggle Button & Voice Status
    const btnMasterToggle = document.getElementById('btnMasterToggle');
    const btnMasterToggleLabel = document.getElementById('btnMasterToggleLabel');
    if (btnMasterToggle) {
      btnMasterToggle.dataset.action = hasActiveOutlet ? 'off' : 'on';
      btnMasterToggle.disabled = !isOnline || !ready || (!hasActiveOutlet && anyLock);
    }
    if (btnMasterToggleLabel) {
      btnMasterToggleLabel.textContent = hasActiveOutlet
        ? t(lang, 'outlets.allOff')
        : t(lang, 'outlets.allOn');
    }

    const pttBtn = document.getElementById('btnPushToTalk');
    const fabBtn = document.getElementById('btnVoiceFab');
    const voicePill = document.getElementById('voiceStatusPill');
    const bar = state.assistantBar || {};
    const isListeningNow = Boolean(speechListening || bar.listening);
    if (pttBtn) {
      pttBtn.classList.toggle('listening', isListeningNow);
      const micTitle = lang === 'en' ? 'Voice command (click to speak)' : 'أمر صوتي (اضغط للتحدث)';
      pttBtn.title = micTitle;
      pttBtn.setAttribute('aria-label', micTitle);
    }
    if (fabBtn) {
      fabBtn.classList.toggle('listening', isListeningNow);
      const fabTitle = isListeningNow
        ? (lang === 'en' ? 'Stop listening' : 'إيقاف الاستماع')
        : (lang === 'en' ? 'Voice command (click to speak)' : 'أمر صوتي (اضغط للتحدث)');
      fabBtn.title = fabTitle;
      fabBtn.setAttribute('aria-label', fabTitle);
    }
    if (voicePill && !speechListening) {
      const rawStatus = bar.statusText || '';
      if (lang === 'en' && (!rawStatus || rawStatus === 'جاهز')) {
        voicePill.textContent = 'Ready';
      } else {
        voicePill.textContent = rawStatus || (lang === 'en' ? 'Ready' : 'جاهز');
      }
    }

    // Tab 2: Routines (Schedules & Timers)
    (state.outlets || []).forEach((o) => {
      const pref = outletPrefs[o.id] || null;
      const effName = localizeOutletName((pref?.name && pref.name.trim()) ? pref.name.trim() : o.name, o.id, lang);
      const schName = document.getElementById(`schOutletName${o.id}`);
      const timName = document.getElementById(`timOutletName${o.id}`);
      if (schName) schName.textContent = effName;
      if (timName) timName.textContent = effName;

      const sch = (state.schedules || []).find((s) => s.outletId === o.id);
      if (sch && !isEditing(`sch-${o.id}`)) {
        const en = document.getElementById(`schEnabled${o.id}`);
        const on = document.getElementById(`schOnTime${o.id}`);
        const off = document.getElementById(`schOffTime${o.id}`);
        if (en) en.checked = Boolean(sch.enabled);
        if (on && sch.onTime) on.value = sch.onTime;
        if (off && sch.offTime) off.value = sch.offTime;
      }

      const remSec = Number(state.timers?.[o.id] || 0);
      const timStatus = document.getElementById(`timStatus${o.id}`);
      if (timStatus) {
        timStatus.textContent = remSec > 0 ? formatCountdown(remSec) : (lang === 'en' ? 'Idle' : 'مُطفأ');
        timStatus.classList.toggle('badge-accent', remSec > 0);
      }
    });

    // Tab 3: Activity (Energy Summary + Logs)
    const tariff = Number(state.tariffEgp || 1.25);
    const totalKwh = Number(safety.totalKwh || 0);
    const totalCost = Number(state.analytics?.totalCostEgp ?? safety.costEgp ?? totalKwh * tariff);
    const actKwh = document.getElementById('actTotalKwh');
    const actCost = document.getElementById('actTotalCost');
    const actPeak = document.getElementById('actPeakWatts');
    const actProj = document.getElementById('actProjCost');
    if (actKwh) actKwh.textContent = isOnline ? `${totalKwh.toFixed(3)} kWh` : '-- kWh';
    if (actCost) actCost.textContent = isOnline ? `${totalCost.toFixed(2)} EGP` : '-- EGP';
    if (actPeak) actPeak.textContent = state.analytics?.peakWatts != null ? `${Math.round(state.analytics.peakWatts)} W` : (isOnline ? `${Math.round(safety.totalWatts || 0)} W` : '-- W');
    if (actProj) actProj.textContent = state.analytics?.projectedMonthlyCostEgp != null ? `${Number(state.analytics.projectedMonthlyCostEgp).toFixed(1)} EGP` : '-- EGP';

    const breakdownEl = document.getElementById('activityOutletBreakdown');
    if (breakdownEl) {
      breakdownEl.textContent = '';
      const sumOutletKwh = (state.outlets || []).reduce((acc, item) => acc + Math.max(0, Number(item.totalKwh || 0)), 0);
      const denom = Math.max(sumOutletKwh, totalKwh, 0.0001);
      (state.outlets || []).forEach((o) => {
        const pref = outletPrefs[o.id];
        const oName = localizeOutletName((pref?.name && pref.name.trim()) ? pref.name.trim() : o.name, o.id, lang);
        const oKwh = Math.max(0, Number(o.totalKwh || 0));
        const pct = sumOutletKwh > 0 ? Math.min(100, Math.round((oKwh / denom) * 100)) : 0;

        const row = document.createElement('div');
        row.className = 'breakdown-item';

        const top = document.createElement('div');
        top.className = 'breakdown-top';

        const left = document.createElement('div');
        left.className = 'breakdown-name-wrap';
        const ch = document.createElement('span');
        ch.className = 'ch-pill ch-pill--xs en-tabular';
        ch.dir = 'ltr';
        ch.textContent = `0${o.id}`;
        const nameSpan = document.createElement('span');
        nameSpan.className = 'breakdown-name';
        nameSpan.textContent = oName;
        left.appendChild(ch);
        left.appendChild(nameSpan);

        const right = document.createElement('span');
        right.className = 'breakdown-val en-tabular';
        right.dir = 'ltr';
        right.textContent = `${oKwh.toFixed(3)} kWh · ${(oKwh * tariff).toFixed(2)} EGP (${pct}%)`;

        top.appendChild(left);
        top.appendChild(right);

        const track = document.createElement('div');
        track.className = 'breakdown-track';
        const fill = document.createElement('div');
        fill.className = 'breakdown-fill';
        fill.style.width = `${pct}%`;
        track.appendChild(fill);

        row.appendChild(top);
        row.appendChild(track);
        breakdownEl.appendChild(row);
      });
    }

    // Activity Log Filter Pills & Compact Timeline Feed
    const activeFilter = state.activityFilter || 'all';
    document.querySelectorAll('#activityFilterPills [data-filter]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-filter') === activeFilter);
    });
    const logList = document.getElementById('activityLogList');
    if (logList) {
      const filtered = [...(state.logs || [])]
        .reverse()
        .filter((l) => activeFilter === 'all' || l.category === activeFilter)
        .slice(0, 60);
      logList.textContent = '';
      if (filtered.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'card-sub';
        empty.style.padding = '16px 8px';
        empty.style.textAlign = 'center';
        empty.textContent = lang === 'en' ? 'No activity events recorded yet.' : 'لا توجد أحداث مسجلة بعد.';
        logList.appendChild(empty);
      } else {
        filtered.forEach((entry) => {
          const lvl = entry.level || 'info';
          const item = document.createElement('div');
          item.className = `log-feed-item level-${lvl}`;

          const dot = document.createElement('span');
          dot.className = `log-feed-dot level-${lvl}`;
          dot.setAttribute('aria-hidden', 'true');

          const body = document.createElement('div');
          body.className = 'log-feed-body';

          const txt = document.createElement('div');
          txt.className = 'log-text';
          txt.textContent = localizeLogText(entry.text, lang);

          const meta = document.createElement('div');
          meta.className = 'log-meta';
          meta.textContent = [localizeLogSource(entry.source, lang), entry.userName, entry.time].filter(Boolean).join(' · ');

          body.appendChild(txt);
          body.appendChild(meta);

          item.appendChild(dot);
          item.appendChild(body);

          if (entry.count > 1) {
            const badge = document.createElement('span');
            badge.className = 'badge en-tabular';
            badge.dir = 'ltr';
            badge.textContent = `×${entry.count}`;
            item.appendChild(badge);
          }
          logList.appendChild(item);
        });
      }
    }

    // Tab 4: Appearance (Theme, Language, Accent, Outlet Customization)
    const themeDesc = document.getElementById('appearanceThemeDesc');
    if (themeDesc) {
      themeDesc.textContent = state.theme === 'light'
        ? (lang === 'en' ? 'Light Mode' : 'الوضع الفاتح')
        : (lang === 'en' ? 'Dark Mode (Obsidian)' : 'الوضع الداكن (Obsidian)');
    }
    document.getElementById('btnThemeDark')?.classList.toggle('btn-primary', state.theme !== 'light');
    document.getElementById('btnThemeLight')?.classList.toggle('btn-primary', state.theme === 'light');
    document.getElementById('btnLangAr')?.classList.toggle('btn-primary', lang === 'ar');
    document.getElementById('btnLangEn')?.classList.toggle('btn-primary', lang === 'en');

    document.querySelectorAll('#accentSwatches [data-accent-pick]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-accent-pick') === (state.accent || 'amber'));
    });

    (state.outlets || []).forEach((o) => {
      if (!isEditing(`cust-${o.id}`)) {
        const pref = outletPrefs[o.id] || null;
        const effName = localizeOutletName((pref?.name && pref.name.trim()) ? pref.name.trim() : o.name, o.id, lang);
        const n = document.getElementById(`custName${o.id}`);
        const p = document.getElementById(`custPrio${o.id}`);
        const pr = document.getElementById(`custProt${o.id}`);
        if (n) n.value = effName;
        if (p) p.value = String(o.priority || o.id);
        if (pr) pr.checked = Boolean(o.isProtected);
      }
    });

    // Tab 5: Settings (Account, Diagnostics, Owner-Only Actions)
    const mockBtn = document.getElementById('btnToggleMockMode');
    if (mockBtn) {
      const isMock = state.transportType === 'mock';
      mockBtn.className = isMock ? 'btn btn-sm btn-primary' : 'btn btn-sm btn-ghost';
      const lbl = mockBtn.querySelector('span');
      if (lbl) {
        lbl.textContent = isMock
          ? (lang === 'en' ? 'Exit Mock Mode' : 'إيقاف المحاكاة (العودة للسيرفر)')
          : (lang === 'en' ? 'Mock Mode' : 'وضع المحاكاة (Mock)');
      }
    }

    ensureGoogleCloudSyncCard();
    const syncTitle = document.getElementById('googleSyncCardTitle');
    const syncBadge = document.getElementById('googleSyncStatusBadge');
    const syncAvatar = document.getElementById('googleSyncAvatar');
    const syncName = document.getElementById('googleSyncUserName');
    const syncMeta = document.getElementById('googleSyncUserMeta');
    const syncGoogleBtn = document.getElementById('btnSettingsGoogleSignIn');
    const syncGoogleBtnLabel = document.getElementById('btnSettingsGoogleSignInLabel');
    const syncLogoutBtn = document.getElementById('btnSettingsGoogleLogout');
    const syncNotice = document.getElementById('settingsGoogleNotice');
    if (syncTitle) syncTitle.textContent = t(lang, 'settings.googleSyncTitle');
    if (syncGoogleBtnLabel) syncGoogleBtnLabel.textContent = t(lang, 'settings.googleSignInBtn');

    if (user) {
      const roleLabel = isAdmin
        ? (lang === 'en' ? 'Admin' : 'مدير')
        : (isOwner ? (lang === 'en' ? 'Owner' : 'المالك') : (lang === 'en' ? 'Member' : 'عضو'));
      if (syncBadge) {
        syncBadge.textContent = t(lang, 'settings.syncedBadge');
        syncBadge.className = 'badge badge-ok google-sync-badge is-synced';
      }
      renderUserAvatar(syncAvatar, user, SVG_USER_SM);
      if (syncName) syncName.textContent = user.name || user.email || 'User';
      if (syncMeta) syncMeta.textContent = `${user.email || ''} • ${roleLabel}`;
      syncGoogleBtn?.classList.add('hidden');
      syncNotice?.classList.add('hidden');
      if (syncLogoutBtn) {
        syncLogoutBtn.textContent = t(lang, 'auth.signOut');
        syncLogoutBtn.classList.remove('hidden');
      }
    } else {
      const googleReady = Boolean(state.authConfig?.googleEnabled && state.authConfig?.googleWebClientId);
      if (syncBadge) {
        syncBadge.textContent = t(lang, 'settings.guestBadge');
        syncBadge.className = 'badge badge-warn google-sync-badge is-guest';
      }
      renderUserAvatar(syncAvatar, null, SVG_USER_SM);
      if (syncName) syncName.textContent = lang === 'en' ? 'Guest Mode' : 'وضع الضيف';
      if (syncMeta) syncMeta.textContent = t(lang, 'settings.googleGuestSub');
      syncLogoutBtn?.classList.add('hidden');
      syncGoogleBtn?.classList.toggle('hidden', !googleReady);
      if (syncNotice) {
        syncNotice.textContent = googleReady ? '' : t(lang, 'settings.googleNotConfigured');
        syncNotice.classList.toggle('hidden', googleReady);
      }
    }

    const roleBadge = document.getElementById('settingsRoleBadge');
    const uName = document.getElementById('settingsUserName');
    const uEmail = document.getElementById('settingsUserEmail');
    const authBtn = document.getElementById('btnSettingsAuth');
    const settingsAvatar = document.getElementById('settingsAvatar');
    if (user) {
      if (uName) uName.textContent = user.name || 'User';
      if (uEmail) uEmail.textContent = user.email || '';
      if (roleBadge) {
        roleBadge.textContent = isOwner ? (lang === 'en' ? 'Owner' : 'المالك') : (lang === 'en' ? 'Member' : 'عضو');
        roleBadge.className = isOwner ? 'badge badge-accent' : 'badge badge-ok';
      }
      if (authBtn) {
        authBtn.textContent = t(lang, 'auth.signOut');
        authBtn.className = 'btn btn-sm btn-danger';
      }
      renderUserAvatar(settingsAvatar, user, SVG_USER_SM);
    } else {
      if (uName) uName.textContent = lang === 'en' ? 'Guest (Not signed in)' : 'زائر (غير مسجل)';
      if (uEmail) uEmail.textContent = lang === 'en' ? 'Sign in to control the power strip' : 'سجّل دخولك للتحكم بالمشترك';
      if (roleBadge) {
        roleBadge.textContent = lang === 'en' ? 'Guest' : 'زائر';
        roleBadge.className = 'badge';
      }
      if (authBtn) {
        authBtn.textContent = t(lang, 'auth.signIn');
        authBtn.className = 'btn btn-sm btn-primary';
      }
      renderUserAvatar(settingsAvatar, null, SVG_USER_SM);
    }

    const diag = state.diagnostics || {};
    const diagBadge = document.getElementById('diagConnBadge');
    const diagBadgeText = document.getElementById('diagConnBadgeText');
    if (diagBadge) {
      const label = isOnline ? (lang === 'en' ? 'Online' : 'متصل') : (lang === 'en' ? 'Offline' : 'غير متصل');
      if (diagBadgeText) diagBadgeText.textContent = label;
      else diagBadge.textContent = label;
      diagBadge.className = isOnline ? 'badge diag-conn-badge badge-ok' : 'badge diag-conn-badge badge-danger';
    }
    const setText = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };
    setText('diagDeviceId', state.deviceId || 'EN_SIM1');
    setText('diagConnMode', state.connectionMode || 'offline');
    setText('diagIp', diag.ip || '--');
    setText('diagRssi', diag.rssi != null ? `${diag.rssi} dBm` : '--');
    const rssiIconEl = document.getElementById('diagRssiIcon');
    if (rssiIconEl) {
      rssiIconEl.classList.remove(
        'stat-icon-chip--emerald',
        'stat-icon-chip--amber',
        'stat-icon-chip--danger',
        'stat-icon-chip--muted'
      );
      if (!isOnline || diag.rssi == null) {
        rssiIconEl.classList.add('stat-icon-chip--muted');
      } else {
        const rssiNum = Number(diag.rssi);
        if (rssiNum >= -65) rssiIconEl.classList.add('stat-icon-chip--emerald');
        else if (rssiNum >= -80) rssiIconEl.classList.add('stat-icon-chip--amber');
        else rssiIconEl.classList.add('stat-icon-chip--danger');
      }
    }
    setText('diagFirmware', diag.firmwareVersion || '--');
    setText('diagUptime', formatDuration(diag.uptimeSec, lang));

    // Owner-Only Card
    const ownerCard = document.getElementById('ownerActionsCard');
    if (ownerCard) ownerCard.classList.toggle('hidden', !isOwner);
    const resetBtn = document.getElementById('btnOwnerResetEnergy');
    if (resetBtn) resetBtn.disabled = !isOnline;

    // Tab 7 (Admin Only): Users Dashboard
    const adminSearchInput = document.getElementById('adminUsersSearch');
    if (adminSearchInput) {
      adminSearchInput.placeholder = lang === 'en'
        ? 'Search by name or email...'
        : 'ابحث بالاسم أو البريد الإلكتروني...';
    }

    if (isAdmin) {
      const adminData = state.adminUsers;
      const summary = adminData?.summary || {};
      const allUsers = Array.isArray(adminData?.users) ? adminData.users : [];

      setText('adminKpiTotal', String(summary.totalUsers ?? allUsers.length ?? 0));
      setText('adminKpiActive', String(summary.activeRecently ?? 0));
      setText('adminKpiGoogle', String(summary.googleUsers ?? 0));
      setText('adminKpiLinked', String(summary.linkedDevicesCount ?? 0));

      const storageBadge = document.getElementById('adminStorageBadge');
      if (storageBadge) {
        const mode = adminData?.storageMode === 'mongodb' ? 'MongoDB' : (adminData?.storageMode ? 'JSON Store' : 'DB');
        storageBadge.textContent = mode;
      }

      const statusBanner = document.getElementById('adminUsersStatusBanner');
      if (statusBanner) {
        if (state.adminUsersLoading && allUsers.length === 0) {
          statusBanner.textContent = t(lang, 'admin.loading');
          statusBanner.classList.remove('hidden', 'is-error');
        } else if (state.adminUsersError) {
          statusBanner.textContent = state.adminUsersError;
          statusBanner.classList.remove('hidden');
          statusBanner.classList.add('is-error');
        } else {
          statusBanner.classList.add('hidden');
          statusBanner.classList.remove('is-error');
        }
      }

      const filteredUsers = allUsers.filter((u) => {
        if (adminFilter === 'admin' && !u.isAdmin) return false;
        if (adminFilter === 'google' && u.authProvider !== 'google') return false;
        if (adminFilter === 'email' && u.authProvider === 'google') return false;
        if (adminFilter === 'active' && !u.isRecentlyActive) return false;
        if (adminSearchQuery) {
          const hay = `${u.name || ''} ${u.email || ''} ${u.deviceId || ''}`.toLowerCase();
          if (!hay.includes(adminSearchQuery)) return false;
        }
        return true;
      });

      const countBadge = document.getElementById('adminUsersCountBadge');
      if (countBadge) {
        countBadge.textContent = `${filteredUsers.length} / ${allUsers.length}`;
      }

      const tbody = document.getElementById('adminUsersTableBody');
      if (tbody) {
        tbody.textContent = '';
        if (filteredUsers.length === 0) {
          const tr = document.createElement('tr');
          const td = document.createElement('td');
          td.colSpan = 7;
          td.className = 'admin-empty-cell';
          td.textContent = state.adminUsersLoading ? t(lang, 'admin.loading') : t(lang, 'admin.noUsers');
          tr.appendChild(td);
          tbody.appendChild(tr);
        } else {
          filteredUsers.forEach((u) => {
            const tr = document.createElement('tr');
            tr.className = 'admin-user-row';
            tr.tabIndex = 0;
            tr.addEventListener('click', () => openUserDetailModal(u, lang));
            tr.addEventListener('keydown', (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                openUserDetailModal(u, lang);
              }
            });

            // Col 1: User (Avatar + Name + Email)
            const tdUser = document.createElement('td');
            tdUser.setAttribute('data-label', t(lang, 'admin.colUser'));
            const userCell = document.createElement('div');
            userCell.className = 'admin-user-cell';
            const av = document.createElement('span');
            av.className = 'avatar-circle admin-row-avatar';
            renderAvatarInto(av, u, SVG_USER_SM);
            const info = document.createElement('div');
            info.className = 'admin-user-info';
            const nm = document.createElement('div');
            nm.className = 'admin-user-name';
            nm.textContent = u.name || 'User';
            const em = document.createElement('div');
            em.className = 'admin-user-email en-tabular';
            em.dir = 'ltr';
            em.textContent = u.email || '';
            info.appendChild(nm);
            info.appendChild(em);
            userCell.appendChild(av);
            userCell.appendChild(info);
            tdUser.appendChild(userCell);

            // Col 2: Role Badge
            const tdRole = document.createElement('td');
            tdRole.setAttribute('data-label', t(lang, 'admin.colRole'));
            const rBadge = document.createElement('span');
            rBadge.className = u.isAdmin ? 'badge badge-accent' : 'badge';
            rBadge.textContent = u.isAdmin ? 'Super Admin' : (lang === 'en' ? 'User' : 'مستخدم');
            tdRole.appendChild(rBadge);

            // Col 3: Auth Provider
            const tdProv = document.createElement('td');
            tdProv.setAttribute('data-label', t(lang, 'admin.colProvider'));
            const pBadge = document.createElement('span');
            pBadge.className = u.authProvider === 'google' ? 'admin-provider-chip is-google' : 'admin-provider-chip';
            pBadge.textContent = u.authProvider === 'google' ? 'Google' : (lang === 'en' ? 'Email' : 'بريد');
            tdProv.appendChild(pBadge);

            // Col 4: Linked Device
            const tdDev = document.createElement('td');
            tdDev.setAttribute('data-label', t(lang, 'admin.colDevice'));
            if (u.deviceId) {
              const devChip = document.createElement('span');
              devChip.className = `admin-device-chip en-tabular ${u.deviceOnline ? 'is-online' : ''}`;
              devChip.dir = 'ltr';
              const dot = document.createElement('span');
              dot.className = 'admin-device-dot';
              const txt = document.createElement('span');
              txt.textContent = u.deviceId;
              devChip.appendChild(dot);
              devChip.appendChild(txt);
              tdDev.appendChild(devChip);
            } else {
              const none = document.createElement('span');
              none.className = 'card-sub';
              none.textContent = '—';
              tdDev.appendChild(none);
            }

            // Col 5: Created At
            const tdCreated = document.createElement('td');
            tdCreated.setAttribute('data-label', t(lang, 'admin.colCreated'));
            tdCreated.className = 'admin-date-cell en-tabular';
            tdCreated.textContent = formatAdminDate(u.createdAt, lang);

            // Col 6: Last Activity
            const tdSeen = document.createElement('td');
            tdSeen.setAttribute('data-label', t(lang, 'admin.colLastSeen'));
            const seenWrap = document.createElement('div');
            seenWrap.className = 'admin-seen-cell';
            const seenDot = document.createElement('span');
            seenDot.className = `admin-active-dot ${u.isRecentlyActive ? 'is-active' : ''}`;
            const seenTxt = document.createElement('span');
            seenTxt.textContent = formatRelativeSeen(u.lastActiveAt || u.lastLoginAt, lang);
            seenWrap.appendChild(seenDot);
            seenWrap.appendChild(seenTxt);
            tdSeen.appendChild(seenWrap);

            // Col 7: Quick Actions
            const tdAct = document.createElement('td');
            tdAct.setAttribute('data-label', t(lang, 'admin.colActions'));
            const actWrap = document.createElement('div');
            actWrap.className = 'admin-row-actions';
            const copyBtn = document.createElement('button');
            copyBtn.type = 'button';
            copyBtn.className = 'btn btn-sm btn-ghost admin-copy-btn';
            copyBtn.title = t(lang, 'admin.copyEmail');
            copyBtn.textContent = lang === 'en' ? 'Copy' : 'نسخ';
            copyBtn.addEventListener('click', (e) => {
              e.stopPropagation();
              copyEmailToClipboard(u.email, lang);
            });
            actWrap.appendChild(copyBtn);
            tdAct.appendChild(actWrap);

            tr.appendChild(tdUser);
            tr.appendChild(tdRole);
            tr.appendChild(tdProv);
            tr.appendChild(tdDev);
            tr.appendChild(tdCreated);
            tr.appendChild(tdSeen);
            tr.appendChild(tdAct);
            tbody.appendChild(tr);
          });
        }
      }
    }
  }

  store.subscribe(render);
  render(store.getState());

  return { openAuthModal, openConfirmModal };
}
