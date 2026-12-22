function rotateToSmallest(cycle) {
  let minIndex = 0;
  for (let i = 1; i < cycle.length; i++) {
    if (String(cycle[i]._id) < String(cycle[minIndex]._id)) {
      minIndex = i;
    }
  }
  return [...cycle.slice(minIndex), ...cycle.slice(0, minIndex)];
}

function buildProposal(cycle) {
  const rotated = rotateToSmallest(cycle);
  const key = rotated.map((offer) => String(offer._id)).join(':');
  // Offer i wants offer (i + 1)'s shift, so offer (i + 1)'s owner sends it to offer i's owner.
  const legs = rotated.map((offer, i) => {
    const next = rotated[(i + 1) % rotated.length];
    return {
      offer: next._id,
      from: next.user,
      to: offer.user,
      shift: next.shift,
    };
  });
  return { key, legs };
}

function findLoops(offers) {
  const openOffers = offers.filter(
    (offer) => offer.status === undefined || offer.status === 'open'
  );
  const offerByShift = new Map(openOffers.map((offer) => [String(offer.shift), offer]));

  const nextOffers = (offer) => {
    const seen = new Set();
    const neighbors = [];
    for (const shiftId of offer.wantedShifts) {
      const target = offerByShift.get(String(shiftId));
      if (!target) continue;
      const targetId = String(target._id);
      if (targetId === String(offer._id) || seen.has(targetId)) continue;
      seen.add(targetId);
      neighbors.push(target);
    }
    return neighbors;
  };

  const adjacency = new Map(openOffers.map((offer) => [String(offer._id), nextOffers(offer)]));
  const seenKeys = new Set();
  const proposals = [];

  const record = (cycle) => {
    const proposal = buildProposal(cycle);
    if (seenKeys.has(proposal.key)) return;
    seenKeys.add(proposal.key);
    proposals.push(proposal);
  };

  for (const a of openOffers) {
    const userA = String(a.user);
    const idA = String(a._id);

    for (const b of adjacency.get(idA)) {
      const userB = String(b.user);
      if (userB === userA) continue;
      const idB = String(b._id);

      for (const c of adjacency.get(idB)) {
        const idC = String(c._id);
        if (idC === idA) {
          record([a, b]);
          continue;
        }
        const userC = String(c.user);
        if (userC === userA || userC === userB) continue;

        if (adjacency.get(idC).some((d) => String(d._id) === idA)) {
          record([a, b, c]);
        }
      }
    }
  }

  return proposals;
}

module.exports = { findLoops };
