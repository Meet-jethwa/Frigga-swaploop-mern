import { useEffect, useState } from 'react';

function formatUtcDate(date) {
  return date.toLocaleDateString('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatUtcTime(date) {
  return date.toLocaleTimeString('en-GB', {
    timeZone: 'UTC',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function formatShift(shift) {
  const start = new Date(shift.start);
  const end = new Date(shift.end);
  const sameDay = start.toISOString().slice(0, 10) === end.toISOString().slice(0, 10);
  if (sameDay) {
    return `${formatUtcDate(start)}, ${formatUtcTime(start)}–${formatUtcTime(end)} UTC`;
  }
  return `${formatUtcDate(start)} ${formatUtcTime(start)} – ${formatUtcDate(end)} ${formatUtcTime(end)} UTC`;
}

async function apiFetch(path, { userId, method = 'GET', body } = {}) {
  const headers = {};
  if (userId) headers['x-user-id'] = userId;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export default function App() {
  const [users, setUsers] = useState([]);
  const [userId, setUserId] = useState('');
  const [shifts, setShifts] = useState([]);
  const [offers, setOffers] = useState([]);
  const [proposals, setProposals] = useState([]);

  const [selectedShiftId, setSelectedShiftId] = useState('');
  const [wantedIds, setWantedIds] = useState([]);

  const [loadingUsers, setLoadingUsers] = useState(true);
  const [loadingData, setLoadingData] = useState(false);
  const [busyKey, setBusyKey] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let cancelled = false;
    apiFetch('/api/users')
      .then((list) => {
        if (cancelled) return;
        setUsers(list);
        if (list.length > 0) setUserId(list[0]._id);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoadingUsers(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function loadUserData(activeUserId, isCancelled = () => false) {
    setLoadingData(true);
    try {
      const [nextShifts, nextOffers, nextProposals] = await Promise.all([
        apiFetch('/api/shifts'),
        apiFetch('/api/offers'),
        apiFetch('/api/proposals', { userId: activeUserId }),
      ]);
      if (isCancelled()) return;
      setShifts(nextShifts);
      setOffers(nextOffers);
      setProposals(nextProposals);
    } catch (err) {
      if (!isCancelled()) setError(err.message);
    } finally {
      if (!isCancelled()) setLoadingData(false);
    }
  }

  useEffect(() => {
    if (!userId) return undefined;
    let cancelled = false;
    setSelectedShiftId('');
    setWantedIds([]);
    setNotice('');
    setError('');
    loadUserData(userId, () => cancelled);
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const now = Date.now();
  const openOfferByShift = new Map(
    offers
      .filter((offer) => offer.status === 'open' && offer.shift)
      .map((offer) => [offer.shift._id, offer])
  );

  const myShifts = shifts.filter((shift) => shift.owner?._id === userId);
  const availableMyShifts = myShifts.filter(
    (shift) => new Date(shift.start).getTime() > now && !openOfferByShift.has(shift._id)
  );
  const otherFutureShifts = shifts.filter(
    (shift) => shift.owner?._id !== userId && new Date(shift.start).getTime() > now
  );

  const effectiveShiftId = availableMyShifts.some((s) => s._id === selectedShiftId)
    ? selectedShiftId
    : availableMyShifts[0]?._id || '';

  const sortedProposals = [...proposals].sort((a, b) => {
    if (a.status === 'pending' && b.status !== 'pending') return -1;
    if (a.status !== 'pending' && b.status === 'pending') return 1;
    return 0;
  });

  function toggleWanted(shiftId) {
    setWantedIds((prev) =>
      prev.includes(shiftId) ? prev.filter((id) => id !== shiftId) : [...prev, shiftId]
    );
  }

  async function handleCreateOffer(e) {
    e.preventDefault();
    if (!effectiveShiftId || wantedIds.length === 0) return;

    setBusyKey('create-offer');
    setError('');
    setNotice('');
    try {
      const result = await apiFetch('/api/offers', {
        userId,
        method: 'POST',
        body: { shiftId: effectiveShiftId, wantedShiftIds: wantedIds },
      });
      setSelectedShiftId('');
      setWantedIds([]);
      setNotice(
        result.proposalsCreated > 0
          ? `Offer created (${result.proposalsCreated} new proposal${
              result.proposalsCreated === 1 ? '' : 's'
            } found).`
          : 'Offer created.'
      );
      await loadUserData(userId);
    } catch (err) {
      setError(err.message);
      await loadUserData(userId);
    } finally {
      setBusyKey('');
    }
  }

  async function handleCancelOffer(offerId) {
    setBusyKey(`cancel-${offerId}`);
    setError('');
    setNotice('');
    try {
      const result = await apiFetch(`/api/offers/${offerId}`, {
        userId,
        method: 'DELETE',
      });
      setNotice(
        result.cancelledProposals > 0
          ? `Offer cancelled (${result.cancelledProposals} pending proposal${
              result.cancelledProposals === 1 ? '' : 's'
            } cancelled).`
          : 'Offer cancelled.'
      );
      await loadUserData(userId);
    } catch (err) {
      setError(err.message);
      await loadUserData(userId);
    } finally {
      setBusyKey('');
    }
  }

  async function handleProposalAction(proposalId, action) {
    setBusyKey(`${action}-${proposalId}`);
    setError('');
    setNotice('');
    try {
      const updated = await apiFetch(`/api/proposals/${proposalId}/${action}`, {
        userId,
        method: 'POST',
      });
      if (action === 'reject') {
        setNotice('Proposal rejected.');
      } else if (updated.status === 'completed') {
        setNotice('Swap completed! Shift ownership has been updated.');
      } else {
        setNotice('Acceptance recorded. Waiting for the remaining participants.');
      }
      await loadUserData(userId);
    } catch (err) {
      setError(err.message);
      await loadUserData(userId);
    } finally {
      setBusyKey('');
    }
  }

  return (
    <div className="page">
      <header className="topbar">
        <div>
          <h1>SwapLoop</h1>
          <p className="subtitle">Direct and 3-way employee shift swaps</p>
        </div>

        <label className="user-picker">
          <span>Acting as</span>
          <select
            value={userId}
            onChange={(e) => setUserId(e.target.value)}
            disabled={loadingUsers || users.length === 0 || busyKey !== ''}
          >
            {users.length === 0 && <option value="">No users</option>}
            {users.map((user) => (
              <option key={user._id} value={user._id}>
                {user.name}
              </option>
            ))}
          </select>
        </label>
      </header>

      {error && (
        <div className="banner banner-error" role="alert">
          <span>{error}</span>
          <button type="button" className="link-btn" onClick={() => setError('')}>
            Dismiss
          </button>
        </div>
      )}

      {notice && (
        <div className="banner banner-notice" role="status">
          <span>{notice}</span>
          <button type="button" className="link-btn" onClick={() => setNotice('')}>
            Dismiss
          </button>
        </div>
      )}

      {loadingUsers ? (
        <p className="state-msg">Loading users...</p>
      ) : users.length === 0 ? (
        <p className="state-msg">No users found. Run `npm run seed` to add sample data.</p>
      ) : loadingData && shifts.length === 0 ? (
        <p className="state-msg">Loading shifts and proposals...</p>
      ) : (
        <main className="grid">
          <section className="card">
            <div className="section-head">
              <h2>My Shifts</h2>
              {loadingData && <span className="muted">Refreshing...</span>}
            </div>
            {myShifts.length === 0 ? (
              <p className="state-msg">You have no shifts assigned.</p>
            ) : (
              <ul className="list">
                {myShifts.map((shift) => {
                  const openOffer = openOfferByShift.get(shift._id);
                  const isPast = new Date(shift.start).getTime() <= now;
                  return (
                    <li key={shift._id} className="list-item">
                      <div>
                        <div className="shift-time">{formatShift(shift)}</div>
                        <div className="meta">
                          {isPast ? (
                            <span className="badge badge-muted">Past shift</span>
                          ) : openOffer ? (
                            <span className="badge badge-open">Open offer</span>
                          ) : (
                            <span className="badge badge-muted">Available</span>
                          )}
                        </div>
                      </div>
                      {openOffer && (
                        <button
                          type="button"
                          className="btn btn-secondary"
                          disabled={busyKey === `cancel-${openOffer._id}`}
                          onClick={() => handleCancelOffer(openOffer._id)}
                        >
                          {busyKey === `cancel-${openOffer._id}`
                            ? 'Cancelling...'
                            : 'Cancel offer'}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="card">
            <h2>Create Offer</h2>
            {availableMyShifts.length === 0 ? (
              <p className="state-msg">
                No future unoffered shifts available. Cancel an open offer to re-list a shift.
              </p>
            ) : otherFutureShifts.length === 0 ? (
              <p className="state-msg">No other employees have future shifts to swap for.</p>
            ) : (
              <form onSubmit={handleCreateOffer} className="form">
                <label className="field">
                  <span>Shift to offer</span>
                  <select
                    value={effectiveShiftId}
                    onChange={(e) => setSelectedShiftId(e.target.value)}
                    required
                  >
                    {availableMyShifts.map((shift) => (
                      <option key={shift._id} value={shift._id}>
                        {formatShift(shift)}
                      </option>
                    ))}
                  </select>
                </label>

                <fieldset className="fieldset">
                  <legend>Shifts I want in return</legend>
                  <div className="checkbox-list">
                    {otherFutureShifts.map((shift) => (
                      <label key={shift._id} className="checkbox-row">
                        <input
                          type="checkbox"
                          checked={wantedIds.includes(shift._id)}
                          onChange={() => toggleWanted(shift._id)}
                        />
                        <span>
                          <strong>{shift.owner?.name}</strong> — {formatShift(shift)}
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>

                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={
                    busyKey === 'create-offer' || !effectiveShiftId || wantedIds.length === 0
                  }
                >
                  {busyKey === 'create-offer' ? 'Creating...' : 'Create offer'}
                </button>
              </form>
            )}
          </section>

          <section className="card card-wide">
            <h2>My Proposals</h2>
            {sortedProposals.length === 0 ? (
              <p className="state-msg">
                No swap proposals yet. Create an offer to search for 2-way or 3-way loops.
              </p>
            ) : (
              <ul className="proposal-list">
                {sortedProposals.map((proposal) => {
                  const acceptedIds = new Set(proposal.acceptedBy.map((u) => u._id));
                  const acceptedNames = proposal.acceptedBy.map((u) => u.name);
                  const alreadyAccepted = acceptedIds.has(userId);
                  const totalParticipants = proposal.legs.length;
                  const acceptBusy = busyKey === `accept-${proposal._id}`;
                  const rejectBusy = busyKey === `reject-${proposal._id}`;

                  return (
                    <li key={proposal._id} className="proposal">
                      <div className="proposal-head">
                        <div className="proposal-tags">
                          <span className="badge badge-muted">{totalParticipants}-way swap</span>
                          <span className={`badge badge-${proposal.status}`}>
                            {proposal.status}
                          </span>
                        </div>
                        <span className="muted">
                          Accepted ({acceptedNames.length}/{totalParticipants}):{' '}
                          {acceptedNames.length > 0 ? acceptedNames.join(', ') : 'nobody yet'}
                        </span>
                      </div>

                      <ul className="legs">
                        {proposal.legs.map((leg) => (
                          <li key={`${leg.shift?._id || leg.offer}-${leg.to?._id}`}>
                            <strong>{leg.from?.name}</strong> gives{' '}
                            {leg.shift ? formatShift(leg.shift) : 'shift'} →{' '}
                            <strong>{leg.to?.name}</strong>
                          </li>
                        ))}
                      </ul>

                      {proposal.status === 'pending' && (
                        <div className="actions">
                          <button
                            type="button"
                            className="btn btn-primary"
                            disabled={alreadyAccepted || acceptBusy || rejectBusy}
                            onClick={() => handleProposalAction(proposal._id, 'accept')}
                          >
                            {alreadyAccepted
                              ? 'Accepted'
                              : acceptBusy
                                ? 'Accepting...'
                                : 'Accept'}
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger"
                            disabled={acceptBusy || rejectBusy}
                            onClick={() => handleProposalAction(proposal._id, 'reject')}
                          >
                            {rejectBusy ? 'Rejecting...' : 'Reject'}
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </main>
      )}
    </div>
  );
}
