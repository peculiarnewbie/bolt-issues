# Media

A place for images, video, fonts and any other file, kept in your own R2
bucket. Upload one and use its address in an app, a page or an issue. Media
is optional: [turn it on](deploy.md#media) by adding `media` to `KUAU_TOOLS`.

## Upload a file

Open **Media**, name a folder and drop files on the page. From a script or an
agent, make an [access token](sign-in.md#access-tokens) with `media.write` and
send the file with a PUT:

```sh
curl -T hero.png -H "Authorization: Bearer TOKEN" \
  https://HOSTNAME/media/web/hero.png
```

The first part of the path is the folder, here `web`. It's made on the way.
The rest is up to you and can have more slashes, like `web/img/hero.png`. The
file's type comes from its extension.

## Two addresses

The answer to an upload has both, and the Media page copies either.

| Address                           | Serves                          | Use it for                                                                       |
| --------------------------------- | ------------------------------- | -------------------------------------------------------------------------------- |
| `url`, like `/media/web/hero.png` | The latest upload to that path. | Most things. Upload again and it changes everywhere.                             |
| `versionUrl`, the same with `?v=` | That one upload, forever.       | Code that must keep the exact file, even when an older version of it is running. |

Browsers check a plain address for a newer file each time and keep a permanent
one for a year. Replaced uploads are kept, and take up space, until you
delete them with **Delete old** or `deleteOldMediaVersions`.

## Who can open a file

Only people signed in with `media.read`, and tokens that have it. An admin can
make a folder public on its page. Anyone with a file's address can then open
it, and other sites can embed it. Making the folder private again stops new
visits, but not copies that browsers already keep.

HTML and SVG files open without scripts, so an uploaded page can't act as
the person looking at it.

## Large files

A plain PUT can carry as much as your Cloudflare plan's
[request limit](https://developers.cloudflare.com/workers/platform/limits/),
100 MB on Free and Pro. The Media page sends anything over 32 MB in parts, up
to 20 GB. A script does the same with three operations:

1. `POST /api/v1/media/uploads` with the `path` and `size` answers `partSize`,
   the number of `parts` and a `partUrl`.
2. PUT each part to `partUrl` followed by its number, from 1. Keep the
   `partNumber` and `etag` each one answers. Send a part again if it fails.
3. `POST /api/v1/media/uploads/UPLOAD_ID/finish` with all of them as `parts`.

Nothing is served until the last step. Video can be sought in, whichever way
it was uploaded.

## Look around and clean up

| Request                                           | Result                                                     |
| ------------------------------------------------- | ---------------------------------------------------------- |
| `GET /api/v1/media/folders`                       | Folders with their files, size and whether they're public. |
| `GET /api/v1/media/files?folder=web`              | A folder's files, 100 at a time.                           |
| `PATCH /api/v1/media/folders/web`                 | Makes a folder public or private.                          |
| `DELETE /api/v1/media/files?path=web/hero.png`    | Deletes a file and every upload to its path.               |
| `DELETE /api/v1/media/versions?path=web/hero.png` | Deletes only the uploads it replaced.                      |
