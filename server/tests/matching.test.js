const { findLoops } = require('../services/matching');

describe('findLoops', () => {
  test('finds a 2-way loop with rotated key and expected transfer legs', () => {
    const offers = [
      { _id: 'o2', user: 'bob', shift: 's2', wantedShifts: ['s1'], status: 'open' },
      { _id: 'o1', user: 'alice', shift: 's1', wantedShifts: ['s2'], status: 'open' },
    ];

    const loops = findLoops(offers);
    expect(loops).toEqual([
      {
        key: 'o1:o2',
        legs: [
          { offer: 'o2', from: 'bob', to: 'alice', shift: 's2' },
          { offer: 'o1', from: 'alice', to: 'bob', shift: 's1' },
        ],
      },
    ]);
  });

  test('finds a 3-way loop and produces one canonical key regardless of input order', () => {
    const o1 = { _id: 'o1', user: 'alice', shift: 's1', wantedShifts: ['s2'] };
    const o2 = { _id: 'o2', user: 'bob', shift: 's2', wantedShifts: ['s3'] };
    const o3 = { _id: 'o3', user: 'carol', shift: 's3', wantedShifts: ['s1'] };

    const resultA = findLoops([o1, o2, o3]);
    const resultB = findLoops([o3, o1, o2]);

    expect(resultA).toEqual([
      {
        key: 'o1:o2:o3',
        legs: [
          { offer: 'o2', from: 'bob', to: 'alice', shift: 's2' },
          { offer: 'o3', from: 'carol', to: 'bob', shift: 's3' },
          { offer: 'o1', from: 'alice', to: 'carol', shift: 's1' },
        ],
      },
    ]);
    expect(resultB).toEqual(resultA);
  });

  test('keeps both directions of a 3-way loop as distinct proposals', () => {
    const offers = [
      { _id: 'o1', user: 'alice', shift: 's1', wantedShifts: ['s2', 's3'] },
      { _id: 'o2', user: 'bob', shift: 's2', wantedShifts: ['s3', 's1'] },
      { _id: 'o3', user: 'carol', shift: 's3', wantedShifts: ['s1', 's2'] },
    ];

    const loops = findLoops(offers);
    const keys = loops.map((l) => l.key).sort();
    expect(keys).toEqual(['o1:o2', 'o1:o2:o3', 'o1:o3', 'o1:o3:o2', 'o2:o3']);
    expect(new Set(keys).size).toBe(keys.length);
  });

  test('deduplicates repeated wantedShifts and ignores non-open offers', () => {
    const offers = [
      { _id: 'o1', user: 'alice', shift: 's1', wantedShifts: ['s2', 's2'], status: 'open' },
      { _id: 'o2', user: 'bob', shift: 's2', wantedShifts: ['s1'], status: 'open' },
      { _id: 'o3', user: 'carol', shift: 's3', wantedShifts: ['s1'], status: 'cancelled' },
    ];

    const loops = findLoops(offers);
    expect(loops).toHaveLength(1);
    expect(loops[0].key).toBe('o1:o2');
  });

  test('ignores loops of length 4 and loops where a user appears more than once', () => {
    const fourWay = [
      { _id: 'o1', user: 'u1', shift: 's1', wantedShifts: ['s2'] },
      { _id: 'o2', user: 'u2', shift: 's2', wantedShifts: ['s3'] },
      { _id: 'o3', user: 'u3', shift: 's3', wantedShifts: ['s4'] },
      { _id: 'o4', user: 'u4', shift: 's4', wantedShifts: ['s1'] },
    ];
    expect(findLoops(fourWay)).toEqual([]);

    const repeatedUser = [
      { _id: 'o1', user: 'alice', shift: 's1', wantedShifts: ['s2'] },
      { _id: 'o2', user: 'bob', shift: 's2', wantedShifts: ['s3'] },
      { _id: 'o3', user: 'alice', shift: 's3', wantedShifts: ['s1'] },
    ];
    expect(findLoops(repeatedUser)).toEqual([]);
  });
});
