import { describe, expect, test } from '@rstest/core';
import { ACCEPT_ATTR, MAX_UPLOAD_BYTES, checkClip, checkSelection, fileSize, problemText } from './validateClip';

const f = (name: string, size = 12_000_000, type = '') => ({ name, size, type });
const MB = 1024 * 1024;

describe('checkClip', () => {
  test('takes the six formats in DAR-6, by extension, in any case', () => {
    for (const name of ['a.mp4', 'b.MOV', 'c.webm', 'd.mp3', 'e.M4A', 'f.wav']) {
      expect(checkClip(f(name)).ok).toBe(true);
    }
    expect(checkClip(f('solo.mov'))).toEqual({ ok: true, kind: 'video' });
    expect(checkClip(f('take.m4a'))).toEqual({ ok: true, kind: 'audio' });
  });

  test('turns away other formats even when the MIME type looks right', () => {
    for (const name of ['song.flac', 'clip.avi', 'notes.pdf', 'archive.mp4.zip', 'video.mkv']) {
      expect(checkClip(f(name, 1000, 'video/mp4'))).toEqual({ ok: false, problem: 'type' });
    }
  });

  test('with no extension, a known MIME type is enough', () => {
    expect(checkClip(f('recording', 1000, 'audio/x-m4a'))).toEqual({ ok: true, kind: 'audio' });
    expect(checkClip(f('recording', 1000, 'application/octet-stream'))).toEqual({ ok: false, problem: 'type' });
    expect(checkClip(f('.mp4', 1000))).toEqual({ ok: false, problem: 'type' });
  });

  test('the size limit is 500 MB, inclusive', () => {
    expect(MAX_UPLOAD_BYTES).toBe(500 * MB);
    expect(checkClip(f('big.mp4', MAX_UPLOAD_BYTES)).ok).toBe(true);
    expect(checkClip(f('big.mp4', MAX_UPLOAD_BYTES + 1))).toEqual({ ok: false, problem: 'size' });
  });

  test('an empty file is turned away', () => {
    expect(checkClip(f('blank.wav', 0))).toEqual({ ok: false, problem: 'empty' });
  });
});

describe('checkSelection', () => {
  test('one clip at a time', () => {
    expect(checkSelection([])).toMatchObject({ ok: false, problem: 'count' });
    expect(checkSelection([f('a.mp4'), f('b.mp4')])).toMatchObject({ ok: false, problem: 'count' });
    expect(checkSelection([f('a.mp4')])).toMatchObject({ ok: true, kind: 'video', file: { name: 'a.mp4' } });
  });
});

describe('wording', () => {
  test('sizes', () => {
    expect(fileSize(12.4 * MB)).toBe('12.4 MB');
    expect(fileSize(612 * MB)).toBe('612 MB');
    expect(fileSize(300 * 1024)).toBe('300 KB');
  });

  test('each problem says what went wrong and what to do', () => {
    expect(problemText('type', f('song.flac'))).toEqual({
      title: 'We can’t use that kind of file',
      body: 'song.flac is a FLAC file. Try a video or song saved as MP4, MOV, WEBM, MP3, M4A or WAV.',
    });
    expect(problemText('size', f('gig.mov', 612 * MB)).body).toBe('gig.mov is 612 MB. The limit is 500 MB, so try a shorter clip.');
    expect(problemText('empty', f('blank.wav', 0)).title).toBe('That file is empty');
    expect(problemText('count').title).toBe('One clip at a time');
  });

  test('the file picker offers the same formats', () => {
    for (const ext of ['.mp4', '.mov', '.webm', '.mp3', '.m4a', '.wav']) expect(ACCEPT_ATTR).toContain(ext);
  });
});
