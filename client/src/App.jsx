import { useEffect, useState } from 'react';
import { apiFetch } from './api';
import MyShifts from './components/MyShifts';
import CreateOffer from './components/CreateOffer';
import Proposals from './components/Proposals';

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
        result.matchingFailed
          ? 'Offer created, but matching could not run. It will run again with the next offer.'
          : result.proposalsCreated > 0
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
        error ? null : (
          <p className="state-msg">No users found. Run `npm run seed` to add sample data.</p>
        )
      ) : loadingData && shifts.length === 0 ? (
        <p className="state-msg">Loading shifts and proposals...</p>
      ) : (
        <main className="grid">
          <MyShifts
            shifts={myShifts}
            openOfferByShift={openOfferByShift}
            now={now}
            busyKey={busyKey}
            loading={loadingData}
            onCancel={handleCancelOffer}
          />

          <CreateOffer
            myShifts={availableMyShifts}
            otherShifts={otherFutureShifts}
            selectedShiftId={effectiveShiftId}
            onSelect={setSelectedShiftId}
            wantedIds={wantedIds}
            onToggle={toggleWanted}
            busyKey={busyKey}
            onSubmit={handleCreateOffer}
          />

          <Proposals
            proposals={sortedProposals}
            userId={userId}
            now={now}
            busyKey={busyKey}
            onAction={handleProposalAction}
          />
        </main>
      )}
    </div>
  );
}
