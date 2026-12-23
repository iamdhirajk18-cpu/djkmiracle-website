// Fetches @djkmiracle posts and accepted collab posts from the Instagram API
// (Instagram API with Facebook Login), saves cover images under media/ig/,
// and writes instagram.json for the homepage. Run by .github/workflows/instagram-sync.yml.
// Env: IG_TOKEN (required), IG_USER_ID (optional, auto-discovered), IG_USERNAME (default djkmiracle).
import { readFile, writeFile, readdir, unlink, mkdir } from 'node:fs/promises';

const GRAPH = (process.env.GRAPH_BASE || 'https://graph.facebook.com') + '/' + (process.env.GRAPH_VERSION || 'v27.0');
const TOKEN = process.env.IG_TOKEN;
const WANT = (process.env.IG_USERNAME || 'djkmiracle').toLowerCase();
const MAX = 30;
const FIELDS = 'id,caption,media_type,media_product_type,thumbnail_url,media_url,permalink,timestamp,username';

if (!TOKEN) { console.log('IG_TOKEN secret is not set yet: nothing to sync.'); process.exit(0); }

async function api(path, params = {}) {
  const u = new URL(GRAPH + path);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  u.searchParams.set('access_token', TOKEN);
  const r = await fetch(u);
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) {
    const e = j.error || {};
    throw new Error(`Instagram API ${path} failed (${r.status}): ${e.message || 'unknown error'} [code ${e.code ?? '-'}]`);
  }
  return j;
}

async function igUserId() {
  if (process.env.IG_USER_ID) return process.env.IG_USER_ID;
  const j = await api('/me/accounts', { fields: 'name,instagram_business_account{id,username}', limit: '50' });
  const accts = (j.data || []).map(p => p.instagram_business_account).filter(Boolean);
  const hit = accts.find(a => (a.username || '').toLowerCase() === WANT) || accts[0];
  if (!hit) throw new Error('No Instagram professional account is linked to the Facebook Pages this token can see.');
  console.log(`Using Instagram account @${hit.username} (${hit.id})`);
  return hit.id;
}

async function list(path) {
  try { return (await api(path, { fields: FIELDS, limit: String(MAX) })).data || []; }
  catch (e) { if (path.endsWith('collaborative_media')) { console.warn('Collabs skipped: ' + e.message); return []; } throw e; }
}

const okPermalink = p => typeof p === 'string' && /^https:\/\/www\.instagram\.com\/(p|reel|tv)\/[A-Za-z0-9_-]+\/?/.test(p);
const kindOf = m => m.media_product_type === 'REELS' ? 'reel' : m.media_type === 'CAROUSEL_ALBUM' ? 'carousel' : m.media_type === 'VIDEO' ? 'video' : 'post';

async function saveCover(m) {
  const src = m.media_type === 'VIDEO' ? m.thumbnail_url : (m.media_url || m.thumbnail_url);
  const path = `media/ig/${m.id}.jpg`;
  try { await readFile(path); return path; } catch {}
  if (!src) return '';
  const r = await fetch(src);
  const type = r.headers.get('content-type') || '';
  if (!r.ok || !type.startsWith('image/')) return '';
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > 5 * 1024 * 1024) return '';
  await writeFile(path, buf);
  return path;
}

const id = await igUserId();
const own = await list(`/${id}/media`);
const collab = await list(`/${id}/collaborative_media`);
await mkdir('media/ig', { recursive: true });

const seen = new Set();
const items = [];
for (const [m, isCollab] of [...own.map(m => [m, false]), ...collab.map(m => [m, true])]) {
  if (!m || seen.has(m.id) || !okPermalink(m.permalink) || !/^\d+$/.test(m.id)) continue;
  seen.add(m.id);
  items.push({
    id: m.id,
    permalink: m.permalink,
    kind: kindOf(m),
    collab: isCollab,
    owner: m.username || '',
    caption: (m.caption || '').slice(0, 400),
    timestamp: m.timestamp || '',
    cover: await saveCover(m),
  });
}
items.sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)));
const keep = items.slice(0, MAX);

// remove covers no longer used
const used = new Set(keep.map(i => i.cover).filter(Boolean));
for (const f of await readdir('media/ig')) {
  const p = 'media/ig/' + f;
  if (f !== '.gitkeep' && !used.has(p)) await unlink(p);
}

let prev = { items: [] };
try { prev = JSON.parse(await readFile('instagram.json', 'utf8')); } catch {}
if (JSON.stringify(prev.items) === JSON.stringify(keep)) { console.log(`No changes (${keep.length} posts).`); process.exit(0); }
await writeFile('instagram.json', JSON.stringify({ syncedAt: new Date().toISOString(), items: keep }, null, 2) + '\n');
console.log(`Updated: ${keep.length} posts (${keep.filter(i => i.collab).length} collabs).`);
