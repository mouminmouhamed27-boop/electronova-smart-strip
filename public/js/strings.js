/**
 * Dynamic UI Strings & Outlet Metadata (Arabic RTL)
 */

export const PRIORITY_LABELS = {
  1: 'حرجة',
  2: 'عالية',
  3: 'متوسطة',
  4: 'منخفضة'
};

export const OUTLET_META = [
  { id: 1, name: 'مخرج 1', code: 'OUT-1', desc: 'راوتر / جهاز أساسي', badge: 'حرجة', badgeClass: 'badge-prio' },
  { id: 2, name: 'مخرج 2', code: 'OUT-2', desc: 'كمبيوتر / محطة عمل', badge: 'عالية', badgeClass: 'badge-prio' },
  { id: 3, name: 'مخرج 3', code: 'OUT-3', desc: 'إضاءة المعمل / طرفيات', badge: 'متوسطة', badgeClass: 'badge-prio' },
  { id: 4, name: 'مخرج 4', code: 'OUT-4', desc: 'مروحة المكتب', badge: 'منخفضة', badgeClass: 'badge-prio' }
];

export const STRINGS = {
  espOnline: 'الجهاز: متصل',
  espOffline: 'الجهاز: غير متصل',
  espWaiting: 'الجهاز: غير متصل',
  cloudConnected: 'السحابة: متصل',
  cloudConnecting: 'السحابة: جاري الاتصال...',
  cloudDisconnected: 'السحابة: غير متصل',
  onLabel: 'يعمل',
  offLabel: 'مُطفأ',
  overheatOutletLabel: 'فصل أمان (حرارة)',
  overloadOutletLabel: 'فصل أمان (حمل)',
  trippedOutletLabel: 'فصل أمان',
  sensorFaultOutletLabel: 'فصل أمان (عطل حساس)',
  latchedOutletLabel: 'فصل أمان (قفل دائم)',
  masterOnNormal: 'تشغيل الكل',
  masterOnOverheat: 'فصل أمان (حرارة عالية)',
  masterOnOverload: 'فصل أمان (حمل > 16A)',
  masterOnSensorFault: 'فصل أمان (عطل حساس)',
  masterOnLatched: 'فصل أمان (قفل دائم)',
  overheatBanner: 'حماية الحرارة (> 65°C): تم فصل جميع المخارج وقفل التشغيل حتى تنخفض الحرارة أقل من 60°C — أوامر الفصل متاحة دائماً.',
  overloadBanner: (alertCode) => `زيادة حمل (> 16A): تم إيقاف المخارج للحماية (${alertCode}) — افحص الأحمال ثم أعد التشغيل.`,
  continuousWarnBanner: (amps) => `اقتراب من الحد المستمر (${amps.toFixed(1)} A / 12.8 A): يُفصل أولاً: المخرج 4 ثم 3 ثم 2 (المخرج 1 محمي) إذا استمر الحمل.`,
  sensorFaultBanner: '🚨 عطل حساس (DS18B20 أو ACS712 غير متصل): تم فصل جميع المخارج وقفله لحين توصيل الحساسات بشكل سليم.',
  latchedBanner: '🔒 قفل دائم للتيار الزائد (3 فصلات متتالية): افصل الأحمال الخطرة أولاً ثم اضغط فك القفل يدوياً.',
  voltageBanner: (v) => `تحذير جهد غير مستقر (${v.toFixed(1)}V AC): خارج النطاق الآمن 190V–250V.`,
  blockedToast: (reason) => `تم الحظر: ${reason}`,
  authRequired: 'سجّل الدخول للتحكم'
};

export const SETTINGS_STRINGS = {
  defaultHomeName: 'منزلي الذكي',
  defaultHomeDesc: 'مشترك المعمل الذكي • 4 مقابس',
  cloudProtocolLabel: 'سحابة ElectroNova (WSS TLS)'
};
