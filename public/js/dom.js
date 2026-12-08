// Dựng DOM không dùng innerHTML: chuỗi từ API luôn là text.
export const $ = (sel) => document.querySelector(sel);
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}
let timer;
let queued = null; // thông báo chờ toast có nút (Hoàn tác) hiện xong
export function hideToast() {
  clearTimeout(timer);
  queued = null;
  $('#toast').classList.remove('show', 'has-action');
}
// action = { label, run }: thêm một nút bấm trong toast
export function toast(msg, action) {
  const t = $('#toast');
  if (!action && t.classList.contains('has-action')) { queued = msg; return; }
  hideToast();
  t.replaceChildren(msg, ...(action
    ? [h('button', { type: 'button', onclick: () => { hideToast(); action.run(); } }, action.label)]
    : []));
  t.classList.add('show');
  if (action) t.classList.add('has-action');
  timer = setTimeout(() => {
    const next = queued;
    hideToast();
    if (next) toast(next);
  }, action ? 7000 : 2600);
}
