import chalk from 'chalk';

const STATUS_MAP = {
  blue: { label: '成功', color: chalk.green },
  red: { label: '失败', color: chalk.red },
  yellow: { label: '不稳定', color: chalk.yellow },
  grey: { label: '未构建', color: chalk.gray },
  disabled: { label: '已禁用', color: chalk.gray },
  aborted: { label: '已中止', color: chalk.gray },
  notbuilt: { label: '未构建', color: chalk.gray },
};

/** Jenkins color → { label, building, color } */
export function statusOf(color) {
  if (!color) return { label: '-', building: false, color: chalk.gray };
  const building = /_anime$/.test(color);
  const base = color.replace(/_anime$/, '');
  const hit = STATUS_MAP[base] || { label: base, color: chalk.gray };
  return { label: hit.label, building, color: hit.color };
}

export function statusText(color) {
  const s = statusOf(color);
  return s.color(s.label + (s.building ? '·构建中' : ''));
}

export function resultLabel(result) {
  switch (String(result)) {
    case 'SUCCESS': return '成功';
    case 'FAILURE': return '失败';
    case 'UNSTABLE': return '不稳定';
    case 'ABORTED': return '已中止';
    case 'NOT_BUILT': return '未构建';
    default: return String(result ?? '');
  }
}

export function formatDuration(ms) {
  const v = Number(ms) || 0;
  if (v <= 0) return '0秒';
  const total = Math.floor(v / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const parts = [];
  if (h > 0) parts.push(`${h}小时`);
  if (m > 0) parts.push(`${m}分`);
  if (s > 0 || parts.length === 0) parts.push(`${s}秒`);
  return parts.join('');
}

export function formatTime(ms) {
  if (!ms) return '';
  const d = new Date(Number(ms));
  if (Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** 压缩成单行短文本，用于错误提示 */
export function snippet(text, max = 200) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max) + '...' : s;
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}