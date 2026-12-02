/**
 * Accessible Single-Slot Toast Helper with Deduplication Counter (×N) & 4s Auto-Dismiss
 */

const ICONS = {
  ok: 'fa-circle-check',
  warn: 'fa-triangle-exclamation',
  bad: 'fa-circle-xmark',
  info: 'fa-circle-info'
};

export function showToast(message, level = 'info', durationMs = 4000) {
  const container = document.getElementById('toastContainer');
  if (!container) return;

  const text = String(message || '').trim();
  if (!text) return;

  // Deduplicate identical visible toast with counter badge (×N)
  const existing = Array.from(container.children).find((el) => el.dataset.msg === text);
  if (existing) {
    clearTimeout(Number(existing.dataset.timerId || 0));
    const nextCount = Number(existing.dataset.count || 1) + 1;
    existing.dataset.count = String(nextCount);
    let countBadge = existing.querySelector('.toast-count');
    if (!countBadge) {
      countBadge = document.createElement('span');
      countBadge.className = 'badge num toast-count';
      existing.appendChild(countBadge);
    }
    countBadge.textContent = `×${nextCount}`;
    const tid = setTimeout(() => existing.remove(), durationMs);
    existing.dataset.timerId = String(tid);
    return;
  }

  // Max 1 visible toast at a time so numbers and controls stay clear
  while (container.children.length >= 1) {
    const oldest = container.firstElementChild;
    clearTimeout(Number(oldest?.dataset.timerId || 0));
    oldest?.remove();
  }

  const toast = document.createElement('div');
  toast.className = `toast toast-${level}`;
  toast.dataset.msg = text;
  toast.dataset.count = '1';

  const icon = document.createElement('i');
  icon.className = `fa-solid ${ICONS[level] || ICONS.info}`;

  const msgSpan = document.createElement('span');
  msgSpan.textContent = text;

  toast.appendChild(icon);
  toast.appendChild(msgSpan);
  toast.title = 'اضغط لإخفاء التنبيه';
  toast.addEventListener('click', () => {
    clearTimeout(Number(toast.dataset.timerId || 0));
    toast.remove();
  });
  container.appendChild(toast);

  const tid = setTimeout(() => {
    toast.remove();
  }, durationMs);
  toast.dataset.timerId = String(tid);
}
