/**
 * Accessible Top Toast Notification Helper (XSS-safe textContent)
 */

const ICONS = {
  ok: 'fa-circle-check',
  warn: 'fa-triangle-exclamation',
  bad: 'fa-circle-xmark',
  info: 'fa-circle-info'
};

export function showToast(message, level = 'info', durationMs = 3000) {
  const container = document.getElementById('toastContainer');
  if (!container) return;

  const text = String(message);
  // Deduplicate identical visible toast instead of stacking repeats
  const existing = Array.from(container.children).find((el) => el.dataset.msg === text);
  if (existing) {
    clearTimeout(Number(existing.dataset.timerId || 0));
    const tid = setTimeout(() => existing.remove(), durationMs);
    existing.dataset.timerId = String(tid);
    return;
  }

  const toast = document.createElement('div');
  toast.className = `toast toast-${level}`;
  toast.dataset.msg = text;

  const icon = document.createElement('i');
  icon.className = `fa-solid ${ICONS[level] || ICONS.info}`;

  const msgSpan = document.createElement('span');
  msgSpan.textContent = text;

  toast.appendChild(icon);
  toast.appendChild(msgSpan);
  toast.title = 'اضغط لإخفاء التنبيه';
  toast.addEventListener('click', () => toast.remove());
  container.appendChild(toast);

  while (container.children.length > 2) {
    container.removeChild(container.firstElementChild);
  }

  const tid = setTimeout(() => {
    toast.remove();
  }, durationMs);
  toast.dataset.timerId = String(tid);
}
