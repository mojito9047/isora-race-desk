<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

namespace Isora\RaceDesk;

use stdClass;

/**
 * A race's papers: the sailing instructions and the race officer's risk assessment, as PDF files the race office
 * uploads with host/papers.js. The race's own record holds the file's id.
 *
 * A file arrives in parts, because a request is limited in size. files/<id> says what it is: { name, parts, got,
 * size, uid, at }, where `got` counts the parts that have arrived. The parts are files/<id>.0, <id>.1 and so on.
 *
 * Anybody with a file's address can open it, because both papers are published with the race.
 */
trait Papers
{
    private const PAPER_PART = 180000; // base64 characters in one part
    private const PAPER_PARTS = 80; // about 10 MB
    /** What the id of a document looks like: 32 hexadecimal digits, too long to guess. */
    private const PAPER_ID = '/^[0-9a-f]{32}$/';

    /**
     * The race office sends one part of a file: $input->n is its number, from 0. The first part also brings the
     * name and the number of parts, and its answer gives the file's id, which the later parts name. The parts have
     * to arrive in order.
     */
    public function paperPut(array $user, stdClass $input): array
    {
        $part = is_int($input->n ?? null) ? $input->n : -1;
        $data = is_string($input->data ?? null) ? $input->data : '';
        $bytes = base64_decode($data, true);
        if ($part < 0 || $data === '' || strlen($data) > self::PAPER_PART || $bytes === false) {
            throw new Refused('paper', 400, 'That file could not be read.');
        }
        if ($part === 0) {
            // the first part: check that it is a PDF, and give it a tidy name that ends in .pdf
            $parts = is_int($input->parts ?? null) ? $input->parts : 0;
            $name = trim(
                (string) preg_replace(
                    '/[^\p{L}\p{N} ._()\-]+/u',
                    ' ',
                    is_string($input->name ?? null) ? $input->name : '',
                ),
            );
            $name = mb_substr(
                $name === '' || !preg_match('/\.pdf$/i', $name) ? ($name === '' ? 'document' : $name) . '.pdf' : $name,
                -120,
            );
            if (!str_starts_with($bytes, '%PDF-')) {
                throw new Refused('paper', 400, 'Only PDF files can be added. Save the document as a PDF first.');
            }
            if ($parts < 1 || $parts > self::PAPER_PARTS) {
                throw new Refused('paper', 400, 'That file is too large. The limit is about 10 MB.');
            }
            $this->limit("paper {$user['id']}", 60, 86400);
            $id = bin2hex(random_bytes(16));
            $this->change(function (int $rev) use ($user, $id, $name, $parts, $data, $bytes) {
                $this->keep($rev, 'files', $id, [
                    'name' => $name,
                    'parts' => $parts,
                    'got' => 1,
                    'size' => strlen($bytes),
                    'uid' => $user['id'],
                    'at' => $this->now(),
                ]);
                $this->keep($rev, 'files', "$id.0", ['data' => $data]);
            });
            return ['file' => $id, 'name' => $name, 'done' => $parts === 1];
        }
        $id = is_string($input->id ?? null) && preg_match(self::PAPER_ID, $input->id) ? $input->id : '';
        $done = false;
        $this->change(function (int $rev) use ($id, $part, $data, $bytes, &$done) {
            $file = $id !== '' ? $this->doc('files', $id) : null;
            if (!$file || $file->got !== $part || $part >= $file->parts) {
                throw new Refused('paper', 409, 'The upload was interrupted. Choose the file again.');
            }
            $this->keep($rev, 'files', "$id.$part", ['data' => $data]);
            $this->keep(
                $rev,
                'files',
                $id,
                ['got' => $part + 1, 'size' => $file->size + strlen($bytes)] + (array) $file,
            );
            $done = $part + 1 === $file->parts;
        });
        return ['file' => $id, 'done' => $done];
    }

    /** The race office takes a file away, for instance one that has been replaced. */
    public function paperDrop(stdClass $input): array
    {
        $id = is_string($input->id ?? null) && preg_match(self::PAPER_ID, $input->id) ? $input->id : '';
        $this->change(function (int $rev) use ($id) {
            $file = $id !== '' ? $this->doc('files', $id) : null;
            if ($file) {
                for ($i = 0; $i < $file->parts; $i++) {
                    $this->store($rev, 'files', "$id.$i", null);
                }
                $this->store($rev, 'files', $id, null);
            }
        });
        return [];
    }

    /** Sends a file to the browser and stops. */
    public function paperSend(string $id): never
    {
        $file = preg_match(self::PAPER_ID, $id) ? $this->doc('files', $id) : null;
        $pdf = '';
        if ($file && $file->got === $file->parts) {
            for ($i = 0; $i < $file->parts; $i++) {
                $pdf .= (string) base64_decode((string) ($this->doc('files', "$id.$i")->data ?? ''), true);
            }
        }
        header_remove('Content-Type');
        header('X-Content-Type-Options: nosniff');
        if ($pdf === '') {
            http_response_code(404);
            header('Content-Type: text/plain; charset=utf-8');
            exit('Not found');
        }
        header('Content-Type: application/pdf');
        header('Content-Disposition: inline; filename="' . str_replace(['"', '\\'], '', (string) $file->name) . '"');
        header('Content-Length: ' . strlen($pdf));
        header('Cache-Control: public, max-age=3600');
        header("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox");
        exit($pdf);
    }
}
