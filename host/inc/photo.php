<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

namespace Isora\RaceDesk;

use stdClass;

/**
 * A photo of each boat, for the race tracker and the public entry lists. host/photo.js makes it a small JPEG before sending it. It is kept as
 * photos/<id>, and the boat's `photo` field holds the id.
 *
 * Anybody can fetch a photo by its address without signing in: YB Tracking has to, and the entry lists show it. The id
 * is long and random, so a photo that was never accepted with its boat cannot be found.
 */
trait Photo
{
    private const PHOTO_MAX = 190000; // bytes: what fits in one request
    private const PHOTO_SMALL = 120; // pixels along the longer side of the copy for the entry lists
    private const PHOTO_MANY = 50; // small copies in one request: AT_ONCE in host/photo.js

    /**
     * A signed-in person adds a photo. Gives its id, which the page then saves with the boat. $input->was is a
     * photo sent earlier from the same dialog and not used after all: it is deleted if it is theirs.
     */
    public function photoPut(array $user, stdClass $input): array
    {
        $jpeg = base64_decode(is_string($input->data ?? null) ? $input->data : '', true);
        $size = $jpeg === false || $jpeg === '' ? false : @getimagesizefromstring($jpeg);
        $jpeg = $size ? self::withoutNotes($jpeg) : '';
        if (
            !$size ||
            $size[2] !== IMAGETYPE_JPEG ||
            strlen($jpeg) > self::PHOTO_MAX ||
            max($size[0], $size[1]) > 2000 ||
            min($size[0], $size[1]) < 50
        ) {
            throw new Refused('photo', 400, 'That picture could not be used. Choose a photo in JPEG or PNG form.');
        }
        $this->limit("photo {$user['id']}", 30, 86400);
        $id = bin2hex(random_bytes(16));
        $was = is_string($input->was ?? null) ? $input->was : '';
        $this->change(function (int $rev) use ($user, $id, $jpeg, $was) {
            $old = preg_match('/^[0-9a-f]{32}$/', $was) ? $this->doc('photos', $was) : null;
            if ($old && ($old->uid === $user['id'] || $user['role'] === 'admin')) {
                $this->store($rev, 'photos', $was, null);
            }
            $this->keep($rev, 'photos', $id, [
                'uid' => $user['id'], // has to stay first: photoForget() finds a person's photos by how the text begins
                'at' => $this->now(),
                'data' => base64_encode($jpeg),
                'small' => base64_encode(self::photoSmall($jpeg)),
            ]);
        });
        return ['photo' => $id];
    }

    /**
     * A JPEG without what a camera or phone adds to the picture, such as where and when it was taken. A JPEG is a row
     * of parts, each with a two-byte marker and its length. After a part DA comes a piece of the picture itself, and D9
     * is the end. Left out are the comments (FE), the application parts (E0 to EF), but for the two that say how to
     * show the picture (E0 and EE), and anything after the end. Gives '' for a file that is not made up like that.
     */
    private static function withoutNotes(string $jpeg): string
    {
        $out = substr($jpeg, 0, 2);
        $at = 2;
        while (preg_match('/\G\xFF([\xC0-\xFE])(..)/s', $jpeg, $part, 0, $at)) {
            $marker = ord($part[1]);
            $end = $at + 2 + unpack('n', $part[2])[1];
            if ($marker === 0xda) {
                $end = self::pictureEnd($jpeg, $end);
            }
            $isNote = $marker === 0xfe || ($marker >= 0xe0 && $marker <= 0xef && $marker !== 0xe0 && $marker !== 0xee);
            if (!$isNote) {
                $out .= substr($jpeg, $at, $end - $at);
            }
            $at = $end;
            if ($at >= strlen($jpeg) || substr($jpeg, $at, 2) === "\xFF\xD9") {
                return $out . "\xFF\xD9";
            }
        }
        return '';
    }

    /** Where the piece of picture that begins at $at ends: at the next marker, other than those that belong to it. */
    private static function pictureEnd(string $jpeg, int $at): int
    {
        while (($at = strpos($jpeg, "\xFF", $at)) !== false) {
            $next = ord($jpeg[$at + 1] ?? "\xD9");
            if ($next !== 0 && $next !== 0xff && ($next < 0xd0 || $next > 0xd7)) {
                return $at;
            }
            $at += $next === 0xff ? 1 : 2;
        }
        return strlen($jpeg);
    }

    /** The JPEG itself, or null. */
    public function photoGet(string $id): ?string
    {
        $photo = preg_match('/^[0-9a-f]{32}$/', $id) ? $this->doc('photos', $id) : null;
        $jpeg = $photo ? base64_decode((string) $photo->data, true) : false;
        return $jpeg === false ? null : $jpeg;
    }

    /**
     * A small copy of a photo for the entry lists, or '' where PHP cannot make one: it needs the GD extension, which
     * Joomla uses for its own pictures.
     */
    private static function photoSmall(string $jpeg): string
    {
        $image = function_exists('imagecreatefromstring') ? @imagecreatefromstring($jpeg) : false;
        if (!$image) {
            return '';
        }
        $scale = min(1, self::PHOTO_SMALL / max(imagesx($image), imagesy($image)));
        $copy = imagescale($image, max(1, (int) round(imagesx($image) * $scale)));
        ob_start();
        $made = $copy && imagejpeg($copy, null, 75);
        $small = (string) ob_get_clean();
        return $made ? $small : '';
    }

    /**
     * The small copies of several photos, for an entry list: { pictures: { <id>: the JPEG in base64 } }. $ids has commas
     * between them. An id that is not a photo is left out.
     */
    public function photosSmall(string $ids): array
    {
        $pictures = [];
        foreach (array_slice(array_unique(explode(',', $ids)), 0, self::PHOTO_MANY) as $id) {
            $photo = preg_match('/^[0-9a-f]{32}$/', $id) ? $this->doc('photos', $id) : null;
            if ($photo) {
                // a photo from before version 0.24.0 was kept without its small copy
                $pictures[$id] = $photo->small ?? base64_encode(self::photoSmall((string) base64_decode($photo->data)));
            }
        }
        return ['pictures' => (object) array_filter($pictures)];
    }

    /** Sends a photo to the browser and stops. */
    public function photoSend(string $id): never
    {
        $jpeg = $this->photoGet($id);
        header_remove('Content-Type');
        header('X-Content-Type-Options: nosniff');
        if ($jpeg === null) {
            http_response_code(404);
            header('Content-Type: text/plain; charset=utf-8');
            exit('Not found');
        }
        header('Content-Type: image/jpeg');
        header('Content-Length: ' . strlen($jpeg));
        header('Cache-Control: public, max-age=86400, immutable');
        header("Content-Security-Policy: default-src 'none'; sandbox");
        exit($jpeg);
    }

    /** Where anyone can fetch a photo. */
    protected function photoUrl(string $id): string
    {
        return preg_match('/^[0-9a-f]{32}$/', $id) && $this->doc('photos', $id)
            ? rtrim((string) $this->config['url'], '/') . '/api.php?a=photo&id=' . $id
            : '';
    }

    /**
     * Deletes the photos no boat uses: those that were replaced or taken off, or sent and never saved with a boat. The
     * race office's record of a boat counts too, so an old photo stays until the change is accepted. Photos less than a
     * day old are left, because the boat's form may still be open.
     */
    private function clearUnusedPhotos(): void
    {
        $this->change(function (int $rev) {
            $used = [];
            foreach ($this->all('boats') as $boat) {
                $used[$boat->photo ?? ''] = true;
            }
            foreach ($this->all('portal') as $portal) {
                foreach (self::obj($portal->boats ?? null) as $boat) {
                    $used[$boat->photo ?? ''] = true;
                }
            }
            // only the ids, because all the photos together are large
            $ids = $this->q("SELECT id FROM {docs} WHERE col = 'photos' AND gone = 0")->fetchAll(App::COLUMN);
            foreach ($ids as $id) {
                if (!isset($used[$id]) && $this->doc('photos', (string) $id)->at < $this->now() - 86400000) {
                    $this->store($rev, 'photos', (string) $id, null);
                }
            }
        });
    }

    /** Someone's account is going: so do the photos they added, unless the race office has the boat on file. */
    private function photoForget(int $rev, string $uid): void
    {
        $kept = [];
        foreach ($this->all('boats') as $boat) {
            $kept[$boat->photo ?? ''] = true;
        }
        // Their photos: the saved text starts with uid, see photoPut().
        foreach (
            $this->q("SELECT id FROM {docs} WHERE col = 'photos' AND gone = 0 AND body LIKE ?", [
                '{"uid":"' . $uid . '"%',
            ])->fetchAll(App::COLUMN)
            as $id
        ) {
            if (!isset($kept[$id])) {
                $this->store($rev, 'photos', (string) $id, null);
            }
        }
    }
}
