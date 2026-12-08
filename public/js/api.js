async function call(url, options) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Lỗi ${res.status}`);
  return data;
}
const post = (url, body) => call(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export const bootstrap = () => call('/api/bootstrap');
export const search = (params, signal) => call(`/api/fco/players?${new URLSearchParams(params)}`, { signal });
export const detail = (id) => call(`/api/fco/players/${id}`);
export const prices = (items) => post('/api/fco/vn-prices', { items });
export const autoBuild = (body) => post('/api/fco/dc/squad-builder', body);
export const img = (url) => (url ? `/img?u=${encodeURIComponent(url)}` : '');
