# djkmiracle.com

Website of DJK Miracle Pvt. Ltd. — a single static page (`index.html`) with no build step.

- Hosting: Render static site (free tier), publish directory `./`.
- Welcome animation plays once per browser session; add `?intro` to the URL to replay it.
- The "Selected work" section is commented out in `index.html` until real ad films are added.

## Admin panel

`/admin` lets the owner add reels (Instagram / YouTube / Facebook links, or uploaded
video and photos) and edit social links. It signs in with a GitHub fine-grained
personal access token limited to this repository (Contents: read and write), and
publishes by committing `content.json` and files under `media/` to `main`.
Render then redeploys automatically. The homepage reads `content.json` at load.

## Instagram auto-feed

`.github/workflows/instagram-sync.yml` runs `scripts/ig-sync.mjs` every 3 hours (and on
demand). It reads @djkmiracle's own posts (`/{ig-user-id}/media`) and accepted collab
posts (`/{ig-user-id}/collaborative_media`) through the Instagram API with Facebook
Login, saves cover images to `media/ig/`, and writes `instagram.json`. The homepage
merges them into "Campaigns & ad films"; each card links to the post on Instagram.
Repository secret required: `IG_TOKEN` (a long-lived or system-user token with
`instagram_basic`, `pages_show_list`, `pages_read_engagement`, and `pages_manage_posts` for
Facebook sharing). `IG_USER_ID` is optional.

When `content.json` -> `facebookAutoPost.enabled` is true, new collab posts (and own posts if
`own` is true) are also shared to the linked Facebook Page as link posts crediting the
collaborator, at most 2 per run; `facebook-posted.json` records what was shared so nothing
is posted twice.
With no `IG_TOKEN` the job exits without changes.
