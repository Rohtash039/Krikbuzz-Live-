export const MATCH = 'demo';

export async function api(path, { body, token, method } = {}) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method: method ?? (body ? 'POST' : 'GET'),
      headers: {
        ...(body && { 'content-type': 'application/json' }),
        ...(token && { authorization: `Bearer ${token}` }),
      },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new Error('You appear to be offline.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Request failed'), { status: res.status });
  return data;
}

export const matchApi = (path, options) => api(`/matches/${MATCH}${path}`, options);
