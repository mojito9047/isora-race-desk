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
