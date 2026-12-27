'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validEpisodeLabel } = require('../server/core');
const { labelTorrentFiles, displayTitle, savedEpisodeLabel } = require('../work/test-models/src/app/services/episode-labels');

function files(paths) {
  return paths.map((path, i) => ({ id: 100 + i * 3, path, length: 1234 + i }));
}
function labels(paths, title) {
  return labelTorrentFiles(files(paths), title).map(file => file.episodeLabel);
}
function check(expected, paths, title) {
  for (const path of paths) {
    assert.equal(labels([path], title)[0], expected, [title, path].filter(Boolean).join(' / '));
    if (expected) assert.equal(validEpisodeLabel(expected), true, expected);
  }
}

test('season and episode markers survive scene names, quality and channel tags', () => {
  check('1 сезон 2 серия', [
    'Show.S01E02.1080p.WEB-DL.mkv', 'S1.E2.m4v', '[Group] s01e2 [720p].mp4',
    'Игра_S01_EP02_[HEVC_10bit].avi', 'S1EP02.mkv', 'S01 E02.ts', 'с01е02.MKV',
    'Show.1x02.HDTV.x264.mkv', '02. Show (1х02) HDR.mkv', '1 × 02.mp4',
    'Show - Season 01 Episode 2 (2023).mkv', '01st Season - Episode 02.m2ts',
    'Show.S01E02.DD5.1.x264.avi', 'Show S01E02 10bit 5.1 x265 2160p.mkv', 'ShowS01E02.avi',
  ]);
  check('12 сезон 135 серия', ['Show.s12e135.2160p.WEBRip.mkv']);
  check('1010 серия', ['Episode.1010.720p.mp4']);
});

test('Russian season and episode markers work in either order with ordinal suffixes', () => {
  check('2 сезон 3 серия', [
    'Сезон 2 Серия 3.mp4', 'Название.2 сезон 3 серия.mkv', '2-й сезон, 3-я серия.mkv',
    '2ой сезон 3я серия.mkv', 'СЕЗОН_02_СЕРИЯ_03.mkv', '2 сезон - Эпизод №3.mkv',
    'Сезон 2/3-я серия.mkv', '02 сезон/Серия 3 из 12.avi',
    'Сезон_02/03.mkv', 'Сезон 02/Сер.03.avi', '02 сезон/03 - Пилот (2020).mkv',
  ]);
});

test('quality, bit depth and year tags cannot replace an ordinal episode number', () => {
  check('1 сезон 1 серия', [
    'Orbit.1 сезон 1 серия.1080p.WEB-DL.DD5.1.x264.mkv',
    'Орбита/1 сезон/1-я серия [720p][AB0E7CD2].mp4',
    'Орбита.Сезон 1.1 эпизод.2160p.HDR.10bit.HEVC.DTS.mkv',
    'Orbit.S01.1st episode (2024).WEBRip.x265.avi',
    'Orbit.1 сезон 1 серия.10.bit.mkv', 'S01/1 серия [1080].mkv',
  ]);
  check('3 серия', ['3-я серия (2023).avi', 'Orbit 2024 Episode 3.mkv', '24.серия 3.mp4']);
  check('2–3 серии', ['2-3 серии.1080p.mkv']);
  check(undefined, ['Сезон 1/5-2 серии (2024).mkv', 'S01E05-E02.1080p.mkv']);
});

test('a file beats its closest season folder which beats outer folders and the torrent title', () => {
  check('3 сезон 7 серия', [
    'S01/Show.S03E07.avi', 'Season 03\\Russian\\Episode.07.mkv',
    '1 сезон/Сезон 03/DUB/Серия 07.mkv', 'S03/Show - 07 [1080p].mkv',
    'S03/07 - Pilot.mkv', 'Season 4/3x07.mkv', 'Show.Season.3.07.1080p.mkv',
    'Season_03/Show.07.x264.avi', 'S03/Show 07 x265 1080p.mkv',
    'S03/Show.07.WEB-DL.DD5.1.avi', 'S03/Show.07.1080p.AAC.5.1.mkv', 'Остров.S03.07.DUB.720p.BDRip.mkv',
  ], 'Название. Сезон 9');
});

test('torrent title supplies only the season, never an episode for the entire pack', () => {
  assert.equal(labelTorrentFiles(files(['03.mkv']), 'Орбита', 'Orbit.S02')[0].episodeLabel, '2 сезон 3 серия');
  for (const title of ['Орбита / Сезон 2', 'Orbit [2 сезон]', 'Orbit.Season.02', 'Orbit (S02)', 'Orbit.S02E01-E12.720p']) {
    assert.deepEqual(labels(['Episode.04.mkv', '05.mkv', 'Show.06.1080p.mkv', 'movie.mkv'], title),
      ['2 сезон 4 серия', '2 сезон 5 серия', '2 сезон 6 серия', undefined], title);
  }
  for (const title of ['Все сезоны 1-5', 'Orbit.S01-S05', '1–4 сезоны', 'Orbit Seasons 1 to 5', 'Orbit S01 + S02', 'Orbit Season 1-5', 'Orbit.2010.1080p']) {
    check('3 серия', ['Серия 3.mkv'], title);
  }
});

test('episode-only labels support anime versions, release groups, checksums and titles', () => {
  check('3 серия', [
    'Серия 3 из 10.mp4', 'серия_003.avi', 'Эпизод 3.mov', 'E03.mkv', 'EP 03.avi',
    '[03].mkv', 'Show [03] [HD].avi', '03. Пилот.mkv', '3. Пилот.mkv', '03.mkv', '3.mp4',
    '[Group] Show - 03 [1080p][A1B2C3D4].mkv', '03v2.mkv', '[Group] Title - 03v2 [BDRip].mkv',
    '13 причин почему - 03 [1080p].mkv', 'Show - 03 - Pilot [1080p].mkv', 'Шоу 03 (из 8).avi',
    '[Anime] Title - 03 (1920x1080) [CFBB4E81].mkv', 'Series.03.of.12.mkv',
  ]);
  check('1 серия', ['Демонстрационный сезон/Серия 1.mp4']);
});

test('specials and multi-episode files stay distinct from ordinary episodes', () => {
  check('Спецвыпуск 2', ['Show.S00E02.mkv', 'Specials/02.avi', 'Спецвыпуски/02.mkv', 'Show.Special.02.mkv', 'Show.OVA02.mkv']);
  check('Спецвыпуски 1–2', ['S00E01E02.mkv']);
  check('1 сезон 1–2 серии', [
    'Show.s01e01-e02.1080p.mkv', 'S01E01E02.mkv', 'S01E01-02.mkv',
    'S01E01-S01E02.mkv', 'Сезон 1/Серии 1–2.mkv', 'Show.S01E01-E02.WEB-DL.DD5.1.x264.mkv', 'Сезон 1/01-02.1080p.mkv',
  ]);
  check('3–4 серии', ['EP03-EP04.mkv', '03-04.mp4', 'Orbit - 03-04 [1080p].mkv']);
});

test('movie names, years, dates and technical numbers never supply bare episode numbers', () => {
  check(undefined, [
    'Матрица 2.mkv', 'Кино/Солярис.1972.1080p.mkv', 'Солярис (1972).avi',
    '1917.avi', '2012.mkv', '300.mkv', '007.Quantum.of.Solace.mkv', '12 обезьян.avi',
    '28.Days.Later.2002.DVDRip.avi', '2001.A.Space.Odyssey.1968.mkv', '1+1.mkv',
    'Film.Part.1.avi', 'Film.CD1.mkv', 'Movie.Part.02.1080p.mp4', 'Том 2.mkv', 'BDRip.1080p.mkv',
    'S01.mkv', 'Сезон 1.avi', 'Сезон 1 из 3.avi', 'S02.1080p.mkv', 'Movie.H.265.HEVC.10bit.avi',
    'Movie.1920x1080.avi', '720.mkv', '1080p.mkv', '2160p.mkv', '5.1.mkv',
    'Show.WEB-DL.DD5.1.x264.mkv', 'Show.2.0.x265.avi', 'Show.01.05.2024.mkv', '2023-01-02.mp4',
    'Series/Show.S01E05-E02.mkv', 'Show.S01E01-S02E12.mkv',
  ]);
  check(undefined, ['1920x1080.mkv', 'WEB-DL.DD5.1.x264.mkv', '5.1.mkv', 'Film.10.bit.mkv', 'CD.02.mkv', 'Movie.2024.mp4'], 'Season 3');
});

test('bonus content is excluded even with episode-like numbers and season folders', () => {
  check(undefined, [
    'Season 1/Extras/01.mp4', 'S01/Bonus/E02.avi', 'Sample/Show.S03E02.mkv', 'Show.S01E03-sample.avi',
    'Трейлеры/01.mkv', 'Трейлер S02E04.mp4', 'Бонус/Серия 1.avi', 'Show.OP01.avi',
    'ED/02.mkv', 'NCOP1.mkv', 'S01/Behind the Scenes/01.avi', 'Название - Trailer - 03.mp4',
  ], 'Сезон 4');
});

test('weak numbered names need matching siblings in the same folder, including different episode numbers', () => {
  assert.deepEqual(labels(['A/Show.01.WEB-DL.avi', 'A/Show.02.1080p.mkv', 'B/Show.03.1080p.mp4', 'A/Other.04.mkv']),
    ['1 серия', '2 серия', undefined, undefined]);
  assert.deepEqual(labels(['Рокки 2.mp4', 'Рокки 3.mp4', 'Show.01.mkv', 'Show.01.mp4']),
    [undefined, undefined, undefined, undefined]);
  assert.deepEqual(labels(['Шоу.01.Пилот.avi', 'Шоу.02.Продолжение.DUB.mp4', 'Шоу.12.Конец.1080p.mkv']),
    ['1 серия', '2 серия', '12 серия']);
  assert.deepEqual(labels(['1.Пилот.avi', '2.Продолжение.mp4']), ['1 серия', '2 серия']);
  assert.deepEqual(labels(['007.Quantum.mkv', '300.mkv', '12.Monkeys.avi', '28.Days.Later.avi']),
    [undefined, undefined, undefined, undefined]);
});

test('different encodes of one episode retain unambiguous labels and immutable playback identities', () => {
  const originals = files(['DUB/S1E1.mkv', 'SUB/S1E1.mkv', 'DUB/S1E2.mkv', 'Bonus/03.mkv']);
  const input = Object.freeze(originals.map(file => Object.freeze({ ...file })));
  const result = labelTorrentFiles(input);
  assert.deepEqual(result.map(({ episodeLabel, ...file }) => file), originals);
  assert.deepEqual(result.map(f => f.episodeLabel), ['1 сезон 1 серия · вариант 1', '1 сезон 1 серия · вариант 2', '1 сезон 2 серия', undefined]);
  assert.equal(result[3], input[3]);
  for (const file of result.filter(file => file.episodeLabel)) assert.equal(validEpisodeLabel(file.episodeLabel), true);
});

test('legacy history uses filename inference only for torrents and preserves custom labels', () => {
  const old = { fileName: 'Сезон 2/Серия 3.mp4', title: 'Серия 3.mp4', torrentTitle: 'Орбита' };
  assert.equal(displayTitle(old), '2 сезон 3 серия');
  assert.equal(displayTitle({ ...old, title: 'Серия 3' }), '2 сезон 3 серия');
  assert.equal(displayTitle({ ...old, title: 'Сохранённая серия' }), 'Сохранённая серия');
  assert.equal(displayTitle({ ...old, episodeLabel: '2 сезон 3 серия · вариант 1' }), '2 сезон 3 серия · вариант 1');
  for (const source of ['filmix', 'online']) {
    const other = { ...old, source, episodeLabel: '2 сезон 3 серия' };
    assert.equal(savedEpisodeLabel(other), undefined);
    assert.equal(displayTitle(other), old.title);
  }
  assert.equal(displayTitle({ title: 'Movie' }), 'Movie');
  assert.equal(displayTitle({ title: 'Movie', fileName: 42 }), 'Movie');
});

test('the download helper accepts only short generated labels', () => {
  for (const value of [null, undefined, 5, ['1 серия'], {}, 'movie.mp4', '<b>1 серия</b>', '1 серия\n', '1 серия · вариант 2 / 3', '0'.repeat(4096)]) {
    assert.equal(validEpisodeLabel(value), false);
  }
});

test('a large pack is processed without recursion, path truncation or changes in file order', () => {
  const input = files(Array.from({ length: 4000 }, (_, i) => 'Show/S' + (1 + Math.floor(i / 100)) + '/E' + (i % 100 + 1) + '.1080p.WEB-DL.mkv'));
  input.push({ id: 78, path: 's01e01'.repeat(5000) + '.mkv', length: 9 });
  const result = labelTorrentFiles(input);
  assert.equal(result.length, 4001);
  assert.equal(result[3999].episodeLabel, '40 сезон 100 серия');
  assert.equal(result[4000], input[4000]);
  assert.deepEqual(result.map(f => f.id), input.map(f => f.id));
});
