// Fetches @djkmiracle posts and accepted collab posts from the Instagram API
// (Instagram API with Facebook Login), saves cover images under media/ig/,
// writes instagram.json for the homepage, and (if enabled in content.json -> facebookAutoPost)
// shares new posts to the linked Facebook Page as link posts. Run by .github/workflows/instagram-sync.yml.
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

let PAGE = null; // { id, name, access_token } of the Facebook Page linked to the Instagram account
async function igUserId() {
  const j = await api('/me/accounts', { fields: 'id,name,access_token,instagram_business_account{id,username}', limit: '50' });
  const pages = (j.data || []).filter(p => p.instagram_business_account);
  const hit = (process.env.IG_USER_ID && pages.find(p => p.instagram_business_account.id === process.env.IG_USER_ID))
    || pages.find(p => (p.instagram_business_account.username || '').toLowerCase() === WANT);
  if (!hit) {
    // Never fall back to another account (e.g. @miracleeyewear): stop without changing the site.
    const seen = pages.map(p => `@${p.instagram_business_account.username} (Page "${p.name}")`).join(', ') || 'none';
    throw new Error(`@${WANT} is not visible to this token. Accounts it can see: ${seen}. Give the token access to the DJK Miracle Page and @${WANT}.`);
  }
  PAGE = { id: hit.id, name: hit.name, access_token: hit.access_token };
  const ig = hit.instagram_business_account;
  console.log(`Using Instagram account @${ig.username} (${ig.id}), Facebook Page "${hit.name}" (${hit.id})`);
  return ig.id;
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

// ---------- Facebook Page auto-post ----------
async function readJson(p, d) { try { return JSON.parse(await readFile(p, 'utf8')); } catch { return d; } }
const content = await readJson('content.json', {});
const fbCfg = Object.assign({ enabled: false, collabs: true, own: false, since: '' }, content.facebookAutoPost || {});
const fbLog = await readJson('facebook-posted.json', { posted: {} });
let fbChanged = false;

function fbMessage(it) {
  const first = (it.caption || '').split('\n')[0].replace(/#[\p{L}\p{N}_]+/gu, '').replace(/\s+/g, ' ').trim().slice(0, 240);
  const credit = it.collab && it.owner ? `In collaboration with @${it.owner} on Instagram.` : 'Now on Instagram.';
  return [first, credit].filter(Boolean).join('\n\n');
}
async function pageFeedLinks() {
  const u = new URL(`${GRAPH}/${PAGE.id}/feed`);
  u.searchParams.set('fields', 'link,message'); u.searchParams.set('limit', '50'); u.searchParams.set('access_token', PAGE.access_token);
  const r = await fetch(u); const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error('Reading the Facebook Page feed failed: ' + ((j.error && j.error.message) || r.status));
  return (j.data || []).map(p => (p.link || '') + ' ' + (p.message || ''));
}
async function fbPost(it) {
  const body = new URLSearchParams({ message: fbMessage(it), link: it.permalink, access_token: PAGE.access_token });
  const r = await fetch(`${GRAPH}/${PAGE.id}/feed`, { method: 'POST', body });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error('Posting to the Facebook Page failed: ' + ((j.error && j.error.message) || r.status) + ' [code ' + ((j.error && j.error.code) ?? '-') + ']');
  return j.id;
}
if (fbCfg.enabled && PAGE && PAGE.access_token) {
  const hidden = new Set(((content.instagramFeed || {}).hidden) || []);
  const since = fbCfg.since ? Date.parse(fbCfg.since) : 0;
  const due = keep.filter(it => !fbLog.posted[it.id] && !hidden.has(it.id) && (it.collab ? fbCfg.collabs : fbCfg.own)
    && (!since || Date.parse(it.timestamp) >= since)).reverse(); // oldest first
  if (due.length) {
    const existing = await pageFeedLinks();
    // at most 2 new Page posts per run, so a backlog is shared gradually instead of flooding the Page
    let sent = 0;
    for (const it of due) {
      const code = (it.permalink.match(/\/(?:p|reel|tv)\/([A-Za-z0-9_-]+)/) || [])[1];
      if (code && existing.some(x => x.includes(code))) { fbLog.posted[it.id] = { at: new Date().toISOString(), id: 'already-on-page' }; fbChanged = true; continue; }
      if (sent >= 2) break;
      const id = await fbPost(it);
      fbLog.posted[it.id] = { at: new Date().toISOString(), id };
      fbChanged = true; sent++;
      console.log(`Shared to Facebook Page: ${it.permalink} -> ${id}`);
    }
    console.log(`Facebook: ${sent} shared this run, ${due.length - sent} waiting or already on the Page.`);
  }
} else if (fbCfg.enabled) {
  console.warn('Facebook auto-post is on, but no Page access token was found for this Instagram account.');
}
if (fbChanged) await writeFile('facebook-posted.json', JSON.stringify(fbLog, null, 2) + '\n');

let prev = await readJson('instagram.json', { items: [] });
if (JSON.stringify(prev.items) === JSON.stringify(keep)) { console.log(`No changes (${keep.length} posts).`); process.exit(0); }
await writeFile('instagram.json', JSON.stringify({ syncedAt: new Date().toISOString(), items: keep }, null, 2) + '\n');
console.log(`Updated: ${keep.length} posts (${keep.filter(i => i.collab).length} collabs).`);
