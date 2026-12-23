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
